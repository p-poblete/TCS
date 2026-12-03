const db = require('../database/db');
const { seedCategories, uncategorizedOf, GROUPS } = require('../database/migrations');

const COLS = 'id, name, grp, monthly_limit, currency, archived, is_default';
const round2 = (n) => Math.round(n * 100) / 100;

const toApi = (c) => ({
  id: c.id,
  name: c.name,
  group: c.grp,
  monthly_limit: c.monthly_limit ?? null,
  currency: c.currency,
  archived: Boolean(c.archived),
  is_default: Boolean(c.is_default)
});

class CategoryRepository {
  // Semilla (R7) la primera vez que el usuario consulta sus categorías.
  ensureSeeded(userId) {
    seedCategories(db, userId);
  }

  list(userId) {
    this.ensureSeeded(userId);
    return db.prepare(`SELECT ${COLS} FROM categories WHERE user_id = ? ORDER BY CASE grp WHEN 'needs' THEN 0 WHEN 'wants' THEN 1 ELSE 2 END, is_default, id`)
      .all(userId).map(toApi);
  }

  get(userId, id) {
    const row = db.prepare(`SELECT ${COLS} FROM categories WHERE id = ? AND user_id = ?`).get(id, userId);
    return row ? toApi(row) : null;
  }

  nameTaken(userId, name, exceptId = 0) {
    return Boolean(db.prepare('SELECT 1 FROM categories WHERE user_id = ? AND is_default = 0 AND name = ? COLLATE NOCASE AND id <> ?').get(userId, name, exceptId));
  }

  /** «Sin categoría» del grupo; se crea si no existe. */
  uncategorized(userId, group) {
    return uncategorizedOf(db, userId, group);
  }

  create(userId, { name, group, monthlyLimit, currency }) {
    this.ensureSeeded(userId);
    const id = Number(db.prepare('INSERT INTO categories (user_id, name, grp, monthly_limit, currency) VALUES (?, ?, ?, ?, ?)')
      .run(userId, name, group, monthlyLimit ?? null, currency).lastInsertRowid);
    return this.get(userId, id);
  }

  update(userId, id, patch) {
    const sets = [];
    const args = [];
    const map = { name: 'name', monthlyLimit: 'monthly_limit', currency: 'currency', archived: 'archived' };
    for (const [key, col] of Object.entries(map)) {
      if (patch[key] !== undefined) { sets.push(`${col} = ?`); args.push(key === 'archived' ? (patch[key] ? 1 : 0) : patch[key]); }
    }
    if (sets.length) db.prepare(`UPDATE categories SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(...args, id, userId);
    return this.get(userId, id);
  }

  /** R1: reexpresa todos los límites (con tasa) y el ingreso planificado en una transacción SQL. */
  reexpress(userId, toCurrency, convert, plannedIncome) {
    return db.transaction(() => {
      const rows = db.prepare('SELECT id, monthly_limit, currency FROM categories WHERE user_id = ? AND monthly_limit IS NOT NULL').all(userId);
      const upd = db.prepare('UPDATE categories SET monthly_limit = ?, currency = ? WHERE id = ?');
      for (const r of rows) {
        // Se actualiza también el resto de categorías para que su divisa sea coherente con la nueva.
        upd.run(round2(convert(r.monthly_limit, r.currency)), toCurrency, r.id);
      }
      db.prepare('UPDATE categories SET currency = ? WHERE user_id = ? AND monthly_limit IS NULL').run(toCurrency, userId);
      if (plannedIncome) {
        db.prepare('UPDATE users SET planned_income = ?, planned_income_currency = ? WHERE id = ?')
          .run(round2(convert(plannedIncome.amount, plannedIncome.currency)), toCurrency, userId);
      }
    })();
  }

  /** Gastos normales del usuario con su categoría (para el cálculo de consumo). */
  expenseRows(userId) {
    return db.prepare(`SELECT id, amount, original_amount AS originalAmount, currency, category, category_id AS categoryId, substr(date, 1, 10) AS day
      FROM transactions WHERE user_id = ? AND kind = 'normal' AND type = 'expense'`).all(userId);
  }

  incomeRows(userId) {
    return db.prepare(`SELECT amount, substr(date, 1, 10) AS day FROM transactions WHERE user_id = ? AND kind = 'normal' AND type = 'income'`).all(userId);
  }

  /** Transferencias (par origen/destino) con el tipo de cuenta de cada lado. */
  transferPairs(userId) {
    return db.prepare(`SELECT t.transfer_id AS transferId, MAX(t.amount) AS amount, substr(MIN(t.date), 1, 10) AS day,
        MAX(CASE WHEN t.type = 'expense' THEN a.kind END) AS fromKind, MAX(CASE WHEN t.type = 'income' THEN a.kind END) AS toKind
      FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = ? AND t.kind = 'transfer' AND t.transfer_id IS NOT NULL GROUP BY t.transfer_id`).all(userId);
  }

  firstDay(userId) {
    return db.prepare("SELECT MIN(substr(date, 1, 10)) AS d FROM transactions WHERE user_id = ? AND kind = 'normal'").get(userId)?.d || null;
  }

  getPlannedIncome(userId) {
    const row = db.prepare('SELECT planned_income AS amount, planned_income_currency AS currency FROM users WHERE id = ?').get(userId);
    return row && row.amount !== null && row.amount !== undefined ? { amount: row.amount, currency: row.currency || 'PEN' } : null;
  }
}

module.exports = new CategoryRepository();
module.exports.GROUPS = GROUPS;
