// Corte 10 (HTTP): metas como dinero apartado (R8): validaciones, reparto del saldo, prorrateo y ritmo (C10.1-C10.5, C10.7).
// BD temporal y «hoy» fijo: 2027-02-10.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { suite } = require('./helpers/c9.cjs');

const s = suite('c10a', '2027-02-10', 6100);
after(() => s.stop());

const acc = async (token, body) => (await s.call('POST', '/accounts', { currency: 'PEN', opening_balance: 0, opening_date: '2027-01-01', ...body }, token)).body;
const goal = async (token, body) => s.call('POST', '/goals', { name: 'Meta', target: 1000, ...body }, token);
const spend = (token, accountId, amount) => s.call('POST', '/transactions', { description: 'Retiro', amount, currency: 'PEN', type: 'expense', category: 'needs', date: '2027-02-09', account_id: accountId }, token);
const list = async (token) => (await s.call('GET', '/goals', null, token)).body;

test('arranque', async () => {
  assert.ok(await s.start());
});

test('C10.1 apartar más que el disponible da 400 y no cambia lo apartado', async () => {
  const token = await s.login('usuario-g1');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', opening_balance: 1000 });
  const a = (await goal(token, { name: 'Viaje', account_id: bank.id })).body;
  const b = (await goal(token, { name: 'Laptop', account_id: bank.id })).body;
  assert.equal((await s.call('POST', `/goals/${a.id}/allocate`, { amount: 700 }, token)).status, 200);
  // la suma de la cuenta (700 + 400) supera el saldo de 1000
  const over = await s.call('POST', `/goals/${b.id}/allocate`, { amount: 400 }, token);
  assert.equal(over.status, 400);
  assert.equal(over.body.field, 'amount');
  assert.equal((await s.call('POST', `/goals/${b.id}/allocate`, { amount: 300 }, token)).status, 200); // justo el saldo
  assert.equal((await s.call('POST', `/goals/${b.id}/allocate`, { amount: 0.01 }, token)).status, 400);
  const data = await list(token);
  assert.deepEqual(data.goals.map((g) => g.allocated), [700, 300]);
  assert.deepEqual(data.accounts.map((x) => [x.allocated, x.available]), [[1000, 0]]);
  // montos inválidos
  for (const amount of [0, -5, 'x', null, true]) assert.equal((await s.call('POST', `/goals/${a.id}/allocate`, { amount }, token)).status, 400);
  // liberar: no deja allocated < 0
  assert.equal((await s.call('POST', `/goals/${a.id}/release`, { amount: 700.01 }, token)).status, 400);
  const rel = await s.call('POST', `/goals/${a.id}/release`, { amount: 200 }, token);
  assert.equal(rel.status, 200);
  assert.equal(rel.body.allocated, 500);
  assert.equal((await list(token)).accounts[0].available, 200);
});

