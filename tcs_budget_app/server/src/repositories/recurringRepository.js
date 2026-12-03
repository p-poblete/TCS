// Plantillas recurrentes y sus ejecuciones por mes (R10). Una ejecución es única por (plantilla, mes).
const db = require('../database/db');

const COLS = 'id, description, type, amount, currency, account_id, to_account_id, category_id, day_of_month, created_at';

class RecurringRepository {
  list(userId) {
    return db.prepare(`SELECT ${COLS} FROM recurring_templates WHERE user_id = ? ORDER BY day_of_month, id`).all(userId);
  }

  get(userId, id) {
    return db.prepare(`SELECT ${COLS} FROM recurring_templates WHERE id = ? AND user_id = ?`).get(id, userId);
  }

  create(userId, t) {
    const info = db.prepare(`INSERT INTO recurring_templates (user_id, description, type, amount, currency, account_id, to_account_id, category_id, day_of_month, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(userId, t.description, t.type, t.amount, t.currency, t.account_id, t.to_account_id ?? null, t.category_id ?? null, t.day_of_month, new Date().toISOString());
    return this.get(userId, Number(info.lastInsertRowid));
  }

  update(userId, id, t) {
    db.prepare(`UPDATE recurring_templates SET description = ?, type = ?, amount = ?, currency = ?, account_id = ?, to_account_id = ?, category_id = ?, day_of_month = ?
      WHERE id = ? AND user_id = ?`)
      .run(t.description, t.type, t.amount, t.currency, t.account_id, t.to_account_id ?? null, t.category_id ?? null, t.day_of_month, id, userId);
    return this.get(userId, id);
  }

  /** Borra la plantilla y sus ejecuciones; los movimientos ya generados se conservan. */
  remove(userId, id) {
    return db.transaction(() => {
      if (!this.get(userId, id)) return false;
      db.prepare('DELETE FROM recurring_runs WHERE template_id = ?').run(id);
      db.prepare('DELETE FROM recurring_templates WHERE id = ? AND user_id = ?').run(id, userId);
      return true;
    })();
  }

  /** Ejecuciones del usuario: [{ template_id, period, status, transaction_id, transfer_id }]. */
  runs(userId, { fromPeriod, toPeriod } = {}) {
    return db.prepare(`SELECT r.template_id, r.period, r.status, r.transaction_id, r.transfer_id
      FROM recurring_runs r JOIN recurring_templates t ON t.id = r.template_id
      WHERE t.user_id = ? AND r.period >= ? AND r.period <= ?`).all(userId, fromPeriod || '0000-00', toPeriod || '9999-99');
  }

  run(templateId, period) {
    return db.prepare('SELECT template_id, period, status, transaction_id, transfer_id FROM recurring_runs WHERE template_id = ? AND period = ?').get(templateId, period);
  }

  insertRun(templateId, period, status, transactionId = null, transferId = null) {
    db.prepare('INSERT INTO recurring_runs (template_id, period, status, transaction_id, transfer_id) VALUES (?, ?, ?, ?, ?)')
      .run(templateId, period, status, transactionId, transferId);
  }

  /** Ids de los movimientos generados por recurrentes confirmados (para M10 y M12). */
  confirmedTransactionIds(userId) {
    return new Set(db.prepare(`SELECT r.transaction_id AS id FROM recurring_runs r JOIN recurring_templates t ON t.id = r.template_id
      WHERE t.user_id = ? AND r.status = 'confirmed' AND r.transaction_id IS NOT NULL`).all(userId).map((r) => r.id));
  }
}

module.exports = new RecurringRepository();
