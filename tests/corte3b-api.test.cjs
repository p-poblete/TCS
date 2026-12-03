// Corte 3b (HTTP): contrato de GET /api/budget con filas kind≠normal, cuentas y serie M2. BD temporal, tasas simuladas.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('../tcs_budget_app/server/node_modules/better-sqlite3');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c3ba-'));
const PORT = require('./helpers/port.cjs').pickPort(3);
const BASE = `http://127.0.0.1:${PORT}/api`;
const CONTROL = path.join(temp, 'fx.json');
const DB = path.join(temp, 'api.db');
let server;
after(() => { server?.kill(); rmSync(temp, { recursive: true, force: true }); });

const call = (method, route, body, token) => fetch(BASE + route, {
  method,
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: body && JSON.stringify(body)
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const todayLima = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const shift = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const T = todayLima();
let token;

test('arranque', async () => {
  writeFileSync(CONTROL, JSON.stringify({ defaultPen: 4 }));
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers/fx-sim.cjs'), path.join(__dirname, '../tcs_budget_app/server/src/app.js')], {
    env: { ...process.env, TCS_PORT: String(PORT), TCS_DB_PATH: DB, JWT_SECRET: 'secreto-c3b', TCS_FX_CONTROL: CONTROL },
    stdio: 'ignore'
  });
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    try { up = (await fetch(`${BASE}/health`)).ok; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(up);
  await call('POST', '/auth/register', { username: 'bea', password: 'clave-segura-1' });
  token = (await call('POST', '/auth/login', { username: 'bea', password: 'clave-segura-1' })).body.token;
});

test('contrato de GET /api/budget: las filas kind≠normal no entran en totales ni en el 50/30/20', async () => {
  const mk = (description, amount, type, category, currency = 'PEN') => call('POST', '/transactions', { description, amount, currency, type, category, date: shift(T, -3) }, token);
  assert.equal((await mk('Sueldo', 1000, 'income', 'savings')).status, 201);
  assert.equal((await mk('Alquiler', 300, 'expense', 'needs')).status, 201);
  assert.equal((await mk('Cine', 50, 'expense', 'wants')).status, 201);
  const before = (await call('GET', '/budget?currency=PEN', null, token)).body;
  assert.equal(before.totalIncome, 1000);
  assert.equal(before.totalExpenses, 350);
  const accountId = (await call('GET', '/accounts', null, token)).body[0].id;
  // un traspaso y un ajuste insertados a mano (kind≠normal) con importes grandes
  const raw = new Database(DB);
  const uid = raw.prepare('SELECT id FROM users WHERE username = ?').get('bea').id;
  const ins = raw.prepare(`INSERT INTO transactions (description, amount, original_amount, currency, type, category, date, user_id, fx_rate, account_id, account_amount, kind)
    VALUES (?, ?, ?, 'PEN', ?, ?, ?, ?, 1, ?, ?, ?)`);
  ins.run('Traspaso', 9000, 9000, 'expense', 'needs', `${shift(T, -2)}T17:00:00.000Z`, uid, accountId, -9000, 'transfer');
  ins.run('Ajuste', 777, 777, 'income', 'savings', `${shift(T, -1)}T17:00:00.000Z`, uid, accountId, 777, 'adjustment');
  raw.close();
  const after = (await call('GET', '/budget?currency=PEN', null, token)).body;
  assert.deepEqual(after, before);
  assert.deepEqual(Object.keys(after.transactions[0]).sort(), ['amount', 'category', 'date', 'description', 'id', 'originalAmount', 'originalCurrency', 'type']);
  // ... pero M2 sí los cuenta (el saldo de la cuenta incluye traspaso y ajuste)
  const bal = (await call('GET', '/analytics/balances?currency=PEN', null, token)).body;
  assert.equal(bal.net.value, 1000 - 300 - 50 - 9000 + 777);
});

test('API de cuentas: crear, listar, editar, archivar y errores', async () => {
  const created = await call('POST', '/accounts', { name: 'Ahorro USD', kind: 'savings', currency: 'USD', opening_balance: 250, opening_date: shift(T, -20) }, token);
  assert.equal(created.status, 201);
  assert.equal(created.body.is_default, 0);
  assert.equal(created.body.balance, 250);
  assert.equal((await call('POST', '/accounts', { name: 'ahorro usd', kind: 'cash', currency: 'USD' }, token)).status, 400);
  assert.equal((await call('PUT', `/accounts/${created.body.id}`, { name: 'Ahorro 2' }, token)).body.name, 'Ahorro 2');
  assert.equal((await call('POST', `/accounts/${created.body.id}/archive`, null, token)).status, 400); // saldo ≠ 0
  const mov = await call('POST', '/transactions', { description: 'Aporte', amount: 10, currency: 'USD', type: 'income', category: 'savings', date: shift(T, -2), account_id: created.body.id }, token);
  assert.equal(mov.status, 201);
  assert.equal(mov.body.data.accountId, created.body.id);
  assert.equal(mov.body.data.amount, 40);
  const early = await call('POST', '/transactions', { description: 'Antes', amount: 1, currency: 'USD', type: 'income', category: 'savings', date: shift(T, -30), account_id: created.body.id }, token);
  assert.equal(early.status, 400);
  assert.equal((await call('GET', '/accounts', null, token)).body.find((a) => a.id === created.body.id).balance, 260);
  const other = await call('POST', '/auth/register', { username: 'zoe', password: 'clave-segura-1' });
  assert.equal(other.status, 201);
  const zoe = (await call('POST', '/auth/login', { username: 'zoe', password: 'clave-segura-1' })).body.token;
  assert.equal((await call('PUT', `/accounts/${created.body.id}`, { name: 'x' }, zoe)).status, 404);
  assert.equal((await call('GET', '/accounts', null, zoe)).body.length, 0);
  assert.equal((await call('GET', '/accounts')).status, 401);
});

test('GET /api/analytics/balances: contrato y cifras coherentes', async () => {
  const r = await call('GET', `/analytics/balances?from=${shift(T, -6)}&to=${T}&currency=USD`, null, token);
  assert.equal(r.status, 200);
  const b = r.body;
  assert.equal(b.currency, 'USD');
  assert.equal(b.net.series.length, 7);
  assert.equal(Math.round(b.net.value * 100), b.accounts.reduce((acc, a) => acc + Math.round(a.value * 100), 0));
  assert.equal(b.net.value, b.net.series[6].value);
  assert.ok(b.exposure.length >= 2);
  assert.equal((await call('GET', '/analytics/balances?from=2026-13-01', null, token)).status, 400);
  assert.equal((await call('GET', '/analytics/balances?account=9999', null, token)).status, 404);
  assert.equal((await call('GET', '/analytics/balances')).status, 401);
});

test('GET /api/analytics/balances?range= acepta 1M, 3M, 6M, 1A y all', async () => {
  const one = (await call('GET', '/analytics/balances?range=1M&currency=PEN', null, token)).body;
  assert.equal(one.from, shift(T, -30));
  assert.equal(one.net.series.length, 31);
  assert.equal((await call('GET', '/analytics/balances?range=all', null, token)).status, 200);
  assert.equal((await call('GET', '/analytics/balances?range=2Y', null, token)).status, 400);
});
