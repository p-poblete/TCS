// Corte 9 (HTTP): proyección de saldo M11, tarjeta, proyección del gasto (R10) y % de fijos M10
// (C9.5, C9.6, C9.7, C9.10). BD temporal y «hoy» fijo: 2027-02-10.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { suite } = require('./helpers/c9.cjs');

const s = suite('c9p', '2027-02-10', 6012);
after(() => s.stop());

const acc = async (token, body) => (await s.call('POST', '/accounts', body, token)).body;
const tpl = (token, body) => s.call('POST', '/recurring', { type: 'expense', currency: 'PEN', day_of_month: 5, amount: 100, description: 'Plantilla', ...body }, token);
const tx = (token, body) => s.call('POST', '/transactions', { currency: 'PEN', category: 'wants', ...body }, token);
const projection = async (token) => (await s.call('GET', '/analytics/projection?currency=PEN', null, token)).body;
const at = (proj, date) => proj.series.find((p) => p.date === date).value;
const dash = async (token) => (await s.call('GET', '/dashboard?from=2027-02-01&to=2027-02-28&currency=PEN', null, token)).body;
const health = async (token) => (await s.call('GET', '/analytics/health?from=2027-02-01&to=2027-02-28&currency=PEN', null, token)).body;

test('arranque', async () => {
  assert.ok(await s.start());
  assert.equal((await s.call('GET', '/analytics/projection')).status, 401);
  assert.equal((await s.call('GET', '/analytics/calendar')).status, 401);
});

test('C9.5 las compras con tarjeta no reducen M11 hasta el pago recurrente de la tarjeta, y el pago la reduce una sola vez', async () => {
  const token = await s.login('usuario-p5');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 1000, opening_date: '2027-01-01' });
  const card = await acc(token, { name: 'Visa', kind: 'credit', currency: 'PEN', opening_balance: 0, opening_date: '2027-01-01' });
  assert.equal((await tx(token, { description: 'Compra', amount: 300, type: 'expense', account_id: card.id, date: '2027-02-08' })).status, 201);
  let p = await projection(token);
  assert.equal(p.liquidity, 1000); // M4 = cash + bank: la tarjeta no cuenta
  assert.equal(p.dailyRate, 0); // M12b solo con gastos de cuentas cash y bank
  assert.ok(p.series.every((x) => x.value === 1000));
  assert.equal(p.series.length, 61);
  assert.equal(p.series[0].date, '2027-02-10');
  // pago recurrente de la tarjeta: transferencia banco → tarjeta el día 20
  const pay = (await tpl(token, { type: 'transfer', account_id: bank.id, to_account_id: card.id, description: 'Pago Visa', amount: 300, day_of_month: 20 })).body;
  p = await projection(token);
  assert.equal(at(p, '2027-02-19'), 1000);
  assert.equal(at(p, '2027-02-20'), 700);
  assert.equal(at(p, '2027-03-10'), 700); // se descuenta una sola vez, no cada día
  // los de marzo (día 20) también entran en el horizonte de 60 días: 2027-03-20 → 400
  assert.equal(at(p, '2027-03-20'), 400);
  assert.equal(p.pending.filter((x) => x.template_id === pay.id).length, 2);
  // al confirmar el pago de febrero el saldo real baja y deja de estar pendiente: sigue 700 (no 400) hasta marzo
  assert.equal((await s.call('POST', `/recurring/${pay.id}/confirm`, { period: '2027-02' }, token)).status, 201);
  p = await projection(token);
  assert.equal(p.liquidity, 700);
  assert.equal(at(p, '2027-02-20'), 700);
  assert.equal(at(p, '2027-03-19'), 700);
  assert.equal(at(p, '2027-03-20'), 400);
});

