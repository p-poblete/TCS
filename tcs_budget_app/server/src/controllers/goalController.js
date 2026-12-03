const goalService = require('../services/goalService');
const alertService = require('../services/alertService');

const handle = (action, status = 200) => async (req, res) => {
  try {
    return res.status(status).json(await action(req));
  } catch (error) {
    const body = { error: error.status ? error.message : 'Error interno' };
    if (error.field) body.field = error.field;
    return res.status(error.status || 500).json(body);
  }
};

// S6: tras escribir se reevalúan las alertas (meta vencida)
const reevaluate = (req) => alertService.evaluateInBackground(req.user.id, { io: req.app.get('io') });

class GoalController {
  list = handle(async (req) => { await reevaluate(req); return goalService.list(req.user.id); });
  create = handle(async (req) => { const g = goalService.create(req.user.id, req.body); await reevaluate(req); return g; }, 201);
  update = handle(async (req) => { const g = goalService.update(req.user.id, req.params.id, req.body); await reevaluate(req); return g; });
  remove = handle(async (req) => goalService.remove(req.user.id, req.params.id));
  allocate = handle(async (req) => { const g = goalService.allocate(req.user.id, req.params.id, req.body); await reevaluate(req); return g; });
  release = handle(async (req) => { const g = goalService.release(req.user.id, req.params.id, req.body); await reevaluate(req); return g; });
}

module.exports = new GoalController();
