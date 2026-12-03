const fxService = require('../services/fxService');
const { sendError } = require('../utils/httpErrors');

class FxController {
  // GET /api/fx/candles?pair=USD-PEN&from&to
  getCandles(req, res) {
    try {
      const { pair, from, to } = req.query;
      return res.status(200).json(fxService.getCandles(req.user.id, { pair, from, to }));
    } catch (error) {
      return sendError(res, error);
    }
  }
}

module.exports = new FxController();