test('C9.6 un recurrente de gasto cargado a la tarjeta no reduce M11', async () => {
  const token = await s.login('usuario-p6');
  await acc(token, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 1000, opening_date: '2027-01-01' });
  const card = await acc(token, { name: 'Visa', kind: 'credit', currency: 'PEN', opening_balance: 0, opening_date: '2027-01-01' });
  const t = (await tpl(token, { account_id: card.id, description: 'Streaming', amount: 50, day_of_month: 15 })).body;
  const p = await projection(token);
  assert.ok(p.series.every((x) => x.value === 1000));
  assert.ok(p.pending.some((x) => x.template_id === t.id)); // sigue en la lista de pendientes (cuenta en gasto M1)
  const d = await dash(token);
  assert.equal(d.recurring.pendingExpense, 50);
});

test('C9.7 la proyección del gasto a fin de mes (R10) y M11 usan la misma lista de recurrentes pendientes', async () => {
  const token = await s.login('usuario-p7');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 10000, opening_date: '2027-01-01' });
  assert.equal((await tx(token, { description: 'Mercado', amount: 60, type: 'expense', account_id: bank.id, date: '2027-02-05' })).status, 201);
  const rent = (await tpl(token, { account_id: bank.id, description: 'Alquiler', amount: 800, day_of_month: 25 })).body;
  // M12 = 60 / 6 días (05→10 feb) = 10 al día; faltan 18 días hasta el 28
  let d = await dash(token);
  assert.equal(d.projection.value, 60 + 10 * 18 + 800);
  let p = await projection(token);
  const mine = (list) => list.filter((x) => x.type === 'expense' && x.period === '2027-02').map((x) => [x.template_id, x.value]);
  assert.deepEqual(mine(p.pending), [[rent.id, 800]]);
  assert.deepEqual(d.recurring.pending.map((x) => [x.template_id, x.value]), mine(p.pending));
  assert.equal(p.dailyRate, 10); // M12b = M12 mientras todo es operativo
  assert.equal(at(p, '2027-02-10'), 9940);
  assert.equal(at(p, '2027-02-24'), 9940 - 14 * 10);
  assert.equal(at(p, '2027-02-25'), 9940 - 15 * 10 - 800);
  // un recurrente confirmado ya no cuenta como pendiente ni entra en M12: el gasto realizado sube y el ritmo no
  const gym = (await tpl(token, { account_id: bank.id, description: 'Gimnasio', amount: 100, day_of_month: 3 })).body;
  assert.equal((await s.call('POST', `/recurring/${gym.id}/confirm`, { period: '2027-02' }, token)).status, 201);
  d = await dash(token);
  // realizado 160; M12 = 60 / 8 días (03→10 feb) = 7,5 al día; 18 días restantes; pendiente 800
  assert.equal(d.flow.expense, 160);
  assert.equal(d.projection.value, 160 + 7.5 * 18 + 800);
  p = await projection(token);
  assert.equal(p.dailyRate, 7.5);
  assert.deepEqual(d.recurring.pending.map((x) => [x.template_id, x.value]), mine(p.pending));
  // omitir el alquiler lo quita de ambas
  assert.equal((await s.call('POST', `/recurring/${rent.id}/skip`, { period: '2027-02' }, token)).status, 201);
  d = await dash(token);
  p = await projection(token);
  assert.equal(d.projection.value, 160 + 7.5 * 18);
  assert.deepEqual(d.recurring.pending, []);
  assert.deepEqual(mine(p.pending), []);
  // en otro período la proyección sigue siendo null
  const feb = (await s.call('GET', '/dashboard?from=2027-01-01&to=2027-01-31&currency=PEN', null, token)).body;
  assert.equal(feb.projection, null);
});

