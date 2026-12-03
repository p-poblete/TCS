// Motor de cálculo (S2): toda cifra del glosario S1 se calcula aquí, nunca en el cliente.
// Corte 2: M1 (flujo), M6 (media de 3 meses), M12 (ritmo no recurrente), M13 (gasto
// medio diario) y la proyección del gasto a fin de mes (R10). Cálculo interno en PEN
// (monto guardado por movimiento) y conversión final a la divisa pedida.
const transactionRepository = require('../repositories/transactionRepository');
const userRepository = require('../repositories/userRepository');
const rates = require('./ratesService');
const accountRepository = require('../repositories/accountRepository');
const categoryRepository = require('../repositories/categoryRepository');
const recurringRepository = require('../repositories/recurringRepository');
const goalRepository = require('../repositories/goalRepository');
const recurringService = require('./recurringService');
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

// Tope de los rangos from/to de las consultas analíticas (5 años), para acotar el trabajo por petición.
const MAX_RANGE_DAYS = 366 * 5;

class AnalyticsService {
  // Memo por petición: dentro de `withMemo`, M2 (saldos diarios) y las tasas leídas se calculan una sola vez
  // aunque el dashboard pida variación, salud y proyección. Todo el cálculo es síncrono, así que no hay
  // peticiones que compartan el memo.
  _memo = null;

  withMemo(fn) {
    if (this._memo) return fn();
    this._memo = new Map();
    try { return fn(); } finally { this._memo = null; }
  }

  _cached(key, build) {
    if (!this._memo) return build();
    if (!this._memo.has(key)) this._memo.set(key, build());
    return this._memo.get(key);
  }

  /** Tasa `cur`→`base` de un día (modo lectura), memoizada por (día, divisa) durante la petición. */
  _rateReader(base) {
    const cache = new Map();
    return (day, cur) => {
      const key = `${day}|${cur}`;
      if (!cache.has(key)) cache.set(key, rates.rateOn(day, cur, base, 'read'));
      return cache.get(key);
    };
  }

  /**
   * M2 reconstruido una sola vez: saldo (sin redondear) de cada cuenta del usuario por día desde su apertura hasta
   * `upTo`, más las tasas conocidas. Se amplía solo si una lectura posterior pide un día más lejano.
   */
  _ledger(userId, accounts, upTo) {
    const key = `ledger|${userId}`;
    let led = this._memo?.get(key);
    if (!led || led.upTo < upTo) {
      const deltas = new Map(); // account_id -> Map(day -> Σ account_amount)
      const rows = db.prepare(`SELECT account_id AS id, substr(date, 1, 10) AS d, SUM(account_amount) AS s
        FROM transactions WHERE user_id = ? AND account_id IS NOT NULL GROUP BY account_id, d`).all(userId);
      for (const r of rows) {
        if (!deltas.has(r.id)) deltas.set(r.id, new Map());
        deltas.get(r.id).set(r.d, r.s);
      }
      const known = db.prepare("SELECT DISTINCT date FROM fx_rates WHERE base = 'USD' ORDER BY date").all().map((r) => r.date);
      const series = new Map(); // account_id -> { open, bal: [] } (bal[i] = saldo el día open + i)
      for (const a of accounts) {
        const map = deltas.get(a.id) || new Map();
        const bal = [];
        let cur = a.opening_balance;
        for (let d = a.opening_date; d <= upTo; d = dates.addDays(d, 1)) {
          cur += map.get(d) || 0;
          bal.push(cur);
        }
        series.set(a.id, { open: a.opening_date, bal });
      }
      led = { upTo, series, known };
      this._memo?.set(key, led);
    }
    return led;
  }

  /** Cuentas del usuario (sin saldo actual: el motor reconstruye M2), leídas una sola vez por petición. */
  _accounts(userId) {
    return this._cached(`accounts|${userId}`, () => accountRepository.listBare(userId));
  }

  /**
   * S8: lista «Configura tu panel». Cinco pasos que se completan con datos reales: 1) una cuenta con saldo inicial
   * (una cuenta propia, o la Principal con saldo distinto de 0); 2) ingreso planificado; 3) al menos un límite de
   * categoría; 4) al menos un recurrente; 5) al menos una meta. `complete` oculta la lista.
   */
  _setup(userId) {
    const accounts = this._accounts(userId).filter((a) => !a.archived);
    const planned = categoryRepository.getPlannedIncome(userId);
    const steps = {
      accounts: accounts.some((a) => !a.is_default || a.opening_balance !== 0),
      income: Boolean(planned && planned.amount > 0),
      limits: categoryRepository.list(userId).some((c) => c.monthly_limit !== null && !c.archived),
      recurring: recurringRepository.list(userId).length > 0,
      goals: goalRepository.list(userId).length > 0
    };
    const done = Object.values(steps).filter(Boolean).length;
    return { steps, done, total: 5, complete: done === 5 };
  }

  _period(from, to, today) {
    if (from === undefined && to === undefined) {
      const ym = dates.monthOf(today);
      return { from: dates.monthStart(ym), to: dates.monthEnd(ym) };
    }
    if (!dates.isValidDay(from)) throw httpError('El parámetro "from" debe ser un día YYYY-MM-DD.', 400, 'from');
    if (!dates.isValidDay(to)) throw httpError('El parámetro "to" debe ser un día YYYY-MM-DD.', 400, 'to');
    if (from > to) throw httpError('"from" no puede ser posterior a "to".', 400, 'from');
    if (dates.daysBetween(from, to) > MAX_RANGE_DAYS) throw httpError('El rango no puede superar 5 años.', 400, 'from');
    return { from, to };
  }

