const transferService = require('../services/transferService');
const rates = require('../services/ratesService');
const alertService = require('../services/alertService');

const reevaluate = (req, date) => alertService.evaluateInBackground(req.user.id, { io: req.app.get('io'), months: [alertService.monthOfDate(date)].filter(Boolean) });

const fail = (res, error) => res.status(error.status || 400).json({ error: error.message, ...(error.field ? { field: error.field } : {}) });

class TransferController {
  async create(req, res) {
    try {
      await transferService.prepare(req.user.id, req.body);
      const result = transferService.create(req.user.id, req.body);
      rates.retryEstimated(req.user.id).catch(() => {});
      await reevaluate(req, result.from?.date);
      return res.status(201).json(result);
    } catch (error) { return fail(res, error); }
  }

  async update(req, res) {
    try {
      await transferService.prepare(req.user.id, req.body);
      const result = transferService.update(req.user.id, req.params.transfer_id, req.body);
      await reevaluate(req, result.from?.date);
      return res.status(200).json(result);
    } catch (error) { return fail(res, error); }
  }

  remove(req, res) {
    try {
      return res.status(200).json({ success: true, ...transferService.remove(req.user.id, req.params.transfer_id) });
    } catch (error) { return fail(res, error); }
  }
}

module.exports = new TransferController();
