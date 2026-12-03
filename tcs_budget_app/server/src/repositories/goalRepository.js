const db = require('../database/db');

const COLS = 'id, name, target, deadline, account_id, allocated, archived';

class GoalRepository {
  get(userId, id) {
    return db.prepare(`SELECT ${COLS} FROM goals WHERE id = ? AND user_id = ? AND archived = 0`).get(id, userId);
  }

  list(userId) {
    return db.prepare(`SELECT ${COLS} FROM goals WHERE user_id = ? AND archived = 0 ORDER BY id`).all(userId);
  }

  create(userId, { name, target, deadline, accountId }) {
    const info = db.prepare('INSERT INTO goals (user_id, name, target, deadline, account_id, allocated, archived, created_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?)')
      .run(userId, name, target, deadline, accountId, new Date().toISOString());
    return this.get(userId, Number(info.lastInsertRowid));
  }

  update(userId, id, patch) {
    const keys = Object.keys(patch);
    if (keys.length) db.prepare(`UPDATE goals SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND user_id = ?`).run(...keys.map((k) => patch[k]), id, userId);
    return this.get(userId, id);
  }

  remove(userId, id) {
    return db.prepare('DELETE FROM goals WHERE id = ? AND user_id = ?').run(id, userId).changes;
  }

  /** Σ apartado de las metas activas de una cuenta. */
  allocatedOn(accountId) {
    return db.prepare('SELECT COALESCE(SUM(allocated), 0) AS s FROM goals WHERE account_id = ? AND archived = 0').get(accountId).s;
  }

  /** Map cuenta → Σ apartado (metas activas del usuario). */
  allocatedByAccount(userId) {
    return new Map(db.prepare('SELECT account_id AS id, SUM(allocated) AS s FROM goals WHERE user_id = ? AND archived = 0 GROUP BY account_id').all(userId).map((r) => [r.id, r.s]));
  }

  countOn(accountId) {
    return db.prepare('SELECT COUNT(*) AS n FROM goals WHERE account_id = ? AND archived = 0').get(accountId).n;
  }
}

module.exports = new GoalRepository();
