const transactionRepository = require('../repositories/transactionRepository');
const rates = require('./ratesService');

const httpError = (message, status) => {
  const err = new Error(message);
  err.status = status;
  return err;
};

class BudgetService {
  /**
   * Valida los datos de una transacción y devuelve el objeto limpio
   * (lo comparten crear y editar).
   */
  _clean(data) {
    if (!data.description || typeof data.description !== 'string' || data.description.trim() === '') {
      throw httpError('La descripción es obligatoria.', 400);
    }

    if (!data.amount || isNaN(data.amount) || Number(data.amount) <= 0) {
      throw httpError('El monto debe ser un número mayor a 0.', 400);
    }

    if (!['income', 'expense'].includes(data.type)) {
      throw httpError('El tipo debe ser "income" (ingreso) o "expense" (gasto).', 400);
    }

    if (data.type === 'expense' && !['needs', 'wants', 'savings'].includes(data.category)) {
      throw httpError('La categoría del gasto debe ser: necesidades (needs), deseos (wants) o ahorro (savings).', 400);
    }

    const currency = (data.currency || 'USD').toUpperCase();
    if (!rates.SYMBOLS.includes(currency)) {
      throw httpError(`Moneda no soportada: ${currency}. Usa una de: ${rates.SYMBOLS.join(', ')}.`, 400);
    }

    const parsedAmount = parseFloat(data.amount);

    return {
      description: data.description.trim(),
      amount: parsedAmount,
      originalAmount: parsedAmount,
      currency,
      type: data.type,
      category: data.type === 'expense' ? data.category : 'savings'
    };
  }

  importTransactions(userId, rows) {
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > 10000) {
      throw httpError('Selecciona entre 1 y 10 000 movimientos por importación.', 400);
    }
    const cleaned = rows.map((row, index) => {
      try {
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('Movimiento inválido.');
        const original = row.originalAmount !== undefined && row.originalAmount !== '';
        const amount = original ? row.originalAmount : row.amount;
        const currency = original ? (row.originalCurrency || row.currency) : row.currency;
        if (typeof currency !== 'string' || !currency.trim()) throw Error('La moneda es obligatoria.');
        if (!['string', 'number'].includes(typeof amount) || !Number.isFinite(Number(amount)) || Number(amount) <= 0) throw Error('El monto debe ser finito y mayor a cero.');
        const value = this._clean({ ...row, amount: Number(amount), currency: currency.trim() });
        if (row.date) {
          if (typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(row.date) || !Number.isFinite(Date.parse(row.date))) throw Error('La fecha debe estar en formato ISO 8601.');
          value.date = new Date(row.date).toISOString();
        }
        return value;
      } catch (error) { throw httpError(`Movimiento ${index + 1}: ${error.message}`, 400); }
    });
    return transactionRepository.importMany(userId, cleaned);
  }

  _parseId(id) {
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      throw httpError('El id de la transacción no es válido.', 400);
    }
    return numericId;
  }

  /**
   * Valida y procesa una nueva transacción registrando su divisa nativa.
   * (El repositorio calcula el monto en PEN con la tasa vigente.)
   */
  addTransaction(userId, data) {
    return transactionRepository.create(userId, this._clean(data));
  }

  /**
   * Actualiza una transacción existente.
   */
  updateTransaction(userId, id, data) {
    const numericId = this._parseId(id);
    const updated = transactionRepository.update(userId, numericId, this._clean(data));
    if (!updated) throw httpError('Transacción no encontrada.', 404);
    return updated;
  }

  /**
   * Elimina una transacción existente.
   */
  deleteTransaction(userId, id) {
    const numericId = this._parseId(id);
    const deleted = transactionRepository.delete(userId, numericId);
    if (!deleted) throw httpError('Transacción no encontrada.', 404);
    return { id: numericId };
  }

  /**
   * Procesa todas las transacciones convirtiendo los montos dinámicamente
   * a la divisa solicitada por el Ticker / Tablero global (targetCurrency),
   * usando las tasas reales de ratesService (sin tablas fijas).
   */
  getBudgetSummary(userId, targetCurrency = 'USD') {
    const rawTransactions = transactionRepository.getAll(userId) || [];
    const activeCurrency = (targetCurrency || 'USD').toUpperCase();

    if (!rates.SYMBOLS.includes(activeCurrency)) {
      throw new Error(`Moneda no soportada: ${activeCurrency}.`);
    }

    // 1. Mapeo seguro con protección contra campos nulos
    const transactions = rawTransactions.map((t) => {
      const originalCurrency = (t.currency || 'USD').toUpperCase();
      // Soporta tanto snake_case de SQLite (original_amount) como camelCase
      const originalAmount = parseFloat(t.original_amount ?? t.originalAmount ?? t.amount ?? 0);

      // Si no hay tasa disponible lanza error: no se muestra un resumen con
      // montos sin convertir como si fueran correctos.
      const convertedAmount = rates.convert(originalAmount, originalCurrency, activeCurrency);

      return {
        id: t.id,
        description: t.description || '',
        type: t.type,
        category: t.category,
        date: t.date,
        originalAmount,
        originalCurrency,
        amount: parseFloat(convertedAmount.toFixed(2))
      };
    });

    // 2. Sumatoria de ingresos y gastos
    const totalIncome = transactions
      .filter((t) => t.type === 'income')
      .reduce((sum, t) => sum + t.amount, 0);

    const totalExpenses = transactions
      .filter((t) => t.type === 'expense')
      .reduce((sum, t) => sum + t.amount, 0);

    // 3. Objetivos ideales de la regla 50/30/20 calculados en la divisa activa
    const targets = {
      needs: totalIncome * 0.50,
      wants: totalIncome * 0.30,
      savings: totalIncome * 0.20
    };

    // 4. Suma real gastada por categoría en la divisa activa
    const spent = {
      needs: transactions
        .filter((t) => t.type === 'expense' && t.category === 'needs')
        .reduce((sum, t) => sum + t.amount, 0),
      wants: transactions
        .filter((t) => t.type === 'expense' && t.category === 'wants')
        .reduce((sum, t) => sum + t.amount, 0),
      savings: transactions
        .filter((t) => t.type === 'expense' && t.category === 'savings')
        .reduce((sum, t) => sum + t.amount, 0)
    };

    // 5. Alertas de presupuesto
    const alerts = {
      needsExceeded: spent.needs > targets.needs,
      wantsExceeded: spent.wants > targets.wants,
      savingsExceeded: spent.savings > targets.savings
    };

    // 6. Porcentajes de consumo
    const usagePercentages = {
      needs: targets.needs > 0 ? Math.round((spent.needs / targets.needs) * 100) : 0,
      wants: targets.wants > 0 ? Math.round((spent.wants / targets.wants) * 100) : 0,
      savings: targets.savings > 0 ? Math.round((spent.savings / targets.savings) * 100) : 0
    };

    return {
      currency: activeCurrency,
      totalIncome: parseFloat(totalIncome.toFixed(2)),
      totalExpenses: parseFloat(totalExpenses.toFixed(2)),
      balance: parseFloat((totalIncome - totalExpenses).toFixed(2)),
      targets: {
        needs: parseFloat(targets.needs.toFixed(2)),
        wants: parseFloat(targets.wants.toFixed(2)),
        savings: parseFloat(targets.savings.toFixed(2))
      },
      spent: {
        needs: parseFloat(spent.needs.toFixed(2)),
        wants: parseFloat(spent.wants.toFixed(2)),
        savings: parseFloat(spent.savings.toFixed(2))
      },
      usagePercentages,
      alerts,
      transactions
    };
  }
}

module.exports = new BudgetService();