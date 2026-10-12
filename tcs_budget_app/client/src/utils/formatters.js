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

  const date = new Date(dateString);
  const locale = lang === 'en' ? 'en-US' : 'es-PE';

  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  }).format(date);
};
