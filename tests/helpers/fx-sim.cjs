// Precarga (node -r) que simula la API de tasas por fecha, controlada desde la prueba
// mediante un archivo JSON (TCS_FX_CONTROL): { down, unavailable: [fechas], pen: { fecha: tasa }, defaultPen }.
// Cada petición se anota en `<control>.log` (una fecha por línea). Sin red; el ticker queda apagado.
const fs = require('node:fs');
const rates = require('../../tcs_budget_app/server/src/services/ratesService');
const control = process.env.TCS_FX_CONTROL;
const read = () => { try { return JSON.parse(fs.readFileSync(control, 'utf8')); } catch { return {}; } };
rates.fetchDay = async (date) => {
  fs.appendFileSync(`${control}.log`, `${date}\n`);
  const c = read();
  if (c.down || (c.unavailable || []).includes(date)) throw new Error('API simulada caída');
  const pen = c.pen?.[date] ?? c.defaultPen ?? 3.5;
  return { date, rates: { USD: 1, PEN: pen, EUR: 0.9, GBP: 0.8, JPY: 150, CAD: 1.35, BRL: 5, MXN: 17 } };
};
rates.fetchLatest = async () => { throw new Error('ticker apagado en pruebas'); };
