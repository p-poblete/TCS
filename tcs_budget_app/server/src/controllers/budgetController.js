const budgetService = require('../services/budgetService');

class BudgetController {
  // GET /api/budget
  getSummary(req, res) {
    try {
      const summary = budgetService.getBudgetSummary();
      return res.status(200).json(summary);
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  }

  // POST /api/transactions
  createTransaction(req, res) {
    try {
      const newTransaction = budgetService.addTransaction(req.body);
      return res.status(201).json({
        message: 'Transacción creada exitosamente',
        data: newTransaction
      });
    } catch (error) {
      // Retorna 400 Bad Request si falla alguna regla de validación del Service
      return res.status(400).json({ error: error.message });
    }
  }
}

module.exports = new BudgetController();
