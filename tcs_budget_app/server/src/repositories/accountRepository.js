const db = require('../database/db');

const round2 = (n) => Math.round(n * 100) / 100;
const COLS = 'id, name, kind, currency, opening_balance, opening_date, reconciled_at, archived, is_default';

class AccountRepository {
  get(userId, id) {
    return db.prepare(`SELECT ${COLS} FROM accounts WHERE id = ? AND user_id = ?`).get(id, userId);
  }

  // Todas las cuentas del usuario (la Principal primero dentro de cada divisa), con su saldo actual.
  list(userId) {
    const rows = db.prepare(`SELECT ${COLS} FROM accounts WHERE user_id = ? ORDER BY archived, is_default DESC, id`).all(userId);
    return rows.map((a) => ({ ...a, balance: this.balanceOf(a) }));
  }

  // Cuentas del usuario sin calcular el saldo actual (el motor analítico reconstruye los saldos por su cuenta).
  listBare(userId) {
    return db.prepare(`SELECT ${COLS} FROM accounts WHERE user_id = ? ORDER BY archived, is_default DESC, id`).all(userId);
  }

  // R2: saldo = apertura + Σ account_amount de sus movimientos desde opening_date (divisa de la cuenta).
  balanceOf(account) {
    const { s } = db.prepare('SELECT COALESCE(SUM(account_amount), 0) AS s FROM transactions WHERE account_id = ? AND date >= ?')
      .get(account.id, account.opening_date); // date es ISO (YYYY-MM-DD…): equivale a substr(date, 1, 10) >= apertura y usa el índice
    return round2(account.opening_balance + s);
  }

  // R2: saldo a un día D (inclusive); antes de opening_date es 0. Los movimientos posteriores a D no cuentan.
  balanceAt(account, day) {
    if (day < account.opening_date) return 0;
    const { s } = db.prepare('SELECT COALESCE(SUM(account_amount), 0) AS s FROM transactions WHERE account_id = ? AND substr(date, 1, 10) BETWEEN ? AND ?')
      .get(account.id, account.opening_date, day);
    return round2(account.opening_balance + s);
  }

  /**
   * R5: concilia la cuenta a `day` contra el saldo del banco `balance`. Con diferencia ≠ 0 crea una fila
   * kind=adjustment (income si > 0, expense si < 0) fechada `iso`; con 0 solo fija reconciled_at.
   * `toPen` = tasa divisa de la cuenta → PEN de ese día ({ rate, estimated }). Todo en una transacción SQL.
   */
  reconcile(userId, accountId, { day, iso, balance, toPen }) {
    return db.transaction(() => {
      const account = this.get(userId, accountId);
      const diff = round2(balance - this.balanceAt(account, day));
      let adjustment = null;
      if (diff !== 0) {
        const abs = Math.abs(diff);
        const type = diff > 0 ? 'income' : 'expense';
        const row = {
          description: 'Ajuste de conciliación', amount: round2(abs * toPen.rate), originalAmount: abs, currency: account.currency,
          type, category: 'savings', date: iso, fxRate: 1, rateEstimated: toPen.estimated ? 1 : 0, accountId: account.id, accountAmount: diff
        };
        const info = db.prepare(`INSERT INTO transactions (description, amount, original_amount, currency, type, category, date,
          user_id, fx_rate, rate_estimated, account_id, account_amount, kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'adjustment')`)
          .run(row.description, row.amount, abs, row.currency, type, 'savings', iso, userId, 1, row.rateEstimated, account.id, diff);
        adjustment = { id: Number(info.lastInsertRowid), ...row, rateEstimated: Boolean(row.rateEstimated), kind: 'adjustment' };
      }
      db.prepare('UPDATE accounts SET reconciled_at = ? WHERE id = ?').run(day, account.id);
      return { adjustment, difference: diff };
    })();
  }

  /**
   * R5: pérdida de la conciliación. `touches` = pares [accountId, día] (cuenta y fecha anteriores y nuevas de una
   * escritura). Si el día es ≤ reconciled_at de esa cuenta, la marca se quita. Devuelve las cuentas afectadas.
   */
  loseReconciliation(userId, touches) {
    const lost = [];
    for (const [accountId, day] of touches) {
      if (!accountId || !day || lost.some((a) => a.id === accountId)) continue;
      const a = this.get(userId, accountId);
      if (a?.reconciled_at && day <= a.reconciled_at) lost.push({ id: a.id, name: a.name, reconciled_at: a.reconciled_at });
    }
    for (const a of lost) db.prepare('UPDATE accounts SET reconciled_at = NULL WHERE id = ?').run(a.id);
    return lost;
  }

  // Día (YYYY-MM-DD) del movimiento más antiguo de la cuenta, o null.
  oldestDay(accountId) {
    return db.prepare('SELECT MIN(substr(date, 1, 10)) AS d FROM transactions WHERE account_id = ?').get(accountId)?.d || null;
  }

  nameTaken(userId, name, exceptId = 0) {
    return Boolean(db.prepare('SELECT 1 FROM accounts WHERE user_id = ? AND name = ? COLLATE NOCASE AND id <> ?').get(userId, name, exceptId));
  }

  // Nombre libre para la Principal: «Principal USD», o con sufijo si el usuario ya usa ese nombre.
  _principalName(userId, currency) {
    let name = `Principal ${currency}`;
    for (let n = 2; this.nameTaken(userId, name); n++) name = `Principal ${currency} (${n})`;
    return name;
  }

  /**
   * R3: Principal de una divisa (por is_default, nunca por nombre). Si no existe se crea
   * (kind=bank, opening_date = `day`); si está archivada se desarchiva.
   */
  principalFor(userId, currency, day) {
    const cur = currency.toUpperCase();
    let acc = db.prepare(`SELECT ${COLS} FROM accounts WHERE user_id = ? AND currency = ? AND is_default = 1`).get(userId, cur);
    if (!acc) {
      const info = db.prepare(`INSERT INTO accounts (user_id, name, kind, currency, opening_balance, opening_date, is_default)
        VALUES (?, ?, 'bank', ?, 0, ?, 1)`).run(userId, this._principalName(userId, cur), cur, day);
      return this.get(userId, Number(info.lastInsertRowid));
    }
    if (acc.archived) {
      db.prepare('UPDATE accounts SET archived = 0 WHERE id = ?').run(acc.id);
      acc = { ...acc, archived: 0 };
    }
    return acc;
  }

  create(userId, { name, kind, currency, openingBalance, openingDate }) {
    const info = db.prepare(`INSERT INTO accounts (user_id, name, kind, currency, opening_balance, opening_date, is_default)
      VALUES (?, ?, ?, ?, ?, ?, 0)`).run(userId, name, kind, currency, openingBalance, openingDate);
    return this.get(userId, Number(info.lastInsertRowid));
  }

  // `patch`: name?, kind?, opening_balance?, opening_date?, reconciled_at?, archived?
  update(userId, id, patch) {
    const keys = Object.keys(patch);
    if (keys.length) {
      db.prepare(`UPDATE accounts SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND user_id = ?`)
        .run(...keys.map((k) => patch[k]), id, userId);
    }
    return this.get(userId, id);
  }

  // R2: la Principal retrasa su apertura hasta el movimiento atrasado.
  moveOpening(id, day) {
    db.prepare('UPDATE accounts SET opening_date = ? WHERE id = ?').run(day, id);
  }
}

module.exports = new AccountRepository();
