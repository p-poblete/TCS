const budgetService = require('../services/budgetService');
const { userRoom } = require('../services/authService');

class BudgetController {
  importTransactions(req, res) {
    try {
      const imported = budgetService.importTransactions(req.user.id, req.body.transactions);
      req.app.get('io')?.to(userRoom(req.user.id)).emit('budget_imported', { count: imported.length });
      return res.status(201).json({ imported: imported.length });
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message });
    }
  }

  // GET /api/budget
  getSummary(req, res) {
    try {
      const targetCurrency = req.query.currency || 'USD';
      const summary = budgetService.getBudgetSummary(req.user.id, targetCurrency);
      return res.status(200).json(summary);
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  }

  // POST /api/transactions
  createTransaction(req, res) {
    try {
      const newTransaction = budgetService.addTransaction(req.user.id, req.body);
      
      // Resumen actualizado para verificar los límites. Se calcula en PEN (moneda
      // base, no requiere tasas): los porcentajes no dependen de la divisa.
      const summary = budgetService.getBudgetSummary(req.user.id, 'PEN');

      // Emitir notificación vía WebSocket si Socket.io está inicializado
      // Solo a los sockets del usuario autenticado (sala user:<id>)
      const io = req.app.get('io')?.to(userRoom(req.user.id));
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
      const updated = budgetService.updateTransaction(req.user.id, req.params.id, req.body);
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
      const result = budgetService.deleteTransaction(req.user.id, req.params.id);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  }
}

module.exports = new BudgetController();