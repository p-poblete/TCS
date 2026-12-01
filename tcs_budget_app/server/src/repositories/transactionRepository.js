const db = require('../database/db');
const rates = require('../services/ratesService');
const userRepository = require('./userRepository');
const dates = require('../utils/dates');
const accountRepository = require('./accountRepository');
const { assignAccounts } = require('../database/migrations');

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
  kind: row.kind || 'normal'
});

const httpError = (message, status) => Object.assign(new Error(message), { status });

class TransactionRepository {
  importMany(userId, transactions) {
    // Si falla una conversión o escritura, SQLite revierte todo el lote.
    return db.transaction(() => transactions.map((data, index) => {
      try { return this.create(userId, data); } catch (error) {
        // R2/R3: el lote se rechaza indicando la fila
        error.message = `Movimiento ${index + 1}: ${error.message}`;
        throw error;
      }
    }))();
  }

  /**
   * Asigna al usuario los movimientos creados antes de existir la autenticación.
   */
  claimOrphans(userId) {
    const changes = db.prepare('UPDATE transactions SET user_id = ? WHERE user_id IS NULL').run(userId).changes;
    if (changes) assignAccounts(db, userId); // R3: los movimientos reclamados también reciben cuenta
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

    return {
      description,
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
            user_id, fx_rate, rate_estimated, account_id, account_amount
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          n.description, n.amount, n.originalAmount, n.currency, n.type, n.category, date,
          userId, n.fxRate, n.rateEstimated, n.accountId, n.accountAmount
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
    const current = db.prepare('SELECT date, account_id, kind FROM transactions WHERE id = ? AND user_id = ?').get(id, userId);
    if (!current) return null;
    if (current.kind && current.kind !== 'normal') throw httpError('Las filas de transferencia y de ajuste no se editan: bórralas y vuelve a crearlas.', 409);
    return db.transaction(() => {
      const n = this._normalize(data, userId, data.date || current.date, current);
      try {
        const info = db.prepare(`
          UPDATE transactions
          SET description = ?, amount = ?, original_amount = ?, currency = ?, type = ?, category = ?,
              fx_rate = ?, rate_estimated = ?, account_id = ?, account_amount = ?,
              date = COALESCE(?, date)
          WHERE id = ? AND user_id = ?
        `).run(
          n.description, n.amount, n.originalAmount, n.currency, n.type, n.category,
          n.fxRate, n.rateEstimated, n.accountId, n.accountAmount, data.date || null, id, userId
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
   */
  delete(userId, id) {
    const acc = db.prepare('SELECT a.archived FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.id = ? AND t.user_id = ?').get(id, userId);
    if (acc?.archived) throw httpError('La cuenta está archivada: desarchívala para modificar sus movimientos.', 400);
    try {
      return db.transaction(() => {
        const row = db.prepare('SELECT date, account_id FROM transactions WHERE id = ? AND user_id = ?').get(id, userId);
        const info = db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?').run(id, userId);
        if (info.changes === 0) return false;
        // R5: borrar un movimiento con fecha ≤ reconciled_at quita la marca. Devuelve true o las cuentas que la perdieron.
        const lost = accountRepository.loseReconciliation(userId, [[row.account_id, row.date.slice(0, 10)]]);
        return lost.length ? lost : true;
      })();
    } catch (error) {
      console.error('Error en TransactionRepository.delete:', error);
      throw new Error('Error al eliminar la transacción de la base de datos.');
    }
  }
}

module.exports = new TransactionRepository();