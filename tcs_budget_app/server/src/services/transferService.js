// Transferencias (R4, S9): validación y escritura del par de filas kind=transfer.
const transactionRepository = require('../repositories/transactionRepository');
const accountRepository = require('../repositories/accountRepository');
const userRepository = require('../repositories/userRepository');
const budgetService = require('./budgetService');
const rates = require('./ratesService');
const dates = require('../utils/dates');

const httpError = (message, status, field) => Object.assign(new Error(message), { status, ...(field ? { field } : {}) });
const round2 = (n) => Math.round(n * 100) / 100;
const positive = (raw) => typeof raw !== 'boolean' && raw !== '' && raw !== null && raw !== undefined && Number.isFinite(Number(raw)) && Number(raw) > 0;

class TransferService {
  _account(userId, raw, field) {
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) throw httpError('La cuenta indicada no es válida.', 400, field);
    const account = accountRepository.get(userId, id);
    if (!account) throw httpError('Cuenta no encontrada.', 404);
    if (account.archived) throw httpError(`La cuenta «${account.name}» está archivada: desarchívala para transferir.`, 400, field);
    return account;
  }

  /** Valida el cuerpo y devuelve los datos listos para el repositorio. */
  _clean(userId, body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError('Cuerpo inválido.', 400);
    const from = this._account(userId, body.from_account_id, 'from_account_id');
    const to = this._account(userId, body.to_account_id, 'to_account_id');
    if (from.id === to.id) throw httpError('El origen y el destino deben ser cuentas distintas.', 400, 'to_account_id');
    if (!positive(body.from_amount)) throw httpError('El importe debe ser un número mayor a 0.', 400, 'from_amount');
    const fromAmount = round2(Number(body.from_amount));
    if (fromAmount <= 0) throw httpError('El importe debe ser un número mayor a 0.', 400, 'from_amount');
    if (fromAmount > 1e9) throw httpError('El importe no puede superar 1,000,000,000.', 400, 'from_amount');
    let toAmount = fromAmount;
    if (from.currency !== to.currency) {
      if (!positive(body.to_amount)) throw httpError('El importe recibido debe ser un número mayor a 0 cuando cambia la divisa.', 400, 'to_amount');
      toAmount = round2(Number(body.to_amount));
      if (toAmount <= 0) throw httpError('El importe recibido debe ser un número mayor a 0 cuando cambia la divisa.', 400, 'to_amount');
      if (toAmount > 1e9) throw httpError('El importe recibido no puede superar 1,000,000,000.', 400, 'to_amount');
    } else if (body.to_amount !== undefined && body.to_amount !== null && body.to_amount !== '' && round2(Number(body.to_amount)) !== fromAmount) {
      throw httpError('En la misma divisa el importe recibido es igual al enviado.', 400, 'to_amount');
    }
    let description = 'Transferencia';
    if (body.description !== undefined && body.description !== null && body.description !== '') {
      if (typeof body.description !== 'string' || body.description.trim().length > 120) throw httpError('La descripción admite hasta 120 caracteres.', 400, 'description');
      description = body.description.trim() || description;
    }
    const date = budgetService._resolveDate(userId, body.date, true);
    return { from, to, fromAmount, toAmount, description, date };
  }

  // R0: pide la tasa del día del origen (→PEN) antes de escribir; nunca lanza.
  async prepare(userId, body) {
    try {
      const from = Number(body?.from_account_id) > 0 ? accountRepository.get(userId, Number(body.from_account_id)) : null;
      if (!from || from.currency === 'PEN') return;
      const iso = budgetService._resolveDate(userId, body.date, true);
      await rates.ensureDaysBounded([dates.localDay(new Date(iso), userRepository.getTimezone(userId))]);
    } catch { /* la escritura valida y estima */ }
  }

  create(userId, body) {
    return transactionRepository.createTransfer(userId, this._clean(userId, body));
  }

  update(userId, transferId, body) {
    const result = transactionRepository.replaceTransfer(userId, String(transferId), this._clean(userId, body));
    if (!result) throw httpError('Transferencia no encontrada.', 404);
    return result;
  }

  remove(userId, transferId) {
    const deleted = transactionRepository.deleteTransfer(userId, String(transferId));
    if (!deleted) throw httpError('Transferencia no encontrada.', 404);
    return { transfer_id: String(transferId), ...(Array.isArray(deleted) ? { reconciliationLost: deleted } : {}) };
  }
}

module.exports = new TransferService();
