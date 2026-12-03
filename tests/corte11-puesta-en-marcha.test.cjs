// Corte 11 (HTTP): lista «Configura tu panel» (C11.1), límites sugeridos 50/30/20 (S8) y endurecimiento del servidor.
// BD temporal y «hoy» fijo: 2027-02-10, puerto 6201.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { suite } = require('./helpers/c9.cjs');

const s = suite('c11s', '2027-02-10', 6201);
after(() => s.stop());
const dash = async (token, extra = '') => (await s.call('GET', `/dashboard?from=2027-02-01&to=2027-02-28&currency=PEN${extra}`, null, token)).body;

test('arranque', async () => {
  assert.ok(await s.start());
});

test('C11.1 un usuario nuevo parte con 0 de 5 pasos y cada paso se marca al completarlo; al terminar la lista se completa', async () => {
  const token = await s.login('usuario-nuevo');
  let setup = (await dash(token)).setup;
  assert.deepEqual(setup, { steps: { accounts: false, income: false, limits: false, recurring: false, goals: false }, done: 0, total: 5, complete: false });

  // 1) cuenta con saldo inicial
  const bank = (await s.call('POST', '/accounts', { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 2000, opening_date: '2027-01-01' }, token)).body;
  setup = (await dash(token)).setup;
  assert.equal(setup.steps.accounts, true);
  assert.equal(setup.done, 1);

  // 3) sin ingreso planificado no se pueden sugerir límites
  const none = await s.call('POST', '/categories/suggest-limits', { apply: true }, token);
  assert.equal(none.status, 400);
  assert.equal(none.body.field, 'planned_income');

  // 2) ingreso planificado
  assert.equal((await s.call('PUT', '/me/preferences', { planned_income: 3000, planned_income_currency: 'PEN' }, token)).status, 200);
  setup = (await dash(token)).setup;
  assert.equal(setup.steps.income, true);

  // 3) límites sugeridos: 50/30/20 entre las categorías semilla, sin pisar uno ya puesto
  const preview = (await s.call('POST', '/categories/suggest-limits', {}, token)).body;
  assert.equal(preview.applied, 0);
  assert.equal((await dash(token)).setup.steps.limits, false); // la vista previa no escribe
  for (const group of ['needs', 'wants', 'savings']) {
    const share = { needs: 0.5, wants: 0.3, savings: 0.2 }[group];
    const rows = preview.suggestions.filter((x) => x.group === group);
    assert.ok(rows.length > 0);
    assert.ok(Math.abs(rows.reduce((a, r) => a + r.limit, 0) - 3000 * share) < rows.length * 0.01 + 0.001);
  }
  const first = preview.suggestions[0];
  assert.equal((await s.call('PUT', `/categories/${first.id}`, { monthly_limit: 12.34 }, token)).status, 200);
  const applied = (await s.call('POST', '/categories/suggest-limits', { apply: true }, token)).body;
  assert.equal(applied.applied, preview.suggestions.length - 1);
  const cats = (await s.call('GET', '/categories', null, token)).body;
  assert.equal(cats.find((c) => c.id === first.id).monthly_limit, 12.34);
  assert.equal((await dash(token)).setup.steps.limits, true);

  // 4) recurrente y 5) meta
  assert.equal((await s.call('POST', '/recurring', { type: 'expense', currency: 'PEN', day_of_month: 5, amount: 100, description: 'Alquiler', account_id: bank.id }, token)).status, 201);
  assert.equal((await dash(token)).setup.steps.recurring, true);
  assert.equal((await dash(token)).setup.complete, false);
  assert.equal((await s.call('POST', '/goals', { name: 'Viaje', target: 1000, account_id: bank.id }, token)).status, 201);
  setup = (await dash(token)).setup;
  assert.deepEqual([setup.done, setup.complete], [5, true]);
});

test('C11.1 el estado de un usuario no afecta al de otro (aislamiento)', async () => {
  const other = await s.login('usuario-otro');
  assert.equal((await dash(other)).setup.done, 0);
});

