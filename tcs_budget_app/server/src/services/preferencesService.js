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
