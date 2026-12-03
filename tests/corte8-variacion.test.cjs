// Corte 8 (HTTP): descomposición de la variación del patrimonio (R9, C8.1-C8.5). BD temporal, tasas simuladas.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { suite, todayLima, shift } = require('./helpers/c8.cjs');

const T = todayLima();
// Tasa USD→PEN: 3.70 todos los días salvo hoy (3.80)
const s = suite('c8v', { defaultPen: 3.7, pen: { [T]: 3.8 } });
after(() => s.stop());
const close = (a, b) => assert.ok(Math.abs(a - b) < 0.011, `${a} ≠ ${b}`);
const acc = async (token, body) => (await s.call('POST', '/accounts', body, token)).body;
const variation = (token, from, to) => s.call('GET', `/analytics/variation?from=${from}&to=${to}&currency=PEN`, null, token);
const step = (v, key) => v.body.steps.find((x) => x.key === key).value;

test('arranque', async () => {
  assert.ok(await s.start());
  assert.equal((await s.call('GET', '/analytics/variation')).status, 401);
  assert.equal((await s.call('GET', '/analytics/health')).status, 401);
});

test('C8.1 tasas constantes y sin ajustes: efecto cambiario 0 (con flujo y varias divisas)', async () => {
  const token = await s.login('usuario8v1');
  const pen = await acc(token, { name: 'Sueldo', kind: 'bank', currency: 'PEN', opening_balance: 200, opening_date: shift(T, -40) });
  const usd = await acc(token, { name: 'Dólares', kind: 'bank', currency: 'USD', opening_balance: 100, opening_date: shift(T, -40) });
  const mk = (account_id, over) => s.call('POST', '/transactions', { description: 'x', currency: 'PEN', category: 'wants', date: shift(T, -15), account_id, ...over }, token);
  assert.equal((await mk(pen.id, { amount: 1000, type: 'income', category: 'savings' })).status, 201);
  assert.equal((await mk(pen.id, { amount: 50, type: 'expense', category: 'needs' })).status, 201);
  assert.equal((await mk(usd.id, { amount: 10, currency: 'USD', type: 'expense', category: 'wants' })).status, 201);
  const v = await variation(token, shift(T, -20), shift(T, -10));
  assert.equal(v.status, 200);
  assert.equal(v.body.fx, 0);
  assert.equal(v.body.adjustments, 0);
  assert.equal(v.body.openings, 0);
  assert.equal(v.body.flow.income, 1000);
  assert.equal(v.body.flow.needs, 50);
  assert.equal(v.body.flow.wants, 37);
  close(v.body.final - v.body.initial, 913);
});

test('C8.2 USD 100 sin movimientos y tasa 3.70 → 3.80: efecto PEN 10', async () => {
  const token = await s.login('usuario8v2');
  await acc(token, { name: 'Dólares', kind: 'bank', currency: 'USD', opening_balance: 100, opening_date: shift(T, -30) });
  const v = await variation(token, shift(T, -5), T);
  assert.equal(v.status, 200);
  assert.equal(v.body.initial, 370);
  assert.equal(v.body.final, 380);
  assert.equal(v.body.fx, 10);
  assert.equal(v.body.variation, 10);
  assert.equal(v.body.flow.net, 0);
  assert.equal(step(v, 'fx'), 10);
});

test('C8.3 abrir una cuenta con saldo dentro del período: va a Aperturas y no altera el efecto', async () => {
  const token = await s.login('usuario8v3');
  await acc(token, { name: 'Nueva USD', kind: 'bank', currency: 'USD', opening_balance: 50, opening_date: shift(T, -15) });
  const calm = await variation(token, shift(T, -20), shift(T, -10));
  assert.equal(calm.body.initial, 0);
  assert.equal(calm.body.openings, 185);
  assert.equal(calm.body.fx, 0);
  assert.equal(calm.body.final, 185);
  // Con la tasa de hoy a 3.80, el efecto solo es el movimiento de la tasa desde la apertura (50 × 0.10)
  const w = await acc(token, { name: 'Otra USD', kind: 'bank', currency: 'USD', opening_balance: 50, opening_date: shift(T, -3) });
  assert.ok(w.id);
  const moving = await variation(token, shift(T, -5), T);
  assert.equal(moving.body.openings, 185); // 50 × 3.70 a la fecha de apertura
  assert.equal(moving.body.final, 380);     // 100 USD × 3.80
  assert.equal(moving.body.fx, 10); // 2 cuentas × (50 × 0.10): la apertura no cuenta como efecto
});

test('C8.4 primer mes de uso: efecto cambiario 0 con tasas constantes', async () => {
  const token = await s.login('usuario8v4');
  const pen = await acc(token, { name: 'Efectivo', kind: 'cash', currency: 'PEN', opening_balance: 300, opening_date: shift(T, -18) });
  const usd = await acc(token, { name: 'USD', kind: 'bank', currency: 'USD', opening_balance: 40, opening_date: shift(T, -18) });
  await s.call('POST', '/transactions', { description: 'Venta', amount: 120, currency: 'PEN', type: 'income', category: 'savings', date: shift(T, -14), account_id: pen.id }, token);
  await s.call('POST', '/transactions', { description: 'Café', amount: 5, currency: 'USD', type: 'expense', category: 'wants', date: shift(T, -13), account_id: usd.id }, token);
  const v = await variation(token, shift(T, -20), shift(T, -10));
  assert.equal(v.body.initial, 0);
  assert.equal(v.body.openings, 300 + 40 * 3.7);
  assert.equal(v.body.fx, 0);
  close(v.body.final, 300 + 148 + 120 - 18.5);
});

test('C8.5 patrimonio final = balance = último punto del gráfico; la cascada cuadra', async () => {
  const token = await s.login('usuario8v5');
  const usd = await acc(token, { name: 'USD', kind: 'bank', currency: 'USD', opening_balance: 100, opening_date: shift(T, -30) });
  const pen = await acc(token, { name: 'PEN', kind: 'bank', currency: 'PEN', opening_balance: 100, opening_date: shift(T, -30) });
  const card = await acc(token, { name: 'Tarjeta', kind: 'credit', currency: 'PEN', opening_balance: -40, opening_date: shift(T, -30) });
  await s.call('POST', '/transactions', { description: 'Sueldo', amount: 500, currency: 'PEN', type: 'income', category: 'savings', date: shift(T, -3), account_id: pen.id }, token);
  await s.call('POST', '/transactions', { description: 'Cena', amount: 20, currency: 'USD', type: 'expense', category: 'wants', date: shift(T, -2), account_id: usd.id }, token);
  const v = await variation(token, shift(T, -5), T);
  const chart = await s.call('GET', `/analytics/balances?range=1M&to=${T}&currency=PEN`, null, token);
  const lastPoint = chart.body.net.series[chart.body.net.series.length - 1].value;
  assert.equal(v.body.final, lastPoint);
  assert.equal(v.body.balance.net, lastPoint);
  assert.equal(v.body.balance.liabilities.total, -40);
  const sum = v.body.steps.filter((x) => x.kind !== 'total').reduce((a, x) => a + x.value, v.body.initial);
  close(sum, v.body.final);
  assert.equal(v.body.steps[0].key, 'initial');
  assert.equal(v.body.steps[v.body.steps.length - 1].key, 'final');
  assert.equal((await s.call('GET', '/analytics/variation?from=2026-13-01&to=2026-12-01', null, token)).status, 400);
});
