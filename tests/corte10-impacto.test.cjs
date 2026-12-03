// Corte 10 (HTTP): apartar no cambia patrimonio, presupuesto ni colchón (C10.6). «Hoy» fijo: 2027-02-10.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { suite } = require('./helpers/c9.cjs');

const s = suite('c10b', '2027-02-10', 6101);
after(() => s.stop());

test('arranque', async () => {
  assert.ok(await s.start());
});

test('C10.6 apartar y liberar no cambian patrimonio, liquidez, reserva, colchón ni presupuesto', async () => {
  const token = await s.login('usuario-i1');
  const mk = async (body) => (await s.call('POST', '/accounts', { currency: 'PEN', opening_date: '2027-01-01', ...body }, token)).body;
  const bank = await mk({ name: 'Banco', kind: 'bank', opening_balance: 2000 });
  const piggy = await mk({ name: 'Ahorro', kind: 'savings', opening_balance: 3000 });
  const tx = (body) => s.call('POST', '/transactions', { currency: 'PEN', category: 'needs', date: '2027-01-20', ...body }, token);
  await tx({ description: 'Sueldo', amount: 4000, type: 'income', category: 'savings', account_id: bank.id });
  await tx({ description: 'Mercado', amount: 600, type: 'expense', account_id: bank.id });
  await tx({ description: 'Cine', amount: 150, type: 'expense', category: 'wants', date: '2027-02-05', account_id: bank.id });

  const snapshot = async () => {
    const q = 'from=2027-01-01&to=2027-02-10&currency=PEN';
    const bal = (await s.call('GET', `/analytics/balances?${q}`, null, token)).body;
    return {
      net: bal.net, liquidity: bal.liquidity, reserve: bal.reserve, exposure: bal.exposure,
      balances: bal.accounts.map((a) => ({ id: a.id, balance: a.balance, value: a.value })),
      health: (await s.call('GET', `/analytics/health?${q}`, null, token)).body,
      variation: (await s.call('GET', `/analytics/variation?${q}`, null, token)).body,
      // `setup` (corte 11, «Configura tu panel») sí cambia al crear una meta; las cifras no
      dashboard: (({ setup, ...figures }) => figures)((await s.call('GET', `/dashboard?${q}`, null, token)).body),
      budget: (await s.call('GET', '/budget/categories?month=2027-02', null, token)).body,
      summary: (await s.call('GET', '/budget', null, token)).body,
      accounts: (await s.call('GET', '/accounts', null, token)).body,
      movements: (await s.call('GET', '/budget', null, token)).body.transactions
    };
  };
  const before = await snapshot();
  assert.ok(before.health.cushion !== undefined || before.health.indicators !== undefined || Object.keys(before.health).length > 0);

  const g1 = (await s.call('POST', '/goals', { name: 'Viaje', target: 3000, account_id: piggy.id, deadline: '2027-09-01' }, token)).body;
  const g2 = (await s.call('POST', '/goals', { name: 'Fondo', target: 1000, account_id: bank.id }, token)).body;
  assert.equal((await s.call('POST', `/goals/${g1.id}/allocate`, { amount: 2500 }, token)).status, 200);
  assert.equal((await s.call('POST', `/goals/${g2.id}/allocate`, { amount: 800 }, token)).status, 200);
  assert.deepEqual(await snapshot(), before);
  assert.equal((await s.call('POST', `/goals/${g1.id}/release`, { amount: 500 }, token)).status, 200);
  assert.deepEqual(await snapshot(), before);
  // y apartar no crea movimientos
  assert.equal(before.movements?.length ?? 0, (await snapshot()).movements?.length ?? 0);
});
