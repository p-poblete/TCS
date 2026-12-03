// Preferencias del usuario (S9: GET/PUT /api/me/preferences). Corte 3a: base_currency y timezone.
const userRepository = require('../repositories/userRepository');
const rates = require('./ratesService');
const dates = require('../utils/dates');

const httpError = (message, status, field) => Object.assign(new Error(message), { status, ...(field ? { field } : {}) });

class PreferencesService {
  get(userId) {
    return userRepository.getPreferences(userId);
  }

  // R0: antes de leer en una divisa distinta de PEN, rellena (acotado) las fechas sin tasa.
  async prepareRead(userId, currency) {
    const cur = String(currency || userRepository.getBaseCurrency(userId)).toUpperCase();
    if (cur !== 'PEN' && rates.SYMBOLS.includes(cur)) await rates.backfillUserBounded(userId);
  }

  async update(userId, body = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError('Cuerpo inválido.', 400);
    const patch = {};
    if (body.base_currency !== undefined) {
      const cur = String(body.base_currency).toUpperCase();
      if (!rates.SYMBOLS.includes(cur)) throw httpError(`Moneda no soportada: ${cur}.`, 400, 'base_currency');
      patch.base_currency = cur;
    }
    if (body.timezone !== undefined) {
      if (typeof body.timezone !== 'string' || !dates.isValidTimezone(body.timezone)) throw httpError('Zona horaria no válida.', 400, 'timezone');
      patch.timezone = body.timezone;
    }
    // R7: ingreso planificado (null lo quita); su divisa es la indicada o la principal
    if (body.planned_income !== undefined) {
      if (body.planned_income === null || body.planned_income === '') {
        patch.planned_income = null;
      } else {
        const n = Number(body.planned_income);
        if (typeof body.planned_income === 'boolean' || !Number.isFinite(n) || n < 0 || n > 1e12) throw httpError('El ingreso planificado debe ser un número mayor o igual a 0.', 400, 'planned_income');
        patch.planned_income = Math.round(n * 100) / 100;
        const cur = String(body.planned_income_currency || patch.base_currency || userRepository.getBaseCurrency(userId)).toUpperCase();
        if (!rates.SYMBOLS.includes(cur)) throw httpError(`Moneda no soportada: ${cur}.`, 400, 'planned_income_currency');
        patch.planned_income_currency = cur;
      }
    } else if (body.planned_income_currency !== undefined) {
      throw httpError('Indica también planned_income.', 400, 'planned_income_currency');
    }
    // S6: umbral de saldo bajo (≥ 0, en la divisa principal)
    if (body.low_balance_threshold !== undefined) {
      const n = Number(body.low_balance_threshold);
      if (typeof body.low_balance_threshold === 'boolean' || body.low_balance_threshold === '' || body.low_balance_threshold === null || !Number.isFinite(n) || n < 0 || n > 1e12) {
        throw httpError('El umbral de saldo bajo debe ser un número mayor o igual a 0.', 400, 'low_balance_threshold');
      }
      patch.low_balance_threshold = Math.round(n * 100) / 100;
    }
    // C12.2: umbral «USD ≥ X» en PEN por USD (null o '' lo quita); > 0 y como máximo 1000
    if (body.usd_alert_threshold !== undefined) {
      if (body.usd_alert_threshold === null || body.usd_alert_threshold === '') {
        patch.fx_usd_threshold = 0;
      } else {
        const n = Number(body.usd_alert_threshold);
        if (typeof body.usd_alert_threshold === 'boolean' || !Number.isFinite(n) || n <= 0 || n > 1000) {
          throw httpError('El umbral de USD debe ser un número mayor que 0 y como máximo 1000.', 400, 'usd_alert_threshold');
        }
        patch.fx_usd_threshold = Math.round(n * 10000) / 10000;
      }
    }
    const before = userRepository.getBaseCurrency(userId);
    const prefs = userRepository.setPreferences(userId, patch);
    // R0 (volumen): al cambiar de divisa principal se rellenan las fechas que faltan en lote
    // (máx. 4 simultáneas); se espera un tiempo acotado y el resto sigue en segundo plano.
    if (patch.base_currency && patch.base_currency !== before && patch.base_currency !== 'PEN') {
      await rates.backfillUserBounded(userId);
    }
    return prefs;
  }
}

module.exports = new PreferencesService();
