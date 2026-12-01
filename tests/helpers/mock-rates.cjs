// Precarga (node -r) que simula la API de tasas: 1 USD = 3.5 PEN, sin red.
// Cubre tanto la conversión del ticker (convert) como las tasas por fecha (fetchDay/fetchLatest, R0).
const rates = require('../../tcs_budget_app/server/src/services/ratesService');
const snapshot = (date) => ({ date, rates: { USD: 1, PEN: 3.5, EUR: 0.9, GBP: 0.8, JPY: 150, CAD: 1.35, BRL: 5, MXN: 17 } });
rates.convert = (amount, from, to) =>
  Number(amount) * (from === to ? 1 : from === 'USD' ? 3.5 : to === 'USD' ? 1 / 3.5 : 1);
rates.fetchDay = async (date) => snapshot(date);
rates.fetchLatest = async () => snapshot(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date()));
