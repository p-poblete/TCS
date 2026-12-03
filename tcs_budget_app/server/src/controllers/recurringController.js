const recurringService = require('../services/recurringService');
const alertService = require('../services/alertService');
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

// S6: «al escribir», se reevalúan el saldo bajo previsto y el pago próximo (también con los meses tocados)
const reevaluate = (req, months = []) => alertService.evaluateInBackground(req.user.id, { io: req.app.get('io'), months });

class RecurringController {
  list = handle((req) => recurringService.list(req.user.id));
  create = handle(async (req) => { const t = recurringService.create(req.user.id, req.body); await reevaluate(req); return t; }, 201);
  update = handle(async (req) => { const t = recurringService.update(req.user.id, req.params.id, req.body); await reevaluate(req); return t; });
  remove = handle(async (req) => { const r = recurringService.remove(req.user.id, req.params.id); await reevaluate(req); return { success: true, ...r }; });
  confirm = handle(async (req) => {
    const r = await recurringService.confirm(req.user.id, req.params.id, req.body);
    rates.retryEstimated(req.user.id).catch(() => {});
    await reevaluate(req, [r.period]);
    return r;
  }, 201);
  skip = handle(async (req) => { const r = recurringService.skip(req.user.id, req.params.id, req.body); await reevaluate(req, [r.period]); return r; }, 201);
}

module.exports = new RecurringController();
