import { formatMoney, localeOf } from './formatters.js';

const fill = (text, params) =>
  Object.entries(params).reduce((acc, [k, v]) => acc.replace(`{{${k}}}`, () => String(v)), text);

// Mes «YYYY-MM» en el idioma activo (sin depender de la zona del navegador)
const monthLabel = (period, lang) => {
  const [y, m] = String(period).split('-').map(Number);
  if (!y || !m) return String(period);
  return new Intl.DateTimeFormat(localeOf(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
};

/** Normaliza una alerta del historial (GET /api/alerts) o de la sala (data.kind === 'alert') a { type, scope, period, params }. */
export const alertRecord = (alert) => {
  if (alert?.data?.kind === 'alert') return alert.data;
  return alert?.type && alert?.scope ? alert : null;
};

/**
 * Enlace al dato que provocó la alerta (S4): { path, search }.
 * Límite de categoría → esa categoría en Presupuesto; grupo y ahorro → su grupo; cuenta → Cuentas;
 * tasa estimada → los movimientos de ese día.
 */
export function alertLink(alert) {
  const r = alertRecord(alert);
  if (!r) return null;
  const p = r.period;
  if (r.type === 'limit_exceeded' && r.scope.startsWith('category:')) return { path: '/presupuesto', search: `?p=${p}&cat=${r.params.category_id}` };
  if (r.type === 'limit_exceeded' || r.type === 'savings_low') return { path: '/presupuesto', search: `?p=${p}&group=${r.params.group}` };
  if (r.type === 'unreconciled') return { path: '/cuentas', search: `?account=${r.params.account_id}` };
  if (r.type === 'low_balance') return { path: '/calendario', search: `?p=${r.params.date.slice(0, 7)}` };
  if (r.type === 'payment_due') return { path: '/calendario', search: `?p=${r.params.due.slice(0, 7)}` };
  if (r.type === 'goal_overdue') return { path: '/metas', search: '' };
  if (r.type === 'fx_threshold') return { path: '/divisas', search: '' };
  if (r.type === 'estimated_rate') return { path: '/movimientos', search: `?from=${r.params.date}&to=${r.params.date}` };
  return null;
}

/**
 * Compone título y mensaje de una alerta del servidor en el idioma activo.
 * `dictionaries` = { es, en } (los JSON de locales). Si la alerta no trae datos estructurados (servidor antiguo), usa su texto.
 */
export function composeAlert(alert, lang, dictionaries) {
  const d = alert?.data;
  const dict = (dictionaries[lang] || dictionaries.es)?.alerts;
  const rec = alertRecord(alert);
  if (rec && dict?.types) {
    const money = (n) => formatMoney(n, rec.params.currency, localeOf(lang));
    const group = (dictionaries[lang] || dictionaries.es)?.budget?.groups?.[rec.params.group] || rec.params.group;
    const month = monthLabel(rec.period, lang);
    if (rec.type === 'limit_exceeded' && rec.scope.startsWith('category:')) {
      return { title: fill(dict.types.limitCategory.title, { name: rec.params.name }), message: fill(dict.types.limitCategory.body, { spent: money(rec.params.spent), limit: money(rec.params.limit), month }) };
    }
    if (rec.type === 'limit_exceeded') {
      return { title: fill(dict.types.limitGroup.title, { group }), message: fill(dict.types.limitGroup.body, { spent: money(rec.params.spent), limit: money(rec.params.limit), month }) };
    }
    if (rec.type === 'savings_low') {
      const t = rec.params.closed ? dict.types.savingsClosed : dict.types.savingsLow;
      return { title: t.title, message: fill(t.body, { spent: money(rec.params.spent), objective: money(rec.params.objective), month }) };
    }
    if (rec.type === 'unreconciled') {
      return { title: fill(dict.types.unreconciled.title, { name: rec.params.name }), message: fill(dict.types.unreconciled.body, { days: rec.params.days, since: rec.params.since }) };
    }
    if (rec.type === 'low_balance') {
      return { title: dict.types.lowBalance.title, message: fill(dict.types.lowBalance.body, { date: rec.params.date, value: money(rec.params.value), threshold: money(rec.params.threshold) }) };
    }
    if (rec.type === 'payment_due') {
      const due = dict.types.paymentDue;
      const amount = money(rec.params.amount);
      return { title: fill(due.title, { description: rec.params.description }), message: rec.params.days === 0 ? fill(due.today, { amount }) : fill(due.body, { due: rec.params.due, days: rec.params.days, amount }) };
    }
    if (rec.type === 'goal_overdue') {
      const g = dict.types.goalOverdue;
      return { title: fill(g.title, { name: rec.params.name }), message: fill(g.body, { deadline: rec.params.deadline, effective: money(rec.params.effective), target: money(rec.params.target) }) };
    }
    if (rec.type === 'fx_threshold') {
      const rate = (n) => Number(n).toLocaleString(localeOf(lang), { minimumFractionDigits: 2, maximumFractionDigits: 4 });
      return { title: dict.types.fxThreshold.title, message: fill(dict.types.fxThreshold.body, { rate: rate(rec.params.rate), threshold: rate(rec.params.threshold), date: rec.params.date }) };
    }
    if (rec.type === 'estimated_rate') {
      return { title: dict.types.estimatedRate.title, message: fill(dict.types.estimatedRate.body, { date: rec.params.date }) };
    }
  }
  if (!d || !dict) return { title: alert?.title, message: alert?.message };

  if (d.kind === 'transaction') {
    const amount = formatMoney(d.amount, d.currency, localeOf(lang));
    return {
      title: d.type === 'expense' ? dict.expense : dict.income,
      message: fill(dict.registered, { description: d.description, amount })
    };
  }
  if (d.kind === 'limit') {
    return {
      title: d.category === 'needs' ? dict.limitNeeds : dict.limitWants,
      message: fill(dict.limitBody, { percent: d.percent })
    };
  }
  return { title: alert.title, message: alert.message };
}

// Gravedad para el icono y el color (direccion-visual §3): límite = crítica «!»; el resto = aviso «i»
export const alertLevel = (alert) => (alertRecord(alert)?.type === 'limit_exceeded' ? 'danger' : 'warning');