test('C10.2 no se pueden poner metas en una cuenta de crédito ni archivada; archivar exige no tener metas', async () => {
  const token = await s.login('usuario-g2');
  const card = await acc(token, { name: 'Tarjeta', kind: 'credit' });
  const old = await acc(token, { name: 'Vieja', kind: 'cash' });
  const bank = await acc(token, { name: 'Banco', kind: 'bank', opening_balance: 50 });
  const credit = await goal(token, { account_id: card.id });
  assert.equal(credit.status, 400);
  assert.equal(credit.body.field, 'account_id');
  assert.equal((await s.call('POST', `/accounts/${old.id}/archive`, null, token)).status, 200);
  const archived = await goal(token, { account_id: old.id });
  assert.equal(archived.status, 400);
  assert.equal(archived.body.field, 'account_id');
  // el PUT tampoco permite mover una meta a esas cuentas
  const g = (await goal(token, { account_id: bank.id })).body;
  assert.equal((await s.call('PUT', `/goals/${g.id}`, { account_id: card.id }, token)).status, 400);
  assert.equal((await s.call('PUT', `/goals/${g.id}`, { account_id: old.id }, token)).status, 400);
  // validaciones de campos
  for (const bad of [{ name: '' }, { target: 0 }, { target: -1 }, { target: 'x' }, { deadline: '2027-13-01' }, { deadline: 'mañana' }]) {
    const r = await goal(token, { account_id: bank.id, ...bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
  assert.equal((await goal(token, { account_id: 99999 })).status, 404);
  // una cuenta con metas no se archiva (aunque su saldo fuera 0)
  const empty = await acc(token, { name: 'Vacía', kind: 'savings' });
  const eg = (await goal(token, { account_id: empty.id })).body;
  const blocked = await s.call('POST', `/accounts/${empty.id}/archive`, null, token);
  assert.equal(blocked.status, 400);
  await s.call('DELETE', `/goals/${eg.id}`, null, token);
  assert.equal((await s.call('POST', `/accounts/${empty.id}/archive`, null, token)).status, 200);
});

test('C10.3 sin fecha límite no hay ritmo; una vencida sin cumplir es «overdue» y una cumplida no', async () => {
  const token = await s.login('usuario-g3');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', opening_balance: 2000 });
  const open = (await goal(token, { name: 'Sin fecha', account_id: bank.id, target: 800 })).body;
  assert.equal(open.deadline, null);
  assert.equal(open.pace, null);
  assert.equal(open.months_left, null);
  assert.equal(open.status, 'active');
  const late = (await goal(token, { name: 'Tarde', account_id: bank.id, target: 500, deadline: '2027-02-01' })).body;
  await s.call('POST', `/goals/${late.id}/allocate`, { amount: 100 }, token);
  const done = (await goal(token, { name: 'Lista', account_id: bank.id, target: 100, deadline: '2027-01-15' })).body;
  await s.call('POST', `/goals/${done.id}/allocate`, { amount: 100 }, token);
  const goals = (await list(token)).goals;
  const byName = (n) => goals.find((g) => g.name === n);
  assert.equal(byName('Tarde').status, 'overdue');
  assert.equal(byName('Tarde').pace, null);
  assert.equal(byName('Lista').status, 'done');
  assert.equal(byName('Lista').pace, null);
  assert.equal(byName('Sin fecha').pace, null);
  // la alerta de la vencida existe una sola vez, con el período = fecha límite; reevaluar no la duplica
  const overdueAlerts = async () => (await s.call('GET', '/alerts', null, token)).body.filter((a) => a.type === 'goal_overdue');
  const mine = (await overdueAlerts()).filter((a) => a.scope === `goal:${late.id}`);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].period, '2027-02-01');
  assert.equal(mine[0].params.name, 'Tarde');
  assert.equal(mine[0].params.currency, 'PEN');
  assert.equal(mine[0].read_at, null);
  const total = (await overdueAlerts()).length;
  await list(token);
  await s.call('GET', '/dashboard?from=2027-02-01&to=2027-02-28&currency=PEN', null, token);
  assert.equal((await overdueAlerts()).length, total);
  // sin fecha límite o con fecha futura no hay alerta
  assert.ok(!(await overdueAlerts()).some((a) => a.scope === `goal:${open.id}`));
  // una fecha límite de hoy no está vencida todavía
  const today = (await goal(token, { name: 'Hoy', account_id: bank.id, target: 500, deadline: '2027-02-10' })).body;
  assert.equal(today.status, 'active');
  assert.ok(!(await overdueAlerts()).some((a) => a.scope === `goal:${today.id}`));
});

test('C10.4 dos metas en una cuenta comparten el saldo y aparecen en Posiciones como apartado y disponible', async () => {
  const token = await s.login('usuario-g4');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', opening_balance: 900 });
  const a = (await goal(token, { name: 'A', account_id: bank.id, target: 600 })).body;
  const b = (await goal(token, { name: 'B', account_id: bank.id, target: 600 })).body;
  await s.call('POST', `/goals/${a.id}/allocate`, { amount: 500 }, token);
  assert.equal((await s.call('POST', `/goals/${b.id}/allocate`, { amount: 401 }, token)).status, 400); // solo quedan 400
  assert.equal((await s.call('POST', `/goals/${b.id}/allocate`, { amount: 400 }, token)).status, 200);
  const data = await list(token);
  assert.deepEqual(data.goals.map((g) => [g.effective, g.progress]), [[500, 83.33], [400, 66.67]]);
  assert.deepEqual(data.accounts[0], { account_id: bank.id, name: 'Banco', kind: 'bank', currency: 'PEN', balance: 900, allocated: 900, available: 0, shortfall: 0 });
  const pos = (await s.call('GET', '/analytics/balances?currency=PEN', null, token)).body.accounts.find((x) => x.id === bank.id);
  assert.equal(pos.allocated, 900);
  assert.equal(pos.available, 0);
  // los ingresos nuevos liberan disponible
  await s.call('POST', '/transactions', { description: 'Sueldo', amount: 300, currency: 'PEN', type: 'income', category: 'savings', date: '2027-02-09', account_id: bank.id }, token);
  assert.equal((await list(token)).accounts[0].available, 300);
});

test('C10.5 un retiro bajo lo apartado prorratea el progreso y avisa de lo que falta; saldo ≤ 0 → efectivo 0', async () => {
  const token = await s.login('usuario-g5');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', opening_balance: 1000 });
  const a = (await goal(token, { name: 'A', account_id: bank.id, target: 1000 })).body;
  const b = (await goal(token, { name: 'B', account_id: bank.id, target: 400 })).body;
  await s.call('POST', `/goals/${a.id}/allocate`, { amount: 600 }, token);
  await s.call('POST', `/goals/${b.id}/allocate`, { amount: 200 }, token);
  assert.equal((await spend(token, bank.id, 600)).status, 201); // saldo 400 < 800 apartado
  let data = await list(token);
  const g = (n) => data.goals.find((x) => x.name === n);
  assert.equal(g('A').effective, 300); // 600 × 400 / 800
  assert.equal(g('B').effective, 100); // 200 × 400 / 800
  assert.equal(g('A').progress, 30);
  assert.equal(g('B').progress, 25);
  assert.equal(g('A').allocated, 600); // lo apartado no cambia, solo el efectivo
  assert.equal(data.accounts[0].shortfall, 400);
  assert.equal(data.accounts[0].available, -400);
  // el efectivo ya no cubre la meta: el ritmo sale del efectivo, no de lo apartado
  await s.call('PUT', `/goals/${a.id}`, { deadline: '2027-05-30' }, token);
  data = await list(token);
  assert.equal(g('A').pace, round2((1000 - 300) / 3));
  // saldo ≤ 0 → efectivo 0
  assert.equal((await spend(token, bank.id, 500)).status, 201); // saldo -100
  data = await list(token);
  assert.deepEqual([g('A').effective, g('B').effective, g('A').progress], [0, 0, 0]);
  assert.equal(data.accounts[0].shortfall, 800);
  // y el servidor no deja apartar más con saldo negativo
  assert.equal((await s.call('POST', `/goals/${b.id}/allocate`, { amount: 1 }, token)).status, 400);
});

const round2 = (n) => Math.round(n * 100) / 100;

test('C10.7 ritmo mensual necesario con datos fijos: max(0, meta − efectivo) / meses hasta la fecha, mínimo 1', async () => {
  const token = await s.login('usuario-g7');
  const bank = await acc(token, { name: 'Banco', kind: 'bank', opening_balance: 5000 });
  const mk = async (name, target, deadline, put) => {
    const created = (await goal(token, { name, target, deadline, account_id: bank.id })).body;
    if (put) await s.call('POST', `/goals/${created.id}/allocate`, { amount: put }, token);
    return (await list(token)).goals.find((x) => x.id === created.id);
  };
  // hoy 2027-02-10; junio = 4 meses
  const a = await mk('A', 1200, '2027-06-20', 300);
  assert.equal(a.months_left, 4);
  assert.equal(a.pace, 225);
  // mismo mes: mínimo 1 mes
  const b = await mk('B', 500, '2027-02-28', 200);
  assert.equal(b.months_left, 1);
  assert.equal(b.pace, 300);
  // diciembre: 10 meses; redondeo a centavos
  const c = await mk('C', 1000, '2027-12-31', 0);
  assert.equal(c.months_left, 10);
  assert.equal(c.pace, 100);
  const d = await mk('D', 1000, '2027-05-31', 0);
  assert.equal(d.pace, 333.33);
  // cambio de año
  const e = await mk('E', 600, '2028-02-10', 0);
  assert.equal(e.months_left, 12);
  assert.equal(e.pace, 50);
  // cumplida: ritmo nulo (nada que apartar)
  const f = await mk('F', 100, '2027-06-20', 100);
  assert.equal(f.status, 'done');
  assert.equal(f.pace, null);
  // editar la meta recalcula
  const upd = await s.call('PUT', `/goals/${a.id}`, { target: 2100, deadline: '2027-04-10' }, token);
  assert.equal(upd.body.pace, 900); // (2100 − 300) / 2
});

test('aislamiento: otro usuario no ve ni toca metas ajenas (404)', async () => {
  const owner = await s.login('usuario-gi1');
  const other = await s.login('usuario-gi2');
  const bank = await acc(owner, { name: 'Banco', kind: 'bank', opening_balance: 100 });
  const g = (await goal(owner, { account_id: bank.id })).body;
  assert.deepEqual((await list(other)).goals, []);
  assert.deepEqual((await list(other)).accounts, []);
  assert.equal((await s.call('PUT', `/goals/${g.id}`, { name: 'x' }, other)).status, 404);
  assert.equal((await s.call('DELETE', `/goals/${g.id}`, null, other)).status, 404);
  assert.equal((await s.call('POST', `/goals/${g.id}/allocate`, { amount: 1 }, other)).status, 404);
  assert.equal((await s.call('POST', `/goals/${g.id}/release`, { amount: 1 }, other)).status, 404);
  // crear una meta en la cuenta de otro → 404
  assert.equal((await goal(other, { account_id: bank.id })).status, 404);
  assert.equal((await s.call('GET', '/goals')).status, 401);
  assert.equal((await list(owner)).goals[0].allocated, 0);
});
