// Corte 4 (HTTP): transferencias R4 (C4.1–C4.7). BD temporal, tasas simuladas (1 USD = 4 PEN).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c4-'));
const PORT = require('./helpers/port.cjs').pickPort(5);
const BASE = `http://127.0.0.1:${PORT}/api`;
const CONTROL = path.join(temp, 'fx.json');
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
const account = async (name, kind, currency, opening = 0) =>
  (await call('POST', '/accounts', { name, kind, currency, opening_balance: opening, opening_date: shift(T, -20) }, token)).body;
const transfer = (from, to, amount, extra = {}) =>
  call('POST', '/transfers', { from_account_id: from.id, to_account_id: to.id, from_amount: amount, date: shift(T, -3), ...extra }, token);
const net = async () => (await call('GET', '/analytics/balances?currency=PEN', null, token)).body.net.value;
const budget = async () => (await call('GET', `/budget?currency=PEN&from=${shift(T, -20)}&to=${T}`, null, token)).body;
const bal = async (a) => (await call('GET', '/accounts', null, token)).body.find((x) => x.id === a.id).balance;

test('arranque', async () => {
  writeFileSync(CONTROL, JSON.stringify({ defaultPen: 4 }));
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers/fx-sim.cjs'), path.join(__dirname, '../tcs_budget_app/server/src/app.js')], {
    env: { ...process.env, TCS_PORT: String(PORT), TCS_DB_PATH: path.join(temp, 'api.db'), JWT_SECRET: 'secreto-c4', TCS_FX_CONTROL: CONTROL },
    stdio: 'ignore'
  });
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    try { up = (await fetch(`${BASE}/health`)).ok; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(up);
  await call('POST', '/auth/register', { username: 'cua', password: 'clave-segura-1' });
  token = (await call('POST', '/auth/login', { username: 'cua', password: 'clave-segura-1' })).body.token;
});

test('C4.1 y C4.2: misma divisa no altera patrimonio ni ingresos/gastos; sin JWT 401', async () => {
  assert.equal((await call('POST', '/transfers', {})).status, 401);
  const a = await account('Banco A', 'bank', 'PEN', 1000);
  const b = await account('Efectivo', 'cash', 'PEN', 50);
  await call('POST', '/transactions', { description: 'Sueldo', amount: 500, currency: 'PEN', type: 'income', category: 'savings', date: shift(T, -5), account_id: a.id }, token);
  const before = { net: await net(), budget: await budget() };
  const r = await transfer(a, b, 300);
  assert.equal(r.status, 201);
  assert.equal(r.body.from.kind, 'transfer');
  assert.equal(r.body.from.type, 'expense');
  assert.equal(r.body.to.type, 'income');
  assert.equal(r.body.from.transferId, r.body.to.transferId);
  assert.equal(r.body.from.accountAmount, -300);
  assert.equal(r.body.to.accountAmount, 300);
  assert.equal(await bal(a), 1200);
  assert.equal(await bal(b), 350);
  assert.equal(await net(), before.net);
  const after = await budget();
  for (const k of ['totalIncome', 'totalExpenses', 'balance', 'spent', 'targets', 'alerts']) assert.deepEqual(after[k], before.budget[k]);
  assert.equal(after.transactions.length, before.budget.transactions.length);
  assert.equal(after.transfers.length, 1);
  assert.equal(after.transfers[0].from.name, 'Banco A');
  assert.equal(after.transfers[0].to.name, 'Efectivo');
});