test('C11.3 /dashboard?include= anida variación, salud y proyección idénticas a sus endpoints (una sola petición)', async () => {
  const token = await s.login('usuario-include');
  const bank = (await s.call('POST', '/accounts', { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 800, opening_date: '2027-01-01' }, token)).body;
  const usd = (await s.call('POST', '/accounts', { name: 'Dólares', kind: 'bank', currency: 'USD', opening_balance: 100, opening_date: '2027-01-01' }, token)).body;
  await s.call('POST', '/transactions', { description: 'Sueldo', amount: 1500, currency: 'PEN', type: 'income', category: 'savings', date: '2027-02-02', account_id: bank.id }, token);
  await s.call('POST', '/transactions', { description: 'Cena', amount: 20, currency: 'USD', type: 'expense', category: 'wants', date: '2027-02-05', account_id: usd.id }, token);
  await s.call('POST', '/recurring', { type: 'expense', currency: 'PEN', day_of_month: 15, amount: 90, description: 'Internet', account_id: bank.id }, token);
  const q = 'from=2027-02-01&to=2027-02-28&currency=PEN';
  const one = (await s.call('GET', `/dashboard?${q}&include=variation,health,projection`, null, token)).body;
  const plain = (await s.call('GET', `/dashboard?${q}`, null, token)).body;
  assert.equal(plain.variation, undefined);
  assert.equal(plain.health, undefined);
  const { variation, health, projectionSeries, ...base } = one;
  assert.deepEqual(base, plain);
  assert.deepEqual(variation, (await s.call('GET', `/analytics/variation?${q}`, null, token)).body);
  assert.deepEqual(health, (await s.call('GET', `/analytics/health?${q}`, null, token)).body);
  assert.deepEqual(projectionSeries, (await s.call('GET', '/analytics/projection?currency=PEN', null, token)).body);
  assert.ok(projectionSeries.pending.some((p) => p.description === 'Internet'));
});

test('endurecimiento: monto máximo y rango máximo de 5 años', async () => {
  const token = await s.login('usuario-limites');
  const tx = (amount) => s.call('POST', '/transactions', { description: 'Compra', amount, currency: 'PEN', type: 'expense', category: 'needs', date: '2027-02-09' }, token);
  assert.equal((await tx(1e9 + 1)).status, 400);
  assert.equal((await tx(1e9)).status, 201);
  for (const route of ['dashboard', 'analytics/flow', 'analytics/variation', 'analytics/health']) {
    const r = await s.call('GET', `/${route}?from=2015-01-01&to=2027-02-10&currency=PEN`, null, token);
    assert.equal(r.status, 400, route);
    assert.equal(r.body.field, 'from');
  }
  assert.equal((await s.call('GET', '/analytics/balances?from=2015-01-01&to=2027-02-10', null, token)).status, 400);
  assert.equal((await s.call('GET', '/dashboard?from=2022-02-11&to=2027-02-10&currency=PEN', null, token)).status, 200); // 5 años justos
});

test('endurecimiento: confirmar un recurrente en un período anterior a su creación da 400', async () => {
  const token = await s.login('usuario-recurrente');
  const bank = (await s.call('POST', '/accounts', { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 500, opening_date: '2027-01-01' }, token)).body;
  const t = (await s.call('POST', '/recurring', { type: 'expense', currency: 'PEN', day_of_month: 5, amount: 50, description: 'Gym', account_id: bank.id }, token)).body;
  const old = await s.call('POST', `/recurring/${t.id}/confirm`, { period: '2027-01' }, token);
  assert.equal(old.status, 400);
  assert.equal(old.body.field, 'period');
  assert.equal((await s.call('POST', `/recurring/${t.id}/confirm`, { period: '2027-02' }, token)).status, 201);
});

test('endurecimiento: conciliar retira la alerta de cuenta sin conciliar', async () => {
  const token = await s.login('usuario-conciliar');
  const old = (await s.call('POST', '/accounts', { name: 'Vieja', kind: 'bank', currency: 'PEN', opening_balance: 10, opening_date: '2026-11-01' }, token)).body;
  await s.call('GET', '/dashboard?from=2027-02-01&to=2027-02-28', null, token); // lanza la evaluación en segundo plano
  let alert;
  for (let i = 0; i < 30 && !alert; i++) {
    alert = (await s.call('GET', '/alerts', null, token)).body.find((a) => a.type === 'unreconciled' && a.scope === `account:${old.id}`);
    if (!alert) await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(alert, 'la alerta se crea');
  assert.equal(alert.read_at, null);
  assert.equal((await s.call('POST', `/accounts/${old.id}/reconcile`, { balance: 10 }, token)).status, 200);
  const after = (await s.call('GET', '/alerts', null, token)).body.find((a) => a.id === alert.id);
  assert.ok(after.read_at, 'la alerta queda retirada (leída)');
});

test('endurecimiento: la vista previa de importación avisa de category_name en ingresos y marca duplicados del archivo', async () => {
  const token = await s.login('usuario-importar');
  const row = (extra) => ({ description: 'Pago', amount: 10, currency: 'PEN', type: 'expense', category: 'needs', date: '2027-02-01', ...extra });
  const res = await s.call('POST', '/transactions/import/preview', { transactions: [
    row({}), row({}), row({ type: 'income', category: 'savings', description: 'Sueldo', category_name: 'Salario' }), row({ description: 'Otro' })
  ] }, token);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.rows.map((r) => [r.duplicate, Boolean(r.in_file), r.warnings || []]), [
    [false, false, []], [true, true, []], [false, false, ['income_category_ignored']], [false, false, []]
  ]);
  assert.equal(res.body.duplicates, 1);
  assert.equal(res.body.warnings, 1);
});
