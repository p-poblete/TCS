const budgetService = require('../services/budgetService');
const dates = require('../utils/dates');
const rates = require('../services/ratesService');
const preferencesService = require('../services/preferencesService');
const { userRoom } = require('../services/authService');

class BudgetController {
  async importTransactions(req, res) {
    try {
      await budgetService.prepareRates(req.user.id, req.body?.transactions);
      const imported = budgetService.importTransactions(req.user.id, req.body.transactions);
      req.app.get('io')?.to(userRoom(req.user.id)).emit('budget_imported', { count: imported.length });
      return res.status(201).json({ imported: imported.length });
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message });
    }
  }

  // GET /api/budget
  async getSummary(req, res) {
    try {
      const targetCurrency = req.query.currency; // sin ella, la divisa principal del usuario (R1)
      const { from, to } = req.query;
      const period = {};
      if (from !== undefined || to !== undefined) {
        if (!dates.isValidDay(from) || !dates.isValidDay(to) || from > to) {
          return res.status(400).json({ error: 'Los parámetros from y to deben ser días YYYY-MM-DD con from <= to.' });
        }
        Object.assign(period, { from, to });
      }
      await preferencesService.prepareRead(req.user.id, targetCurrency);
      const summary = budgetService.getBudgetSummary(req.user.id, targetCurrency, period);
      return res.status(200).json(summary);
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  }

  // POST /api/transactions
  async createTransaction(req, res) {
    try {
      await budgetService.prepareRates(req.user.id, req.body);
      const newTransaction = budgetService.addTransaction(req.user.id, req.body);
      
      // Resumen actualizado para verificar los límites. Se calcula en PEN (moneda
      // base, no requiere tasas): los porcentajes no dependen de la divisa.
      const summary = budgetService.getBudgetSummary(req.user.id, 'PEN');

      // Emitir notificación vía WebSocket si Socket.io está inicializado
      // Solo a los sockets del usuario autenticado (sala user:<id>)
      const io = req.app.get('io')?.to(userRoom(req.user.id));
      if (io) {
        const { description, type, category } = req.body;
        // Datos estructurados para que el cliente componga el texto con su i18n.
        // title/message (en español) se conservan por compatibilidad.
        const amount = newTransaction.originalAmount;
        const currency = newTransaction.currency;

        // 1. Alerta general de la transacción registrada
        io.emit('budget_alert', {
          id: Date.now(),
          type: type === 'expense' ? 'warning' : 'success',
          title: type === 'expense' ? '⚠️ Nuevo Gasto' : '💰 Nuevo Ingreso',
          message: `Se registró "${description}" por el monto de ${amount} ${currency}.`,
          data: { kind: 'transaction', type, description, amount, currency },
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
              data: { kind: 'limit', category: 'needs', percent: summary.usagePercentages.needs },
              timestamp: new Date().toLocaleTimeString()
            });
          } else if (category === 'wants' && summary.alerts.wantsExceeded) {
            io.emit('budget_alert', {
              id: Date.now() + 1,
              type: 'danger',
              title: '🚨 Límite Excedido: Deseos/Personal',
              message: `Has superado el límite asignado para Gastos Personales (${summary.usagePercentages.wants}% utilizado).`,
              data: { kind: 'limit', category: 'wants', percent: summary.usagePercentages.wants },
              timestamp: new Date().toLocaleTimeString()
            });
          }
        }
      }

      rates.retryEstimated(req.user.id).catch(() => {}); // R0: reintento de fechas estimadas

      return res.status(201).json({
        message: 'Transacción creada exitosamente',
        data: newTransaction
      });
    } catch (error) {
      // Retorna 400 Bad Request si falla alguna regla de validación del Service
      return res.status(error.status || 400).json({ error: error.message });
    }
  }

  /**
   * PUT /api/transactions/:id
   */
  async updateTransaction(req, res) {
    try {
      await budgetService.prepareRates(req.user.id, req.body, Number(req.params.id));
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