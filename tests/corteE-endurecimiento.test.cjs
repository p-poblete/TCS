// Corte E (hito 3): endurecimiento. E.1 tipo credit con metas, E.2 errores sin detalle interno, E.3 tope de
// importes, E.4 borrar transferencia reevalúa alertas, E.5 savings_low no salta el día 1.
// BD temporal y «hoy» fijo (reloj simulado); E.2 se prueba en proceso con un error forzado.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { suite } = require('./helpers/c9.cjs');

const s = suite('e1', '2027-02-10');
const day1 = suite('e2', '2027-03-01');
const day9 = suite('e3', '2027-03-09');
after(() => { s.stop(); day1.stop(); day9.stop(); });

const acc = async (token, body) => (await s.call('POST', '/accounts', { currency: 'PEN', opening_date: '2027-01-01', ...body }, token)).body;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alertsOf = async (suiteRef, token, type) => (await suiteRef.call('GET', '/alerts', null, token)).body.filter((a) => a.type === type);
const waitFor = async (fn, tries = 30) => { for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await sleep(100); } return null; };

test('arranque', async () => {
  assert.ok(await s.start());
  assert.ok(await day1.start());
  assert.ok(await day9.start());
});

test('E.1 no se puede pasar a credit una cuenta con metas', async () => {
  const token = await s.login('e1-user');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', opening_balance: 1000 });
  assert.equal((await s.call('POST', '/goals', { name: 'Viaje', target: 500, account_id: bank.id }, token)).status, 201);
  const res = await s.call('PUT', `/accounts/${bank.id}`, { kind: 'credit' }, token);
  assert.equal(res.status, 409);
  assert.equal(res.body.field, 'kind');
  const other = await acc(token, { name: 'Caja', kind: 'cash', opening_balance: 0 });
  assert.equal((await s.call('PUT', `/accounts/${other.id}`, { kind: 'credit' }, token)).status, 200); // sin metas sí
});

