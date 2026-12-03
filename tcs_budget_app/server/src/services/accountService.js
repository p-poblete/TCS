// Cuentas (R2, S9): CRUD básico, archivar y desarchivar. El saldo siempre va en la divisa de la cuenta.
const accountRepository = require('../repositories/accountRepository');
const userRepository = require('../repositories/userRepository');
const alertRepository = require('../repositories/alertRepository');
const rates = require('./ratesService');
const dates = require('../utils/dates');
const goalRepository = require('../repositories/goalRepository');

const KINDS = ['cash', 'bank', 'credit', 'savings'];
const httpError = (message, status, field) => Object.assign(new Error(message), { status, ...(field ? { field } : {}) });
const MAX_AMOUNT = 1e12;
const round2 = (n) => Math.round(n * 100) / 100;

class AccountService {
  list(userId) {
    return accountRepository.list(userId);
  }

  _owned(userId, id) {
    const numeric = Number(id);
    const account = Number.isInteger(numeric) && numeric > 0 ? accountRepository.get(userId, numeric) : null;
    if (!account) throw httpError('Cuenta no encontrada.', 404);
    return account;
  }

  _name(userId, raw, exceptId) {
    if (typeof raw !== 'string' || !raw.trim() || raw.trim().length > 60) throw httpError('El nombre es obligatorio (hasta 60 caracteres).', 400, 'name');
    const name = raw.trim();
    if (accountRepository.nameTaken(userId, name, exceptId)) throw httpError('Ya existe una cuenta con ese nombre.', 400, 'name');
    return name;
  }

  _kind(raw) {
    if (!KINDS.includes(raw)) throw httpError(`El tipo debe ser uno de: ${KINDS.join(', ')}.`, 400, 'kind');
    return raw;
  }

  _balance(raw) {
    if (typeof raw === 'boolean' || raw === '' || raw === null || !Number.isFinite(Number(raw)) || Math.abs(Number(raw)) > MAX_AMOUNT) throw httpError('El saldo inicial debe ser un número de hasta 1.000.000.000.000 en valor absoluto.', 400, 'opening_balance');
    return round2(Number(raw));
  }

  _openingDate(userId, raw) {
    const today = dates.localDay(new Date(), userRepository.getTimezone(userId));
    if (!dates.isValidDay(raw)) throw httpError('La fecha de apertura debe ser un día YYYY-MM-DD.', 400, 'opening_date');
    if (raw > today) throw httpError('La fecha de apertura no puede ser posterior a hoy.', 400, 'opening_date');
    return raw;
  }

  create(userId, body = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError('Cuerpo inválido.', 400);
    const currency = String(body.currency || '').toUpperCase();
    if (!rates.SYMBOLS.includes(currency)) throw httpError(`Moneda no soportada: ${currency || '(vacía)'}. Usa una de: ${rates.SYMBOLS.join(', ')}.`, 400, 'currency');
    const today = dates.localDay(new Date(), userRepository.getTimezone(userId));
    const created = accountRepository.create(userId, {
      name: this._name(userId, body.name),
      kind: this._kind(body.kind),
      currency,
      openingBalance: body.opening_balance === undefined ? 0 : this._balance(body.opening_balance),
      openingDate: body.opening_date === undefined ? today : this._openingDate(userId, body.opening_date)
    });
    return { ...created, balance: accountRepository.balanceOf(created) };
  }

  update(userId, id, body = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError('Cuerpo inválido.', 400);
    const account = this._owned(userId, id);
    if (account.archived) throw httpError('La cuenta está archivada: desarchívala para editarla.', 400);
    if (body.currency !== undefined && String(body.currency).toUpperCase() !== account.currency) {
      throw httpError('La divisa de una cuenta no se puede cambiar.', 400, 'currency');
    }
    const patch = {};
    if (body.name !== undefined) patch.name = this._name(userId, body.name, account.id);
    if (body.kind !== undefined) {
      patch.kind = this._kind(body.kind);
      if (patch.kind === 'credit' && account.kind !== 'credit' && goalRepository.countOn(account.id) > 0) {
        throw httpError('No se puede cambiar a crédito una cuenta con metas: elimínalas o muévelas antes.', 409, 'kind');
      }
    }
    if (body.opening_balance !== undefined) patch.opening_balance = this._balance(body.opening_balance);
    if (body.opening_date !== undefined) {
      patch.opening_date = this._openingDate(userId, body.opening_date);
      const oldest = accountRepository.oldestDay(account.id);
      if (oldest && patch.opening_date > oldest) {
        throw httpError(`La apertura no puede ser posterior al movimiento más antiguo (${oldest}).`, 400, 'opening_date');
      }
    }
    // R2: editar la apertura (saldo o fecha) invalida la conciliación
    const changesOpening = (patch.opening_balance !== undefined && patch.opening_balance !== account.opening_balance)
      || (patch.opening_date !== undefined && patch.opening_date !== account.opening_date);
    if (changesOpening) patch.reconciled_at = null;
    const updated = accountRepository.update(userId, account.id, patch);
    return { ...updated, balance: accountRepository.balanceOf(updated) };
  }

