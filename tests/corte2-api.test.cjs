// Corte 2 (HTTP): C2.2 contrato de /api/budget, C2.6 dashboard, C2.7 y C2.8. BD temporal, tasas simuladas.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c2api-'));
const PORT = require('./helpers/port.cjs').pickPort(1);
const BASE = `http://127.0.0.1:${PORT}/api`;
let server;
let token;
after(() => { server?.kill(); rmSync(temp, { recursive: true, force: true }); });

const call = (method, route, body, tk = token) => fetch(BASE + route, {
  method,
  headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) },
  body: body && JSON.stringify(body)
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

const day = (d) => d.toISOString().slice(0, 10);
const todayLima = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const shift = (s, n) => day(new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000));
const noFinite = (node) => {
  if (typeof node === 'number') assert.ok(Number.isFinite(node), 'número no finito');
  else if (node && typeof node === 'object') Object.values(node).forEach(noFinite);
};

test('arranque', async () => {
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers/mock-rates.cjs'), path.join(__dirname, '../tcs_budget_app/server/src/app.js')], {
    env: { ...process.env, TCS_PORT: String(PORT), TCS_DB_PATH: path.join(temp, 'api.db'), JWT_SECRET: 'secreto-c2' },
    stdio: 'ignore'
  });
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    try { up = (await fetch(`${BASE}/health`)).ok; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(up);
  await call('POST', '/auth/register', { username: 'bea', password: 'clave-segura-1' }, null);
  token = (await call('POST', '/auth/login', { username: 'bea', password: 'clave-segura-1' }, null)).body.token;
  assert.ok(token);
});

test('C2.8 con un solo mes de datos: diferencias frente a M6 con motivo, sin NaN ni Infinity', async () => {
  const today = todayLima();
  const first = `${today.slice(0, 7)}-01`;
  assert.equal((await call('POST', '/transactions', { description: 'Sueldo', amount: 1000, currency: 'PEN', type: 'income', date: first })).status, 201);
  assert.equal((await call('POST', '/transactions', { description: 'Comida', amount: 100, currency: 'PEN', type: 'expense', category: 'needs', date: first })).status, 201);
  const empty = await call('GET', '/dashboard');
  assert.equal(empty.status, 200);
  assert.equal(empty.body.vsM6.expense.value, null);
  assert.equal(empty.body.vsM6.expense.reason, 'no_history');
  assert.equal(empty.body.vsM6.income.reason, 'no_history');
  assert.equal(empty.body.m6.expense.value, null);
  noFinite(empty.body);
  // período sin ningún dato: tampoco hay NaN
  const none = await call('GET', '/dashboard?from=2020-01-01&to=2020-01-31');
  assert.equal(none.status, 200);
  assert.equal(none.body.flow.expense, 0);
  noFinite(none.body);
  assert.ok(!/NaN|Infinity/.test(JSON.stringify(none.body)));
});

test('C2.6 dashboard: M1, M13 y proyección en el mes en curso; null en un mes pasado', async () => {
  const today = todayLima();
  const cur = await call('GET', '/dashboard');
  assert.equal(cur.status, 200);
  assert.equal(cur.body.period.isCurrentMonth, true);
  assert.equal(cur.body.flow.income, 1000);
  assert.equal(cur.body.flow.expense, 100);
  assert.equal(cur.body.flow.net, 900);
  const elapsed = Number(today.slice(8)); // del día 1 a hoy
  assert.ok(Math.abs(cur.body.avgDailyExpense.value - Math.round((100 / elapsed) * 100) / 100) < 0.011);
  assert.ok(Number.isFinite(cur.body.projection.value) && cur.body.projection.value >= 100);
  // mes pasado: la proyección es null
  const prev = shift(`${today.slice(0, 7)}-01`, -1);
  const past = await call('GET', `/dashboard?from=${prev.slice(0, 7)}-01&to=${prev}`);
  assert.equal(past.status, 200);
  assert.equal(past.body.projection, null);
  assert.equal(past.body.period.isMonth, true);
  // convierte a otra divisa (1 USD = 3.5 PEN simulado)
  const usd = await call('GET', '/dashboard?currency=USD');
  assert.equal(usd.body.flow.income, Math.round((1000 / 3.5) * 100) / 100);
  // parámetros inválidos y autenticación
  assert.equal((await call('GET', '/dashboard?from=2026-13-01&to=2026-13-02')).status, 400);
  assert.equal((await call('GET', '/dashboard?from=2026-03-05&to=2026-03-01')).status, 400);
  assert.equal((await call('GET', '/dashboard?from=2026-03-05')).status, 400);
  assert.equal((await call('GET', '/dashboard', null, null)).status, 401);
});

test('C2.7 fecha posterior a hoy: 400 en el alta y en la importación', async () => {
  const tomorrow = shift(todayLima(), 2);
  const alta = await call('POST', '/transactions', { description: 'Futuro', amount: 5, currency: 'PEN', type: 'income', date: tomorrow });
  assert.equal(alta.status, 400);
  assert.match(alta.body.error, /posterior a hoy/);
  const imp = await call('POST', '/transactions/import', { transactions: [
    { description: 'Ok', amount: 5, currency: 'PEN', type: 'income', date: `${todayLima()}T12:00:00.000Z` },
    { description: 'Futuro', amount: 5, currency: 'PEN', type: 'income', date: `${tomorrow}T12:00:00.000Z` }
  ] });
  assert.equal(imp.status, 400);
  assert.match(imp.body.error, /Movimiento 2/);
  // el lote se rechazó completo
  const list = await call('GET', '/budget?currency=PEN');
  assert.ok(!list.body.transactions.some((t) => t.description === 'Ok' || t.description === 'Futuro'));
});

test('C2.2 GET /api/budget sin from/to conserva el contrato histórico', async () => {
  const today = todayLima();
  const old = shift(today, -400);
  assert.equal((await call('POST', '/transactions', { description: 'Antiguo', amount: 10, currency: 'USD', type: 'expense', category: 'wants', date: old })).status, 201);
  const res = await call('GET', '/budget?currency=PEN');
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body).sort(), ['alerts', 'balance', 'currency', 'spent', 'targets', 'totalExpenses', 'totalIncome', 'transactions', 'usagePercentages']);
  assert.deepEqual(Object.keys(res.body.transactions[0]).sort(), ['amount', 'category', 'date', 'description', 'id', 'originalAmount', 'originalCurrency', 'type']);
  assert.equal(res.body.currency, 'PEN');
  assert.equal(res.body.transactions.length, 3); // incluye el movimiento de hace 400 días
  assert.equal(res.body.totalIncome, 1000);
  assert.equal(res.body.totalExpenses, 135); // 100 + 10 USD × 3,5
  assert.equal(res.body.balance, 865);
  assert.deepEqual(res.body.targets, { needs: 500, wants: 300, savings: 200 });
  assert.deepEqual(res.body.spent, { needs: 100, wants: 35, savings: 0 });
  assert.deepEqual(res.body.usagePercentages, { needs: 20, wants: 12, savings: 0 });
  assert.deepEqual(res.body.alerts, { needsExceeded: false, wantsExceeded: false, savingsExceeded: false });
  // con período solo cuenta ese rango
  const month = await call('GET', `/budget?currency=PEN&from=${today.slice(0, 7)}-01&to=${today}`);
  assert.equal(month.body.transactions.length, 2);
  assert.equal((await call('GET', '/budget?from=2026-01-01')).status, 400);
});
