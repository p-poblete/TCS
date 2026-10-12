const budgetService = require('../services/budgetService');

class BudgetController {
  // GET /api/budget
  getSummary(req, res) {
    try {
      const targetCurrency = req.query.currency || 'USD';
      const summary = budgetService.getBudgetSummary(targetCurrency);
      return res.status(200).json(summary);
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  }

  // POST /api/transactions
  createTransaction(req, res) {
    try {
      const newTransaction = budgetService.addTransaction(req.body);
      
      // Obtener el resumen actualizado para verificar el estado de los límites
      const summary = budgetService.getBudgetSummary();

      // Emitir notificación vía WebSocket si Socket.io está inicializado
      const io = req.app.get('io');
      if (io) {
        const { description, amount, type, category } = req.body;

        // 1. Alerta general de la transacción registrada
        io.emit('budget_alert', {
          id: Date.now(),
          type: type === 'expense' ? 'warning' : 'success',
          title: type === 'expense' ? '⚠️ Nuevo Gasto' : '💰 Nuevo Ingreso',
          message: `Se registró "${description}" por el monto de S/ ${amount}.`,
          timestamp: new Date().toLocaleTimeString()
        });

        // 2. Alerta específica de presupuesto si se excedió un límite de la regla 50/30/20
        if (type === 'expense' && summary.alerts) {
          if (category === 'needs' && summary.alerts.needsExceeded) {
            io.emit('budget_alert', {
              id: Date.now() + 1,
              type: 'danger',
              title: '🚨 Límite Excedido: Necesidades',
              message: `Has superado el límite asignado para Gastos Básicos (${summary.usagePercentages.needs}% utilizado).`,
              timestamp: new Date().toLocaleTimeString()
            });
          } else if (category === 'wants' && summary.alerts.wantsExceeded) {
            io.emit('budget_alert', {
              id: Date.now() + 1,
              type: 'danger',
              title: '🚨 Límite Excedido: Deseos/Personal',
              message: `Has superado el límite asignado para Gastos Personales (${summary.usagePercentages.wants}% utilizado).`,
              timestamp: new Date().toLocaleTimeString()
            });
          }
        }
      }

      return res.status(201).json({
        message: 'Transacción creada exitosamente',
        data: newTransaction
      });
    } catch (error) {
      // Retorna 400 Bad Request si falla alguna regla de validación del Service
      return res.status(400).json({ error: error.message });
    }
  }

  /**
   * PUT /api/transactions/:id
   */
  updateTransaction(req, res) {
    try {
      const updated = budgetService.updateTransaction(req.params.id, req.body);
      res.status(200).json(updated);
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  }

  /**
   * DELETE /api/transactions/:id
   */
  deleteTransaction(req, res) {
    try {
      const result = budgetService.deleteTransaction(req.params.id);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  }
}

module.exports = new BudgetController();