const db = require('../database/db');

class UserRepository {
  findByUsername(username) {
    return db.prepare('SELECT id, username, password_hash AS passwordHash, created_at AS createdAt FROM users WHERE username = ?').get(username);
  }

  findById(id) {
    return db.prepare('SELECT id, username, created_at AS createdAt FROM users WHERE id = ?').get(id);
  }

  getTimezone(id) {
    return db.prepare('SELECT timezone FROM users WHERE id = ?').get(id)?.timezone || 'America/Lima';
  }

  getBaseCurrency(id) {
    return db.prepare('SELECT base_currency AS c FROM users WHERE id = ?').get(id)?.c || 'PEN';
  }

  getLowBalanceThreshold(id) {
    return db.prepare('SELECT low_balance_threshold AS v FROM users WHERE id = ?').get(id)?.v ?? 0;
  }

  getPreferences(id) {
    const row = db.prepare('SELECT base_currency, timezone, planned_income, planned_income_currency, low_balance_threshold, fx_usd_threshold FROM users WHERE id = ?').get(id);
    return {
      base_currency: row?.base_currency || 'PEN',
      timezone: row?.timezone || 'America/Lima',
      // S6: umbral de saldo bajo en la divisa principal; solo aparece si es > 0 (por defecto 0)
      ...(row?.low_balance_threshold > 0 ? { low_balance_threshold: row.low_balance_threshold } : {}),
      // C12.2: umbral «USD ≥ X» (PEN por USD); solo aparece si está fijado (> 0)
      ...(row?.fx_usd_threshold > 0 ? { usd_alert_threshold: row.fx_usd_threshold } : {}),
      // R7: solo si está fijado (el contrato de 3a no cambia mientras no se use)
      ...(row?.planned_income !== null && row?.planned_income !== undefined
        ? { planned_income: row.planned_income, planned_income_currency: row.planned_income_currency || row.base_currency || 'PEN' } : {})
    };
  }

  setPreferences(id, { base_currency, timezone, planned_income, planned_income_currency, low_balance_threshold, fx_usd_threshold }) {
    if (fx_usd_threshold !== undefined) db.prepare('UPDATE users SET fx_usd_threshold = ? WHERE id = ?').run(fx_usd_threshold, id);
    if (low_balance_threshold !== undefined) db.prepare('UPDATE users SET low_balance_threshold = ? WHERE id = ?').run(low_balance_threshold, id);
    if (planned_income !== undefined) {
      db.prepare('UPDATE users SET planned_income = ?, planned_income_currency = ? WHERE id = ?')
        .run(planned_income, planned_income === null ? null : planned_income_currency, id);
    }
    if (base_currency !== undefined) db.prepare('UPDATE users SET base_currency = ? WHERE id = ?').run(base_currency, id);
    if (timezone !== undefined) db.prepare('UPDATE users SET timezone = ? WHERE id = ?').run(timezone, id);
    return this.getPreferences(id);
  }

  /** Usuarios con alerta «USD ≥ X» activa: [{ id, threshold }]. */
  withFxThreshold() {
    return db.prepare('SELECT id, fx_usd_threshold AS threshold FROM users WHERE fx_usd_threshold > 0').all();
  }

  getFxThreshold(id) {
    return db.prepare('SELECT fx_usd_threshold AS v FROM users WHERE id = ?').get(id)?.v ?? 0;
  }

  firstId() {
    return db.prepare('SELECT MIN(id) AS id FROM users').get().id;
  }

  create(username, passwordHash) {
    const createdAt = new Date().toISOString();
    const { lastInsertRowid } = db
      .prepare('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)')
      .run(username, passwordHash, createdAt);
    return { id: Number(lastInsertRowid), username, createdAt };
  }
}

module.exports = new UserRepository();
