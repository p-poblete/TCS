const categoryService = require('../services/categoryService');
const alertService = require('../services/alertService');
const preferencesService = require('../services/preferencesService');
const rates = require('../services/ratesService');

const handle = (action, status = 200) => async (req, res) => {
  try {
    return res.status(status).json(await action(req));
  } catch (error) {
    const body = { error: error.status ? error.message : 'Error interno' };
    if (error.field) body.field = error.field;
    return res.status(error.status || 500).json(body);
  }
};

// Tras cambiar límites o ingreso planificado se reevalúan las alertas (S6: «al escribir»)
const reevaluate = (req) => alertService.evaluateInBackground(req.user.id, { io: req.app.get('io') });

class CategoryController {
  list = handle((req) => categoryService.list(req.user.id));
  create = handle(async (req) => { const c = categoryService.create(req.user.id, req.body); await reevaluate(req); return c; }, 201);
  update = handle(async (req) => { const c = categoryService.update(req.user.id, req.params.id, req.body); await reevaluate(req); return c; });
  suggestLimits = handle(async (req) => { const r = categoryService.suggestLimits(req.user.id, req.body); await reevaluate(req); return r; });
  reexpress = handle(async (req) => { const r = await categoryService.reexpress(req.user.id, req.body); await reevaluate(req); return r; });

  // GET /api/budget/categories?month=YYYY-MM&currency=
  budget = handle(async (req) => {
    await preferencesService.prepareRead(req.user.id, req.query.currency);
    await categoryService.prepareRates(req.user.id, req.query.currency);
    rates.retryEstimated(req.user.id).catch(() => {});
    return categoryService.getBudgetCategories(req.user.id, { month: req.query.month, currency: req.query.currency });
  });
}

module.exports = new CategoryController();