test('C4.3: borrar un lado borra los dos; PUT sobre una fila transfer da 409; PUT/DELETE del par', async () => {
  const a = await account('B3a', 'bank', 'PEN', 100);
  const b = await account('B3b', 'bank', 'PEN', 0);
  const r = await transfer(a, b, 40);
  const put = await call('PUT', `/transactions/${r.body.to.id}`, { description: 'x', amount: 1, currency: 'PEN', type: 'income', category: 'savings' }, token);
  assert.equal(put.status, 409);
  const edit = await call('PUT', `/transfers/${r.body.transfer_id}`, { from_account_id: a.id, to_account_id: b.id, from_amount: 25, date: shift(T, -2) }, token);
  assert.equal(edit.status, 200);
  assert.equal(edit.body.transfer_id, r.body.transfer_id);
  assert.equal(await bal(a), 75);
  assert.equal(await bal(b), 25);
  const del = await call('DELETE', `/transactions/${edit.body.to.id}`, null, token);
  assert.equal(del.status, 200);
  assert.equal(await bal(a), 100);
  assert.equal(await bal(b), 0);
  assert.equal((await call('DELETE', `/transactions/${edit.body.from.id}`, null, token)).status, 404);
  const r2 = await transfer(a, b, 10);
  assert.equal((await call('DELETE', `/transfers/${r2.body.transfer_id}`, null, token)).status, 200);
  assert.equal((await call('DELETE', `/transfers/${r2.body.transfer_id}`, null, token)).status, 404);
  assert.equal((await call('PUT', '/transfers/no-existe', { from_account_id: a.id, to_account_id: b.id, from_amount: 1 }, token)).status, 404);
  assert.equal(await bal(a), 100);
});

test('C4.4: pagar la tarjeta reduce la deuda y no cuenta como gasto', async () => {
  const bank = await account('Banco pago', 'bank', 'PEN', 1000);
  const card = await account('Visa', 'credit', 'PEN', 0);
  await call('POST', '/transactions', { description: 'Compra', amount: 200, currency: 'PEN', type: 'expense', category: 'wants', date: shift(T, -6), account_id: card.id }, token);
  assert.equal(await bal(card), -200);
  const expensesBefore = (await budget()).totalExpenses;
  const netBefore = await net();
  assert.equal((await transfer(bank, card, 150)).status, 201);
  assert.equal(await bal(card), -50);
  assert.equal(await bal(bank), 850);
  assert.equal((await budget()).totalExpenses, expensesBefore);
  assert.equal(await net(), netBefore);
});

test('C4.5: tarjeta bimoneda como dos cuentas concilia sin ajustes espurios', async () => {
  const bank = await account('Banco USD', 'bank', 'USD', 500);
  const cardUsd = await account('Visa USD', 'credit', 'USD', 0);
  const cardPen = await account('Visa PEN', 'credit', 'PEN', 0);
  await call('POST', '/transactions', { description: 'Compra USD', amount: 100, currency: 'USD', type: 'expense', category: 'wants', date: shift(T, -8), account_id: cardUsd.id }, token);
  await call('POST', '/transactions', { description: 'Compra PEN', amount: 80, currency: 'PEN', type: 'expense', category: 'needs', date: shift(T, -8), account_id: cardPen.id }, token);
  assert.equal((await transfer(bank, cardUsd, 100)).status, 201);
  assert.equal((await transfer(bank, cardPen, 20, { to_amount: 80 })).status, 201); // USD 20 → PEN 80
  const rUsd = await call('POST', `/accounts/${cardUsd.id}/reconcile`, { balance: 0 }, token);
  const rPen = await call('POST', `/accounts/${cardPen.id}/reconcile`, { balance: 0 }, token);
  assert.equal(rUsd.body.adjustment, null);
  assert.equal(rPen.body.adjustment, null);
  assert.equal(rUsd.body.account.balance, 0);
  assert.equal(rPen.body.account.balance, 0);
  assert.equal(await bal(bank), 380);
});

