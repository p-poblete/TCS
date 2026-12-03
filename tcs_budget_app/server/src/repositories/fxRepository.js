const db = require('../database/db');

class FxRepository {
  /** Cierres diarios de fx_rates (1 USD = rate quote) entre dos días, en orden. [{ date, rate }] */
  dailyCloses(quote, from, to) {
    return db.prepare("SELECT date, rate FROM fx_rates WHERE base = 'USD' AND quote = ? AND date >= ? AND date <= ? ORDER BY date")
      .all(quote, from, to);
  }

  /** Las dos últimas tasas publicadas hasta un día (la más reciente primero). */
  lastTwo(quote, upTo) {
    return db.prepare("SELECT date, rate FROM fx_rates WHERE base = 'USD' AND quote = ? AND date <= ? ORDER BY date DESC LIMIT 2")
      .all(quote, upTo);
  }
}

module.exports = new FxRepository();
