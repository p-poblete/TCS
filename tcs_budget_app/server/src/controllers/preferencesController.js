const preferencesService = require('../services/preferencesService');
const alertService = require('../services/alertService');

const fail = (res, error) => {
  const body = { error: error.status ? error.message : 'Error interno' };
  if (error.field) body.field = error.field;
  return res.status(error.status || 500).json(body);
};

class PreferencesController {
  // GET /api/me/preferences
  get(req, res) {
    try { return res.status(200).json(preferencesService.get(req.user.id)); } catch (e) { return fail(res, e); }
  }

  // PUT /api/me/preferences
  async update(req, res) {
    try {
      const prefs = await preferencesService.update(req.user.id, req.body);
      alertService.evaluateInBackground(req.user.id, { io: req.app.get('io') }); // R7: el ingreso planificado fija el objetivo de ahorro
      return res.status(200).json(prefs);
    } catch (e) { return fail(res, e); }
  }
}

module.exports = new PreferencesController();
