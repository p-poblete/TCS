const alertService = require('../services/alertService');

const handle = (action) => (req, res) => {
  try {
    return res.status(200).json(action(req));
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.status ? error.message : 'Error interno' });
  }
};

class AlertController {
  list = handle((req) => alertService.list(req.user.id, req.query));
  read = handle((req) => alertService.read(req.user.id, req.params.id));
  readAll = handle((req) => alertService.readAll(req.user.id));
}

module.exports = new AlertController();
