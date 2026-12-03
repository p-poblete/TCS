// Centro de alertas único (S6). El servidor guarda y envía `type`, `scope`, `period` y `params`
// (datos, no texto): el cliente traduce con su i18n y enlaza al dato (S4). Una alerta es única
// por (usuario, tipo, ámbito, período), así que cada cruce avisa una sola vez en el mes.
const alertRepository = require('../repositories/alertRepository');
const accountRepository = require('../repositories/accountRepository');
const userRepository = require('../repositories/userRepository');
const categoryService = require('./categoryService');
const analyticsService = require('./analyticsService');
const recurringService = require('./recurringService');
const goalService = require('./goalService');
const fxService = require('./fxService');
const dates = require('../utils/dates');

const LEVEL = { limit_exceeded: 'danger', savings_low: 'warning', unreconciled: 'warning', estimated_rate: 'warning', goal_overdue: 'warning', fx_threshold: 'warning' };
const UNRECONCILED_DAYS = 30;
const LOW_BALANCE_DAYS = 14; // aviso de saldo bajo: próximos 14 días (M11)
const SAVINGS_MIN_DAY = 8; // E.5: el mes en curso solo avisa de ahorro bajo desde el día 8 (el mes anterior, completo, siempre)
const PAYMENT_DAYS = 3; // aviso de pago: próximos 3 días (R10)

class AlertService {
  /** Candidatas del usuario (sin escribir): [{ type, scope, period, params }]. */
  _candidates(userId, months, now) {
    const tz = userRepository.getTimezone(userId);
    const today = dates.localDay(now, tz);
    const current = dates.monthOf(today);
    const out = [];

    // R7: límites superados (categoría o grupo needs/wants) en cada mes tocado y en el mes en curso
    const limitMonths = [...new Set([current, ...months])];
    const savingsMonths = [current, dates.addMonths(current, -1)];
    for (const month of new Set([...limitMonths, ...savingsMonths])) {
      const data = categoryService.getBudgetCategories(userId, { month }, now);
      if (limitMonths.includes(month)) {
        for (const group of data.groups) {
          for (const c of group.categories) {
            if (c.exceeded) out.push({ type: 'limit_exceeded', scope: `category:${c.id}`, period: month, params: { category_id: c.id, name: c.name, group: group.key, spent: c.spent_in_limit_currency, limit: c.limit.amount, currency: c.limit.currency } });
          }
          // Con límites en el grupo, la alerta es la de la categoría que lo supera (una sola por cruce);
          // la del grupo solo existe cuando no hay límites y se compara el consumo total con la referencia.
          if (group.exceeded && group.limit === null) out.push({ type: 'limit_exceeded', scope: `group:${group.key}`, period: month, params: { group: group.key, spent: group.spent, limit: group.reference.value, currency: data.currency } });
        }
      }
      // R7: ahorro por debajo del objetivo en el mes en curso o al cierre (el mes anterior); por encima, nada
      if (savingsMonths.includes(month)) {
        const savings = data.groups.find((g) => g.key === 'savings');
        const tooEarly = month === current && Number(today.slice(8, 10)) < SAVINGS_MIN_DAY;
        if (data.tracked && savings.below && !tooEarly) out.push({ type: 'savings_low', scope: 'group:savings', period: month, params: { group: 'savings', spent: savings.spent, objective: savings.objective, currency: data.currency, closed: data.isClosed } });
      }
    }

    // R5: cuenta sin conciliar más de 30 días (desde la última conciliación o la apertura)
    for (const a of accountRepository.list(userId).filter((x) => !x.archived)) {
      const since = a.reconciled_at || a.opening_date;
      const days = dates.daysBetween(since, today);
      if (days > UNRECONCILED_DAYS) {
        out.push({ type: 'unreconciled', scope: `account:${a.id}`, period: dates.addDays(since, UNRECONCILED_DAYS), params: { account_id: a.id, name: a.name, since, days } });
      }
    }

    // M11: saldo bajo previsto en los próximos 14 días. Una por mes del primer día bajo (scope liquidez); el día
    // exacto va en params, así que desplazarlo dentro del mes no crea otra alerta.
    const projection = analyticsService.getProjection(userId, {}, now);
    if (projection.low) {
      out.push({ type: 'low_balance', scope: 'liquidez', period: dates.monthOf(projection.low.date), params: { date: projection.low.date, value: projection.low.value, threshold: projection.threshold, currency: projection.currency, days: LOW_BALANCE_DAYS } });
    }

    // R10: recurrentes de gasto o transferencia que vencen en los próximos 3 días (una por plantilla y mes)
    for (const p of projection.pending) {
      const ahead = dates.daysBetween(today, p.due);
      if (p.type === 'income' || ahead < 0 || ahead > PAYMENT_DAYS) continue;
      out.push({ type: 'payment_due', scope: `template:${p.template_id}`, period: p.period, params: { template_id: p.template_id, description: p.description, kind: p.type, amount: p.amount, currency: p.currency, due: p.due, days: ahead } });
    }

    // R8: meta vencida sin cumplir (una por meta; el período es su fecha límite)
    for (const g of goalService.overdue(userId, now)) {
      out.push({ type: 'goal_overdue', scope: `goal:${g.id}`, period: g.deadline, params: { goal_id: g.id, name: g.name, deadline: g.deadline, target: g.target, effective: g.effective, currency: g.currency } });
    }

    // R0: tasa estimada sin corregir (una por fecha)
    for (const day of alertRepository.estimatedDays(userId)) {
      out.push({ type: 'estimated_rate', scope: 'rate', period: day, params: { date: day } });
    }

    // C12.2: la tasa USD/PEN del día cruza el umbral «USD ≥ X» (una por día: el período es la fecha de la tasa)
    const fx = fxService.crossing(userId, now);
    if (fx) out.push({ type: 'fx_threshold', scope: 'fx:USD-PEN', period: fx.date, params: { pair: 'USD-PEN', rate: fx.rate, threshold: fx.threshold, date: fx.date } });
    return out;
  }

