// Motor de cálculo (S2): toda cifra del glosario S1 se calcula aquí, nunca en el cliente.
// Corte 2: M1 (flujo), M6 (media de 3 meses), M12 (ritmo no recurrente), M13 (gasto
// medio diario) y la proyección del gasto a fin de mes (R10). Cálculo interno en PEN
// (monto guardado por movimiento) y conversión final a la divisa pedida.
const transactionRepository = require('../repositories/transactionRepository');
const userRepository = require('../repositories/userRepository');
const rates = require('./ratesService');
const accountRepository = require('../repositories/accountRepository');
const db = require('../database/db');
const dates = require('../utils/dates');

const httpError = (message, status, field) => {
  const err = new Error(message);
  err.status = status;
  if (field) err.field = field;
  return err;
};

const round2 = (n) => Math.round(n * 100) / 100;
const round1 = (n) => Math.round(n * 10) / 10;
const sum = (list) => list.reduce((acc, t) => acc + t.amount, 0);

// Métrica sin denominador o sin historial: { value: null, reason } (nunca NaN ni Infinity).
const metric = (value, reason) => (Number.isFinite(value) ? { value } : { value: null, reason: reason || 'no_data' });

// Red de seguridad final: ningún número no finito sale en la respuesta.
const sanitize = (node) => {
  if (typeof node === 'number') return Number.isFinite(node) ? node : null;
  if (Array.isArray(node)) return node.map(sanitize);
  if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, sanitize(v)]));
  return node;
};

class AnalyticsService {
  _period(from, to, today) {
    if (from === undefined && to === undefined) {
      const ym = dates.monthOf(today);
      return { from: dates.monthStart(ym), to: dates.monthEnd(ym) };
    }
    if (!dates.isValidDay(from)) throw httpError('El parámetro "from" debe ser un día YYYY-MM-DD.', 400, 'from');
    if (!dates.isValidDay(to)) throw httpError('El parámetro "to" debe ser un día YYYY-MM-DD.', 400, 'to');
    if (from > to) throw httpError('"from" no puede ser posterior a "to".', 400, 'from');
    return { from, to };
  }

