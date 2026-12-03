// Categorías agrupadas y presupuesto mensual (R7, S9 del corte 5). Toda cifra se calcula aquí:
// el cliente solo la formatea. Conversiones: el consumo de una categoría con límite se compara en la
// divisa del límite, con cada gasto a la tasa de su fecha; para mostrarlo se pasa a la divisa principal
// con la tasa de hoy (barra y alerta usan el mismo cálculo).
const categoryRepository = require('../repositories/categoryRepository');
const userRepository = require('../repositories/userRepository');
const rates = require('./ratesService');
const dates = require('../utils/dates');

const GROUPS = ['needs', 'wants', 'savings'];
const REFERENCE = { needs: 0.5, wants: 0.3, savings: 0.2 };
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const httpError = (message, status, field) => Object.assign(new Error(message), { status, ...(field ? { field } : {}) });
const round2 = (n) => Math.round(n * 100) / 100;

class CategoryService {
  list(userId) {
    return categoryRepository.list(userId);
  }

  _owned(userId, id) {
    const numeric = Number(id);
    const found = Number.isInteger(numeric) && numeric > 0 ? categoryRepository.get(userId, numeric) : null;
    if (!found) throw httpError('Categoría no encontrada.', 404);
    return found;
  }

  _name(userId, raw, exceptId) {
    if (typeof raw !== 'string' || !raw.trim() || raw.trim().length > 40) throw httpError('El nombre es obligatorio (hasta 40 caracteres).', 400, 'name');
    const name = raw.trim();
    if (categoryRepository.nameTaken(userId, name, exceptId)) throw httpError('Ya existe una categoría con ese nombre.', 400, 'name');
    return name;
  }

  _limit(raw) {
    if (raw === null || raw === '') return null;
    const n = Number(raw);
    if (typeof raw === 'boolean' || !Number.isFinite(n) || n <= 0 || n > 1e12) throw httpError('El límite debe ser un número mayor a 0 (o null para quitarlo).', 400, 'monthly_limit');
    return round2(n);
  }

  _currency(raw, fallback) {
    const cur = String(raw ?? fallback).toUpperCase();
    if (!rates.SYMBOLS.includes(cur)) throw httpError(`Moneda no soportada: ${cur}.`, 400, 'currency');
    return cur;
  }

  create(userId, body = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError('Cuerpo inválido.', 400);
    if (!GROUPS.includes(body.group)) throw httpError('El grupo debe ser needs, wants o savings.', 400, 'group');
    const name = this._name(userId, body.name, 0);
    const monthlyLimit = body.monthly_limit === undefined ? null : this._limit(body.monthly_limit);
    const currency = this._currency(body.currency, userRepository.getBaseCurrency(userId));
    return categoryRepository.create(userId, { name, group: body.group, monthlyLimit, currency });
  }

  update(userId, id, body = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError('Cuerpo inválido.', 400);
    const current = this._owned(userId, id);
    if (body.group !== undefined && body.group !== current.group) throw httpError('El grupo de una categoría no se edita.', 400, 'group');
    const patch = {};
    if (body.name !== undefined) {
      if (current.is_default) throw httpError('«Sin categoría» no se renombra.', 400, 'name');
      patch.name = this._name(userId, body.name, current.id);
    }
    if (body.monthly_limit !== undefined) patch.monthlyLimit = this._limit(body.monthly_limit);
    if (body.currency !== undefined) patch.currency = this._currency(body.currency);
    if (body.archived !== undefined) {
      if (typeof body.archived !== 'boolean') throw httpError('«archived» debe ser verdadero o falso.', 400, 'archived');
      if (current.is_default && body.archived) throw httpError('«Sin categoría» no se archiva.', 400, 'archived');
      patch.archived = body.archived;
    }
    return categoryRepository.update(userId, current.id, patch);
  }

