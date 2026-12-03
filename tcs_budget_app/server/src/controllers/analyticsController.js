const analyticsService = require('../services/analyticsService');
const rates = require('../services/ratesService');
const preferencesService = require('../services/preferencesService');
const alertService = require('../services/alertService');
const { sendError } = require('../utils/httpErrors');

class AnalyticsController {
  // GET /api/dashboard?from&to&currency
  async getDashboard(req, res) {
    try {
      const { from, to, currency } = req.query;
      rates.retryEstimated(req.user.id).catch(() => {}); // R0: al cargar el Resumen
      await preferencesService.prepareRead(req.user.id, currency);
      // `include` (variation, health, projection) anida esas lecturas: una sola petición y una sola reconstrucción de M2.
      // R0: las tasas que cada una necesita se piden antes (acotado), igual que en sus endpoints propios.
      const include = new Set(String(req.query.include || '').split(',').map((x) => x.trim()));
      if (include.has('variation') || include.has('health')) await analyticsService.prepareVariationRates(req.user.id, { from, to, currency });
      if (include.has('projection')) await analyticsService.prepareBalanceRates(req.user.id, { currency });
      const dashboard = analyticsService.getDashboard(req.user.id, { from, to, currency, include: req.query.include });
      alertService.evaluateInBackground(req.user.id, { io: req.app.get('io') }); // S6: al cargar el Resumen (sin esperar)
      return res.status(200).json(dashboard);
    } catch (error) {
      return sendError(res, error, 503);
    }
  }

  // GET /api/analytics/flow?from&to&by=day|month|category&currency (M1, M6, M13)
  async getFlow(req, res) {
    try {
      const { from, to, by, currency } = req.query;
      rates.retryEstimated(req.user.id).catch(() => {});
      await preferencesService.prepareRead(req.user.id, currency);
      return res.status(200).json(analyticsService.getFlow(req.user.id, { from, to, by, currency }));
    } catch (error) {
      return sendError(res, error, 503);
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
      return sendError(res, error, 503);
    }
  }

  // GET /api/analytics/variation?from&to&currency (R9)
  async getVariation(req, res) {
    try {
      const { from, to, currency } = req.query;
      rates.retryEstimated(req.user.id).catch(() => {});
      await preferencesService.prepareRead(req.user.id, currency);
      await analyticsService.prepareVariationRates(req.user.id, { from, to, currency });
      return res.status(200).json(analyticsService.getVariation(req.user.id, { from, to, currency }));
    } catch (error) {
      return sendError(res, error, 503);
    }
  }

  // GET /api/analytics/health?from&to&currency (M7–M9)
  async getHealth(req, res) {
    try {
      const { from, to, currency } = req.query;
      rates.retryEstimated(req.user.id).catch(() => {});
      await preferencesService.prepareRead(req.user.id, currency);
      await analyticsService.prepareVariationRates(req.user.id, { from, to, currency });
      return res.status(200).json(analyticsService.getHealth(req.user.id, { from, to, currency }));
    } catch (error) {
      return sendError(res, error, 503);
    }
  }

  // GET /api/analytics/calendar?month=YYYY-MM&currency (S7: pasado con M1, futuro con M11 y recurrentes, M10)
  async getCalendar(req, res) {
    try {
      const { month, currency } = req.query;
      rates.retryEstimated(req.user.id).catch(() => {});
      await preferencesService.prepareRead(req.user.id, currency);
      const ym = typeof month === 'string' && /^\d{4}-\d{2}$/.test(month) ? month : undefined;
      if (ym) await analyticsService.prepareVariationRates(req.user.id, { from: `${ym}-01`, to: `${ym}-28`, currency });
      await analyticsService.prepareBalanceRates(req.user.id, { currency });
      const calendar = analyticsService.getCalendar(req.user.id, { month, currency });
      alertService.evaluateInBackground(req.user.id, { io: req.app.get('io') });
      return res.status(200).json(calendar);
    } catch (error) {
      return sendError(res, error, 503);
    }
  }

  // GET /api/analytics/projection?currency (M11: saldo previsto a 60 días desde hoy)
  async getProjection(req, res) {
    try {
      const { currency } = req.query;
      rates.retryEstimated(req.user.id).catch(() => {});
      await preferencesService.prepareRead(req.user.id, currency);
      await analyticsService.prepareBalanceRates(req.user.id, { currency });
      return res.status(200).json(analyticsService.getProjection(req.user.id, { currency }));
    } catch (error) {
      return sendError(res, error, 503);
    }
  }
}

module.exports = new AnalyticsController();
