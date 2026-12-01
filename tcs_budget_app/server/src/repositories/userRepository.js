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

  getPreferences(id) {
    const row = db.prepare('SELECT base_currency, timezone FROM users WHERE id = ?').get(id);
    return { base_currency: row?.base_currency || 'PEN', timezone: row?.timezone || 'America/Lima' };
  }

  setPreferences(id, { base_currency, timezone }) {
    if (base_currency !== undefined) db.prepare('UPDATE users SET base_currency = ? WHERE id = ?').run(base_currency, id);
    if (timezone !== undefined) db.prepare('UPDATE users SET timezone = ? WHERE id = ?').run(timezone, id);
    return this.getPreferences(id);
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
