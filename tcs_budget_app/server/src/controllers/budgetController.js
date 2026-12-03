const budgetService = require('../services/budgetService');
const dates = require('../utils/dates');
const rates = require('../services/ratesService');
const preferencesService = require('../services/preferencesService');
const { userRoom } = require('../services/authService');
const alertService = require('../services/alertService');
const { sendError } = require('../utils/httpErrors');

class BudgetController {
  async importTransactions(req, res) {
    try {
      const def = req.body?.default_account_id;
      await budgetService.prepareRates(req.user.id, Array.isArray(req.body?.transactions) && def
        ? req.body.transactions.map((r) => (r && typeof r === 'object' && !r.account && !r.account_id ? { ...r, account_id: def } : r))
        : req.body?.transactions);
      const imported = budgetService.importTransactions(req.user.id, req.body.transactions, { defaultAccountId: req.body.default_account_id });
      req.app.get('io')?.to(userRoom(req.user.id)).emit('budget_imported', { count: imported.length });
      alertService.evaluateInBackground(req.user.id, { io: req.app.get('io'), months: [...new Set(imported.map((t) => alertService.monthOfDate(t.date)).filter(Boolean))] });
      return res.status(201).json({ imported: imported.length });
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message, ...(error.field ? { field: error.field } : {}), ...(error.row ? { row: error.row } : {}) });
    }
  }

  // POST /api/transactions/import/preview (R11): valida y marca duplicados, sin escribir
  previewImport(req, res) {
    try {
      return res.json(budgetService.previewImport(req.user.id, req.body?.transactions, { defaultAccountId: req.body?.default_account_id }));
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message, ...(error.field ? { field: error.field } : {}), ...(error.row ? { row: error.row } : {}) });
    }
  }

  // GET /api/budget
  async getSummary(req, res) {
    try {
      const targetCurrency = req.query.currency; // sin ella, la divisa principal del usuario (R1)
      const { from, to } = req.query;
      const period = {};
      // R7: filtro opcional por categoría (enlace desde Presupuesto y alertas)
      if (req.query.category_id !== undefined) {
        const id = Number(req.query.category_id);
        if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'category_id no es válido.' });
        period.categoryId = id;
      }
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
      return sendError(res, error);
    }
  }

  // POST /api/transactions
  async createTransaction(req, res) {
    try {
      await budgetService.prepareRates(req.user.id, req.body);
      const newTransaction = budgetService.addTransaction(req.user.id, req.body);
      
      // Emitir notificación vía WebSocket si Socket.io está inicializado
      // Solo a los sockets del usuario autenticado (sala user:<id>)
      const io = req.app.get('io')?.to(userRoom(req.user.id));
      if (io) {
        const { description, type } = req.body;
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

      }

      // 2. Alertas de presupuesto (S6): límites por categoría o grupo, ahorro bajo, cuentas sin conciliar y
      // tasas estimadas. Se evalúan contra el mes de la fecha del movimiento; una sola alerta por cruce y mes.
      alertService.evaluateInBackground(req.user.id, { io: req.app.get('io'), months: [alertService.monthOfDate(newTransaction.date)].filter(Boolean) });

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
      alertService.evaluateInBackground(req.user.id, { io: req.app.get('io'), months: [alertService.monthOfDate(updated.date)].filter(Boolean) });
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