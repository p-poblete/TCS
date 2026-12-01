const accountService = require('../services/accountService');

const handle = (action, status = 200) => async (req, res) => {
  try {
    return res.status(status).json(await action(req));
  } catch (error) {
    const body = { error: error.message };
    if (error.field) body.field = error.field;
    return res.status(error.status || 500).json(body);
  }
};

class AccountController {
  list = handle((req) => accountService.list(req.user.id));
  create = handle((req) => accountService.create(req.user.id, req.body), 201);
  update = handle((req) => accountService.update(req.user.id, req.params.id, req.body));
  reconcile = handle((req) => accountService.reconcile(req.user.id, req.params.id, req.body));
  balanceOn = handle((req) => accountService.balanceOn(req.user.id, req.params.id, req.query.date));
  archive = handle((req) => accountService.archive(req.user.id, req.params.id));
  unarchive = handle((req) => accountService.unarchive(req.user.id, req.params.id));
}

module.exports = new AccountController();
