const db = require('../database/db');
const rates = require('../services/ratesService');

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
  date: row.date
});

class TransactionRepository {
  importMany(userId, transactions) {
    // Si falla una conversión o escritura, SQLite revierte todo el lote.
    return db.transaction(() => transactions.map(data => this.create(userId, data)))();
  }

  /**
   * Asigna al usuario los movimientos creados antes de existir la autenticación.
   */
  claimOrphans(userId) {
    return db.prepare('UPDATE transactions SET user_id = ? WHERE user_id IS NULL').run(userId).changes;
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
   * - amount: SIEMPRE en PEN, calculado aquí en el servidor con la tasa vigente,
   *   para que el resumen del presupuesto sume monedas homogéneas.
   */
  _normalize(data) {
    const { description, amount, originalAmount, currency, type, category } = data;

    const valOriginalAmount = parseFloat(originalAmount !== undefined ? originalAmount : amount);
    const valCurrency = (currency || BASE_CURRENCY).toUpperCase();

    if (Number.isNaN(valOriginalAmount)) {
      throw new Error('El monto de la transacción no es válido.');
    }

    // Si no hay tasa disponible, falla en vez de guardar un monto sin convertir.
    let valAmount;
    try {
      valAmount = round2(rates.convert(valOriginalAmount, valCurrency, BASE_CURRENCY));
    } catch (error) {
      console.error('Error al convertir moneda en TransactionRepository:', error);
      throw new Error(`No se pudo convertir ${valCurrency} a ${BASE_CURRENCY}: ${error.message}`);
    }

    return {
      description,
      amount: valAmount,
      originalAmount: valOriginalAmount,
      currency: valCurrency,
      type,
      category
    };
  }

  /**
   * Registra una nueva transacción en SQLite.
   */
  create(userId, data) {
    const n = this._normalize(data);

    try {
      const date = data.date || new Date().toISOString();

      const stmt = db.prepare(`
        INSERT INTO transactions (
          description, 
          amount, 
          original_amount, 
          currency, 
          type, 
          category, 
          date,
          user_id
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const info = stmt.run(
        n.description,
        n.amount,
        n.originalAmount,
        n.currency,
        n.type,
        n.category,
        date,
        userId
      );

      return { id: info.lastInsertRowid, ...n, date };
    } catch (error) {
      console.error('Error en TransactionRepository.create:', error);
      throw new Error('Error al insertar la transacción en la base de datos.');
    }
  }

  /**
   * Actualiza una transacción existente (conserva su fecha original).
   * Devuelve la transacción actualizada, o null si el id no existe o es de otro usuario.
   * Nota: el monto en PEN se recalcula con la tasa vigente al momento de editar.
   */
  update(userId, id, data) {
    const n = this._normalize(data);

    try {
      const info = db.prepare(`
        UPDATE transactions
        SET description = ?,
            amount = ?,
            original_amount = ?,
            currency = ?,
            type = ?,
            category = ?
        WHERE id = ? AND user_id = ?
      `).run(
        n.description,
        n.amount,
        n.originalAmount,
        n.currency,
        n.type,
        n.category,
        id,
        userId
      );

      if (info.changes === 0) return null;

      const row = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
      return row ? mapRow(row) : null;
    } catch (error) {
      console.error('Error en TransactionRepository.update:', error);
      throw new Error('Error al actualizar la transacción en la base de datos.');
    }
  }

  /**
   * Elimina una transacción del usuario. Devuelve true si existía y se borró.
   */
  delete(userId, id) {
    try {
      const info = db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?').run(id, userId);
      return info.changes > 0;
    } catch (error) {
      console.error('Error en TransactionRepository.delete:', error);
      throw new Error('Error al eliminar la transacción de la base de datos.');
    }
  }
}

module.exports = new TransactionRepository();