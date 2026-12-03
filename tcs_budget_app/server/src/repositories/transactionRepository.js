const db = require('../database/db');
const rates = require('../services/ratesService');
const userRepository = require('./userRepository');
const dates = require('../utils/dates');
const accountRepository = require('./accountRepository');
const categoryRepository = require('./categoryRepository');
const { assignAccounts, assignCategories } = require('../database/migrations');
const { randomUUID } = require('node:crypto');

const BASE_CURRENCY = 'PEN';
const round2 = (n) => Math.round(n * 100) / 100;

const mapRow = (row) => ({
  id: row.id,
  description: row.description || '',
  amount: parseFloat(row.amount || 0),
  originalAmount: parseFloat(row.original_amount ?? row.amount ?? 0),
  currency: (row.currency || BASE_CURRENCY).toUpperCase(),
  type: row.type,
  category: row.category,
  date: row.date,
  fxRate: row.fx_rate ?? 1,
  rateEstimated: Boolean(row.rate_estimated),
  accountId: row.account_id ?? null,
  accountAmount: row.account_amount ?? 0,
  kind: row.kind || 'normal',
  transferId: row.transfer_id ?? null,
  categoryId: row.category_id ?? null
});

const httpError = (message, status) => Object.assign(new Error(message), { status });

class TransactionRepository {
  importMany(userId, transactions) {
    // Si falla una conversión o escritura, SQLite revierte todo el lote (también las categorías nuevas, R11).
    return db.transaction(() => {
      const created = new Map();
      return transactions.map((data, index) => {
        const rowNo = data.rowNo ?? index + 1;
        try {
          let row = data;
          if (data.newCategory) {
            const key = data.newCategory.name.toLowerCase();
            if (!created.has(key)) created.set(key, categoryRepository.create(userId, { name: data.newCategory.name, group: data.newCategory.group, currency: userRepository.getBaseCurrency(userId) }).id);
            row = { ...data, categoryId: created.get(key) };
          }
          return this.create(userId, row);
        } catch (error) {
          // R2/R3/R11: el lote se rechaza indicando la fila
          if (!error.row) { error.message = `Movimiento ${rowNo}: ${error.message}`; error.row = rowNo; }
          throw error;
        }
      });
    })();
  }

  /**
   * Asigna al usuario los movimientos creados antes de existir la autenticación.
   */
  claimOrphans(userId) {
    const changes = db.prepare('UPDATE transactions SET user_id = ? WHERE user_id IS NULL').run(userId).changes;
    if (changes) {
      assignAccounts(db, userId); // R3: los movimientos reclamados también reciben cuenta
      categoryRepository.ensureSeeded(userId);
      assignCategories(db, userId); // R7: y «Sin categoría» de su grupo
    }
    return changes;
  }

  /** Fecha (ISO) de un movimiento del usuario, o undefined. */
  dateOf(userId, id) {
    return db.prepare('SELECT date FROM transactions WHERE id = ? AND user_id = ?').get(id, userId)?.date;
  }

  /** Cuenta (id) de un movimiento del usuario, o undefined. */
  accountOf(userId, id) {
    return db.prepare('SELECT account_id FROM transactions WHERE id = ? AND user_id = ?').get(id, userId)?.account_id ?? undefined;
  }

  /**
   * Movimientos normales del usuario entre dos días (YYYY-MM-DD, ambos incluidos), solo con lo que usa el motor
   * de cálculo: { id, type, amount (PEN), day }. Sin ordenar ni mapear el resto de columnas (10 000 filas).
   */
  normalBetween(userId, from, to) {
    return db.prepare(`SELECT id, type, amount, substr(date, 1, 10) AS day FROM transactions
      WHERE user_id = ? AND kind = 'normal' AND date >= ? AND date < ?`).all(userId, from, dates.addDays(to, 1))
      .map((r) => ({ ...r, amount: parseFloat(r.amount || 0) }));
  }

  /** Día (YYYY-MM-DD) del primer movimiento normal del usuario, o null. */
  firstNormalDay(userId) {
    return db.prepare("SELECT MIN(substr(date, 1, 10)) AS d FROM transactions WHERE user_id = ? AND kind = 'normal'").get(userId)?.d || null;
  }

  /**
   * Obtiene las transacciones del usuario ordenadas por fecha descendente.
   */
  getAll(userId) {
    try {
      const stmt = db.prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY date DESC');
      const rows = stmt.all(userId) || [];
      return rows.map(mapRow);
    } catch (error) {
      console.error('Error en TransactionRepository.getAll:', error);
      throw new Error('Error al consultar las transacciones en la base de datos.');
    }
  }

