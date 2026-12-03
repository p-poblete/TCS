// Recurrentes (R10): plantillas mensuales que el usuario confirma u omite mes a mes. Esta es la ÚNICA lista
// de recurrentes pendientes: la proyección del gasto a fin de mes (R10), M10 y M11 la usan, así que no pueden
// divergir. «Hoy» siempre es el día en users.timezone.
const recurringRepository = require('../repositories/recurringRepository');
const accountRepository = require('../repositories/accountRepository');
const categoryRepository = require('../repositories/categoryRepository');
const userRepository = require('../repositories/userRepository');
const budgetService = require('./budgetService');
const transferService = require('./transferService');
const rates = require('./ratesService');
const dates = require('../utils/dates');
const db = require('../database/db');

const MAX_AMOUNT = 1e12; // tope de importes (igual que cuentas y metas)
const HORIZON_DAYS = 60; // M11 mira hasta 60 días desde hoy
const TYPES = ['income', 'expense', 'transfer'];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const httpError = (message, status, field) => Object.assign(new Error(message), { status, ...(field ? { field } : {}) });
const round2 = (n) => Math.round(n * 100) / 100;

class RecurringService {
  _today(userId, now) {
    return dates.localDay(now, userRepository.getTimezone(userId));
  }

  _account(userId, raw, field) {
    const id = Number(raw);
    if (typeof raw === 'boolean' || !Number.isInteger(id) || id <= 0) throw httpError('La cuenta indicada no es válida.', 400, field);
    const account = accountRepository.get(userId, id);
    if (!account) throw httpError('Cuenta no encontrada.', 404, field);
    if (account.archived) throw httpError(`La cuenta «${account.name}» está archivada.`, 400, field);
    return account;
  }

  /** Valida el cuerpo de una plantilla y devuelve los datos listos para el repositorio. */
  _clean(userId, body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError('Cuerpo inválido.', 400);
    if (typeof body.description !== 'string' || !body.description.trim()) throw httpError('La descripción es obligatoria.', 400, 'description');
    if (body.description.trim().length > 120) throw httpError('La descripción admite hasta 120 caracteres.', 400, 'description');
    if (!TYPES.includes(body.type)) throw httpError('El tipo debe ser income, expense o transfer.', 400, 'type');
    const amount = Number(body.amount);
    if (typeof body.amount === 'boolean' || body.amount === '' || body.amount === null || !Number.isFinite(amount) || round2(amount) <= 0 || amount > MAX_AMOUNT) {
      throw httpError('El monto debe ser un número mayor a 0.', 400, 'amount');
    }
    const day = Number(body.day_of_month);
    if (typeof body.day_of_month === 'boolean' || !Number.isInteger(day) || day < 1 || day > 31) throw httpError('El día del mes debe ser un entero entre 1 y 31.', 400, 'day_of_month');
    const account = this._account(userId, body.account_id, 'account_id');
    let currency = String(body.currency || account.currency).toUpperCase();
    if (!rates.SYMBOLS.includes(currency)) throw httpError(`Moneda no soportada: ${currency}.`, 400, 'currency');
    const out = { description: body.description.trim(), type: body.type, amount: round2(amount), currency, account_id: account.id, to_account_id: null, category_id: null, day_of_month: day };
    if (body.type === 'transfer') {
      const to = this._account(userId, body.to_account_id, 'to_account_id');
      if (to.id === account.id) throw httpError('El origen y el destino deben ser cuentas distintas.', 400, 'to_account_id');
      out.to_account_id = to.id;
      out.currency = account.currency; // el importe de una transferencia está en la divisa del origen
    } else if (body.to_account_id !== undefined && body.to_account_id !== null && body.to_account_id !== '') {
      throw httpError('to_account_id solo se admite en transferencias.', 400, 'to_account_id');
    }
    if (body.category_id !== undefined && body.category_id !== null && body.category_id !== '') {
      if (body.type !== 'expense') throw httpError('category_id solo se admite en gastos.', 400, 'category_id');
      const cat = categoryRepository.get(userId, Number(body.category_id));
      if (!cat) throw httpError('Categoría no encontrada.', 404, 'category_id');
      if (cat.archived) throw httpError('La categoría está archivada.', 400, 'category_id');
      out.category_id = cat.id;
    }
    return out;
  }

  /** GET /api/recurring: plantillas con el estado de este mes (y el día que vencen). */
  list(userId, now = new Date()) {
    const today = this._today(userId, now);
    const period = dates.monthOf(today);
    return recurringRepository.list(userId).map((t) => this._view(t, period, today, recurringRepository.run(t.id, period)));
  }

  _view(t, period, today, run) {
    const due = dates.dueDate(period, t.day_of_month);
    return { ...t, period, due, status: run ? run.status : 'pending', overdue: !run && due < today, transaction_id: run?.transaction_id ?? null, transfer_id: run?.transfer_id ?? null };
  }

  create(userId, body) {
    return recurringRepository.create(userId, this._clean(userId, body));
  }

  _template(userId, rawId) {
    const id = Number(rawId);
    const t = Number.isInteger(id) && id > 0 ? recurringRepository.get(userId, id) : null;
    if (!t) throw httpError('Plantilla no encontrada.', 404);
    return t;
  }

  update(userId, id, body) {
    const current = this._template(userId, id);
    return recurringRepository.update(userId, current.id, this._clean(userId, { ...current, ...body }));
  }

  remove(userId, id) {
    const t = this._template(userId, id);
    recurringRepository.remove(userId, t.id);
    return { id: t.id };
  }

