// Divisas (corte 12): velas semanales USD/PEN a partir de los cierres diarios de fx_rates y cruce del
// umbral «USD ≥ X». No se inventa ninguna tasa: solo se leen las que ya están guardadas.
const fxRepository = require('../repositories/fxRepository');
const userRepository = require('../repositories/userRepository');
const rates = require('./ratesService');
const dates = require('../utils/dates');

const MAX_RANGE_DAYS = 366 * 5; // mismo tope que el resto de analytics
const DEFAULT_WEEKS = 26;
const MIN_CLOSES = 3; // una semana con menos cierres (o aún sin terminar) es parcial
const FRESH_DAYS = 3; // la tasa del día vale si es de hoy o de los últimos días (fin de semana)

const httpError = (message, status, field) => Object.assign(new Error(message), { status, ...(field ? { field } : {}) });
const mondayOf = (day) => dates.addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const round4 = (n) => Math.round(n * 10000) / 10000;

class FxService {
  _pair(pair = 'USD-PEN') {
    const m = /^([A-Za-z]{3})-([A-Za-z]{3})$/.exec(String(pair));
    const base = m?.[1].toUpperCase();
    const quote = m?.[2].toUpperCase();
    if (!m || base !== 'USD' || quote === 'USD' || !rates.SYMBOLS.includes(quote)) {
      throw httpError('El par debe ser USD-XXX con una moneda soportada (p. ej. USD-PEN).', 400, 'pair');
    }
    return { base, quote };
  }

  /** Agrupa cierres diarios [{date, rate}] en velas semanales (lunes a domingo). `today` marca la semana en curso como parcial. */
  weekly(closes, today) {
    const out = [];
    for (const { date, rate } of closes) {
      const week = mondayOf(date);
      const c = out[out.length - 1];
      if (c && c.week === week) {
        c.close = rate; c.high = Math.max(c.high, rate); c.low = Math.min(c.low, rate); c.to = date; c.days += 1;
      } else {
        out.push({ week, from: date, to: date, open: rate, high: rate, low: rate, close: rate, days: 1 });
      }
    }
    return out.map((c) => ({
      ...c, open: round4(c.open), high: round4(c.high), low: round4(c.low), close: round4(c.close),
      partial: c.days < MIN_CLOSES || dates.addDays(c.week, 6) > today
    }));
  }

  getCandles(userId, { pair, from, to } = {}, now = new Date()) {
    const { base, quote } = this._pair(pair);
    const today = dates.localDay(now, userRepository.getTimezone(userId));
    if (from === undefined && to === undefined) {
      to = today;
      from = dates.addDays(mondayOf(today), -7 * (DEFAULT_WEEKS - 1));
    }
    if (!dates.isValidDay(from)) throw httpError('El parámetro "from" debe ser un día YYYY-MM-DD.', 400, 'from');
    if (!dates.isValidDay(to)) throw httpError('El parámetro "to" debe ser un día YYYY-MM-DD.', 400, 'to');
    if (from > to) throw httpError('"from" no puede ser posterior a "to".', 400, 'from');
    if (dates.daysBetween(from, to) > MAX_RANGE_DAYS) throw httpError('El rango no puede superar 5 años.', 400, 'from');
    const closes = fxRepository.dailyCloses(quote, from, to);
    const last = closes[closes.length - 1] || null;
    return {
      pair: `${base}-${quote}`, from, to,
      candles: this.weekly(closes, today),
      latest: last ? { date: last.date, rate: round4(last.rate) } : null
    };
  }

  /**
   * C12.2: si la tasa USD/PEN del día cruza el umbral del usuario (hoy ≥ X y el cierre anterior < X)
   * devuelve { date, rate, threshold }; si no, null. Una sola por día: la alerta es única por fecha.
   */
  crossing(userId, now = new Date()) {
    const threshold = userRepository.getFxThreshold(userId);
    if (!(threshold > 0)) return null;
    const today = dates.localDay(now, userRepository.getTimezone(userId));
    const [last, prev] = fxRepository.lastTwo('PEN', today);
    if (!last || dates.daysBetween(last.date, today) > FRESH_DAYS) return null;
    if (last.rate >= threshold && !(prev && prev.rate >= threshold)) return { date: last.date, rate: round4(last.rate), threshold };
    return null;
  }
}

module.exports = new FxService();
