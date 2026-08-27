const db = require('../database/db');

class TransactionRepository {
  // Obtiene todas las transacciones ordenadas por fecha
  getAll() {
    return db.prepare('SELECT * FROM transactions ORDER BY date DESC').all();
  }

  // Inserta una nueva transacción
  create(transaction) {
    const { description, amount, type, category } = transaction;
    const stmt = db.prepare(
      'INSERT INTO transactions (description, amount, type, category) VALUES (?, ?, ?, ?)'
    );
    const result = stmt.run(description, amount, type, category);
    return { id: result.lastInsertRowid, ...transaction };
  }
}

module.exports = new TransactionRepository();
