// Corte 3c: C3c.1–C3c.6 (conciliación R5). BD temporal, tasas simuladas.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c3cm-'));
process.env.TCS_DB_PATH = path.join(temp, 'test.db');
process.env.TCS_FX_RETRY_MS = '0';
const rates = require('../tcs_budget_app/server/src/services/ratesService');
const db = require('../tcs_budget_app/server/src/database/db');
const users = require('../tcs_budget_app/server/src/repositories/userRepository');
const budget = require('../tcs_budget_app/server/src/services/budgetService');
const analytics = require('../tcs_budget_app/server/src/services/analyticsService');
const accounts = require('../tcs_budget_app/server/src/services/accountService');
after(() => { db.close(); rmSync(temp, { recursive: true, force: true }); });

const snap = (pen) => ({ USD: 1, PEN: pen, EUR: 0.9, GBP: 0.8, JPY: 150, CAD: 1.35, BRL: 5, MXN: 17 });
const todayLima = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const shift = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const T = todayLima();
const tx = (over) => ({ description: 'Mov', amount: 10, currency: 'PEN', type: 'expense', category: 'needs', ...over });
const acc = (id) => db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
const rejects = (promise, status, field) => assert.rejects(promise, (e) => e.status === status && (!field || e.field === field));
rates.fetchDay = async () => { throw new Error('sin red'); };
rates.saveSnapshot(shift(T, -60), snap(3.5));

// Cuenta de usuario con apertura 100 en T-10 y tres movimientos: +50 (T-8), -20 (T-5), -10 (T-2).
function setup(name) {
  const u = users.create(name, 'h').id;
  const a = accounts.create(u, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 100, opening_date: shift(T, -10) });
  const mk = (amount, type, day) => budget.addTransaction(u, tx({ account_id: a.id, amount, type, date: day }));
  const t1 = mk(50, 'income', shift(T, -8));
  const t2 = mk(20, 'expense', shift(T, -5));
  const t3 = mk(10, 'expense', shift(T, -2));
  return { u, a, t1, t2, t3 };
}

const accRepo = require('../tcs_budget_app/server/src/repositories/accountRepository');
const D = shift(T, -4); // t1 (T-8) y t2 (T-5) son ≤ D; t3 (T-2) es posterior. Saldo a D = 100 + 50 - 20 = 130.

test('C3c.1 ajustar a X al día D deja el saldo a D = X sin tocar los movimientos posteriores', async () => {
  const { u, a, t3 } = setup('c1');
  const r = await accounts.reconcile(u, a.id, { balance: 200, date: D });
  assert.equal(r.difference, 70);
  assert.equal(r.adjustment.kind, 'adjustment');
  assert.equal(r.adjustment.type, 'income');
  assert.equal(r.adjustment.accountAmount, 70);
  assert.equal(r.account.reconciled_at, D);
  assert.equal(accRepo.balanceAt(acc(a.id), D), 200);
  assert.equal(r.account.balance, 190); // 200 - 10 del movimiento posterior
  assert.equal(db.prepare('SELECT account_amount FROM transactions WHERE id = ?').get(t3.id).account_amount, -10);
  const row = db.prepare('SELECT date, amount, kind, category FROM transactions WHERE id = ?').get(r.adjustment.id);
  assert.equal(row.date.slice(0, 10), D);
  assert.deepEqual([row.amount, row.kind, row.category], [70, 'adjustment', 'savings']);
  // diferencia negativa: ajuste de gasto, también a D
  const neg = await accounts.reconcile(u, a.id, { balance: 150, date: D });
  assert.equal(neg.adjustment.type, 'expense');
  assert.equal(neg.adjustment.accountAmount, -50);
  assert.equal(accRepo.balanceAt(acc(a.id), D), 150);
});