test('C4.6: PEN→USD guarda importes distintos y amount = valor en PEN del origen', async () => {
  const pen = await account('Soles', 'bank', 'PEN', 1000);
  const usd = await account('Dólares', 'bank', 'USD', 0);
  const before = await net();
  assert.equal((await transfer(pen, usd, 400)).status, 400); // falta to_amount al cambiar de divisa
  const r = await transfer(pen, usd, 400, { to_amount: 98 });
  assert.equal(r.status, 201);
  assert.equal(r.body.from.originalAmount, 400);
  assert.equal(r.body.from.currency, 'PEN');
  assert.equal(r.body.to.originalAmount, 98);
  assert.equal(r.body.to.currency, 'USD');
  assert.equal(r.body.from.amount, 400);
  assert.equal(r.body.to.amount, 400);
  assert.ok(Math.abs(r.body.to.fxRate - 98 / 400) < 1e-9);
  assert.equal(await bal(pen), 600);
  assert.equal(await bal(usd), 98);
  // el margen del cambio (98 USD = 392 PEN, no 400) es patrimonio, no flujo
  assert.equal(Math.round((await net() - before) * 100) / 100, -8);
  // origen en USD: amount = valor en PEN del origen (50 USD = 200 PEN)
  const back = await transfer(usd, pen, 50, { to_amount: 190 });
  assert.equal(back.body.from.amount, 200);
  assert.equal(back.body.to.amount, 200);
  assert.equal((await transfer(pen, usd, 1, { to_amount: 0 })).status, 400);
});

test('C4.7: origen = destino, importe ≤ 0, cuenta archivada y datos inválidos dan 400/404', async () => {
  const a = await account('V7a', 'bank', 'PEN', 100);
  const b = await account('V7b', 'bank', 'PEN', 0);
  const old = await account('V7vieja', 'bank', 'PEN', 0);
  assert.equal((await transfer(a, a, 10)).status, 400);
  assert.equal((await transfer(a, b, 0)).status, 400);
  assert.equal((await transfer(a, b, -5)).status, 400);
  assert.equal((await transfer(a, b, 'abc')).status, 400);
  assert.equal((await transfer(a, b, 10, { to_amount: 11 })).status, 400);
  assert.equal((await transfer(a, b, 10, { date: shift(T, 3) })).status, 400);
  assert.equal((await transfer(a, b, 10, { date: shift(T, -40) })).status, 400); // antes de la apertura
  assert.equal((await call('POST', `/accounts/${old.id}/archive`, null, token)).status, 200);
  assert.equal((await transfer(a, old, 10)).status, 400);
  assert.equal((await transfer(old, a, 10)).status, 400);
  assert.equal((await transfer(a, { id: 99999 }, 10)).status, 404);
  assert.equal(await bal(a), 100);
});

test('R5: la transferencia con fecha ≤ reconciled_at quita la conciliación de ambas cuentas', async () => {
  const a = await account('R5a', 'bank', 'PEN', 100);
  const b = await account('R5b', 'bank', 'PEN', 0);
  await call('POST', `/accounts/${a.id}/reconcile`, { balance: 100, date: shift(T, -2) }, token);
  await call('POST', `/accounts/${b.id}/reconcile`, { balance: 0, date: shift(T, -2) }, token);
  const ok = await transfer(a, b, 10, { date: T });
  assert.equal(ok.body.reconciliationLost, undefined);
  const lost = await transfer(a, b, 10, { date: shift(T, -2) });
  assert.equal(lost.body.reconciliationLost.length, 2);
  const list = (await call('GET', '/accounts', null, token)).body;
  assert.equal(list.find((x) => x.id === a.id).reconciled_at, null);
  assert.equal(list.find((x) => x.id === b.id).reconciled_at, null);
});

test('C4.1 (redondeo): misma divisa deja los dos lados opuestos y la serie M2 intacta en PEN y USD', async () => {
  const e1 = await account('EUR1', 'bank', 'EUR', 123.45);
  const e2 = await account('EUR2', 'bank', 'EUR', 77.77);
  const p1 = await account('PEN1', 'bank', 'PEN', 1000.01);
  const p2 = await account('PEN2', 'cash', 'PEN', 3.33);
  const series = async (cur) => (await call('GET', `/analytics/balances?currency=${cur}`, null, token)).body.net.series;
  for (const [x, y] of [[e1, e2], [p1, p2]]) {
    for (const amount of [0.01, 33.335, 100 / 3, 7.77, 41.13]) {
      const before = { PEN: await series('PEN'), USD: await series('USD') };
      const r = await transfer(x, y, amount);
      assert.equal(r.status, 201);
      assert.equal(r.body.from.accountAmount, -r.body.to.accountAmount);
      assert.equal(r.body.from.amount, r.body.to.amount);
      assert.deepEqual(await series('PEN'), before.PEN, `PEN ${amount}`);
      assert.deepEqual(await series('USD'), before.USD, `USD ${amount}`);
      const back = await transfer(y, x, amount, { date: shift(T, -2) });
      assert.equal(back.status, 201);
      assert.deepEqual(await series('PEN'), before.PEN);
      assert.deepEqual(await series('USD'), before.USD);
    }
  }
});

