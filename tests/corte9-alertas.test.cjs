// Corte 9 (HTTP): alertas de saldo bajo previsto (M11) y de pago próximo (R10) (C9.8, C9.9).
// BD temporal y «hoy» fijo: 2027-02-10.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { suite } = require('./helpers/c9.cjs');

const s = suite('c9a', '2027-02-10', 6013);
after(() => s.stop());

const acc = async (token, body) => (await s.call('POST', '/accounts', body, token)).body;
const tpl = (token, body) => s.call('POST', '/recurring', { type: 'expense', currency: 'PEN', day_of_month: 5, amount: 100, description: 'Plantilla', ...body }, token);
const alerts = async (token, type) => (await s.call('GET', '/alerts', null, token)).body.filter((a) => a.type === type);

test('arranque', async () => {
  assert.ok(await s.start());
});

test('umbral de saldo bajo: se valida y se guarda en las preferencias', async () => {
  const token = await s.login('usuario-a0');
  assert.equal((await s.call('PUT', '/me/preferences', { low_balance_threshold: -1 }, token)).status, 400);
  assert.equal((await s.call('PUT', '/me/preferences', { low_balance_threshold: 'x' }, token)).status, 400);
  const ok = await s.call('PUT', '/me/preferences', { low_balance_threshold: 250.5 }, token);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.low_balance_threshold, 250.5);
  assert.equal((await s.call('GET', '/me/preferences', null, token)).body.low_balance_threshold, 250.5);
});

test('C9.8 un recurrente que deja M11 bajo el umbral en 14 días crea una alerta; desplazar el primer día bajo en el mes no crea otra', async () => {
  const token = await s.login('usuario-a8');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 1000, opening_date: '2027-01-01' });
  await s.call('PUT', '/me/preferences', { low_balance_threshold: 500 }, token);
  assert.equal((await alerts(token, 'low_balance')).length, 0); // sin recurrentes, M11 = 1000 ≥ 500
  // el alquiler del día 20 (10 días) deja 300 < 500
  const rent = (await tpl(token, { account_id: bank.id, description: 'Alquiler', amount: 700, day_of_month: 20 })).body;
  let list = await alerts(token, 'low_balance');
  assert.equal(list.length, 1);
  assert.equal(list[0].scope, 'liquidez');
  assert.equal(list[0].period, '2027-02');
  assert.equal(list[0].params.date, '2027-02-20');
  assert.equal(list[0].params.value, 300);
  assert.equal(list[0].params.threshold, 500);
  assert.equal(list[0].read_at, null);
  // una segunda evaluación (cargar el Resumen) no duplica
  await s.call('GET', '/dashboard?from=2027-02-01&to=2027-02-28&currency=PEN', null, token);
  assert.equal((await alerts(token, 'low_balance')).length, 1);
  // el primer día bajo se desplaza (20 → 22) dentro del mismo mes: la alerta sigue siendo una
  assert.equal((await s.call('PUT', `/recurring/${rent.id}`, { day_of_month: 22 }, token)).status, 200);
  await s.call('GET', '/dashboard?from=2027-02-01&to=2027-02-28&currency=PEN', null, token);
  list = await alerts(token, 'low_balance');
  assert.equal(list.length, 1);
  assert.equal((await s.call('GET', '/analytics/projection?currency=PEN', null, token)).body.low.date, '2027-02-22');
  // un recurrente a más de 14 días no avisa: lo que caiga después del día 14 no cuenta
  const far = await s.login('usuario-a8b');
  const b2 = await acc(far, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 1000, opening_date: '2027-01-01' });
  await s.call('PUT', '/me/preferences', { low_balance_threshold: 500 }, far);
  await tpl(far, { account_id: b2.id, description: 'Alquiler', amount: 700, day_of_month: 26 }); // 16 días
  assert.equal((await alerts(far, 'low_balance')).length, 0);
  assert.equal((await s.call('GET', '/analytics/projection?currency=PEN', null, far)).body.low, null);
});

test('C9.9 aparece la alerta de pago en los próximos 3 días (una por plantilla y mes)', async () => {
  const token = await s.login('usuario-a9');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 5000, opening_date: '2027-01-01' });
  const near = (await tpl(token, { account_id: bank.id, description: 'Internet', amount: 80, day_of_month: 12 })).body; // en 2 días
  const edge = (await tpl(token, { account_id: bank.id, description: 'Teléfono', amount: 60, day_of_month: 13 })).body; // en 3 días
  await tpl(token, { account_id: bank.id, description: 'Revista', amount: 20, day_of_month: 14 }); // en 4 días: aún no
  await tpl(token, { type: 'income', account_id: bank.id, description: 'Extra', amount: 300, day_of_month: 11 }); // un ingreso no es un pago
  await tpl(token, { account_id: bank.id, description: 'Pasado', amount: 20, day_of_month: 9 }); // ya venció: no es «próximo»
  let list = await alerts(token, 'payment_due');
  assert.deepEqual(list.map((a) => a.scope).sort(), [`template:${near.id}`, `template:${edge.id}`].sort());
  const a = list.find((x) => x.scope === `template:${near.id}`);
  assert.equal(a.period, '2027-02');
  assert.equal(a.params.description, 'Internet');
  assert.equal(a.params.due, '2027-02-12');
  assert.equal(a.params.days, 2);
  assert.equal(a.params.amount, 80);
  // reevaluar no duplica
  await s.call('GET', '/dashboard?from=2027-02-01&to=2027-02-28&currency=PEN', null, token);
  assert.equal((await alerts(token, 'payment_due')).length, 2);
  // confirmar el pago no borra el aviso del historial ni crea otro
  await s.call('POST', `/recurring/${near.id}/confirm`, { period: '2027-02' }, token);
  assert.equal((await alerts(token, 'payment_due')).length, 2);
});