  /**
   * Recurrentes pendientes (sin ejecución) desde el mes en curso hasta 60 días después de hoy, con su valor en
   * `currency`. Los vencidos del mes en curso siguen pendientes. Orden: fecha y id.
   * Cada ítem: { template_id, description, type, period, due, amount, currency, account_id, to_account_id, value, estimated }.
   */
  pending(userId, { currency, now = new Date() } = {}) {
    const today = this._today(userId, now);
    const base = String(currency || userRepository.getBaseCurrency(userId)).toUpperCase();
    const first = dates.monthOf(today);
    const last = dates.monthOf(dates.addDays(today, HORIZON_DAYS));
    const done = new Set(recurringRepository.runs(userId, { fromPeriod: first, toPeriod: last }).map((r) => `${r.template_id}|${r.period}`));
    const out = [];
    for (const t of recurringRepository.list(userId)) {
      for (let ym = first; ym <= last; ym = dates.addMonths(ym, 1)) {
        if (done.has(`${t.id}|${ym}`)) continue;
        const due = dates.dueDate(ym, t.day_of_month);
        if (due > dates.addDays(today, HORIZON_DAYS)) continue;
        const r = rates.rateOn(today, t.currency, base, 'read');
        out.push({
          template_id: t.id, description: t.description, type: t.type, period: ym, due, amount: t.amount, currency: t.currency,
          account_id: t.account_id, to_account_id: t.to_account_id, value: round2(t.amount * (r ? r.rate : 1)), estimated: !r || r.estimated
        });
      }
    }
    return out.sort((a, b) => a.due.localeCompare(b.due) || a.template_id - b.template_id);
  }

  /** Mes (YYYY-MM) válido para confirmar u omitir: hasta el mes de hoy + 60 días. */
  _period(userId, raw, now) {
    if (typeof raw !== 'string' || !MONTH_RE.test(raw)) throw httpError('El período debe ser YYYY-MM.', 400, 'period');
    if (raw > dates.monthOf(dates.addDays(this._today(userId, now), HORIZON_DAYS))) throw httpError('El período está fuera del horizonte de la plantilla.', 400, 'period');
    return raw;
  }

  /** POST /api/recurring/:id/confirm: genera el movimiento (o la transferencia) y registra la ejecución. 409 si ya existe. */
  async confirm(userId, rawId, body = {}, now = new Date()) {
    const t = this._template(userId, rawId);
    const period = this._period(userId, body?.period, now);
    // Un mes anterior a la creación de la plantilla no se puede confirmar: nunca estuvo vigente
    const createdMonth = dates.monthOf(dates.localDay(new Date(t.created_at), userRepository.getTimezone(userId)));
    if (period < createdMonth) throw httpError(`La plantilla se creó en ${createdMonth}: no se puede confirmar un período anterior.`, 400, 'period');
    if (recurringRepository.run(t.id, period)) throw httpError('Esta plantilla ya se confirmó u omitió en ese mes.', 409, 'period');
    let amount = t.amount;
    if (body.amount !== undefined && body.amount !== null && body.amount !== '') {
      amount = Number(body.amount);
      if (typeof body.amount === 'boolean' || !Number.isFinite(amount) || round2(amount) <= 0 || amount > MAX_AMOUNT) throw httpError('El monto debe ser un número mayor a 0 y de hasta 1.000.000.000.000.', 400, 'amount');
      amount = round2(amount);
    }
    const today = this._today(userId, now);
    const due = dates.dueDate(period, t.day_of_month);
    const date = due <= today ? due : today; // R3: nunca se escribe una fecha futura
    const common = { description: t.description, date };
    const isTransfer = t.type === 'transfer';
    const input = isTransfer
      ? { ...common, from_account_id: t.account_id, to_account_id: t.to_account_id, from_amount: amount, ...(body.to_amount !== undefined ? { to_amount: body.to_amount } : {}) }
      : { ...common, amount, currency: t.currency, type: t.type, account_id: t.account_id, ...(t.category_id ? { category_id: t.category_id } : t.type === 'expense' ? { category: 'needs' } : {}) };
    if (isTransfer) await transferService.prepare(userId, input);
    else await budgetService.prepareRates(userId, input);
    // Todo en una transacción SQL: si falla la escritura no queda ejecución y viceversa
    return db.transaction(() => {
      if (recurringRepository.run(t.id, period)) throw httpError('Esta plantilla ya se confirmó u omitió en ese mes.', 409, 'period');
      if (isTransfer) {
        const result = transferService.create(userId, input);
        recurringRepository.insertRun(t.id, period, 'confirmed', null, result.transfer_id);
        return { template_id: t.id, period, status: 'confirmed', transfer_id: result.transfer_id, transaction_id: null, transfer: result };
      }
      const tx = budgetService.addTransaction(userId, input);
      recurringRepository.insertRun(t.id, period, 'confirmed', Number(tx.id), null);
      return { template_id: t.id, period, status: 'confirmed', transaction_id: Number(tx.id), transfer_id: null, transaction: tx };
    })();
  }

  /** POST /api/recurring/:id/skip: «Omitir» también guarda su fila; ya no se muestra ese mes. */
  skip(userId, rawId, body = {}, now = new Date()) {
    const t = this._template(userId, rawId);
    const period = this._period(userId, body?.period, now);
    if (recurringRepository.run(t.id, period)) throw httpError('Esta plantilla ya se confirmó u omitió en ese mes.', 409, 'period');
    recurringRepository.insertRun(t.id, period, 'skipped');
    return { template_id: t.id, period, status: 'skipped', transaction_id: null, transfer_id: null };
  }
}

module.exports = new RecurringService();