  /**
   * GET /api/dashboard?from&to&currency (versión básica del corte 2).
   * `now` es inyectable para pruebas.
   */
  getDashboard(userId, { from, to, currency } = {}, now = new Date()) {
    // R1: `currency` manda sobre la divisa principal del usuario; sin ella, la principal.
    const requested = String(currency || userRepository.getBaseCurrency(userId)).toUpperCase();
    if (!rates.SYMBOLS.includes(requested)) throw httpError(`Moneda no soportada: ${requested}.`, 400, 'currency');
    let cur = requested;
    const timezone = userRepository.getTimezone(userId);
    const today = dates.localDay(now, timezone);
    const period = this._period(from, to, today);

    // R0/R1: cada movimiento (monto en PEN) se convierte con la tasa PEN→divisa de su fecha.
    // Sin ninguna tasa: cifras en PEN con aviso; una tasa de otra fecha marca estimated.
    let estimated = false;
    let txs = transactionRepository.getAll(userId).filter((t) => t.kind === 'normal').map((t) => ({ ...t, day: t.date.slice(0, 10) }));
    if (cur !== 'PEN') {
      const factors = txs.map((t) => rates.rateOn(t.day, 'PEN', cur, 'read'));
      if (factors.some((f) => !f)) { cur = 'PEN'; estimated = true; }
      else {
        estimated = factors.some((f) => f.estimated);
        txs = txs.map((t, i) => ({ ...t, amount: t.amount * factors[i].rate }));
      }
    }
    const expenses = txs.filter((t) => t.type === 'expense');
    const incomes = txs.filter((t) => t.type === 'income');
    const inRange = (list, a, b) => list.filter((t) => t.day >= a && t.day <= b);
    const conv = round2; // los montos ya están en la divisa de salida

    // M1: flujo del período
    const income = sum(inRange(incomes, period.from, period.to));
    const expense = sum(inRange(expenses, period.from, period.to));

    // M13: gasto medio diario (días transcurridos; en curso, hasta hoy inclusive)
    const lastDay = period.to < today ? period.to : today;
    const elapsed = dates.daysBetween(period.from, lastDay) + 1;
    const m13 = elapsed > 0 ? metric(conv(expense / elapsed)) : metric(NaN, 'no_data');

    // M6: media de los (hasta) 3 meses completos anteriores al período, desde el primer dato
    const firstDay = txs.length ? txs.reduce((min, t) => (t.day < min ? t.day : min), txs[0].day) : null;
    const periodMonth = dates.monthOf(period.from);
    const months = [1, 2, 3].map((n) => dates.addMonths(periodMonth, -n))
      .filter((ym) => firstDay && dates.monthEnd(ym) >= firstDay);
    const monthAvg = (list) => (months.length
      ? sum(list.filter((t) => months.includes(dates.monthOf(t.day)))) / months.length
      : NaN);
    const m6 = { expense: monthAvg(expenses), income: monthAvg(incomes) };
    const m6Metric = (v) => (months.length ? metric(conv(v)) : metric(NaN, 'no_history'));
    const diff = (current, avg) => {
      if (!months.length) return metric(NaN, 'no_history');
      return avg > 0 ? metric(round1(((current - avg) / avg) * 100)) : metric(NaN, 'no_data');
    };

    // Proyección (R10): solo si el período es el mes natural en curso; si no, null.
    let projection = null;
    if (dates.isNaturalMonth(period.from, period.to) && dates.monthOf(today) === periodMonth) {
      if (!txs.length) {
        projection = metric(NaN, 'no_data');
      } else {
        // M12: media diaria de gasto de los últimos 90 días (o los que haya)
        const start = dates.addDays(today, -89) > firstDay ? dates.addDays(today, -89) : firstDay;
        const span = dates.daysBetween(start, today) + 1;
        const m12 = sum(inRange(expenses, start, today)) / span;
        const remaining = dates.daysBetween(today, period.to);
        projection = metric(conv(expense + m12 * remaining));
      }
    }

    return sanitize({
      currency: cur,
      ...(cur !== requested ? { requestedCurrency: requested, fxUnavailable: true } : {}),
      estimated,
      timezone,
      today,
      period: {
        from: period.from,
        to: period.to,
        isMonth: dates.isNaturalMonth(period.from, period.to),
        isCurrentMonth: dates.isNaturalMonth(period.from, period.to) && dates.monthOf(today) === periodMonth
      },
      flow: { income: conv(income), expense: conv(expense), net: conv(income - expense) },
      avgDailyExpense: m13,
      projection,
      m6: { expense: m6Metric(m6.expense), income: m6Metric(m6.income) },
      vsM6: { expense: diff(expense, m6.expense), income: diff(income, m6.income) }
    });
  }
  /**
   * Fecha desde la que hay datos de cuentas (la apertura más antigua), o `today`.
   */
  _firstOpening(accounts, today) {
    return accounts.reduce((min, a) => (a.opening_date < min ? a.opening_date : min), today);
  }

  /**
   * R0: antes de leer el patrimonio, pide (con espera acotada) las tasas del día final, del
   * inicial y de cada fin de mes del rango (hasta 24); las demás fechas usan la más cercana.
   * Nunca lanza: si no llegan, la lectura estima.
   */
  async prepareBalanceRates(userId, { from, to, currency, range } = {}, now = new Date()) {
    try {
      const base = String(currency || userRepository.getBaseCurrency(userId)).toUpperCase();
      const accounts = accountRepository.list(userId);
      if (!accounts.some((a) => a.currency !== base)) return;
      const today = dates.localDay(now, userRepository.getTimezone(userId));
      const end = dates.isValidDay(to) ? to : today;
      const span = { '1M': 30, '3M': 91, '6M': 182, '1A': 365 }[range];
      const start = dates.isValidDay(from) ? from : span ? dates.addDays(end, -span) : this._firstOpening(accounts, end);
      const days = [end, start];
      let ym = dates.monthOf(end);
      for (let i = 0; i < 24 && dates.monthEnd(ym) >= start; i++, ym = dates.addMonths(ym, -1)) {
        const me = dates.monthEnd(ym);
        if (me <= end) days.push(me);
      }
      await rates.ensureDaysBounded(days);
    } catch { /* la lectura estima */ }
  }