  /**
   * S8 (puesta en marcha): límites sugeridos repartiendo el ingreso planificado 50/30/20 entre las categorías
   * (no archivadas ni «Sin categoría») de cada grupo, en la divisa del ingreso planificado. Con `apply`, se
   * guardan solo en las categorías que aún no tienen límite (nunca pisa uno puesto por el usuario).
   */
  suggestLimits(userId, body = {}) {
    const planned = categoryRepository.getPlannedIncome(userId);
    if (!planned || !(planned.amount > 0)) throw httpError('Indica primero tu ingreso planificado.', 400, 'planned_income');
    const all = categoryRepository.list(userId).filter((c) => !c.is_default && !c.archived);
    const suggestions = [];
    for (const group of GROUPS) {
      const members = all.filter((c) => c.group === group);
      if (!members.length) continue;
      const each = round2((planned.amount * REFERENCE[group]) / members.length);
      if (!(each > 0)) continue;
      for (const c of members) suggestions.push({ id: c.id, name: c.name, group, limit: each, currency: planned.currency, current: c.monthly_limit });
    }
    let applied = 0;
    if (body && body.apply === true) {
      for (const s of suggestions) {
        if (s.current !== null) continue;
        categoryRepository.update(userId, s.id, { monthlyLimit: s.limit, currency: s.currency });
        applied += 1;
      }
    }
    return { currency: planned.currency, planned_income: planned.amount, suggestions, applied };
  }

  /** R1/R7: reexpresa límites e ingreso planificado a `to_currency` con la tasa de hoy. 503 sin tasa. */
  async reexpress(userId, body = {}) {
    const to = this._currency(body?.to_currency, '');
    const today = dates.localDay(new Date(), userRepository.getTimezone(userId));
    await rates.ensureDaysBounded([today]);
    const planned = categoryRepository.getPlannedIncome(userId);
    const used = new Set([...categoryRepository.list(userId).filter((c) => c.monthly_limit !== null).map((c) => c.currency), ...(planned ? [planned.currency] : [])]);
    const factors = new Map();
    for (const cur of used) {
      const f = rates.rateOn(today, cur, to, 'read');
      if (!f) throw httpError('No hay tipo de cambio disponible', 503);
      factors.set(cur, f.rate);
    }
    categoryRepository.reexpress(userId, to, (amount, cur) => amount * factors.get(cur), planned);
    return { currency: to, categories: categoryRepository.list(userId), planned_income: categoryRepository.getPlannedIncome(userId) };
  }

  /**
   * R0: si algún límite, el ingreso planificado o la divisa principal no están en PEN, pide (acotado) las tasas
   * que faltan (hoy y las fechas de los movimientos). Nunca lanza: si no llegan, la lectura estima.
   */
  async prepareRates(userId, currency) {
    try {
      const base = String(currency || userRepository.getBaseCurrency(userId)).toUpperCase();
      const planned = categoryRepository.getPlannedIncome(userId);
      const foreign = base !== 'PEN' || planned?.currency !== undefined && planned.currency !== 'PEN'
        || categoryRepository.list(userId).some((c) => c.monthly_limit !== null && c.currency !== 'PEN');
      if (!foreign) return;
      await rates.ensureDaysBounded([dates.localDay(new Date(), userRepository.getTimezone(userId))]);
      await rates.backfillUserBounded(userId);
    } catch { /* la lectura estima */ }
  }

