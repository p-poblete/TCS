/**
 * Función Stateless: Formatea un número como moneda local o extranjera.
 * @param {number} amount - El monto numérico a formatear.
 * @param {string} currency - Código de moneda ISO (default 'USD').
 * @param {string} locale - Configuración regional (default 'es-PE' o 'es-MX').
 * @returns {string} Texto formateado (ej. "$1,250.50" o "S/ 1,250.50")
 */
export const formatCurrency = (amount, currency = 'USD', locale = 'es-PE') => {
  const validAmount = typeof amount === 'number' && !isNaN(amount) ? amount : 0;

  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(validAmount);
};

/**
 * Función Stateless: Convierte una fecha ISO en un formato legible o relativo.
 * @param {string|Date} dateInput - Fecha a formatear.
 * @param {string} locale - Configuración regional (default 'es-PE').
 * @returns {string} Texto formateado (ej. "Hoy", "Ayer", "3 sep. 2026")
 */
export const formatDateLabel = (dateInput, locale = 'es-PE') => {
  if (!dateInput) return '-';

  const date = new Date(dateInput);
  if (isNaN(date.getTime())) return '-';

  const now = new Date();
  
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  const diffInDays = Math.round((today - targetDate) / (1000 * 60 * 60 * 24));

  if (diffInDays === 0) return 'Hoy';
  if (diffInDays === 1) return 'Ayer';

  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  }).format(date);
};