  /**
   * GET /api/dashboard?from&to&currency (versión básica del corte 2).
   * `now` es inyectable para pruebas.
   */
  getDashboard(userId, { from, to, currency, include } = {}, now = new Date()) {
    const wanted = new Set(String(include || '').split(',').map((x) => x.trim()).filter(Boolean));
    return this.withMemo(() => {
      const dashboard = this._dashboard(userId, { from, to, currency }, now);
      if (!wanted.size) return dashboard;
      // Lecturas anidadas (variación, salud, proyección) en la divisa que resolvió el dashboard; si una falla,
      // queda en null y el resto del panel sigue (igual que cuando el cliente las pedía por separado).
      const part = (fn) => { try { return fn(); } catch { return null; } };
      const cur = dashboard.currency;
      const out = { ...dashboard };
      if (wanted.has('variation')) out.variation = part(() => this.getVariation(userId, { from, to, currency: cur }, now));
      if (wanted.has('health')) out.health = part(() => this.getHealth(userId, { from, to, currency: cur }, now));
      if (wanted.has('projection')) out.projectionSeries = part(() => this.getProjection(userId, { currency: cur }, now));
      return out;
    });
  }

  _dashboard(userId, { from, to, currency } = {}, now = new Date()) {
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
    // Solo se leen los movimientos que usan las cifras (período, 3 meses anteriores y últimos 90 días); el primer
    // día y si hay datos salen de un MIN aparte. Con 10 000 movimientos en años leer todo era lo más caro.
    const periodMonth = dates.monthOf(period.from);
    const firstDay = transactionRepository.firstNormalDay(userId);
    const winFrom = [dates.monthStart(dates.addMonths(periodMonth, -3)), dates.addDays(today, -89), period.from].sort()[0];
    const winTo = period.to > today ? period.to : today;
    let txs = transactionRepository.normalBetween(userId, winFrom, winTo);
    if (cur !== 'PEN') {
      const factorOf = this._rateReader(cur);
      const factors = txs.map((t) => factorOf(t.day, 'PEN'));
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

    // Proyección (R10): solo si el período es el mes natural en curso; si no, null. Los recurrentes de gasto
    // pendientes del mes salen de la misma lista que usa M11.
    const recurringIds = recurringRepository.confirmedTransactionIds(userId);
    const pendingList = recurringService.pending(userId, { currency: cur, now }).filter((p) => p.type === 'expense' && p.period === periodMonth);
    const pendingExpense = pendingList.reduce((acc, p) => acc + p.value, 0);
    let projection = null;
    if (dates.isNaturalMonth(period.from, period.to) && dates.monthOf(today) === periodMonth) {
      if (!firstDay) {
        projection = metric(NaN, 'no_data');
      } else {
        // M12: media diaria de gasto no recurrente de los últimos 90 días (o los que haya); los gastos
        // generados por recurrentes confirmados no entran (R10: se suman aparte, una sola vez, como pendientes)
        const start = dates.addDays(today, -89) > firstDay ? dates.addDays(today, -89) : firstDay;
        const span = dates.daysBetween(start, today) + 1;
        const m12 = sum(inRange(expenses.filter((t) => !recurringIds.has(t.id)), start, today)) / span;
        const remaining = dates.daysBetween(today, period.to);
        projection = metric(conv(expense + m12 * remaining + pendingExpense));
      }
    }

    return sanitize({
      currency: cur,
      ...(cur !== requested ? { requestedCurrency: requested, fxUnavailable: true } : {}),
      estimated,
      timezone,
      today,
      setup: this._setup(userId),
      period: {
        from: period.from,
        to: period.to,
        isMonth: dates.isNaturalMonth(period.from, period.to),
        isCurrentMonth: dates.isNaturalMonth(period.from, period.to) && dates.monthOf(today) === periodMonth
      },
      flow: { income: conv(income), expense: conv(expense), net: conv(income - expense) },
      avgDailyExpense: m13,
      projection,
      recurring: { pendingExpense: conv(pendingExpense), pending: pendingList },
      m6: { expense: m6Metric(m6.expense), income: m6Metric(m6.income) },
      vsM6: { expense: diff(expense, m6.expense), income: diff(income, m6.income) }
    });
  }
  /**
   * GET /api/analytics/flow?from&to&by=day|month|category&currency (M1, M6, M13; corte 6).
   * Solo movimientos `normal` (sin transferencias ni ajustes). Mapa de categorías y estado de
   * resultados salen de la misma agregación, así que comparten el total de gastos.
   */
  getFlow(userId, { from, to, by = 'category', currency } = {}, now = new Date()) {
    if (!['day', 'month', 'category'].includes(by)) throw httpError('El parámetro "by" debe ser day, month o category.', 400, 'by');
    const requested = String(currency || userRepository.getBaseCurrency(userId)).toUpperCase();
    if (!rates.SYMBOLS.includes(requested)) throw httpError(`Moneda no soportada: ${requested}.`, 400, 'currency');
    let cur = requested;
    const timezone = userRepository.getTimezone(userId);
    const today = dates.localDay(now, timezone);
    const period = this._period(from, to, today);

    let estimated = false;
    let txs = transactionRepository.getAll(userId).filter((t) => t.kind === 'normal').map((t) => ({ ...t, day: t.date.slice(0, 10) }));
    if (cur !== 'PEN') {
      const factorOf = this._rateReader(cur);
      const factors = txs.map((t) => factorOf(t.day, 'PEN'));
      if (factors.some((f) => !f)) { cur = 'PEN'; estimated = true; }
      else {
        estimated = factors.some((f) => f.estimated);
        txs = txs.map((t, i) => ({ ...t, amount: t.amount * factors[i].rate }));
      }
    }
    const inRange = (list, a, b) => list.filter((t) => t.day >= a && t.day <= b);
    const expenses = txs.filter((t) => t.type === 'expense');
    const incomes = txs.filter((t) => t.type === 'income');
    const head = {
      currency: cur,
      ...(cur !== requested ? { requestedCurrency: requested, fxUnavailable: true } : {}),
      estimated,
      timezone,
      today,
      period: { from: period.from, to: period.to, isMonth: dates.isNaturalMonth(period.from, period.to) },
      by
    };

    if (by === 'day') {
      if (dates.daysBetween(period.from, period.to) > 800) throw httpError('El rango máximo para by=day es de 800 días.', 400, 'to');
      const map = new Map();
      for (const t of inRange(txs, period.from, period.to)) {
        const row = map.get(t.day) || { day: t.day, income: 0, expense: 0 };
        row[t.type === 'income' ? 'income' : 'expense'] += t.amount;
        map.set(t.day, row);
      }
      const series = [];
      for (let d = period.from; d <= period.to; d = dates.addDays(d, 1)) {
        const r = map.get(d) || { day: d, income: 0, expense: 0 };
        series.push({ day: d, income: round2(r.income), expense: round2(r.expense), net: round2(r.income - r.expense) });
      }
      return sanitize({ ...head, series });
    }

    if (by === 'month') {
      const last = dates.monthOf(period.to);
      const out = [];
      for (let ym = dates.monthOf(period.from); ym <= last; ym = dates.addMonths(ym, 1)) {
        const a = ym === dates.monthOf(period.from) ? period.from : dates.monthStart(ym);
        const b = ym === last ? period.to : dates.monthEnd(ym);
        const income = sum(inRange(incomes, a, b));
        const expense = sum(inRange(expenses, a, b));
        out.push({ month: ym, income: round2(income), expense: round2(expense), net: round2(income - expense) });
      }
      return sanitize({ ...head, months: out });
    }

    // by=category: mapa de categorías (M1 por categoría, M6 por categoría) + estado de resultados
    const cats = categoryRepository.list(userId);
    const byId = new Map(cats.map((c) => [c.id, c]));
    // Todo gasto pertenece a una categoría: si no se resuelve, a «Sin categoría» de su grupo (R7/C5.1).
    const keyOf = (t) => {
      const c = byId.get(t.categoryId);
      if (c) return c.id;
      let def = cats.find((x) => x.is_default && x.group === t.category);
      if (!def) {
        const d = categoryRepository.get(userId, categoryRepository.uncategorized(userId, t.category));
        if (d) { def = d; cats.push(d); byId.set(d.id, d); }
      }
      return def ? def.id : `u:${t.category}`;
    };
    const catInfo = (key, sample) => {
      const c = byId.get(key);
      return c ? { id: c.id, name: c.name, group: c.group, isDefault: c.is_default } : { id: null, name: null, group: sample.category, isDefault: true };
    };
    const sumBy = (list) => {
      const m = new Map();
      for (const t of list) {
        const k = keyOf(t);
        const e = m.get(k) || { total: 0, sample: t };
        e.total += t.amount;
        m.set(k, e);
      }
      return m;
    };
    const cur_ = sumBy(inRange(expenses, period.from, period.to));

    // Período anterior: el mes anterior si es un mes natural; si no, el tramo previo de igual longitud
    const isMonth = dates.isNaturalMonth(period.from, period.to);
    const span = dates.daysBetween(period.from, period.to) + 1;
    const prev = isMonth
      ? { from: dates.monthStart(dates.addMonths(dates.monthOf(period.from), -1)), to: dates.monthEnd(dates.addMonths(dates.monthOf(period.from), -1)) }
      : { from: dates.addDays(period.from, -span), to: dates.addDays(period.from, -1) };
    const prevMap = sumBy(inRange(expenses, prev.from, prev.to));

    // M6: media de hasta 3 meses completos anteriores al período, desde el primer dato
    const firstDay = txs.length ? txs.reduce((min, t) => (t.day < min ? t.day : min), txs[0].day) : null;
    const periodMonth = dates.monthOf(period.from);
    const months = [1, 2, 3].map((n) => dates.addMonths(periodMonth, -n)).filter((ym) => firstDay && dates.monthEnd(ym) >= firstDay);
    const m6Map = sumBy(expenses.filter((t) => months.includes(dates.monthOf(t.day))));
    const m6Of = (key) => (months.length ? (m6Map.get(key)?.total || 0) / months.length : null);
    const m6Income = months.length ? sum(incomes.filter((t) => months.includes(dates.monthOf(t.day)))) / months.length : null;

    const keys = new Set([...cur_.keys(), ...prevMap.keys(), ...m6Map.keys()]);
    const rawTotal = sum(inRange(expenses, period.from, period.to));
    const categories = [...keys].map((key) => {
      const sample = (cur_.get(key) || prevMap.get(key) || m6Map.get(key)).sample;
      const expense = cur_.get(key)?.total || 0;
      const m6 = m6Of(key);
      return {
        ...catInfo(key, sample),
        expense: round2(expense),
        share: rawTotal > 0 ? round1((expense / rawTotal) * 100) : null,
        previous: round2(prevMap.get(key)?.total || 0),
        m6: m6 === null ? null : round2(m6),
        vsM6: m6 !== null && m6 > 0 ? round1(((expense - m6) / m6) * 100) : null
      };
    }).sort((a, b) => b.expense - a.expense || String(a.name).localeCompare(String(b.name)));

    // El total es la suma de lo mostrado (categorías ya redondeadas): mapa y estado de resultados coinciden al céntimo.
    const total = round2(categories.reduce((a, c) => a + c.expense, 0));
    const income = sum(inRange(incomes, period.from, period.to));
    const prevExpense = sum(inRange(expenses, prev.from, prev.to));
    const prevIncome = sum(inRange(incomes, prev.from, prev.to));
    const m6Expense = months.length ? sum(expenses.filter((t) => months.includes(dates.monthOf(t.day)))) / months.length : null;
    const groups = ['needs', 'wants', 'savings'].map((key) => {
      const list = categories.filter((c) => c.group === key);
      const g = (f) => list.reduce((acc, c) => acc + (c[f] || 0), 0);
      return {
        key,
        expense: round2(g('expense')),
        previous: round2(g('previous')),
        m6: months.length ? round2(g('m6')) : null,
        categories: list
      };
    });

    // M13: gasto medio diario (mismo cálculo que el Resumen)
    const lastDay = period.to < today ? period.to : today;
    const elapsed = dates.daysBetween(period.from, lastDay) + 1;

    return sanitize({
      ...head,
      total: round2(total),
      elapsedDays: Math.max(elapsed, 0),
      avgDailyExpense: elapsed > 0 ? metric(round2(total / elapsed)) : metric(NaN, 'no_data'),
      categories,
      statement: {
        previousPeriod: prev,
        monthsAveraged: months.length,
        income: { value: round2(income), previous: round2(prevIncome), m6: m6Income === null ? null : round2(m6Income) },
        expense: { value: round2(total), previous: round2(prevExpense), m6: m6Expense === null ? null : round2(m6Expense) },
        net: round2(income - total),
        groups
      }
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
      const accounts = this._accounts(userId);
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
    let accounts = this._accounts(userId);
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
    if (dates.daysBetween(start, end) > MAX_RANGE_DAYS) throw httpError('El rango no puede superar 5 años.', 400, 'from');

    // M2 (todos los kinds: transfer y adjustment sí entran): una reconstrucción por petición, compartida por
    // las lecturas de variación, salud y proyección del dashboard. Tasas: fechas disponibles ordenadas.
    const ledger = this._ledger(userId, this._accounts(userId), end);
    const known = ledger.known;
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
      const led = ledger.series.get(a.id);
      // Antes de la apertura el saldo es 0; después, el acumulado reconstruido
      const series = days.map((d) => ({ date: d, value: round2(d < a.opening_date ? 0 : led.bal[dates.daysBetween(a.opening_date, d)]) }));
      return {
        id: a.id, name: a.name, kind: a.kind, currency: a.currency, archived: a.archived, is_default: a.is_default,
        balance: series[series.length - 1].value, value: null, series
      };
    });

    // Reparto por mayor resto (Hamilton) de `total` (centavos enteros) entre `shares` (centavos de origen),
    // proporcional a cada saldo (con signo). Determinista: empates por índice. Σ resultado = total exacto.
    const allocate = (total, shares) => {
      const n = shares.length;
      const sum = shares.reduce((x, y) => x + y, 0);
      // Total de origen 0 (p. ej. +5 y -5): el total convertido es 0 y todas las partes quedan en 0.
      if (sum === 0) return shares.map(() => 0);
      const sg = sum < 0 ? -1n : 1n;
      const T = BigInt(sum) * sg;
      const C = BigInt(total) * sg;
      const floors = []; const rems = [];
      let used = 0n;
      shares.forEach((x) => {
        const num = C * BigInt(x); // cuota = total*s_j/sum = C*s_j/T con T>0
        const q = num / T;
        let f = q; let r = num - q * T;
        if (r < 0n) { f -= 1n; r += T; }
        floors.push(f); rems.push(r); used += f;
      });
      let left = Number(BigInt(total) - used);
      const order = [...Array(n).keys()].sort((x, y) => (rems[x] === rems[y] ? x - y : rems[x] > rems[y] ? -1 : 1));
      const out = floors.map(Number);
      for (let k = 0; left > 0 && k < n; k += 1, left -= 1) out[order[k]] += 1;
      return out;
    };

    // Valor convertido por posición y fecha: por divisa se convierte el total de centavos UNA vez y se reparte.
    const netCents = days.map(() => 0);
    const valueAt = positions.map(() => days.map(() => null));
    days.forEach((day, i) => {
      const groups = new Map();
      positions.forEach((p, k) => {
        if (!groups.has(p.currency)) groups.set(p.currency, []);
        groups.get(p.currency).push(k);
      });
      for (const [cur, idx] of groups) {
        const r = rateFor(day, cur);
        if (!r) { fxUnavailable = true; continue; }
        if (i === days.length - 1 && !r.exact) estimated = true;
        const sh = idx.map((k) => cents(positions[k].series[i].value));
        const total = cents((sh.reduce((x, y) => x + y, 0) / 100) * r.rate);
        const parts = allocate(total, sh);
        idx.forEach((k, j) => { valueAt[k][i] = parts[j]; netCents[i] += parts[j]; });
      }
    });
    const last = days.length - 1;
    positions.forEach((p, k) => { p.value = valueAt[k][last] === null ? null : valueAt[k][last] / 100; });
    // R8: lo apartado en metas y el disponible de cada posición (no cambia ninguna cifra de patrimonio)
    const allocated = goalRepository.allocatedByAccount(userId);
    positions.forEach((p) => {
      p.allocated = round2(allocated.get(p.id) || 0);
      p.available = round2(p.balance - p.allocated);
      p.shortfall = p.allocated > 0 && p.balance < p.allocated ? round2(p.allocated - Math.max(p.balance, 0)) : 0;
    });
    const sumKinds = (kinds) => positions.reduce((acc, p, k) => (kinds.includes(p.kind) ? acc + (valueAt[k][last] || 0) : acc), 0) / 100;
    const netSeries = days.map((date, i) => ({ date, value: netCents[i] / 100 }));
    const liquidity = sumKinds(['cash', 'bank']);
    // M4 diaria (Σ cash+bank convertida) y velas mensuales: apertura = saldo del primer día del mes en la serie,
    // cierre = el del último, máximo/mínimo = mayor/menor saldo diario de M4 en el mes (S5)
    const liqSeries = days.map((date, i) => ({
      date,
      value: positions.reduce((acc, p, k) => (['cash', 'bank'].includes(p.kind) ? acc + (valueAt[k][i] || 0) : acc), 0) / 100
    }));
    const candles = [];
    for (const pt of liqSeries) {
      const ym = pt.date.slice(0, 7);
      const c = candles[candles.length - 1];
      if (c && c.month === ym) {
        c.close = pt.value; c.high = Math.max(c.high, pt.value); c.low = Math.min(c.low, pt.value); c.to = pt.date;
      } else {
        candles.push({ month: ym, from: pt.date, to: pt.date, open: pt.value, close: pt.value, high: pt.value, low: pt.value });
      }
    }
    const reserve = sumKinds(['savings']);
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
      liquidity: { value: round2(liquidity), series: liqSeries, candles },
      reserve: { value: round2(reserve) },
      accounts: positions,
      exposure
    });
  }

  _resolveBase(userId, currency) {
    const base = String(currency || userRepository.getBaseCurrency(userId)).toUpperCase();
    if (!rates.SYMBOLS.includes(base)) throw httpError(`Moneda no soportada: ${base}.`, 400, 'currency');
    return base;
  }

  /** R0: tasas de los días que usan R9 y M7–M9 (nunca lanza; la lectura estima). */
  async prepareVariationRates(userId, { from, to, currency } = {}, now = new Date()) {
    try {
      const base = String(currency || userRepository.getBaseCurrency(userId)).toUpperCase();
      const today = dates.localDay(now, userRepository.getTimezone(userId));
      const period = this._period(from, to, today);
      const accounts = this._accounts(userId);
      if (!accounts.some((a) => a.currency !== base)) return;
      const days = [dates.addDays(period.from, -1), period.from, period.to];
      for (const a of accounts) if (a.opening_date >= period.from && a.opening_date <= period.to) days.push(a.opening_date);
      let ym = dates.addMonths(dates.monthOf(period.from), -1);
      for (let i = 0; i < 3; i++, ym = dates.addMonths(ym, -1)) days.push(dates.monthEnd(ym));
      const tx = db.prepare(`SELECT DISTINCT substr(date, 1, 10) AS d FROM transactions
        WHERE user_id = ? AND substr(date, 1, 10) BETWEEN ? AND ? LIMIT 120`).all(userId, period.from, period.to);
      for (const r of tx) days.push(r.d);
      await rates.ensureDaysBounded(days);
    } catch { /* la lectura estima */ }
  }

  /**
   * GET /api/analytics/variation?from&to&currency → R9 (cascada de la variación del patrimonio) y balance
   * a fin de período. El patrimonio sale de getBalances (M3), igual que el gráfico, y el efecto cambiario
   * es el residuo, así que la cascada cuadra por construcción. `now` es inyectable.
   */
  getVariation(userId, { from, to, currency } = {}, now = new Date()) {
    const base = this._resolveBase(userId, currency);
    const timezone = userRepository.getTimezone(userId);
    const today = dates.localDay(now, timezone);
    const period = this._period(from, to, today);
    const before = dates.addDays(period.from, -1);
    const snap = (day) => this.getBalances(userId, { from: day, to: day, currency: base }, now);
    const initial = snap(before);
    const final = snap(period.to);
    const readRate = this._rateReader(base);
    const convert = (amount, cur, day) => {
      const r = readRate(day, cur);
      return r ? { value: amount * r.rate, estimated: r.estimated } : { value: amount, estimated: true, missing: true };
    };
    let estimated = Boolean(initial.estimated || final.estimated);
    let fxUnavailable = Boolean(initial.fxUnavailable || final.fxUnavailable);
    const note = (c) => { if (c.estimated) estimated = true; if (c.missing) fxUnavailable = true; return c.value; };

    const rows = db.prepare(`SELECT substr(t.date, 1, 10) AS d, t.kind, t.type, t.category, t.account_amount AS amt, a.currency AS cur
      FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = ? AND substr(t.date, 1, 10) BETWEEN ? AND ?`).all(userId, period.from, period.to);
    const flow = { income: 0, needs: 0, wants: 0, savings: 0 };
    let adjustments = 0;
    for (const r of rows) {
      if (r.kind === 'adjustment') adjustments += note(convert(r.amt, r.cur, r.d));
      else if (r.kind === 'normal') {
        const v = note(convert(Math.abs(r.amt), r.cur, r.d));
        if (r.type === 'income') flow.income += v;
        else if (flow[r.category] !== undefined) flow[r.category] += v;
      }
    }
    let openings = 0;
    for (const a of this._accounts(userId)) {
      if (a.opening_date >= period.from && a.opening_date <= period.to) openings += note(convert(a.opening_balance, a.currency, a.opening_date));
    }
    const r2 = { income: round2(flow.income), needs: round2(flow.needs), wants: round2(flow.wants), savings: round2(flow.savings), adjustments: round2(adjustments), openings: round2(openings) };
    const pi = initial.net.value;
    const pf = final.net.value;
    const netFlow = round2(r2.income - r2.needs - r2.wants - r2.savings);
    const variation = round2(pf - pi);
    // Residuo: absorbe margen de cambios y diferencias de tasa (R9). Se calcula sobre las partes ya redondeadas.
    const fx = round2(pf - pi - netFlow - r2.adjustments - r2.openings);
    const steps = [
      { key: 'initial', value: pi, kind: 'total' },
      { key: 'income', value: r2.income },
      { key: 'needs', value: -r2.needs },
      { key: 'wants', value: -r2.wants },
      { key: 'savings', value: -r2.savings },
      { key: 'adjustments', value: r2.adjustments },
      { key: 'openings', value: r2.openings },
      { key: 'fx', value: fx },
      { key: 'final', value: pf, kind: 'total' }
    ];

    // Balance a fin de período: activos por tipo de cuenta, pasivos (credit) y patrimonio
    const shown = final.accounts.filter((a) => !a.archived || a.balance !== 0);
    const mk = (a) => ({ id: a.id, name: a.name, kind: a.kind, currency: a.currency, balance: a.balance, value: a.value });
    const assets = ['cash', 'bank', 'savings'].map((kind) => {
      const list = shown.filter((a) => a.kind === kind).map(mk);
      return { kind, accounts: list, total: round2(list.reduce((acc, a) => acc + (a.value || 0), 0)) };
    }).filter((g) => g.accounts.length);
    const liabilityList = shown.filter((a) => a.kind === 'credit').map(mk);
    const liabilities = { accounts: liabilityList, total: round2(liabilityList.reduce((acc, a) => acc + (a.value || 0), 0)) };

    return sanitize({
      currency: base, estimated, ...(fxUnavailable ? { fxUnavailable: true } : {}), timezone, today,
      period: { from: period.from, to: period.to },
      initial: pi, final: pf, variation,
      flow: { income: r2.income, needs: r2.needs, wants: r2.wants, savings: r2.savings, net: netFlow },
      adjustments: r2.adjustments, openings: r2.openings, fx,
      steps,
      balance: { date: period.to, assets, liabilities, net: pf }
    });
  }

  /**
   * GET /api/analytics/health?from&to&currency → M7 (tasa de ahorro), M8 (meses de colchón) y M9 (deuda sobre
   * ingreso), cada uno con su media de 3 meses (`avg`) y la diferencia (`diff`). Sin denominador:
   * { value: null, reason } (nunca NaN ni Infinity). `now` es inyectable.
   */
  getHealth(userId, { from, to, currency } = {}, now = new Date()) {
    const base = this._resolveBase(userId, currency);
    const timezone = userRepository.getTimezone(userId);
    const today = dates.localDay(now, timezone);
    const period = this._period(from, to, today);
    const readRate = this._rateReader(base);
    const pm = dates.monthOf(period.from);
    // Solo se leen los movimientos que usan las cifras: el período y los 3 meses anteriores (con 10 000 movimientos
    // en varios años, leerlos todos era lo más caro de la petición); el primer movimiento sale de un MIN aparte.
    const rows = db.prepare(`SELECT t.id, substr(t.date, 1, 10) AS d, t.type, t.category, t.account_amount AS amt, a.currency AS cur
      FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = ? AND t.kind = 'normal' AND t.date >= ? AND t.date < ?`)
      .all(userId, dates.monthStart(dates.addMonths(pm, -3)), dates.addDays(period.to, 1)).map((r) => {
      const c = readRate(r.d, r.cur);
      return { ...r, v: Math.abs(r.amt) * (c ? c.rate : 1) };
    });
    const accounts = this._accounts(userId);
    const firstOpen = accounts.length ? this._firstOpening(accounts, today) : null;
    const firstTx = db.prepare(`SELECT MIN(substr(t.date, 1, 10)) AS d FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = ? AND t.kind = 'normal'`).get(userId)?.d || null;
    const firstDay = [firstOpen, firstTx].filter(Boolean).sort()[0] || null;
    const prior = [1, 2, 3].map((n) => dates.addMonths(pm, -n)).filter((ym) => firstDay && dates.monthEnd(ym) >= firstDay);
    const inMonth = (ym) => rows.filter((r) => dates.monthOf(r.d) === ym);
    const totals = (list) => {
      const t = { income: 0, needs: 0, wants: 0, total: 0 };
      for (const r of list) {
        if (r.type === 'income') t.income += r.v;
        else { t.total += r.v; if (r.category === 'needs' || r.category === 'wants') t[r.category] += r.v; }
      }
      return t;
    };
    const cur = totals(rows.filter((r) => r.d >= period.from && r.d <= period.to));
    const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
    const build = (value, avg, reason, digits = 1) => {
      if (!Number.isFinite(value)) return { value: null, reason: reason || 'no_data', avg: null, diff: null };
      const k = 10 ** digits;
      const rd = (n) => Math.round(n * k) / k;
      const a = Number.isFinite(avg) ? rd(avg) : null;
      return { value: rd(value), avg: a, diff: a === null ? null : rd(value - avg) };
    };

    // M7
    const rate = (t) => (t.income > 0 ? ((t.income - t.needs - t.wants) / t.income) * 100 : null);
    const m7Avg = mean(prior.map((ym) => rate(totals(inMonth(ym)))).filter((x) => x !== null));
    const m7 = cur.income > 0 ? build(rate(cur), m7Avg) : build(NaN, null, 'zero_income');

    // M6 (media de hasta 3 meses): gasto e ingreso
    const m6Expense = prior.length ? mean(prior.map((ym) => totals(inMonth(ym)).total)) : null;
    const m6Income = prior.length ? mean(prior.map((ym) => totals(inMonth(ym)).income)) : null;

    // Saldos: a fin del período y a fin de cada mes anterior (solo con cuentas abiertas)
    const snap = (day) => this.getBalances(userId, { from: day, to: day, currency: base }, now);
    const end = snap(period.to);
    const ends = prior.map((ym) => dates.monthEnd(ym)).filter((d) => firstOpen && d >= firstOpen).map(snap);
    const debtOf = (b) => b.accounts.filter((a) => a.kind === 'credit').reduce((acc, a) => acc + Math.max(0, -(a.value || 0)), 0);

    // M8
    let m8;
    if (m6Expense === null) m8 = build(NaN, null, 'no_history');
    else if (!(m6Expense > 0)) m8 = build(NaN, null, 'no_data');
    else m8 = build((end.liquidity.value + end.reserve.value) / m6Expense, mean(ends.map((b) => (b.liquidity.value + b.reserve.value) / m6Expense)));

    // M9: ingreso planificado (o M6 del ingreso) como denominador
    const prefs = userRepository.getPreferences(userId);
    let denom = null;
    if (prefs.planned_income > 0) {
      const c = rates.rateOn(period.to, prefs.planned_income_currency, base, 'read');
      denom = prefs.planned_income * (c ? c.rate : 1);
    } else if (m6Income > 0) denom = m6Income;
    let m9;
    if (denom === null) m9 = build(NaN, null, m6Income === null ? 'no_history' : 'zero_income');
    else m9 = build((debtOf(end) / denom) * 100, mean(ends.map((b) => (debtOf(b) / denom) * 100)));

    // M10: gasto fijo = gastos de plantillas recurrentes (confirmados + pendientes del período) y su % sobre el ingreso
    const linked = recurringRepository.confirmedTransactionIds(userId);
    const fixedOf = (list) => list.filter((r) => r.type === 'expense' && linked.has(r.id)).reduce((acc, r) => acc + r.v, 0);
    const pendingFixed = recurringService.pending(userId, { currency: base, now })
      .filter((p) => p.type === 'expense' && p.due >= period.from && p.due <= period.to).reduce((acc, p) => acc + p.value, 0);
    const confirmedFixed = fixedOf(rows.filter((r) => r.d >= period.from && r.d <= period.to));
    const fixedTotal = confirmedFixed + pendingFixed;
    const hasRecurring = recurringRepository.list(userId).some((t) => t.type === 'expense');
    const fixedRate = (list, extra) => { const t = totals(list); return t.income > 0 ? ((fixedOf(list) + extra) / t.income) * 100 : null; };
    const m10Avg = mean(prior.map((ym) => fixedRate(inMonth(ym), 0)).filter((x) => x !== null));
    let m10;
    // Decisión (corte 11): se conserva el motivo propio `no_recurring` (traducido en `reason.no_recurring`) en vez
    // de `no_data`, porque la puesta en marcha (S8) distingue «faltan tus pagos fijos» de «faltan datos» para
    // enlazar al Calendario con «Añade tus pagos fijos».
    if (!hasRecurring) m10 = build(NaN, null, 'no_recurring');
    else if (!(cur.income > 0)) m10 = build(NaN, null, 'zero_income');
    else m10 = build((fixedTotal / cur.income) * 100, m10Avg);
    const fixedShare = { ...m10, amount: round2(fixedTotal), confirmed: round2(confirmedFixed), pending: round2(pendingFixed), income: round2(cur.income) };

    return sanitize({
      currency: base, estimated: Boolean(end.estimated), ...(end.fxUnavailable ? { fxUnavailable: true } : {}), timezone, today,
      period: { from: period.from, to: period.to }, monthsAveraged: prior.length,
      savingsRate: m7, cushion: m8, debtToIncome: m9, fixedShare
    });
  }

  /**
   * M12b: ritmo no recurrente operativo — media diaria (en `base`) de los gastos normales de cuentas cash y bank
   * que no generó un recurrente, en los últimos 90 días (o los que haya).
   */
  _operativeDailyRate(userId, base, today, recurringIds) {
    const first = db.prepare("SELECT MIN(substr(date, 1, 10)) AS d FROM transactions WHERE user_id = ? AND kind = 'normal'").get(userId)?.d;
    if (!first) return 0;
    const start = dates.addDays(today, -89) > first ? dates.addDays(today, -89) : first;
    const rows = db.prepare(`SELECT t.id, substr(t.date, 1, 10) AS d, t.account_amount AS amt, a.currency AS cur
      FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = ? AND t.kind = 'normal' AND t.type = 'expense' AND a.kind IN ('cash', 'bank')
        AND substr(t.date, 1, 10) BETWEEN ? AND ?`).all(userId, start, today);
    let total = 0;
    const readRate = this._rateReader(base);
    for (const r of rows) {
      if (recurringIds.has(r.id)) continue;
      const c = readRate(r.d, r.cur);
      total += Math.abs(r.amt) * (c ? c.rate : 1);
    }
    return total / (dates.daysBetween(start, today) + 1);
  }

  /**
   * M11 proyección de saldo: M4 de hoy, día a día hasta 60 días, con los recurrentes pendientes de cuentas
   * operativas (cash y bank) en su fecha (los vencidos, hoy) y menos M12b cada día siguiente. Un recurrente de una
   * tarjeta o de ahorro no cambia la liquidez; una transferencia solo mueve lo que sale o entra en una cuenta
   * operativa (el pago de la tarjeta reduce M11 una vez). Siempre parte de hoy. Incluye el primer día bajo el
   * umbral de saldo bajo en los próximos 14 días (`low`). `now` es inyectable.
   */
  getProjection(userId, { currency } = {}, now = new Date()) {
    const base = this._resolveBase(userId, currency);
    const timezone = userRepository.getTimezone(userId);
    const today = dates.localDay(now, timezone);
    const bal = this.getBalances(userId, { from: today, to: today, currency: base }, now);
    const operative = new Set(bal.accounts.filter((a) => a.kind === 'cash' || a.kind === 'bank').map((a) => a.id));
    const pending = recurringService.pending(userId, { currency: base, now });
    const daily = this._operativeDailyRate(userId, base, today, recurringRepository.confirmedTransactionIds(userId));
    const delta = new Map();
    const add = (day, n) => delta.set(day, (delta.get(day) || 0) + n);
    for (const p of pending) {
      const day = p.due < today ? today : p.due;
      if (p.type === 'income' && operative.has(p.account_id)) add(day, p.value);
      else if (p.type === 'expense' && operative.has(p.account_id)) add(day, -p.value);
      else if (p.type === 'transfer') {
        if (operative.has(p.account_id)) add(day, -p.value);
        if (operative.has(p.to_account_id)) add(day, p.value);
      }
    }
    const threshold = userRepository.getLowBalanceThreshold(userId);
    const series = [];
    let value = bal.liquidity.value;
    let low = null;
    for (let i = 0; i <= 60; i++) {
      const date = dates.addDays(today, i);
      if (i > 0) value -= daily;
      value += delta.get(date) || 0;
      series.push({ date, value: round2(value) });
      if (low === null && i <= 14 && round2(value) < threshold) low = { date, value: round2(value) };
    }
    return sanitize({
      currency: base, estimated: Boolean(bal.estimated), ...(bal.fxUnavailable ? { fxUnavailable: true } : {}), timezone, today,
      liquidity: bal.liquidity.value, dailyRate: round2(daily), threshold, low, series, pending
    });
  }

  /**
   * GET /api/analytics/calendar?month=YYYY-MM&currency (S7): un solo Calendario. Los días pasados (y hoy) traen
   * M1 (ingreso y gasto del día); los futuros, los recurrentes pendientes y el saldo previsto M11; todos los días
   * del mes traen sus recurrentes (pendiente, confirmado u omitido). Más M10 del mes y la lista de pendientes.
   */
  getCalendar(userId, { month, currency } = {}, now = new Date()) {
    const base = this._resolveBase(userId, currency);
    const today = dates.localDay(now, userRepository.getTimezone(userId));
    const ym = month === undefined || month === '' ? dates.monthOf(today) : month;
    if (typeof ym !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) throw httpError('El parámetro "month" debe ser YYYY-MM.', 400, 'month');
    const from = dates.monthStart(ym);
    const to = dates.monthEnd(ym);
    const flow = this.getFlow(userId, { from, to, by: 'day', currency: base }, now);
    const cur = flow.currency;
    const projection = this.getProjection(userId, { currency: cur }, now);
    const health = this.getHealth(userId, { from, to, currency: cur }, now);
    const balanceOf = new Map(projection.series.map((p) => [p.date, p.value]));
    const itemsOf = new Map();
    for (const t of recurringRepository.list(userId)) {
      const run = recurringRepository.run(t.id, ym);
      if (!run && ym < dates.monthOf(today)) continue; // un mes pasado sin ejecución ya no es accionable
      const due = dates.dueDate(ym, t.day_of_month);
      const r = rates.rateOn(today, t.currency, cur, 'read');
      const item = {
        template_id: t.id, description: t.description, type: t.type, due, amount: t.amount, currency: t.currency,
        account_id: t.account_id, to_account_id: t.to_account_id, value: round2(t.amount * (r ? r.rate : 1)),
        status: run ? run.status : 'pending', overdue: !run && due < today
      };
      itemsOf.set(due, [...(itemsOf.get(due) || []), item]);
    }
    const days = flow.series.map((d) => ({
      day: d.day,
      state: d.day < today ? 'past' : d.day === today ? 'today' : 'future',
      ...(d.day <= today ? { income: d.income, expense: d.expense, net: d.net } : {}),
      balance: d.day >= today && balanceOf.has(d.day) ? balanceOf.get(d.day) : null,
      items: itemsOf.get(d.day) || []
    }));
    return sanitize({
      currency: cur, estimated: Boolean(flow.estimated || projection.estimated), ...(flow.fxUnavailable ? { fxUnavailable: true } : {}),
      timezone: flow.timezone, today, month: ym, from, to, days,
      maxExpense: Math.max(0, ...days.map((d) => d.expense || 0)),
      projection: { threshold: projection.threshold, low: projection.low, dailyRate: projection.dailyRate, liquidity: projection.liquidity, series: projection.series },
      pending: projection.pending,
      fixed: health.fixedShare
    });
  }
}

module.exports = new AnalyticsService();