test('C3c.2 crear, editar o borrar un movimiento con fecha ≤ D avisa y quita la marca; uno posterior no', async () => {
  const { u, a, t1, t2, t3 } = setup('c2');
  const mark = () => acc(a.id).reconciled_at;
  await accounts.reconcile(u, a.id, { balance: 130, date: D });
  assert.equal(mark(), D);
  assert.equal(budget.updateTransaction(u, t3.id, tx({ account_id: a.id, amount: 11, date: shift(T, -2) })).reconciliationLost, undefined);
  assert.equal(budget.addTransaction(u, tx({ account_id: a.id, date: shift(T, -1) })).reconciliationLost, undefined);
  assert.equal(mark(), D);
  const edited = budget.updateTransaction(u, t2.id, tx({ account_id: a.id, amount: 25, date: shift(T, -5) }));
  assert.deepEqual(edited.reconciliationLost.map((x) => [x.id, x.reconciled_at]), [[a.id, D]]);
  assert.equal(mark(), null);
  // crear con fecha ≤ D y borrar
  await accounts.reconcile(u, a.id, { balance: 130 - 5, date: D });
  assert.equal(budget.addTransaction(u, tx({ account_id: a.id, date: shift(T, -6) })).reconciliationLost.length, 1);
  assert.equal(mark(), null);
  await accounts.reconcile(u, a.id, { balance: 100, date: D });
  assert.equal(budget.deleteTransaction(u, t1.id).reconciliationLost.length, 1);
  assert.equal(mark(), null);
  // el movimiento posterior al borrarse no afecta
  await accounts.reconcile(u, a.id, { balance: 100, date: D });
  assert.equal(budget.deleteTransaction(u, t3.id).reconciliationLost, undefined);
  assert.equal(mark(), D);
});

test('C3c.3 el ajuste no altera el presupuesto ni M1 pero sí el patrimonio', async () => {
  const { u, a } = setup('c3');
  const from = shift(T, -30);
  const sums = () => ({ flow: analytics.getDashboard(u, { from, to: T }).flow, b: budget.getBudgetSummary(u, 'PEN') });
  const before = sums();
  const net = analytics.getBalances(u, { currency: 'PEN' }).net.value;
  await accounts.reconcile(u, a.id, { balance: 1000, date: D });
  assert.deepEqual(sums(), before);
  assert.equal(analytics.getBalances(u, { currency: 'PEN' }).net.value, net + 870);
});

test('C3c.4 la tasa real que llega después no cambia el saldo conciliado', async () => {
  const u = users.create('c4', 'h').id;
  const a = accounts.create(u, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 0, opening_date: shift(T, -20) });
  const d = shift(T, -10); // sin tasa del día: se estima con la de T-60 (3.5)
  const t = budget.addTransaction(u, tx({ account_id: a.id, currency: 'USD', amount: 10, date: d }));
  assert.equal(t.rateEstimated, true);
  assert.equal(t.accountAmount, -35);
  const r = await accounts.reconcile(u, a.id, { balance: -30, date: shift(T, -3) });
  assert.equal(r.adjustment.accountAmount, 5);
  // llega la tasa real de d (4.0): amount/fx_rate se corrigen, account_amount no
  rates.fetchDay = async (date) => ({ date, rates: snap(4) });
  await rates.retryEstimated(u);
  const row = db.prepare('SELECT amount, fx_rate, rate_estimated, account_amount FROM transactions WHERE id = ?').get(t.id);
  assert.deepEqual(row, { amount: 40, fx_rate: 4, rate_estimated: 0, account_amount: -35 });
  assert.equal(accRepo.balanceAt(acc(a.id), shift(T, -3)), -30);
  assert.equal(acc(a.id).reconciled_at, shift(T, -3));
  rates.fetchDay = async () => { throw new Error('sin red'); };
});

test('C3c.4b sin conciliar, la tasa real sí recalcula account_amount', async () => {
  const u = users.create('c4b', 'h').id;
  const a = accounts.create(u, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 0, opening_date: shift(T, -20) });
  const d = shift(T, -9);
  const t = budget.addTransaction(u, tx({ account_id: a.id, currency: 'USD', amount: 10, date: d }));
  rates.fetchDay = async (date) => ({ date, rates: snap(4) });
  await rates.retryEstimated(u);
  assert.equal(db.prepare('SELECT account_amount FROM transactions WHERE id = ?').get(t.id).account_amount, -40);
  rates.fetchDay = async () => { throw new Error('sin red'); };
});

