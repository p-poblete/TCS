// Corte 8 (HTTP): velas de liquidez M4 (C8.6) e indicadores de salud M7-M9 (C8.7). BD temporal, tasas simuladas.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { suite, todayLima, shift, addMonths } = require('./helpers/c8.cjs');

const T = todayLima();
const s = suite('c8h', { defaultPen: 3.7 });
after(() => s.stop());

test('arranque', async () => {
  assert.ok(await s.start());
});

test('C8.6 el mínimo de cada vela es el menor saldo diario de M4 del mes', async () => {
  const token = await s.login('usuario8velas');
  const open = shift(T, -75);
  const bank = (await s.call('POST', '/accounts', { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 100, opening_date: open }, token)).body;
  await s.call('POST', '/accounts', { name: 'Ahorro', kind: 'savings', currency: 'PEN', opening_balance: 900, opening_date: open }, token);
  const moves = [[-70, 'expense', 80], [-60, 'income', 500], [-45, 'expense', 300], [-33, 'expense', 120], [-20, 'income', 50], [-9, 'expense', 400], [-2, 'income', 700]];
  for (const [d, type, amount] of moves) {
    const r = await s.call('POST', '/transactions', { description: 'm', amount, currency: 'PEN', type, category: type === 'income' ? 'savings' : 'wants', date: shift(T, d), account_id: bank.id }, token);
    assert.equal(r.status, 201);
  }
  const res = await s.call('GET', `/analytics/balances?from=${open}&to=${T}&currency=PEN`, null, token);
  assert.equal(res.status, 200);
  const { series, candles } = res.body.liquidity;
  // Saldo diario esperado calculado a mano (solo el banco: el ahorro no entra en M4)
  const expected = new Map();
  for (let d = open, bal = 100; d <= T; d = shift(d, 1)) {
    for (const [off, type, amount] of moves) if (shift(T, off) === d) bal += type === 'income' ? amount : -amount;
    expected.set(d, bal);
  }
  assert.equal(series.length, expected.size);
  for (const p of series) assert.equal(p.value, expected.get(p.date));
  assert.ok(candles.length >= 3);
  for (const c of candles) {
    const month = [...expected].filter(([d]) => d.startsWith(c.month)).map(([, v]) => v);
    assert.equal(c.low, Math.min(...month), c.month);
    assert.equal(c.high, Math.max(...month), c.month);
    assert.equal(c.open, month[0]);
    assert.equal(c.close, month[month.length - 1]);
  }
  assert.equal(res.body.liquidity.value, series[series.length - 1].value);
});

test('C8.7 M7-M9 con datos fijos y su diferencia frente a la media de 3 meses', async () => {
  const token = await s.login('usuario8salud');
  const P = addMonths(T.slice(0, 7), -1); // mes completo anterior al actual
  const ym = (n) => addMonths(P, n);
  const bank = (await s.call('POST', '/accounts', { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 1000, opening_date: `${ym(-4)}-01` }, token)).body;
  const ahorro = await s.call('POST', '/accounts', { name: 'Ahorro', kind: 'savings', currency: 'PEN', opening_balance: 600, opening_date: `${ym(-4)}-01` }, token);
  const tarjeta = await s.call('POST', '/accounts', { name: 'Tarjeta', kind: 'credit', currency: 'PEN', opening_balance: -300, opening_date: `${ym(-4)}-01` }, token);
  assert.equal(ahorro.status, 201);
  assert.equal(tarjeta.status, 201);
  const data = { [-3]: [1000, 300, 100], [-2]: [1000, 400, 100], [-1]: [2000, 500, 100], 0: [2000, 400, 200] }; // ingreso, needs, wants
  for (const [n, [income, needs, wants]] of Object.entries(data)) {
    const date = `${ym(Number(n))}-10`;
    const mk = (amount, type, category) => s.call('POST', '/transactions', { description: 'x', amount, currency: 'PEN', type, category, date, account_id: bank.id }, token);
    assert.equal((await mk(income, 'income', 'savings')).status, 201);
    assert.equal((await mk(needs, 'expense', 'needs')).status, 201);
    assert.equal((await mk(wants, 'expense', 'wants')).status, 201);
  }
  const from = `${P}-01`;
  const to = new Date(Date.UTC(Number(P.slice(0, 4)), Number(P.slice(5)), 0)).toISOString().slice(0, 10);
  const h = await s.call('GET', `/analytics/health?from=${from}&to=${to}&currency=PEN`, null, token);
  assert.equal(h.status, 200);
  assert.equal(h.body.monthsAveraged, 3);
  // M7: (2000 − 400 − 200) / 2000 = 70 %; meses previos 60, 50 y 70 → media 60, diferencia +10
  assert.deepEqual(h.body.savingsRate, { value: 70, avg: 60, diff: 10 });
  // M8: (4900 + 600) / M6 gasto 500 = 11; fines de mes previos 4.4, 5.4 y 8.2 → media 6, diferencia +5
  assert.deepEqual(h.body.cushion, { value: 11, avg: 6, diff: 5 });
  // M9: 300 / M6 ingreso (1333.33) = 22.5 %; deuda constante → media 22.5, diferencia 0
  assert.deepEqual(h.body.debtToIncome, { value: 22.5, avg: 22.5, diff: 0 });
});

test('sin denominador: value null con motivo, nunca NaN ni Infinity', async () => {
  const token = await s.login('usuario8vacio');
  await s.call('POST', '/accounts', { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 50, opening_date: T }, token);
  const h = await s.call('GET', '/analytics/health?currency=PEN', null, token);
  assert.equal(h.status, 200);
  assert.deepEqual(h.body.savingsRate, { value: null, reason: 'zero_income', avg: null, diff: null });
  assert.deepEqual(h.body.cushion, { value: null, reason: 'no_history', avg: null, diff: null });
  assert.deepEqual(h.body.debtToIncome, { value: null, reason: 'no_history', avg: null, diff: null });
  assert.doesNotMatch(JSON.stringify(h.body), /NaN|Infinity/);
  const v = await s.call('GET', '/analytics/variation?currency=PEN', null, token);
  assert.equal(v.status, 200);
  assert.doesNotMatch(JSON.stringify(v.body), /NaN|Infinity/);
});