test('E.2 un error sin status no se devuelve al cliente (500 genérico)', () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-e2-'));
  process.env.TCS_DB_PATH = path.join(temp, 'e2.db');
  process.env.JWT_SECRET = 'secreto-e2';
  const transferService = require('../tcs_budget_app/server/src/services/transferService');
  const budgetService = require('../tcs_budget_app/server/src/services/budgetService');
  const transferController = require('../tcs_budget_app/server/src/controllers/transferController');
  const budgetController = require('../tcs_budget_app/server/src/controllers/budgetController');
  const { publicBody } = require('../tcs_budget_app/server/src/utils/httpErrors');
  const origPrepare = transferService.prepare;
  const origAdd = budgetService.addTransaction;
  const origRates = budgetService.prepareRates;
  const origErr = console.error;
  console.error = () => {};
  const fakeRes = () => { const r = { code: null, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
  const secret = 'SQLITE_ERROR: no such table: secreto';
  return (async () => {
    transferService.prepare = async () => { throw new Error(secret); };
    const r1 = fakeRes();
    await transferController.create({ user: { id: 1 }, body: {}, app: { get: () => null } }, r1);
    assert.equal(r1.code, 500);
    assert.equal(JSON.stringify(r1.body).includes('secreto'), false);
    budgetService.prepareRates = async () => {};
    budgetService.addTransaction = () => { throw new Error(secret); };
    const r2 = fakeRes();
    await budgetController.createTransaction({ user: { id: 1 }, body: {}, app: { get: () => null } }, r2);
    assert.equal(r2.code, 500);
    assert.equal(JSON.stringify(r2.body).includes('secreto'), false);
    // un error deliberado (con status) sí conserva su mensaje y su campo
    assert.deepEqual(publicBody(Object.assign(new Error('Importe inválido'), { status: 400, field: 'amount' })), { error: 'Importe inválido', field: 'amount' });
  })().finally(() => {
    Object.assign(transferService, { prepare: origPrepare });
    Object.assign(budgetService, { addTransaction: origAdd, prepareRates: origRates });
    console.error = origErr;
    rmSync(temp, { recursive: true, force: true });
  });
});

test('E.3 los importes por encima de 1e12 se rechazan con 400', async () => {
  const token = await s.login('e3-user');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', opening_balance: 100 });
  assert.equal((await s.call('POST', '/accounts', { name: 'Gigante', kind: 'cash', currency: 'PEN', opening_balance: 1e308 }, token)).status, 400);
  assert.equal((await s.call('PUT', `/accounts/${bank.id}`, { opening_balance: 1e13 }, token)).status, 400);
  assert.equal((await s.call('POST', `/accounts/${bank.id}/reconcile`, { balance: 1e308 }, token)).status, 400);
  assert.equal((await s.call('POST', '/goals', { name: 'Meta', target: 1e308, account_id: bank.id }, token)).status, 400);
  const goal = (await s.call('POST', '/goals', { name: 'Meta', target: 500, account_id: bank.id }, token)).body;
  assert.equal((await s.call('PUT', `/goals/${goal.id}`, { target: 1e13 }, token)).status, 400);
  assert.equal((await s.call('POST', `/goals/${goal.id}/allocate`, { amount: 1e308 }, token)).status, 400);
  const rec = { type: 'expense', currency: 'PEN', day_of_month: 5, description: 'Plantilla', account_id: bank.id };
  assert.equal((await s.call('POST', '/recurring', { ...rec, amount: 1e308 }, token)).status, 400);
  const tpl = (await s.call('POST', '/recurring', { ...rec, amount: 10 }, token)).body;
  assert.equal((await s.call('POST', `/recurring/${tpl.id}/confirm`, { amount: 1e308 }, token)).status, 400);
  assert.equal((await s.call('POST', '/accounts', { name: 'Tope', kind: 'cash', currency: 'PEN', opening_balance: 1e12 }, token)).status, 201); // el tope es inclusivo
});

test('E.4 borrar una transferencia reevalúa las alertas (saldo bajo)', async () => {
  const token = await s.login('e4-user');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', opening_balance: 0 });
  const ahorro = await acc(token, { name: 'Ahorro', kind: 'savings', opening_balance: 1000 });
  // ahorro -> banco: la liquidez (caja + banco) sube de 0 a 600; el umbral se fija después, así que no hay alerta
  const t = await s.call('POST', '/transfers', { from_account_id: ahorro.id, to_account_id: bank.id, from_amount: 600, date: '2027-02-10' }, token);
  assert.equal(t.status, 201, JSON.stringify(t.body));
  assert.equal((await s.call('PUT', '/me/preferences', { low_balance_threshold: 500 }, token)).status, 200);
  await sleep(1500); // margen para cualquier evaluación en segundo plano
  assert.equal((await alertsOf(s, token, 'low_balance')).length, 0);
  // solo borrar la transferencia devuelve la liquidez a 0 < 500: la alerta debe nacer de esa reevaluación
  assert.equal((await s.call('DELETE', `/transfers/${t.body.transfer_id}`, null, token)).status, 200);
  const found = await waitFor(async () => (await alertsOf(s, token, 'low_balance')).length === 1, 50);
  assert.ok(found, 'borrar la transferencia debe crear la alerta de saldo bajo');
});

test('E.6 divisa no soportada en dashboard, tasas y conversión se rechaza con 400', async () => {
  const token = await s.login('e6-user');
  assert.equal((await s.call('GET', '/dashboard?currency=XXX', null, token)).status, 400);
  assert.equal((await s.call('GET', '/rates/XXX', null, token)).status, 400);
  assert.equal((await s.call('GET', '/convert?amount=1&from=XXX', null, token)).status, 400);
});

test('E.5 savings_low no salta el día 1 del mes; sí desde el día 8', async () => {
  const setup = async (suiteRef, name, date) => {
    const token = await suiteRef.login(name);
    await suiteRef.call('PUT', '/me/preferences', { planned_income: 1000 }, token);
    await suiteRef.call('POST', '/transactions', { description: 'Gasto', amount: 10, currency: 'PEN', type: 'expense', category: 'needs', date }, token);
    await suiteRef.call('GET', '/dashboard?from=2027-03-01&to=2027-03-31&currency=PEN', null, token);
    await sleep(1500);
    return token;
  };
  const early = await setup(day1, 'e5-dia1', '2027-03-01T12:00:00.000Z');
  assert.equal((await alertsOf(day1, early, 'savings_low')).length, 0);
  const later = await setup(day9, 'e5-dia9', '2027-03-05T12:00:00.000Z');
  const list = await alertsOf(day9, later, 'savings_low');
  assert.equal(list.length, 1);
  assert.equal(list[0].period, '2027-03');
});