test('C3c.5 mover un movimiento a otra cuenta recalcula account_amount y desmarca ambas cuentas', async () => {
  const u = users.create('c5', 'h').id;
  const open = shift(T, -20);
  const pen = accounts.create(u, { name: 'Soles', kind: 'bank', currency: 'PEN', opening_balance: 500, opening_date: open });
  const usd = accounts.create(u, { name: 'Dólares', kind: 'bank', currency: 'USD', opening_balance: 100, opening_date: open });
  const t = budget.addTransaction(u, tx({ account_id: pen.id, amount: 35, date: shift(T, -8) }));
  assert.equal(t.accountAmount, -35);
  await accounts.reconcile(u, pen.id, { balance: 465, date: shift(T, -5) });
  await accounts.reconcile(u, usd.id, { balance: 100, date: shift(T, -5) });
  const moved = budget.updateTransaction(u, t.id, tx({ account_id: usd.id, amount: 35, date: shift(T, -8) }));
  const toUsd = rates.rateOn(shift(T, -8), 'PEN', 'USD', 'read').rate; // la tasa de la fecha del movimiento, no la de hoy
  assert.equal(moved.accountAmount, -Math.round(35 * toUsd * 100) / 100);
  assert.notEqual(moved.accountAmount, -35);
  assert.deepEqual(moved.reconciliationLost.map((x) => x.id).sort(), [pen.id, usd.id].sort());
  assert.equal(acc(pen.id).reconciled_at, null);
  assert.equal(acc(usd.id).reconciled_at, null);
  assert.equal(accRepo.balanceOf(acc(usd.id)), Math.round((100 + moved.accountAmount) * 100) / 100);
  assert.equal(accRepo.balanceOf(acc(pen.id)), 500);
});

test('C3c.6 diferencia 0 no crea fila; D anterior a la conciliación, a la apertura o futura da 400; las filas de ajuste no se editan', async () => {
  const { u, a } = setup('c6');
  const count = () => db.prepare('SELECT COUNT(*) n FROM transactions WHERE account_id = ?').get(a.id).n;
  const n0 = count();
  const r = await accounts.reconcile(u, a.id, { balance: 130, date: D });
  assert.equal(r.adjustment, null);
  assert.equal(r.difference, 0);
  assert.equal(count(), n0);
  assert.equal(r.account.reconciled_at, D);
  await rejects(accounts.reconcile(u, a.id, { balance: 130, date: shift(D, -1) }), 400, 'date');
  await rejects(accounts.reconcile(u, a.id, { balance: 130, date: shift(T, -11) }), 400, 'date');
  await rejects(accounts.reconcile(u, a.id, { balance: 130, date: shift(T, 1) }), 400, 'date');
  await rejects(accounts.reconcile(u, a.id, { balance: 'abc', date: D }), 400, 'balance');
  await rejects(accounts.reconcile(u, a.id, { date: D }), 400, 'balance');
  await rejects(accounts.reconcile(u, 99999, { balance: 1 }), 404);
  assert.equal(count(), n0);
  // D igual a la vigente es válida; sin fecha, hoy
  const again = await accounts.reconcile(u, a.id, { balance: 150, date: D });
  assert.equal(again.adjustment.accountAmount, 20);
  const todayRec = await accounts.reconcile(u, a.id, { balance: 150 });
  assert.equal(todayRec.account.reconciled_at, T);
  assert.equal(todayRec.adjustment.accountAmount, 10); // saldo hoy = 150 + (-10 de t3) = 140 → ajuste +10
  assert.throws(() => budget.updateTransaction(u, again.adjustment.id, tx({ account_id: a.id, date: D })), (e) => e.status === 409);
});

test('R5: una cuenta en otra divisa convierte el ajuste a PEN con la tasa del día', async () => {
  const u = users.create('c7', 'h').id;
  const a = accounts.create(u, { name: 'USD', kind: 'bank', currency: 'USD', opening_balance: 10, opening_date: shift(T, -10) });
  const r = await accounts.reconcile(u, a.id, { balance: 20, date: shift(T, -2) });
  assert.equal(r.adjustment.accountAmount, 10);
  assert.equal(r.adjustment.amount, Math.round(10 * rates.rateOn(shift(T, -2), 'USD', 'PEN', 'read').rate * 100) / 100);
  assert.equal(r.adjustment.currency, 'USD');
  await accounts.archive(u, (await accounts.reconcile(u, a.id, { balance: 0, date: shift(T, -1) })).account.id);
  await rejects(accounts.reconcile(u, a.id, { balance: 1 }), 400);
});