  /**
   * Prepara los valores a guardar (crear y editar comparten esta lógica).
   *
   * - original_amount / currency: lo que el usuario ingresó (ej. 100 USD).
   * - amount: SIEMPRE en PEN, con la tasa del día del movimiento (R0). Si ese día aún
   *   no hay tasa se usa la anterior más cercana y la fila queda rate_estimated=1;
   *   sin ninguna tasa previa: 503. Un movimiento en PEN no necesita tasa.
   * - fx_rate (R3): tasa divisa del movimiento → divisa de la cuenta; account_amount = importe con signo × fx_rate.
   * `isoDate` es la fecha del movimiento (ISO); `current` es la fila guardada al editar.
   */
  _normalize(data, userId, isoDate, current = null) {
    const { description, amount, originalAmount, currency, type, category } = data;

    const valOriginalAmount = parseFloat(originalAmount !== undefined ? originalAmount : amount);
    const valCurrency = (currency || BASE_CURRENCY).toUpperCase();

    if (Number.isNaN(valOriginalAmount)) {
      throw new Error('El monto de la transacción no es válido.');
    }

    const day = dates.localDay(new Date(isoDate), userRepository.getTimezone(userId));
    const txDay = isoDate.slice(0, 10); // R2: la parte de fecha del ISO guardado es el día local

    // R3: cuenta indicada, la actual (al editar) o la Principal de la divisa (se crea si falta)
    const wanted = data.accountId ?? current?.account_id ?? null;
    let account;
    if (wanted !== null) {
      account = accountRepository.get(userId, wanted);
      if (!account) throw httpError('Cuenta no encontrada.', 404);
      if (account.archived) throw httpError('La cuenta está archivada: desarchívala para registrar movimientos.', 400);
    } else {
      account = accountRepository.principalFor(userId, valCurrency, txDay);
    }

    const found = rates.rateOn(day, valCurrency, BASE_CURRENCY, 'write');
    const inAccount = rates.rateOn(day, valCurrency, account.currency, 'write');
    if (!found || !inAccount) throw httpError('No hay tipo de cambio disponible', 503);

    // R2: antes de la apertura, la Principal retrasa su opening_date; una cuenta del usuario rechaza (400).
    if (txDay < account.opening_date) {
      if (!account.is_default) {
        throw httpError(`El movimiento (${txDay}) es anterior a la apertura de «${account.name}» (${account.opening_date}). Cambia la fecha de apertura de la cuenta a ${txDay} o antes.`, 400);
      }
      accountRepository.moveOpening(account.id, txDay);
    }

    // R7: un gasto lleva category_id (el indicado, el actual si el grupo no cambia, o «Sin categoría» del grupo).
    // Los ingresos no llevan categoría.
    let categoryId = null;
    if (type === 'expense') {
      if (data.categoryId) categoryId = data.categoryId;
      else if (current?.category_id && current.type === 'expense' && current.category === category) categoryId = current.category_id;
      else categoryId = categoryRepository.uncategorized(userId, category);
    }

    return {
      description,
      categoryId,
      amount: round2(valOriginalAmount * found.rate),
      originalAmount: valOriginalAmount,
      currency: valCurrency,
      type,
      category,
      fxRate: inAccount.rate, // R3: divisa del movimiento → divisa de la cuenta
      rateEstimated: found.estimated || inAccount.estimated ? 1 : 0,
      accountId: account.id,
      accountAmount: round2((type === 'income' ? 1 : -1) * valOriginalAmount * inAccount.rate)
    };
  }