test('C3b.6 + C4.1: posiciones, exposición y patrimonio cuadran exactamente (reparto Hamilton), con tasa 3,75 y saldos negativos', async () => {
  writeFileSync(CONTROL, JSON.stringify({ defaultPen: 3.75 }));
  try {
    await call('POST', '/auth/register', { username: 'cub', password: 'clave-segura-1' });
    const own = (await call('POST', '/auth/login', { username: 'cub', password: 'clave-segura-1' })).body.token;
    const mk = async (name, kind, currency, opening) =>
      (await call('POST', '/accounts', { name, kind, currency, opening_balance: opening, opening_date: shift(T, -50) }, own)).body;
    const u1 = await mk('U1', 'bank', 'USD', 0.1);
    const u2 = await mk('U2', 'cash', 'USD', 0.1);
    const u3 = await mk('U3', 'savings', 'USD', 0.07);
    const card = await mk('Tarjeta', 'credit', 'USD', -0.13);
    await mk('P1', 'bank', 'PEN', 10.01);
    await mk('P2', 'credit', 'PEN', -3.33);
    const Q = `from=${shift(T, -45)}&to=${shift(T, -25)}`;
    const get = async (cur) => (await call('GET', `/analytics/balances?currency=${cur}&${Q}`, null, own)).body;
    const check = async (cur) => {
      const b = await get(cur);
      const c = (n) => Math.round(n * 100);
      const sumPos = b.accounts.reduce((a, p) => a + c(p.value), 0);
      assert.equal(sumPos, c(b.net.value), `Σ posiciones = patrimonio (${cur})`);
      assert.equal(b.exposure.reduce((a, e) => a + c(e.value), 0), c(b.net.value), `Σ exposición = patrimonio (${cur})`);
      return b;
    };
    const pen = await check('PEN');
    assert.equal(pen.accounts.length, 6);
    const usdExp = pen.exposure.find((e) => e.currency === 'USD');
    assert.equal(Math.round(usdExp.value * 100), Math.round(0.14 * 3.75 * 100));
    const usdBase = await check('USD');
    const before = { PEN: pen.net.series, USD: usdBase.net.series };
    // dos cuentas USD de 0,10 con tasa 3,75: 0,75 en total (no 0,76)
    const solo = (await call('POST', '/auth/register', { username: 'cuc', password: 'clave-segura-1' }));
    assert.equal(solo.status < 300, true);
    const t2 = (await call('POST', '/auth/login', { username: 'cuc', password: 'clave-segura-1' })).body.token;
    for (const n of ['A', 'B']) await call('POST', '/accounts', { name: n, kind: 'bank', currency: 'USD', opening_balance: 0.1, opening_date: shift(T, -50) }, t2);
    const two = (await call('GET', `/analytics/balances?currency=PEN&${Q}`, null, t2)).body;
    assert.equal(two.net.value, 0.75);
    assert.equal(two.accounts.reduce((a, p) => a + Math.round(p.value * 100), 0), 75);
    // transferencia misma divisa: no cambia el total y siguen cuadrando
    const r = await call('POST', '/transfers', { from_account_id: u1.id, to_account_id: card.id, from_amount: 0.03, date: shift(T, -30) }, own);
    assert.equal(r.status, 201);
    assert.deepEqual((await check('PEN')).net.series, before.PEN);
    assert.deepEqual((await check('USD')).net.series, before.USD);
    for (const d of (await get('PEN')).net.series) assert.equal(Number.isInteger(Math.round(d.value * 100)), true);
  } finally {
    writeFileSync(CONTROL, JSON.stringify({ defaultPen: 4 }));
  }
});
