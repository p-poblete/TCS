// Servicio de monedas del FRONTEND.
// Ya no consulta Frankfurter directamente (esa API no soporta PEN):
// ahora lee del backend, que es la única fuente de tasas de la app.

import { safeFetch } from './authService';

const API_URL = 'http://localhost:4000/api';

export const fetchExchangeRatesWithTrend = async (baseCurrency = 'USD') => {
  try {
    const res = await safeFetch(`${API_URL}/rates/${baseCurrency.toUpperCase()}`);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `Error HTTP ${res.status}`);
    }
    // { base, date, rates: [{ symbol, rate, trend }] }
    return await res.json();
  } catch (error) {
    console.error('currencyService: no se pudieron obtener las tasas:', error);
    // Sin datos inventados: la UI debe mostrar un estado de error / "sin datos".
    return {
      base: baseCurrency,
      date: null,
      rates: [],
      error: error.message
    };
  }
};

/**
 * Convierte un monto. Lanza error si no se puede convertir,
 * para no guardar un monto sin convertir como si fuera correcto.
 */
export const convertCurrency = async (amount, fromCurrency, toCurrency = 'PEN') => {
  if (fromCurrency === toCurrency) return parseFloat(amount);

  const params = new URLSearchParams({
    amount: String(amount),
    from: fromCurrency,
    to: toCurrency
  });

  const res = await safeFetch(`${API_URL}/convert?${params}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Error en la conversión de moneda');
  }

  const data = await res.json();
  return data.result;
};