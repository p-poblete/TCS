/**
 * Formatea un número como moneda local o USD según el idioma activo (Stateless).
 * @param {number} amount - El monto numérico a formatear.
 * @param {string} lang - El código de idioma activo ('es' o 'en').
 * @returns {string} El monto formateado.
 */
export const formatCurrency = (amount, lang = 'es') => {
  const numericAmount = Number(amount) || 0;
  
  const locale = lang === 'en' ? 'en-US' : 'es-PE';
  const currency = lang === 'en' ? 'USD' : 'PEN';

  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(numericAmount);
};

/**
 * Formatea una fecha según la convención regional (Stateless).
 * @param {string|Date} dateString - La fecha en string o Date.
 * @param {string} lang - El código de idioma activo ('es' o 'en').
 * @returns {string} La fecha formateada de acuerdo a la región.
 */
export const formatDateLabel = (dateString, lang = 'es') => {
  if (!dateString) return '';

  // Un ISO guardado a las 12:00 locales lleva el día local en su parte de fecha (R6):
  // se muestra ese día sin depender de la zona del navegador.
  const m = typeof dateString === 'string' && /^(\d{4})-(\d{2})-(\d{2})T/.exec(dateString);
  const date = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(dateString);
  const locale = lang === 'en' ? 'en-US' : 'es-PE';

  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  }).format(date);
};

/** Configuración regional según el idioma activo. */
export const localeOf = (lang = 'es') => (lang === 'en' ? 'en-US' : 'es-PE');

/**
 * Formatea un importe en su divisa con el símbolo propio según la región
 * (p. ej. 50 USD: «$50.00» en en-US, «US$ 50.00» en es-PE).
 * @param {number} amount - Importe numérico.
 * @param {string} currency - Código ISO 4217 (PEN, USD, EUR...).
 * @param {string} locale - Configuración regional ('es-PE', 'en-US'); también acepta 'es'/'en'.
 */
export const formatMoney = (amount, currency = 'PEN', locale = 'es-PE') => {
  const resolved = locale === 'en' || locale === 'es' ? localeOf(locale) : locale;
  return new Intl.NumberFormat(resolved, {
    style: 'currency',
    currency: String(currency || 'PEN').toUpperCase(),
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(Number(amount) || 0);
};
