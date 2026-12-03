const db = require('../database/db');

const toApi = (row) => ({
  id: row.id, type: row.type, scope: row.scope, period: row.period,
  params: JSON.parse(row.params || '{}'), created_at: row.created_at, read_at: row.read_at
});

class AlertRepository {
  /** Inserta si no existe (única por usuario, tipo, ámbito y período). Devuelve la alerta nueva o null. */
  insert(userId, { type, scope, period, params }) {
    const info = db.prepare('INSERT OR IGNORE INTO alerts (user_id, type, scope, period, params, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, type, scope, period, JSON.stringify(params || {}), new Date().toISOString());
    return info.changes ? this.get(userId, Number(info.lastInsertRowid)) : null;
  }

  /** Una alerta de ámbito (p. ej. una cuenta) sustituye a las anteriores del mismo tipo y ámbito con otro período. */
  supersede(userId, type, scope, period) {
    db.prepare('UPDATE alerts SET read_at = COALESCE(read_at, ?) WHERE user_id = ? AND type = ? AND scope = ? AND period <> ?')
      .run(new Date().toISOString(), userId, type, scope, period);
  }

  /** Conciliar una cuenta retira (marca como leída) su alerta de «sin conciliar». */
  resolveUnreconciled(userId, accountId) {
    return db.prepare("UPDATE alerts SET read_at = COALESCE(read_at, ?) WHERE user_id = ? AND type = 'unreconciled' AND scope = ?")
      .run(new Date().toISOString(), userId, `account:${accountId}`).changes;
  }

  get(userId, id) {
    const row = db.prepare('SELECT * FROM alerts WHERE id = ? AND user_id = ?').get(id, userId);
    return row ? toApi(row) : null;
  }

  list(userId, { unread = false, limit = 100 } = {}) {
    return db.prepare(`SELECT * FROM alerts WHERE user_id = ? ${unread ? 'AND read_at IS NULL' : ''} ORDER BY id DESC LIMIT ?`)
      .all(userId, limit).map(toApi);
  }

  markRead(userId, id) {
    db.prepare('UPDATE alerts SET read_at = COALESCE(read_at, ?) WHERE id = ? AND user_id = ?').run(new Date().toISOString(), id, userId);
    return this.get(userId, id);
  }

  markAllRead(userId) {
    return db.prepare('UPDATE alerts SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(new Date().toISOString(), userId).changes;
  }

  /** Días (YYYY-MM-DD) con movimientos de tasa estimada, del más reciente al más antiguo. */
  estimatedDays(userId, limit = 10) {
    return db.prepare('SELECT DISTINCT substr(date, 1, 10) AS d FROM transactions WHERE user_id = ? AND rate_estimated = 1 ORDER BY d DESC LIMIT ?')
      .all(userId, limit).map((r) => r.d);
  }

  /** Marca como leídas las alertas de tasa estimada cuyo día ya no tiene filas estimadas. */
  resolveRateAlerts(userId, stillEstimated) {
    const open = db.prepare("SELECT id, period FROM alerts WHERE user_id = ? AND type = 'estimated_rate' AND read_at IS NULL").all(userId);
    const now = new Date().toISOString();
    for (const a of open) {
      if (!stillEstimated.includes(a.period)) db.prepare('UPDATE alerts SET read_at = ? WHERE id = ?').run(now, a.id);
    }
  }
}

module.exports = new AlertRepository();
