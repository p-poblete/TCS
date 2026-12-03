// Metas como dinero apartado (R8, S9). Apartar o liberar solo cambia `allocated`: no crea movimientos, así que
// patrimonio, presupuesto y colchón (M5/M8) no se tocan. Todo se calcula en la divisa de la cuenta.
const goalRepository = require('../repositories/goalRepository');
const accountRepository = require('../repositories/accountRepository');
const userRepository = require('../repositories/userRepository');
const dates = require('../utils/dates');

const httpError = (message, status, field) => Object.assign(new Error(message), { status, ...(field ? { field } : {}) });
const round2 = (n) => Math.round(n * 100) / 100;
const MAX_AMOUNT = 1e12;
const cents = (n) => Math.round(n * 100);

class GoalService {
  _account(userId, raw) {
    const id = Number(raw);
    const account = Number.isInteger(id) && id > 0 ? accountRepository.get(userId, id) : null;
    if (!account) throw httpError('Cuenta no encontrada.', 404, 'account_id');
    if (account.kind === 'credit') throw httpError('No se pueden poner metas en una cuenta de crédito.', 400, 'account_id');
    if (account.archived) throw httpError('La cuenta está archivada.', 400, 'account_id');
    return account;
  }

  _name(raw) {
    if (typeof raw !== 'string' || !raw.trim() || raw.trim().length > 60) throw httpError('El nombre es obligatorio (hasta 60 caracteres).', 400, 'name');
    return raw.trim();
  }

  _target(raw) {
    if (typeof raw === 'boolean' || raw === '' || raw === null || raw === undefined || !Number.isFinite(Number(raw)) || Number(raw) <= 0 || Number(raw) > MAX_AMOUNT) throw httpError('La meta debe ser un monto mayor que 0 y menor o igual a 1.000.000.000.000.', 400, 'target');
    return round2(Number(raw));
  }

  _deadline(raw) {
    if (raw === undefined || raw === null || raw === '') return null;
    if (!dates.isValidDay(raw)) throw httpError('La fecha límite debe ser un día YYYY-MM-DD.', 400, 'deadline');
    return raw;
  }

  _amount(raw) {
    if (typeof raw === 'boolean' || raw === '' || raw === null || raw === undefined || !Number.isFinite(Number(raw)) || Number(raw) <= 0 || Number(raw) > MAX_AMOUNT) throw httpError('El monto debe ser mayor que 0 y menor o igual a 1.000.000.000.000.', 400, 'amount');
    return round2(Number(raw));
  }

  _owned(userId, id) {
    const numeric = Number(id);
    const goal = Number.isInteger(numeric) && numeric > 0 ? goalRepository.get(userId, numeric) : null;
    if (!goal) throw httpError('Meta no encontrada.', 404);
    return goal;
  }

  _today(userId, now = new Date()) {
    return dates.localDay(now, userRepository.getTimezone(userId));
  }

  /**
   * Cifras de una meta (R8). `sum` = Σ apartado de su cuenta; `balance` = saldo actual de la cuenta.
   * Efectivo = apartado si el saldo cubre la suma; si no, apartado × saldo / suma (saldo ≤ 0 → 0).
   * Ritmo = max(0, meta − efectivo) / meses naturales hasta la fecha límite (mínimo 1).
   */
  _view(goal, account, sum, balance, today) {
    const effective = balance >= sum ? goal.allocated : balance <= 0 || sum <= 0 ? 0 : round2((goal.allocated * balance) / sum);
    const remaining = round2(Math.max(0, goal.target - effective));
    const done = effective >= goal.target;
    const overdue = Boolean(goal.deadline) && goal.deadline < today && !done;
    let months = null;
    let pace = null;
    if (goal.deadline && !overdue && !done) {
      months = Math.max(1, monthsBetween(dates.monthOf(today), dates.monthOf(goal.deadline)));
      pace = round2(remaining / months);
    }
    return {
      id: goal.id, name: goal.name, target: goal.target, deadline: goal.deadline, account_id: goal.account_id,
      account_name: account.name, currency: account.currency, allocated: goal.allocated, effective,
      progress: round2((effective / goal.target) * 100), remaining,
      status: done ? 'done' : overdue ? 'overdue' : 'active', months_left: months, pace
    };
  }

