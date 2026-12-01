const db = require('../database/db');

class UserRepository {
  findByUsername(username) {
    return db.prepare('SELECT id, username, password_hash AS passwordHash, created_at AS createdAt FROM users WHERE username = ?').get(username);
  }

  findById(id) {
    return db.prepare('SELECT id, username, created_at AS createdAt FROM users WHERE id = ?').get(id);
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
