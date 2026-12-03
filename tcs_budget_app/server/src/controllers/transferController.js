const transferService = require('../services/transferService');
const rates = require('../services/ratesService');
const alertService = require('../services/alertService');
const transactionRepository = require('../repositories/transactionRepository');
const { sendError } = require('../utils/httpErrors');

const reevaluate = (req, date) => alertService.evaluateInBackground(req.user.id, { io: req.app.get('io'), months: [alertService.monthOfDate(date)].filter(Boolean) });

class TransferController {
  async create(req, res) {
    try {
      await transferService.prepare(req.user.id, req.body);
      const result = transferService.create(req.user.id, req.body);
      rates.retryEstimated(req.user.id).catch(() => {});
      await reevaluate(req, result.from?.date);
      return res.status(201).json(result);
    } catch (error) { return sendError(res, error); }
  }

  async update(req, res) {
    try {
      await transferService.prepare(req.user.id, req.body);
      const result = transferService.update(req.user.id, req.params.transfer_id, req.body);
      await reevaluate(req, result.from?.date);
      return res.status(200).json(result);
    } catch (error) { return sendError(res, error); }
  }

  async remove(req, res) {
    try {
      const dates = transactionRepository.transferRows(req.user.id, String(req.params.transfer_id)).map((r) => r.date);
      const result = transferService.remove(req.user.id, req.params.transfer_id);
      // E.4: borrar también reevalúa las alertas (ahorro y saldo bajo) de los meses afectados
      const months = [...new Set(dates.map((d) => alertService.monthOfDate(d)).filter(Boolean))];
      alertService.evaluateInBackground(req.user.id, { io: req.app.get('io'), months });
      return res.status(200).json({ success: true, ...result });
    } catch (error) { return sendError(res, error); }
  }
}

module.exports = new TransferController();