  /** C12.2: tras cada refresco del ticker, evalúa a los usuarios con umbral de USD activo. */
  evaluateFxUsers(io) {
    for (const u of userRepository.withFxThreshold()) this.evaluateInBackground(u.id, { io });
  }

  /**
   * Evalúa y guarda las alertas nuevas; si se pasa `io`, cada una nueva se emite a la sala del usuario.
   * `months`: meses (YYYY-MM) tocados por la escritura. Devuelve las alertas creadas. Nunca lanza.
   */
  async evaluate(userId, { io = null, months = [], now = new Date() } = {}) {
    try {
      await categoryService.prepareRates(userId);
      const created = [];
      // una sola reconstrucción de M2 y de las cuentas para todas las candidatas (memo por evaluación)
      for (const c of analyticsService.withMemo(() => this._candidates(userId, months, now))) {
        const row = alertRepository.insert(userId, c);
        if (row) created.push(row);
        if (row && c.type === 'unreconciled') alertRepository.supersede(userId, c.type, c.scope, c.period);
      }
      alertRepository.resolveRateAlerts(userId, alertRepository.estimatedDays(userId, 1000));
      if (io) for (const row of created) io.to(`user:${userId}`).emit('budget_alert', this.payload(row));
      return created;
    } catch (error) {
      console.error('alertService.evaluate:', error.message);
      return [];
    }
  }

  /** Lanza `evaluate` sin esperarlo (no retrasa la respuesta HTTP) y nunca deja una promesa sin capturar. */
  evaluateInBackground(userId, options) {
    this.evaluate(userId, options).catch((error) => console.error('alertService.evaluateInBackground:', error.message));
  }

  // Carga útil de la sala: datos estructurados; title/message en español solo por compatibilidad.
  payload(row) {
    return {
      id: `alert-${row.id}`,
      type: LEVEL[row.type] || 'warning',
      title: row.type === 'limit_exceeded' ? '🚨 Límite excedido' : '⚠️ Aviso',
      message: row.type,
      data: { kind: 'alert', alertId: row.id, type: row.type, scope: row.scope, period: row.period, params: row.params },
      timestamp: new Date().toLocaleTimeString()
    };
  }

  list(userId, query = {}) {
    return alertRepository.list(userId, { unread: query.unread === '1' || query.unread === 'true' });
  }

  read(userId, id) {
    const numeric = Number(id);
    const row = Number.isInteger(numeric) && numeric > 0 ? alertRepository.markRead(userId, numeric) : null;
    if (!row) throw Object.assign(new Error('Alerta no encontrada.'), { status: 404 });
    return row;
  }

  readAll(userId) {
    return { updated: alertRepository.markAllRead(userId) };
  }

  /** Mes (YYYY-MM) de un día guardado (parte de fecha del ISO). */
  monthOfDate(iso) {
    return typeof iso === 'string' && iso.length >= 7 ? iso.slice(0, 7) : null;
  }
}

module.exports = new AlertService();