  /**
   * Registra una nueva transacción en SQLite.
   */
  create(userId, data) {
    const date = data.date || new Date().toISOString();
    return db.transaction(() => {
      const n = this._normalize(data, userId, date);
      try {
        const info = db.prepare(`
          INSERT INTO transactions (
            description, amount, original_amount, currency, type, category, date,
            user_id, fx_rate, rate_estimated, account_id, account_amount, category_id
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          n.description, n.amount, n.originalAmount, n.currency, n.type, n.category, date,
          userId, n.fxRate, n.rateEstimated, n.accountId, n.accountAmount, n.categoryId
        );
        // R5: un movimiento con fecha ≤ reconciled_at de su cuenta quita la marca de conciliación
        const lost = accountRepository.loseReconciliation(userId, [[n.accountId, date.slice(0, 10)]]);
        return { id: info.lastInsertRowid, ...n, rateEstimated: Boolean(n.rateEstimated), date, kind: 'normal', ...(lost.length ? { reconciliationLost: lost } : {}) };
      } catch (error) {
        console.error('Error en TransactionRepository.create:', error);
        throw new Error('Error al insertar la transacción en la base de datos.');
      }
    })();
  }

  /**
   * Actualiza una transacción existente (conserva su fecha original).
   * Devuelve la transacción actualizada, o null si el id no existe o es de otro usuario.
   * Nota: el monto en PEN se recalcula con la tasa del día del movimiento.
   */
  update(userId, id, data) {
    const current = db.prepare('SELECT date, account_id, kind, type, category, category_id FROM transactions WHERE id = ? AND user_id = ?').get(id, userId);
    if (!current) return null;
    if (current.kind && current.kind !== 'normal') throw httpError('Las filas de transferencia y de ajuste no se editan: bórralas y vuelve a crearlas.', 409);
    return db.transaction(() => {
      const n = this._normalize(data, userId, data.date || current.date, current);
      try {
        const info = db.prepare(`
          UPDATE transactions
          SET description = ?, amount = ?, original_amount = ?, currency = ?, type = ?, category = ?,
              fx_rate = ?, rate_estimated = ?, account_id = ?, account_amount = ?, category_id = ?,
              date = COALESCE(?, date)
          WHERE id = ? AND user_id = ?
        `).run(
          n.description, n.amount, n.originalAmount, n.currency, n.type, n.category,
          n.fxRate, n.rateEstimated, n.accountId, n.accountAmount, n.categoryId, data.date || null, id, userId
        );
        if (info.changes === 0) return null;
        const row = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
        // R5: se comprueban la cuenta y fecha anteriores y las nuevas
        const lost = accountRepository.loseReconciliation(userId, [[current.account_id, current.date.slice(0, 10)], [n.accountId, row.date.slice(0, 10)]]);
        return row ? { ...mapRow(row), ...(lost.length ? { reconciliationLost: lost } : {}) } : null;
      } catch (error) {
        console.error('Error en TransactionRepository.update:', error);
        throw new Error('Error al actualizar la transacción en la base de datos.');
      }
    })();
  }

  /**
   * Elimina una transacción del usuario. Devuelve true si existía y se borró.
   * R4: borrar un lado de una transferencia borra el par completo.
   */
  delete(userId, id) {
    const first = db.prepare('SELECT kind, transfer_id FROM transactions WHERE id = ? AND user_id = ?').get(id, userId);
    if (first?.kind === 'transfer' && first.transfer_id) return this.deleteTransfer(userId, first.transfer_id);
    const acc = db.prepare('SELECT a.archived FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.id = ? AND t.user_id = ?').get(id, userId);
    if (acc?.archived) throw httpError('La cuenta está archivada: desarchívala para modificar sus movimientos.', 400);
    try {
      return db.transaction(() => {
        const row = db.prepare('SELECT date, account_id FROM transactions WHERE id = ? AND user_id = ?').get(id, userId);
        const info = db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?').run(id, userId);
        if (info.changes === 0) return false;
        // R10: borrar el movimiento generado deja la plantilla de nuevo pendiente ese mes
        db.prepare('DELETE FROM recurring_runs WHERE transaction_id = ?').run(id);
        // R5: borrar un movimiento con fecha ≤ reconciled_at quita la marca. Devuelve true o las cuentas que la perdieron.
        const lost = accountRepository.loseReconciliation(userId, [[row.account_id, row.date.slice(0, 10)]]);
        return lost.length ? lost : true;
      })();
    } catch (error) {
      console.error('Error en TransactionRepository.delete:', error);
      throw new Error('Error al eliminar la transacción de la base de datos.');
    }
  }

  /** R4: filas de una transferencia (origen primero), o []. */
  transferRows(userId, transferId) {
    return db.prepare("SELECT * FROM transactions WHERE user_id = ? AND transfer_id = ? AND kind = 'transfer' ORDER BY type ASC, id").all(userId, transferId);
  }

  /**
   * R4: inserta el par (origen expense, destino income) en la transacción SQL en curso.
   * `p` = { transferId, description, date (ISO), from, to (cuentas), fromAmount, toAmount }.
   * `amount` de ambas filas = valor en PEN del origen en su fecha (tasa →PEN, R0); el margen del cambio no es flujo (R9).
   */
  _insertTransferPair(userId, p) {
    const day = dates.localDay(new Date(p.date), userRepository.getTimezone(userId));
    const txDay = p.date.slice(0, 10);
    const found = rates.rateOn(day, p.from.currency, BASE_CURRENCY, 'write');
    if (!found) throw httpError('No hay tipo de cambio disponible', 503);
    for (const account of [p.from, p.to]) {
      if (txDay < account.opening_date) {
        if (!account.is_default) throw httpError(`La transferencia (${txDay}) es anterior a la apertura de «${account.name}» (${account.opening_date}). Cambia la fecha de apertura de la cuenta a ${txDay} o antes.`, 400);
        accountRepository.moveOpening(account.id, txDay);
      }
    }
    const pen = round2(p.fromAmount * found.rate);
    const estimated = found.estimated ? 1 : 0;
    const insert = db.prepare(`INSERT INTO transactions (description, amount, original_amount, currency, type, category, date,
      user_id, fx_rate, rate_estimated, account_id, account_amount, kind, transfer_id) VALUES (?, ?, ?, ?, ?, 'savings', ?, ?, ?, ?, ?, ?, 'transfer', ?)`);
    const out = insert.run(p.description, pen, p.fromAmount, p.from.currency, 'expense', p.date, userId, 1, estimated, p.from.id, -p.fromAmount, p.transferId);
    const inn = insert.run(p.description, pen, p.toAmount, p.to.currency, 'income', p.date, userId, p.toAmount / p.fromAmount, estimated, p.to.id, p.toAmount, p.transferId);
    return [Number(out.lastInsertRowid), Number(inn.lastInsertRowid)];
  }

  _transferResult(userId, transferId, lost) {
    const [from, to] = this.transferRows(userId, transferId).map(mapRow);
    return { transfer_id: transferId, from, to, ...(lost.length ? { reconciliationLost: lost } : {}) };
  }

  /** R4/R5: crea la transferencia; pierden la conciliación las cuentas con fecha ≤ reconciled_at. */
  createTransfer(userId, p) {
    return db.transaction(() => {
      const transferId = randomUUID();
      this._insertTransferPair(userId, { ...p, transferId });
      const day = p.date.slice(0, 10);
      const lost = accountRepository.loseReconciliation(userId, [[p.from.id, day], [p.to.id, day]]);
      return this._transferResult(userId, transferId, lost);
    })();
  }

  /** R4: reemplaza el par (mismo transfer_id) en una transacción SQL. null si no existe. */
  replaceTransfer(userId, transferId, p) {
    return db.transaction(() => {
      const old = this.transferRows(userId, transferId);
      if (old.length === 0) return null;
      const archived = db.prepare(`SELECT 1 FROM accounts WHERE archived = 1 AND id IN (${old.map(() => '?').join(',')})`).get(...old.map((r) => r.account_id));
      if (archived) throw httpError('La cuenta está archivada: desarchívala para modificar sus movimientos.', 400);
      db.prepare("DELETE FROM transactions WHERE user_id = ? AND transfer_id = ? AND kind = 'transfer'").run(userId, transferId);
      this._insertTransferPair(userId, { ...p, transferId });
      const touches = [...old.map((r) => [r.account_id, r.date.slice(0, 10)]), [p.from.id, p.date.slice(0, 10)], [p.to.id, p.date.slice(0, 10)]];
      return this._transferResult(userId, transferId, accountRepository.loseReconciliation(userId, touches));
    })();
  }

  /** R4: borra el par. Devuelve false si no existe, true o las cuentas que perdieron la conciliación. */
  deleteTransfer(userId, transferId) {
    const rows = this.transferRows(userId, transferId);
    if (rows.length === 0) return false;
    const archived = db.prepare(`SELECT 1 FROM accounts WHERE archived = 1 AND id IN (${rows.map(() => '?').join(',')})`).get(...rows.map((r) => r.account_id));
    if (archived) throw httpError('La cuenta está archivada: desarchívala para modificar sus movimientos.', 400);
    return db.transaction(() => {
      db.prepare("DELETE FROM transactions WHERE user_id = ? AND transfer_id = ? AND kind = 'transfer'").run(userId, transferId);
      db.prepare('DELETE FROM recurring_runs WHERE transfer_id = ?').run(transferId); // R10: la plantilla vuelve a pendiente
      const lost = accountRepository.loseReconciliation(userId, rows.map((r) => [r.account_id, r.date.slice(0, 10)]));
      return lost.length ? lost : true;
    })();
  }
}

module.exports = new TransactionRepository();