  /**
   * GET /api/budget/categories?month=YYYY-MM&currency → presupuesto del mes natural por grupo y categoría.
   * `now` es inyectable para pruebas.
   */
  getBudgetCategories(userId, { month, currency } = {}, now = new Date()) {
    const base = String(currency || userRepository.getBaseCurrency(userId)).toUpperCase();
    if (!rates.SYMBOLS.includes(base)) throw httpError(`Moneda no soportada: ${base}.`, 400, 'currency');
    const tz = userRepository.getTimezone(userId);
    const today = dates.localDay(now, tz);
    const ym = month === undefined ? dates.monthOf(today) : month;
    if (typeof ym !== 'string' || !MONTH_RE.test(ym)) throw httpError('El parámetro "month" debe ser YYYY-MM.', 400, 'month');
    const from = dates.monthStart(ym);
    const to = dates.monthEnd(ym);
    const currentMonth = dates.monthOf(today);

    let estimated = false;
    let fxUnavailable = false;
    // Tasa from→to de un día (null si no hay ninguna): { rate }
    const cache = new Map();
    const factor = (day, a, b) => {
      if (a === b) return 1;
      const key = `${day}|${a}|${b}`;
      if (!cache.has(key)) {
        const f = rates.rateOn(day, a, b, 'read');
        if (f?.estimated) estimated = true;
        cache.set(key, f ? f.rate : null);
      }
      const value = cache.get(key);
      if (value === null) { fxUnavailable = true; return 1; }
      return value;
    };
    const toBaseToday = (value, cur) => value * factor(today, cur, base);

    const cats = categoryRepository.list(userId);
    const byId = new Map(cats.map((c) => [c.id, c]));
    const defaultOf = (group) => cats.find((c) => c.is_default && c.group === group);
    const expenses = categoryRepository.expenseRows(userId).map((r) => ({ ...r, cat: byId.get(r.categoryId) || defaultOf(r.category) || null }));
    const firstDay = categoryRepository.firstDay(userId);
    const months = [1, 2, 3].map((n) => dates.addMonths(ym, -n)).filter((m) => firstDay && dates.monthEnd(m) >= firstDay);

    // Consumo del mes y suma de los meses de referencia (M6), por categoría y por grupo
    const acc = new Map(); // id|group:<g> -> { limitCur, base, avg }
    const slot = (key) => { if (!acc.has(key)) acc.set(key, { limitCur: 0, base: 0, avg: 0 }); return acc.get(key); };
    for (const r of expenses) {
      const inMonth = r.day >= from && r.day <= to;
      const inAvg = months.includes(dates.monthOf(r.day));
      if (!inMonth && !inAvg) continue;
      const group = GROUPS.includes(r.category) ? r.category : null;
      if (!group) continue;
      const inBase = r.amount * factor(r.day, 'PEN', base);
      for (const key of [r.cat ? `c:${r.cat.id}` : `c:g:${group}`, `g:${group}`]) {
        const s = slot(key);
        if (inMonth) {
          s.base += inBase;
          if (key.startsWith('c:') && r.cat?.monthly_limit !== null && r.cat) s.limitCur += r.amount * factor(r.day, 'PEN', r.cat.currency);
        }
        if (inAvg) s.avg += inBase;
      }
    }
    const avgOf = (s) => (months.length ? { value: round2((s?.avg || 0) / months.length) } : { value: null, reason: 'no_history' });

    // Ingreso del mes (M1) y planificado
    const incomeMonth = categoryRepository.incomeRows(userId).filter((r) => r.day >= from && r.day <= to)
      .reduce((sum, r) => sum + r.amount * factor(r.day, 'PEN', base), 0);
    const plannedRaw = categoryRepository.getPlannedIncome(userId);
    const plannedBase = plannedRaw ? toBaseToday(plannedRaw.amount, plannedRaw.currency) : null;
    const refTotal = plannedBase !== null ? plannedBase : incomeMonth;

    // R7: transferencias netas a cuentas de ahorro (las internas entre ahorro no cuentan)
    const transfersNet = categoryRepository.transferPairs(userId)
      .filter((p) => p.day >= from && p.day <= to)
      .reduce((sum, p) => {
        const v = p.amount * factor(p.day, 'PEN', base);
        if (p.toKind === 'savings' && p.fromKind !== 'savings') return sum + v;
        if (p.fromKind === 'savings' && p.toKind !== 'savings') return sum - v;
        return sum;
      }, 0);

    let limitsTotal = 0;
    const groups = GROUPS.map((key) => {
      const own = cats.filter((c) => c.group === key && (!c.archived || (acc.get(`c:${c.id}`)?.base || 0) > 0));
      const categories = own.map((c) => {
        const s = acc.get(`c:${c.id}`);
        const limited = c.monthly_limit !== null && !c.archived;
        const spent = limited ? toBaseToday(s?.limitCur || 0, c.currency) : (s?.base || 0);
        const limitDisplay = limited ? toBaseToday(c.monthly_limit, c.currency) : null;
        if (limited) limitsTotal += limitDisplay;
        const pct = limited ? Math.round(((s?.limitCur || 0) / c.monthly_limit) * 100) : null;
        return {
          id: c.id, name: c.name, group: key, is_default: c.is_default, archived: c.archived,
          limit: limited ? { amount: c.monthly_limit, currency: c.currency } : null,
          limit_value: limitDisplay === null ? null : round2(limitDisplay),
          spent: round2(spent),
          spent_in_limit_currency: limited ? round2(s?.limitCur || 0) : null,
          pct,
          exceeded: limited && key !== 'savings' && round2(s?.limitCur || 0) > c.monthly_limit,
          avg3: avgOf(s)
        };
      }).filter((c) => !c.is_default || c.spent > 0 || c.limit);
      const limitedCats = categories.filter((c) => c.limit);
      const groupLimit = limitedCats.reduce((sum, c) => sum + c.limit_value, 0);
      const limitedSpent = limitedCats.reduce((sum, c) => sum + c.spent, 0);
      const transfers = key === 'savings' ? round2(transfersNet) : null;
      const total = (acc.get(`g:${key}`)?.base || 0) + (key === 'savings' ? transfersNet : 0);
      const reference = round2(refTotal * REFERENCE[key]);
      const hasLimits = limitedCats.length > 0;
      const objective = key === 'savings' ? (hasLimits ? round2(groupLimit) : reference) : null;
      return {
        key,
        reference: { value: reference, pct: REFERENCE[key] * 100, basis: plannedBase !== null ? 'planned' : 'income' },
        limit: hasLimits ? round2(groupLimit) : null,
        spent: round2(total),
        limited_spent: round2(limitedSpent),
        pct: hasLimits ? (groupLimit > 0 ? Math.round((limitedSpent / groupLimit) * 100) : null) : (reference > 0 ? Math.round((total / reference) * 100) : null),
        // needs/wants: con límites compara solo las categorías con límite; sin ellos, consumo total contra la referencia
        exceeded: key === 'savings' ? false : (hasLimits ? round2(limitedSpent) > round2(groupLimit) : (reference > 0 && round2(total) > reference)),
        // savings: el límite (o la referencia) es un objetivo mínimo
        objective,
        below: key === 'savings' ? Boolean(objective > 0 && round2(total) < objective) : false,
        avg3: avgOf(acc.get(`g:${key}`)),
        transfers_to_savings: transfers,
        categories
      };
    });

    const needsReexpress = cats.some((c) => c.monthly_limit !== null && !c.archived && c.currency !== base) || Boolean(plannedRaw && plannedRaw.currency !== base);
    return {
      month: ym,
      currency: base,
      today,
      isCurrentMonth: ym === currentMonth,
      isClosed: ym < currentMonth,
      tracked: Boolean(firstDay && firstDay <= to), // hay datos hasta ese mes (sin ellos no hay aviso de ahorro)
      ...(estimated ? { estimated: true } : {}),
      ...(fxUnavailable ? { fxUnavailable: true } : {}),
      planned_income: plannedRaw ? { amount: plannedRaw.amount, currency: plannedRaw.currency, value: round2(plannedBase) } : null,
      income_month: round2(incomeMonth),
      limits_total: round2(limitsTotal),
      // C5.7: sin asignar = ingreso planificado − Σ límites (negativo = sobreasignado)
      unassigned: plannedBase === null ? null : { value: round2(plannedBase - limitsTotal), over: round2(plannedBase - limitsTotal) < 0 },
      reexpress: { suggested: needsReexpress, currency: base },
      groups
    };
  }
}

module.exports = new CategoryService();