  /**
   * R5: «Ajustar saldo a X al día D» (D = hoy por defecto). Devuelve la cuenta y el ajuste (o null).
   * 400: saldo no numérico, D inválida, futura, anterior a la apertura o anterior a la conciliación vigente.
   */
  async reconcile(userId, id, body = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError('Cuerpo inválido.', 400);
    const account = this._owned(userId, id);
    if (account.archived) throw httpError('La cuenta está archivada: desarchívala para conciliarla.', 400);
    const tz = userRepository.getTimezone(userId);
    const today = dates.localDay(new Date(), tz);
    if (typeof body.balance === 'boolean' || body.balance === '' || body.balance === null || body.balance === undefined || !Number.isFinite(Number(body.balance)) || Math.abs(Number(body.balance)) > MAX_AMOUNT) {
      throw httpError('El saldo del banco debe ser un número de hasta 1.000.000.000.000 en valor absoluto.', 400, 'balance');
    }
    const balance = round2(Number(body.balance));
    const day = body.date === undefined || body.date === null || body.date === '' ? today : body.date;
    if (!dates.isValidDay(day)) throw httpError('La fecha debe ser un día YYYY-MM-DD.', 400, 'date');
    if (day > today) throw httpError('No se puede conciliar a una fecha futura.', 400, 'date');
    if (day < account.opening_date) throw httpError(`La fecha es anterior a la apertura de la cuenta (${account.opening_date}).`, 400, 'date');
    if (account.reconciled_at && day < account.reconciled_at) throw httpError(`La cuenta ya está conciliada al ${account.reconciled_at}; elige esa fecha o una posterior.`, 400, 'date');
    if (account.currency !== 'PEN') await rates.ensureDaysBounded([day]); // R0: tasa del día para el importe en PEN
    const toPen = rates.rateOn(day, account.currency, 'PEN', 'write');
    if (!toPen) throw httpError('No hay tipo de cambio disponible', 503);
    const { adjustment, difference } = accountRepository.reconcile(userId, account.id, { day, iso: dates.noonIso(day, tz), balance, toPen });
    alertRepository.resolveUnreconciled(userId, account.id); // R5: la cuenta ya está al día
    const updated = accountRepository.get(userId, account.id);
    return { account: { ...updated, balance: accountRepository.balanceOf(updated) }, adjustment, difference };
  }

  // R5 (vista previa): saldo de la cuenta a un día D (hoy por defecto), en su divisa.
  balanceOn(userId, id, rawDate) {
    const account = this._owned(userId, id);
    const day = rawDate || dates.localDay(new Date(), userRepository.getTimezone(userId));
    if (!dates.isValidDay(day)) throw httpError('La fecha debe ser un día YYYY-MM-DD.', 400, 'date');
    return { date: day, balance: accountRepository.balanceAt(account, day) };
  }

  archive(userId, id) {
    const account = this._owned(userId, id);
    if (accountRepository.balanceOf(account) !== 0) throw httpError('Solo se puede archivar una cuenta con saldo 0.', 400);
    if (goalRepository.countOn(account.id) > 0) throw httpError('Elimina o mueve las metas de la cuenta antes de archivarla.', 400);
    const updated = accountRepository.update(userId, account.id, { archived: 1 });
    return { ...updated, balance: 0 };
  }

  unarchive(userId, id) {
    const account = this._owned(userId, id);
    const updated = accountRepository.update(userId, account.id, { archived: 0 });
    return { ...updated, balance: accountRepository.balanceOf(updated) };
  }
}

module.exports = new AccountService();
