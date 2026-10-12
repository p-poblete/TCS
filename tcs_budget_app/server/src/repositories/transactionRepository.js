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
  /**
   * Obtiene todas las transacciones ordenadas por fecha descendente.
   */
  getAll() {
    try {
      const stmt = db.prepare('SELECT * FROM transactions ORDER BY date DESC');
      const rows = stmt.all() || [];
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
  create(data) {
    const n = this._normalize(data);

    try {
      const date = new Date().toISOString();

      const stmt = db.prepare(`
        INSERT INTO transactions (
          description, 
          amount, 
          original_amount, 
          currency, 
          type, 
          category, 
          date
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      const info = stmt.run(
        n.description,
        n.amount,
        n.originalAmount,
        n.currency,
        n.type,
        n.category,
        date
      );

      return { id: info.lastInsertRowid, ...n, date };
    } catch (error) {
      console.error('Error en TransactionRepository.create:', error);
      throw new Error('Error al insertar la transacción en la base de datos.');
    }
  }

  /**
   * Actualiza una transacción existente (conserva su fecha original).
   * Devuelve la transacción actualizada, o null si el id no existe.
   * Nota: el monto en PEN se recalcula con la tasa vigente al momento de editar.
   */
  update(id, data) {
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
        WHERE id = ?
      `).run(
        n.description,
        n.amount,
        n.originalAmount,
        n.currency,
        n.type,
        n.category,
        id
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
   * Elimina una transacción. Devuelve true si existía y se borró.
   */
  delete(id) {
    try {
      const info = db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
      return info.changes > 0;
    } catch (error) {
      console.error('Error en TransactionRepository.delete:', error);
      throw new Error('Error al eliminar la transacción de la base de datos.');
    }
  }
}

module.exports = new TransactionRepository();