  /** Metas y resumen por cuenta (apartado, disponible y lo que falta para cubrirlas). */
  list(userId, now = new Date()) {
    const today = this._today(userId, now);
    const accounts = accountRepository.list(userId);
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const sums = goalRepository.allocatedByAccount(userId);
    const goals = goalRepository.list(userId).map((g) => {
      const a = byId.get(g.account_id);
      return this._view(g, a, sums.get(a.id) || 0, a.balance, today);
    });
    const summary = accounts.filter((a) => !a.archived && a.kind !== 'credit').map((a) => {
      const allocated = round2(sums.get(a.id) || 0);
      const covered = Math.max(a.balance, 0);
      return {
        account_id: a.id, name: a.name, kind: a.kind, currency: a.currency, balance: a.balance, allocated,
        available: round2(a.balance - allocated), shortfall: allocated > 0 && a.balance < allocated ? round2(allocated - covered) : 0
      };
    });
    return { today, goals, accounts: summary };
  }

  /** Metas vencidas sin cumplir (para S6): [{ goal, view }]. */
  overdue(userId, now = new Date()) {
    return this.list(userId, now).goals.filter((g) => g.status === 'overdue');
  }

  _one(userId, id, now) {
    return this.list(userId, now).goals.find((g) => g.id === Number(id));
  }

  create(userId, body = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError('Cuerpo inválido.', 400);
    const name = this._name(body.name);
    const target = this._target(body.target);
    const deadline = this._deadline(body.deadline);
    const account = this._account(userId, body.account_id);
    const goal = goalRepository.create(userId, { name, target, deadline, accountId: account.id });
    return this._one(userId, goal.id);
  }

  update(userId, id, body = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError('Cuerpo inválido.', 400);
    const goal = this._owned(userId, id);
    const patch = {};
    if (body.name !== undefined) patch.name = this._name(body.name);
    if (body.target !== undefined) patch.target = this._target(body.target);
    if (body.deadline !== undefined) patch.deadline = this._deadline(body.deadline);
    if (body.account_id !== undefined && Number(body.account_id) !== goal.account_id) {
      const account = this._account(userId, body.account_id);
      if (goal.allocated > 0) throw httpError('Libera lo apartado antes de cambiar la cuenta de la meta.', 400, 'account_id');
      patch.account_id = account.id;
    }
    goalRepository.update(userId, goal.id, patch);
    return this._one(userId, goal.id);
  }

  remove(userId, id) {
    const goal = this._owned(userId, id);
    goalRepository.remove(userId, goal.id);
    return { success: true, released: goal.allocated };
  }

  allocate(userId, id, body = {}) {
    const goal = this._owned(userId, id);
    const amount = this._amount(body?.amount);
    const account = accountRepository.get(userId, goal.account_id);
    const balance = accountRepository.balanceOf(account);
    const sum = goalRepository.allocatedOn(account.id);
    if (cents(sum) + cents(amount) > cents(balance)) {
      throw httpError(`No hay saldo disponible suficiente: disponible ${round2(Math.max(balance - sum, 0))} ${account.currency}.`, 400, 'amount');
    }
    goalRepository.update(userId, goal.id, { allocated: round2(goal.allocated + amount) });
    return this._one(userId, goal.id);
  }

  release(userId, id, body = {}) {
    const goal = this._owned(userId, id);
    const amount = this._amount(body?.amount);
    if (cents(amount) > cents(goal.allocated)) throw httpError(`No puedes liberar más de lo apartado (${goal.allocated}).`, 400, 'amount');
    goalRepository.update(userId, goal.id, { allocated: round2(goal.allocated - amount) });
    return this._one(userId, goal.id);
  }
}

const monthsBetween = (a, b) => {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
};

module.exports = new GoalService();
