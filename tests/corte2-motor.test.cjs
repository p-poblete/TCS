// Corte 2 (en proceso): C2.1, C2.4 y la proyección numérica (C2.6). BD temporal, tasas simuladas.
const { test, mock, after } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, copyFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c2-'));
process.env.TCS_DB_PATH = path.join(temp, 'test.db');
const rates = require('../tcs_budget_app/server/src/services/ratesService');
rates.convert = (amount, from, to) => Number(amount) * (from === to ? 1 : from === 'USD' ? 3.5 : to === 'USD' ? 1 / 3.5 : 1);
const db = require('../tcs_budget_app/server/src/database/db');
const Database = require('../tcs_budget_app/server/node_modules/better-sqlite3');
const { normalizeDates } = require('../tcs_budget_app/server/src/database/migrations');
const users = require('../tcs_budget_app/server/src/repositories/userRepository');
const budget = require('../tcs_budget_app/server/src/services/budgetService');
const analytics = require('../tcs_budget_app/server/src/services/analyticsService');
after(() => { mock.timers.reset(); db.close(); rmSync(temp, { recursive: true, force: true }); });

const spend = (user, over = {}) => ({ description: 'Gasto', amount: 100, currency: 'PEN', type: 'expense', category: 'needs', ...over });

test('C2.1 un gasto creado el 31 a las 21:00 locales (02:00 UTC del 1) cae en ese mes', () => {
  const u = users.create('c21', 'h').id;
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 3, 1, 2, 0, 0) }); // 31-mar 21:00 en Lima
  const created = budget.addTransaction(u, spend(u));
  assert.equal(created.date, '2026-03-31T17:00:00.000Z');
  const march = analytics.getDashboard(u, { from: '2026-03-01', to: '2026-03-31' });
  const april = analytics.getDashboard(u, { from: '2026-04-01', to: '2026-04-30' });
  assert.equal(march.flow.expense, 100);
  assert.equal(april.flow.expense, 0);
  mock.timers.reset();
});

test('C2.1 la fecha elegida (YYYY-MM-DD) se guarda a las 12:00 locales', () => {
  const u = users.create('c21b', 'h').id;
  const created = budget.addTransaction(u, spend(u, { date: '2026-01-31' }));
  assert.equal(created.date, '2026-01-31T17:00:00.000Z');
  assert.throws(() => budget.addTransaction(u, spend(u, { date: '2026-02-30' })), /fecha/);
});

test('C2.4 la normalización deja un registro de las 21:00 en Perú en su día local y es idempotente (sobre copia)', () => {
  const src = path.join(temp, 'viejo.db');
  const old = new Database(src);
  old.exec('CREATE TABLE transactions (id INTEGER PRIMARY KEY, date TEXT NOT NULL)');
  const ins = old.prepare('INSERT INTO transactions (id, date) VALUES (?, ?)');
  ins.run(1, '2026-04-01T02:00:00.000Z'); // 21:00 del 31-mar en Lima
  ins.run(2, '2026-03-15T03:30:00.000Z'); // 22:30 del 14-mar
  ins.run(3, '2026-03-20T17:00:00.000Z'); // ya normalizada
  ins.run(4, 'no-es-fecha');
  old.close();
  const copy = path.join(temp, 'copia.db');
  copyFileSync(src, copy);
  const d = new Database(copy);
  assert.equal(normalizeDates(d), 2);
  const dates = () => d.prepare('SELECT date FROM transactions ORDER BY id').all().map((r) => r.date);
  assert.deepEqual(dates(), ['2026-03-31T17:00:00.000Z', '2026-03-14T17:00:00.000Z', '2026-03-20T17:00:00.000Z', 'no-es-fecha']);
  assert.equal(normalizeDates(d), 0);
  d.close();
  // el original no se tocó
  const o = new Database(src, { readonly: true });
  assert.equal(o.prepare('SELECT date FROM transactions WHERE id = 1').get().date, '2026-04-01T02:00:00.000Z');
  o.close();
});

test('C2.7 una fecha posterior a hoy se rechaza en el alta y en la importación (indica la fila)', () => {
  const u = users.create('c27', 'h').id;
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 2, 16, 17, 0, 0) });
  assert.throws(() => budget.addTransaction(u, spend(u, { date: '2026-03-17' })), (e) => e.status === 400 && /posterior a hoy/.test(e.message));
  assert.ok(budget.addTransaction(u, spend(u, { date: '2026-03-16' })));
  assert.throws(() => budget.importTransactions(u, [spend(u, { date: '2026-03-10T12:00:00.000Z' }), spend(u, { date: '2026-03-18T12:00:00.000Z' })]), /Movimiento 2.*posterior a hoy/);
  mock.timers.reset();
});

test('C2.6 la proyección = gasto realizado + M12 × días restantes (mes en curso) y es null en un mes pasado', () => {
  const u = users.create('c26', 'h').id;
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 2, 16, 17, 0, 0) }); // 16-mar
  budget.addTransaction(u, spend(u, { amount: 160, date: '2026-03-10' }));
  const cur = analytics.getDashboard(u, { from: '2026-03-01', to: '2026-03-31' });
  // M12 = 160 / 7 días (10..16-mar); quedan 15 días
  assert.ok(Math.abs(cur.projection.value - (160 + (160 / 7) * 15)) < 0.01);
  assert.equal(cur.period.isCurrentMonth, true);
  assert.ok(Math.abs(cur.avgDailyExpense.value - 10) < 0.01); // 160 / 16 días
  const past = analytics.getDashboard(u, { from: '2026-02-01', to: '2026-02-28' });
  assert.equal(past.projection, null);
  const range = analytics.getDashboard(u, { from: '2026-03-01', to: '2026-03-20' });
  assert.equal(range.projection, null);
  assert.equal(range.period.isMonth, false);
  mock.timers.reset();
});