test('calendario: pasado con M1 por día, futuro con M11 y recurrentes con su estado', async () => {
  const token = await s.login('usuario-pc');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 2000, opening_date: '2027-01-01' });
  await tx(token, { description: 'Cena', amount: 45, type: 'expense', account_id: bank.id, date: '2027-02-04' });
  await tx(token, { description: 'Sueldo', amount: 500, type: 'income', category: 'savings', account_id: bank.id, date: '2027-02-04' });
  const t = (await tpl(token, { account_id: bank.id, description: 'Luz', amount: 120, day_of_month: 18 })).body;
  const done = (await tpl(token, { account_id: bank.id, description: 'Agua', amount: 30, day_of_month: 2 })).body;
  await s.call('POST', `/recurring/${done.id}/confirm`, { period: '2027-02' }, token);
  const cal = (await s.call('GET', '/analytics/calendar?month=2027-02&currency=PEN', null, token)).body;
  assert.equal(cal.today, '2027-02-10');
  assert.equal(cal.days.length, 28);
  const d4 = cal.days.find((d) => d.day === '2027-02-04');
  assert.equal(d4.state, 'past');
  assert.equal(d4.expense, 45);
  assert.equal(d4.income, 500);
  assert.equal(d4.balance, null);
  assert.equal(cal.days.find((d) => d.day === '2027-02-10').state, 'today');
  const d18 = cal.days.find((d) => d.day === '2027-02-18');
  assert.equal(d18.state, 'future');
  assert.equal(d18.expense, undefined); // el futuro no trae M1
  assert.ok(d18.balance !== null);
  assert.deepEqual(d18.items.map((i) => [i.template_id, i.status]), [[t.id, 'pending']]);
  assert.equal(cal.days.find((d) => d.day === '2027-02-02').items[0].status, 'confirmed');
  assert.equal(cal.maxExpense, 45);
  // la lista de pendientes parte de hoy y cubre 60 días: febrero solo trae la luz; marzo y abril (hasta el 11), las dos
  assert.deepEqual(cal.pending.map((p) => [p.template_id, p.period]), [[t.id, '2027-02'], [done.id, '2027-03'], [t.id, '2027-03'], [done.id, '2027-04']]);
  assert.equal((await s.call('GET', '/analytics/calendar?month=2027-13', null, token)).status, 400);
  // un mes pasado solo muestra lo ejecutado
  const jan = (await s.call('GET', '/analytics/calendar?month=2027-01&currency=PEN', null, token)).body;
  assert.ok(jan.days.every((d) => d.items.length === 0 && d.balance === null));
});

test('C9.10 el % de fijos deja de mostrar «—» (M10 = recurrentes de gasto confirmados + pendientes / ingresos)', async () => {
  const token = await s.login('usuario-p10');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 5000, opening_date: '2027-01-01' });
  await tx(token, { description: 'Sueldo', amount: 4000, type: 'income', category: 'savings', account_id: bank.id, date: '2027-02-01' });
  // sin recurrentes: «—» con su motivo
  let h = await health(token);
  assert.equal(h.fixedShare.value, null);
  assert.equal(h.fixedShare.reason, 'no_recurring');
  const rent = (await tpl(token, { account_id: bank.id, description: 'Alquiler', amount: 800, day_of_month: 25 })).body;
  const gym = (await tpl(token, { account_id: bank.id, description: 'Gimnasio', amount: 100, day_of_month: 3 })).body;
  await tpl(token, { type: 'income', account_id: bank.id, description: 'Extra', amount: 999, day_of_month: 27 }); // un ingreso no es gasto fijo
  h = await health(token);
  assert.equal(h.fixedShare.value, 22.5); // pendientes: 800 + 100 de 4000
  assert.equal(h.fixedShare.pending, 900);
  assert.equal(h.fixedShare.confirmed, 0);
  await s.call('POST', `/recurring/${gym.id}/confirm`, { period: '2027-02' }, token);
  h = await health(token);
  assert.equal(h.fixedShare.value, 22.5); // confirmado + pendiente: el total no cambia al confirmar
  assert.equal(h.fixedShare.confirmed, 100);
  assert.equal(h.fixedShare.pending, 800);
  await s.call('POST', `/recurring/${rent.id}/skip`, { period: '2027-02' }, token);
  h = await health(token);
  assert.equal(h.fixedShare.value, 2.5); // omitir la quita del mes
  // sin ingresos en el período: «—» con otro motivo
  const none = await s.call('GET', '/analytics/health?from=2027-03-01&to=2027-03-31&currency=PEN', null, token);
  assert.equal(none.body.fixedShare.value, null);
  assert.equal(none.body.fixedShare.reason, 'zero_income');
});
