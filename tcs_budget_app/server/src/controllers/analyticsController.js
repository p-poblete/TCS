const analyticsService = require('../services/analyticsService');
const rates = require('../services/ratesService');
const preferencesService = require('../services/preferencesService');

class AnalyticsController {
  // GET /api/dashboard?from&to&currency
  async getDashboard(req, res) {
    try {
      const { from, to, currency } = req.query;
      rates.retryEstimated(req.user.id).catch(() => {}); // R0: al cargar el Resumen
      await preferencesService.prepareRead(req.user.id, currency);
      return res.status(200).json(analyticsService.getDashboard(req.user.id, { from, to, currency }));
    } catch (error) {
      const body = { error: error.message };
      if (error.field) body.field = error.field;
      return res.status(error.status || 503).json(body);
    }
  }

  // GET /api/analytics/balances?from&to&account&currency (M2–M5)
  async getBalances(req, res) {
    try {
      const { from, to, account, currency, range } = req.query;
      rates.retryEstimated(req.user.id).catch(() => {});
      await preferencesService.prepareRead(req.user.id, currency);
      // R0/R1: la tasa del día final y de cada fin de mes del rango (las demás fechas usan la más cercana)
      await analyticsService.prepareBalanceRates(req.user.id, { from, to, currency, range });
      return res.status(200).json(analyticsService.getBalances(req.user.id, { from, to, account, currency, range }));
    } catch (error) {
      const body = { error: error.message };
      if (error.field) body.field = error.field;
      return res.status(error.status || 503).json(body);
    }
  }
}

module.exports = new AnalyticsController();
