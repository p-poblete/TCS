// Corte 3c (HTTP): POST /api/accounts/:id/reconcile y avisos en /api/transactions. BD temporal, tasas simuladas.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c3ca-'));
const PORT = require('./helpers/port.cjs').pickPort(4);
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
    env: { ...process.env, TCS_PORT: String(PORT), TCS_DB_PATH: DB, JWT_SECRET: 'secreto-c3c', TCS_FX_CONTROL: CONTROL },
    stdio: 'ignore'
  });
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    try { up = (await fetch(`${BASE}/health`)).ok; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(up);
  await call('POST', '/auth/register', { username: 'cai', password: 'clave-segura-1' });
  token = (await call('POST', '/auth/login', { username: 'cai', password: 'clave-segura-1' })).body.token;
});

test('POST /api/accounts/:id/reconcile: ajuste, errores 400/401/404 y aviso al editar', async () => {
  const D = shift(T, -4);
  assert.equal((await call('POST', '/accounts/1/reconcile', { balance: 1 })).status, 401);
  const acc = (await call('POST', '/accounts', { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 100, opening_date: shift(T, -10) }, token)).body;
  const t = (await call('POST', '/transactions', { description: 'Cena', amount: 20, currency: 'PEN', type: 'expense', category: 'wants', date: shift(T, -5), account_id: acc.id }, token)).body.data;
  const ok = await call('POST', `/accounts/${acc.id}/reconcile`, { balance: 90, date: D }, token);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.account.reconciled_at, D);
  assert.equal(ok.body.adjustment.accountAmount, 10);
  assert.equal(ok.body.account.balance, 90);
  assert.equal((await call('POST', `/accounts/${acc.id}/reconcile`, { balance: 'x' }, token)).status, 400);
  assert.equal((await call('POST', `/accounts/${acc.id}/reconcile`, { balance: 90, date: shift(D, -1) }, token)).status, 400);
  assert.equal((await call('POST', '/accounts/99999/reconcile', { balance: 1 }, token)).status, 404);
  const zero = await call('POST', `/accounts/${acc.id}/reconcile`, { balance: 90, date: D }, token);
  assert.equal(zero.body.adjustment, null);
  const put = await call('PUT', `/transactions/${t.id}`, { description: 'Cena', amount: 25, currency: 'PEN', type: 'expense', category: 'wants', date: shift(T, -5), account_id: acc.id }, token);
  assert.equal(put.status, 200);
  assert.equal(put.body.reconciliationLost[0].id, acc.id);
  assert.equal((await call('GET', '/accounts', null, token)).body.find((a) => a.id === acc.id).reconciled_at, null);
  const adj = ok.body.adjustment;
  assert.equal((await call('PUT', `/transactions/${adj.id}`, { description: 'x', amount: 1, currency: 'PEN', type: 'income', category: 'savings' }, token)).status, 409);
});