  /**
   * GET /api/analytics/balances?from&to&account&currency → M2 y M3 (S1).
   * M2: saldo diario de cada cuenta en su divisa (R2). M3: Σ M2 a la tasa de cada día (R1),
   * más M4 (cash+bank) y M5 (savings) a la fecha `to`, la exposición por divisa y las posiciones.
   * Una sola reconstrucción por petición: el patrimonio, las posiciones y la exposición salen de
   * las mismas celdas ya redondeadas, así que sus cifras coinciden. `now` es inyectable.
   */
  getBalances(userId, { from, to, account, currency, range } = {}, now = new Date()) {
    const base = String(currency || userRepository.getBaseCurrency(userId)).toUpperCase();
    if (!rates.SYMBOLS.includes(base)) throw httpError(`Moneda no soportada: ${base}.`, 400, 'currency');
    const timezone = userRepository.getTimezone(userId);
    const today = dates.localDay(now, timezone);
    let accounts = accountRepository.list(userId);
    let onlyAccount = null;
    if (account !== undefined && account !== '') {
      onlyAccount = Number(account);
      accounts = accounts.filter((a) => a.id === onlyAccount);
      if (!Number.isInteger(onlyAccount) || !accounts.length) throw httpError('Cuenta no encontrada.', 404, 'account');
    }
    const end = to === undefined ? today : to;
    if (!dates.isValidDay(end)) throw httpError('El parámetro "to" debe ser un día YYYY-MM-DD.', 400, 'to');
    // Rango predefinido (S5): 1M · 3M · 6M · 1A · Todo, hacia atrás desde `end`
    const RANGE_DAYS = { '1M': 30, '3M': 91, '6M': 182, '1A': 365 };
    if (range !== undefined && range !== 'all' && !RANGE_DAYS[range]) throw httpError('El rango debe ser 1M, 3M, 6M, 1A o all.', 400, 'range');
    const start = from !== undefined ? from
      : RANGE_DAYS[range] ? dates.addDays(end, -RANGE_DAYS[range]) : this._firstOpening(accounts, end);
    if (!dates.isValidDay(start)) throw httpError('El parámetro "from" debe ser un día YYYY-MM-DD.', 400, 'from');
    if (start > end) throw httpError('"from" no puede ser posterior a "to".', 400, 'from');
    if (dates.daysBetween(start, end) > 3660) throw httpError('El rango no puede superar 10 años.', 400, 'from');

    // Movimientos por cuenta y día (todos los kinds: transfer y adjustment sí entran en M2)
    const deltas = new Map(); // account_id -> Map(day -> Σ account_amount)
    const rows = db.prepare(`SELECT account_id AS id, substr(date, 1, 10) AS d, SUM(account_amount) AS s
      FROM transactions WHERE user_id = ? AND account_id IS NOT NULL GROUP BY account_id, d`).all(userId);
    for (const r of rows) {
      if (!deltas.has(r.id)) deltas.set(r.id, new Map());
      deltas.get(r.id).set(r.d, r.s);
    }

    // Tasas: fechas disponibles ordenadas (una sola lectura) y resolución local de la más cercana.
    const known = db.prepare("SELECT DISTINCT date FROM fx_rates WHERE base = 'USD' ORDER BY date").all().map((r) => r.date);
    const knownSet = new Set(known);
    const nearest = (day) => {
      let lo = 0; let hi = known.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (known[mid] <= day) lo = mid + 1; else hi = mid; }
      return lo > 0 ? known[lo - 1] : (known[0] ?? null);
    };
    const cache = new Map();
    // Tasa from→base de un día (la del día o la anterior más cercana; si no, la posterior): { rate, exact } | null
    const rateFor = (day, from) => {
      if (from === base) return { rate: 1, exact: true };
      const key = `${day}|${from}`;
      if (cache.has(key)) return cache.get(key);
      const useDay = knownSet.has(day) ? day : nearest(day);
      const rate = useDay ? rates.snapshotOn(useDay) : null;
      const cross = rate && rate[from] > 0 && rate[base] > 0 ? rate[base] / rate[from] : null;
      const out = cross ? { rate: cross, exact: useDay === day } : null;
      cache.set(key, out);
      return out;
    };

