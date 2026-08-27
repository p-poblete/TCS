const transactionRepository = require('../repositories/transactionRepository');

class BudgetService {
  /**
   * Valida y procesa una nueva transacción antes de guardarla.
   */
  addTransaction(data) {
    // 1. Validaciones básicas de negocio
    if (!data.description || typeof data.description !== 'string' || data.description.trim() === '') {
      throw new Error('La descripción es obligatoria.');
    }

    if (!data.amount || isNaN(data.amount) || data.amount <= 0) {
      throw new Error('El monto debe ser un número mayor a 0.');
    }

    if (!['income', 'expense'].includes(data.type)) {
      throw new Error('El tipo debe ser "income" (ingreso) o "expense" (gasto).');
    }

    // Si es un gasto, la categoría debe ser obligatoria y válida para la regla 50/30/20
    if (data.type === 'expense' && !['needs', 'wants', 'savings'].includes(data.category)) {
      throw new Error('La categoría del gasto debe ser: necesidades (needs), deseos (wants) o ahorro (savings).');
    }

    // Limpieza de datos antes de enviar al repositorio
    const cleanTransaction = {
      description: data.description.trim(),
      amount: parseFloat(data.amount),
      type: data.type,
      // Si es ingreso, asignamos 'savings' como default para mantener consistente la tabla
      category: data.type === 'expense' ? data.category : 'savings'
    };

    // Pasa los datos validados a la Capa 3 (Data Access)
    return transactionRepository.create(cleanTransaction);
  }

  /**
   * Procesa todas las transacciones y calcula el resumen financiero
   * aplicando la regla 50/30/20 y alertas de presupuesto.
   */
  getBudgetSummary() {
    // Obtiene los datos crudos desde la Capa 3
    const transactions = transactionRepository.getAll();

    // Sumatoria de ingresos y gastos totales
    const totalIncome = transactions
      .filter(t => t.type === 'income')
      .reduce((sum, t) => sum + t.amount, 0);

    const totalExpenses = transactions
      .filter(t => t.type === 'expense')
      .reduce((sum, t) => sum + t.amount, 0);

    // Regla de Negocio: Presupuesto ideal según la regla 50/30/20 sobre los ingresos
    const targets = {
      needs: totalIncome * 0.50,   // 50% Necesidades básicas
      wants: totalIncome * 0.30,   // 30% Deseos / Gustos
      savings: totalIncome * 0.20  // 20% Ahorro
    };

    // Regla de Negocio: Suma real gastada por cada categoría
    const spent = {
      needs: transactions
        .filter(t => t.type === 'expense' && t.category === 'needs')
        .reduce((sum, t) => sum + t.amount, 0),
      wants: transactions
        .filter(t => t.type === 'expense' && t.category === 'wants')
        .reduce((sum, t) => sum + t.amount, 0),
      savings: transactions
        .filter(t => t.type === 'expense' && t.category === 'savings')
        .reduce((sum, t) => sum + t.amount, 0)
    };

    // Regla de Negocio: Alertas activas si el usuario se sobrepasó de su límite
    const alerts = {
      needsExceeded: spent.needs > targets.needs,
      wantsExceeded: spent.wants > targets.wants,
      savingsExceeded: spent.savings > targets.savings
    };

    // Porcentajes consumidos por categoría para mostrar barra de progreso
    const usagePercentages = {
      needs: targets.needs > 0 ? Math.round((spent.needs / targets.needs) * 100) : 0,
      wants: targets.wants > 0 ? Math.round((spent.wants / targets.wants) * 100) : 0,
      savings: targets.savings > 0 ? Math.round((spent.savings / targets.savings) * 100) : 0
    };

    return {
      totalIncome,
      totalExpenses,
      balance: totalIncome - totalExpenses,
      targets,
      spent,
      usagePercentages,
      alerts,
      transactions
    };
  }
}

module.exports = new BudgetService();