    const days = [];
    for (let d = start; d <= end; d = dates.addDays(d, 1)) days.push(d);
    let fxUnavailable = false;
    let estimated = false;
    const cents = (n) => Math.round(n * 100);

    const positions = accounts.map((a) => {
      const map = deltas.get(a.id) || new Map();
      let bal = 0;
      let opened = false;
      const series = [];
      // Desde la apertura (o desde `start` si ya estaba abierta) hasta `end`
      for (let d = a.opening_date < start ? a.opening_date : start; d <= end; d = dates.addDays(d, 1)) {
        if (!opened && d >= a.opening_date) { bal = a.opening_balance; opened = true; }
        if (opened) bal += map.get(d) || 0;
        if (d >= start) series.push({ date: d, value: round2(opened ? bal : 0) });
      }
      const conv = series.map((p) => {
        const r = rateFor(p.date, a.currency);
        if (!r) { fxUnavailable = true; return null; }
        if (p.date === end && !r.exact) estimated = true;
        return cents(p.value * r.rate);
      });
      const last = series[series.length - 1];
      return {
        id: a.id, name: a.name, kind: a.kind, currency: a.currency, archived: a.archived, is_default: a.is_default,
        balance: last.value, value: conv[conv.length - 1] === null ? null : conv[conv.length - 1] / 100,
        series, _conv: conv
      };
    });

    // M3 (patrimonio) y M4/M5 a `end`: Σ de las mismas celdas convertidas (en centavos enteros)
    const sumAt = (list, i) => list.reduce((acc, p) => acc + (p._conv[i] || 0), 0) / 100;
    const netSeries = days.map((date, i) => ({ date, value: round2(sumAt(positions, i)) }));
    const last = days.length - 1;
    const liquidity = sumAt(positions.filter((p) => ['cash', 'bank'].includes(p.kind)), last);
    const reserve = sumAt(positions.filter((p) => p.kind === 'savings'), last);
    const net = netSeries[last].value;
    const first = netSeries[0].value;

    // Exposición por divisa a `end` (S7): Σ por divisa de cuenta, en la divisa principal
    const byCur = new Map();
    for (const p of positions) {
      const e = byCur.get(p.currency) || { currency: p.currency, amount: 0, value: 0 };
      e.amount += p.balance;
      e.value += p.value || 0;
      byCur.set(p.currency, e);
    }
    const gross = [...byCur.values()].reduce((acc, e) => acc + Math.abs(e.value), 0);
    const exposure = [...byCur.values()].map((e) => ({
      currency: e.currency, amount: round2(e.amount), value: round2(e.value),
      share: gross > 0 ? round1((Math.abs(e.value) / gross) * 100) : 0
    })).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));

    return sanitize({
      currency: base,
      estimated,
      ...(fxUnavailable ? { fxUnavailable: true } : {}),
      timezone,
      today,
      from: start,
      to: end,
      net: {
        value: net,
        series: netSeries,
        change: { value: round2(net - first), pct: first !== 0 ? round1(((net - first) / Math.abs(first)) * 100) : null }
      },
      liquidity: { value: round2(liquidity) },
      reserve: { value: round2(reserve) },
      accounts: positions.map(({ _conv, ...p }) => p),
      exposure
    });
  }
}

module.exports = new AnalyticsService();
