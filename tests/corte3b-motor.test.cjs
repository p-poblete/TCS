// Corte 3b: C3b.1–C3b.6 (cuentas, migración v4 y motor de series M2–M5). BD temporal, tasas simuladas.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c3bm-'));
process.env.TCS_DB_PATH = path.join(temp, 'test.db');
const rates = require('../tcs_budget_app/server/src/services/ratesService');
const db = require('../tcs_budget_app/server/src/database/db');
const Database = require('../tcs_budget_app/server/node_modules/better-sqlite3');
const { addAccounts, assignAccounts } = require('../tcs_budget_app/server/src/database/migrations');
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
const accountsOf = (u) => db.prepare('SELECT * FROM accounts WHERE user_id = ? ORDER BY id').all(u);
const rawInsert = db.prepare(`INSERT INTO transactions (description, amount, original_amount, currency, type, category, date, user_id, fx_rate)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);

test('C3b.1 la migración crea «Principal <DIVISA>», rellena account_amount y no cambia los totales', () => {
  assert.equal(db.pragma('user_version', { simple: true }), 4);
  const u = users.create('mig', 'h').id;
  const d1 = shift(T, -30);
  const d2 = shift(T, -20);
  const d3 = shift(T, -10);
  // filas «anteriores a 3b»: sin cuenta (account_id NULL)
  rawInsert.run('Sueldo', 1000, 1000, 'PEN', 'income', 'savings', `${d2}T17:00:00.000Z`, u, 1);
  rawInsert.run('Comida', 100, 100, 'PEN', 'expense', 'needs', `${d3}T17:00:00.000Z`, u, 1);
  rawInsert.run('Curso', 350, 100, 'USD', 'expense', 'wants', `${d1}T17:00:00.000Z`, u, 3.5);
  const before = budget.getBudgetSummary(u, 'PEN');
  assert.equal(assignAccounts(db, u), 3);
  const accs = accountsOf(u);
  assert.deepEqual(accs.map((a) => [a.name, a.currency, a.kind, a.is_default, a.opening_balance, a.opening_date]), [
    ['Principal PEN', 'PEN', 'bank', 1, 0, d2],
    ['Principal USD', 'USD', 'bank', 1, 0, d1]
  ]);
  const rows = db.prepare('SELECT description, amount, account_amount, fx_rate FROM transactions WHERE user_id = ? ORDER BY id').all(u);
  assert.deepEqual(rows, [
    { description: 'Sueldo', amount: 1000, account_amount: 1000, fx_rate: 1 },
    { description: 'Comida', amount: 100, account_amount: -100, fx_rate: 1 },
    { description: 'Curso', amount: 350, account_amount: -100, fx_rate: 1 }
  ]);
  const after = budget.getBudgetSummary(u, 'PEN');
  assert.deepEqual(after, before);
  assert.equal(after.totalIncome, 1000);
  assert.equal(after.totalExpenses, 450);
  assert.equal(assignAccounts(db, u), 0); // idempotente
  assert.equal(accountsOf(u).length, 2);
  const list = accounts.list(u);
  assert.deepEqual(list.map((a) => [a.currency, a.balance]), [['PEN', 900], ['USD', -100]]);
});

test('C3b.1 addAccounts sobre una base v3 es idempotente y conserva datos', () => {
  const old = new Database(':memory:');
  old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT);
    CREATE TABLE transactions (id INTEGER PRIMARY KEY, description TEXT, amount REAL, original_amount REAL, currency TEXT, type TEXT, category TEXT, date TEXT, user_id INTEGER, fx_rate REAL NOT NULL DEFAULT 1, rate_estimated INTEGER NOT NULL DEFAULT 0);
    INSERT INTO users VALUES (1, 'a'), (2, 'b');
    INSERT INTO transactions (id, description, amount, original_amount, currency, type, category, date, user_id) VALUES
      (1, 'a', 50, 50, 'PEN', 'income', 'savings', '2026-01-05T17:00:00.000Z', 1),
      (2, 'b', 20, 20, 'PEN', 'expense', 'needs', '2026-01-02T17:00:00.000Z', 1),
      (3, 'c', 70, 70, 'PEN', 'expense', 'needs', '2026-01-09T17:00:00.000Z', 2),
      (4, 'huérfana', 5, 5, 'PEN', 'expense', 'needs', '2026-01-09T17:00:00.000Z', NULL);`);
  addAccounts(old);
  addAccounts(old);
  const a = old.prepare('SELECT user_id, currency, opening_date, is_default FROM accounts ORDER BY id').all();
  assert.deepEqual(a, [
    { user_id: 1, currency: 'PEN', opening_date: '2026-01-02', is_default: 1 },
    { user_id: 2, currency: 'PEN', opening_date: '2026-01-09', is_default: 1 }
  ]);
  assert.equal(old.prepare('SELECT SUM(amount) AS s FROM transactions').get().s, 145);
  assert.equal(old.prepare('SELECT account_id FROM transactions WHERE id = 4').get().account_id, null); // huérfana: aún sin dueño
  old.close();
});

test('C3b.2 un POST sin account_id cae en la Principal de su divisa (por is_default, no por nombre)', () => {
  rates.saveSnapshot(T, snap(4));
  const u = users.create('c32', 'h').id;
  const first = budget.addTransaction(u, tx({ amount: 30 }));
  const principal = accountsOf(u).find((a) => a.is_default && a.currency === 'PEN');
  assert.equal(principal.name, 'Principal PEN');
  assert.equal(principal.kind, 'bank');
  assert.equal(first.accountId, principal.id);
  // renombrada, sigue siendo la destinataria
  accounts.update(u, principal.id, { name: 'Mi sueldo' });
  const second = budget.addTransaction(u, tx({ amount: 5 }));
  assert.equal(second.accountId, principal.id);
  assert.equal(accountsOf(u).filter((a) => a.currency === 'PEN').length, 1);
  // una cuenta del usuario llamada «Principal USD» no recibe el trato
  const fake = accounts.create(u, { name: 'Principal USD', kind: 'cash', currency: 'USD', opening_balance: 0, opening_date: shift(T, -3) });
  assert.equal(fake.is_default, 0);
  const usd = budget.addTransaction(u, tx({ currency: 'USD', amount: 10 }));
  assert.notEqual(usd.accountId, fake.id);
  const real = accountsOf(u).find((a) => a.id === usd.accountId);
  assert.equal(real.is_default, 1);
  assert.equal(real.currency, 'USD');
  assert.equal(accountsOf(u).filter((a) => a.currency === 'USD' && a.is_default).length, 1);
  // Principal archivada: un movimiento sin cuenta la desarchiva
  db.prepare('UPDATE accounts SET archived = 1 WHERE id = ?').run(real.id);
  db.prepare('DELETE FROM transactions WHERE account_id = ?').run(real.id);
  const again = budget.addTransaction(u, tx({ currency: 'USD', amount: 1 }));
  assert.equal(again.accountId, real.id);
  assert.equal(db.prepare('SELECT archived FROM accounts WHERE id = ?').get(real.id).archived, 0);
});

test('R2 escrituras en cuentas archivadas: 400; cuenta ajena: 404', () => {
  const u = users.create('c32b', 'h').id;
  const v = users.create('c32c', 'h').id;
  const acc = accounts.create(u, { name: 'Caja', kind: 'cash', currency: 'PEN', opening_balance: 0, opening_date: shift(T, -5) });
  accounts.archive(u, acc.id);
  assert.throws(() => budget.addTransaction(u, tx({ account_id: acc.id })), (e) => e.status === 400 && /archivada/.test(e.message));
  accounts.unarchive(u, acc.id);
  assert.equal(budget.addTransaction(u, tx({ account_id: acc.id })).accountId, acc.id);
  assert.throws(() => budget.addTransaction(v, tx({ account_id: acc.id })), (e) => e.status === 404);
});

test('C3b.3 un movimiento atrasado en una Principal retrasa su opening_date', () => {
  const u = users.create('c33', 'h').id;
  const a = budget.addTransaction(u, tx({ date: shift(T, -5) }));
  assert.equal(accountsOf(u)[0].opening_date, shift(T, -5));
  budget.addTransaction(u, tx({ date: shift(T, -40) }));
  assert.equal(accountsOf(u)[0].opening_date, shift(T, -40));
  budget.addTransaction(u, tx({ date: shift(T, -2) })); // posterior: no cambia
  assert.equal(accountsOf(u)[0].opening_date, shift(T, -40));
  assert.equal(accounts.list(u)[0].balance, -30);
  assert.ok(a.id);
});

test('C3b.4 en una cuenta del usuario, un movimiento anterior a la apertura da 400 (también al editar)', () => {
  const u = users.create('c34', 'h').id;
  const acc = accounts.create(u, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 100, opening_date: shift(T, -10) });
  assert.throws(() => budget.addTransaction(u, tx({ account_id: acc.id, date: shift(T, -11) })),
    (e) => e.status === 400 && /apertura/.test(e.message));
  const ok = budget.addTransaction(u, tx({ account_id: acc.id, date: shift(T, -10), amount: 40 }));
  assert.throws(() => budget.updateTransaction(u, ok.id, tx({ account_id: acc.id, date: shift(T, -12) })), (e) => e.status === 400);
  assert.equal(accounts.list(u).find((a) => a.id === acc.id).balance, 60);
  // el lote de una importación se rechaza indicando la fila
  assert.throws(() => budget.importTransactions(u, [tx({ account_id: acc.id }), tx({ account_id: acc.id, date: shift(T, -20) })]),
    (e) => e.status === 400 && /Movimiento 2/.test(e.message));
  assert.equal(accounts.list(u).find((a) => a.id === acc.id).balance, 60);
  // edición de la apertura (R2): posterior al movimiento más antiguo se rechaza; editar la apertura limpia la conciliación
  assert.throws(() => accounts.update(u, acc.id, { opening_date: shift(T, -5) }), (e) => e.status === 400 && e.field === 'opening_date');
  db.prepare('UPDATE accounts SET reconciled_at = ? WHERE id = ?').run(shift(T, -1), acc.id);
  assert.equal(accounts.update(u, acc.id, { opening_balance: 120 }).reconciled_at, null);
  assert.equal(accounts.update(u, acc.id, { name: 'Banco 2' }).name, 'Banco 2');
});

test('R2 CRUD: nombre único, divisa fija, archivar exige saldo 0', () => {
  const u = users.create('crud', 'h').id;
  const acc = accounts.create(u, { name: 'Ahorros', kind: 'savings', currency: 'USD', opening_balance: 50, opening_date: shift(T, -2) });
  assert.throws(() => accounts.create(u, { name: 'ahorros', kind: 'cash', currency: 'PEN' }), (e) => e.status === 400 && e.field === 'name');
  assert.throws(() => accounts.create(u, { name: 'X', kind: 'otra', currency: 'PEN' }), (e) => e.field === 'kind');
  assert.throws(() => accounts.create(u, { name: 'X', kind: 'cash', currency: 'ZZZ' }), (e) => e.field === 'currency');
  assert.throws(() => accounts.update(u, acc.id, { currency: 'PEN' }), (e) => e.field === 'currency');
  assert.throws(() => accounts.archive(u, acc.id), (e) => e.status === 400 && /saldo 0/.test(e.message));
  accounts.update(u, acc.id, { opening_balance: 0 });
  assert.equal(accounts.archive(u, acc.id).archived, 1);
  assert.throws(() => accounts.update(users.create('otro', 'h').id, acc.id, { name: 'Y' }), (e) => e.status === 404);
});

test('C3b.5 prueba fija: patrimonio esperado en PEN y en USD con tasas conocidas', () => {
  const u = users.create('c35', 'h').id;
  const D0 = shift(T, -10);
  const D1 = shift(T, -5);
  rates.saveSnapshot(D0, snap(3.5));
  rates.saveSnapshot(D1, snap(3.8));
  rates.saveSnapshot(T, snap(4));
  const pen = accounts.create(u, { name: 'Banco PEN', kind: 'bank', currency: 'PEN', opening_balance: 1000, opening_date: D0 });
  const usd = accounts.create(u, { name: 'Caja USD', kind: 'cash', currency: 'USD', opening_balance: 200, opening_date: D0 });
  const sav = accounts.create(u, { name: 'Colchón', kind: 'savings', currency: 'USD', opening_balance: 100, opening_date: D0 });
  const card = accounts.create(u, { name: 'Tarjeta', kind: 'credit', currency: 'PEN', opening_balance: 0, opening_date: D0 });
  budget.addTransaction(u, tx({ account_id: usd.id, currency: 'USD', amount: 100, type: 'income', date: D1 })); // +100 USD
  budget.addTransaction(u, tx({ account_id: pen.id, amount: 380, date: D1 }));                                   // -380 PEN
  budget.addTransaction(u, tx({ account_id: card.id, amount: 200, date: T }));                                     // -200 PEN
  const row = db.prepare('SELECT account_amount, amount FROM transactions WHERE user_id = ? ORDER BY id').all(u);
  assert.deepEqual(row.map((r) => r.account_amount), [100, -380, -200]);
  // PEN a la tasa de cada día
  const inPen = analytics.getBalances(u, { currency: 'PEN' });
  assert.equal(inPen.currency, 'PEN');
  assert.equal(inPen.estimated, false);
  // hoy: 620 PEN + 300 USD x 4 + 100 USD x 4 - 200 PEN = 620 + 1200 + 400 - 200 = 2020
  assert.equal(inPen.net.value, 2020);
  const at = (d) => inPen.net.series.find((p) => p.date === d).value;
  assert.equal(at(D0), 1000 + 200 * 3.5 + 100 * 3.5);          // 2050
  assert.equal(at(D1), 620 + 300 * 3.8 + 100 * 3.8 - 0);       // 2140
  assert.equal(inPen.liquidity.value, 1820);
  assert.equal(inPen.reserve.value, 400);
  // USD: 620/4 + 300 + 100 - 50 = 505 (tarjeta -200/4)
  const inUsd = analytics.getBalances(u, { currency: 'USD' });
  assert.equal(inUsd.net.value, 505);
  assert.equal(inUsd.net.series.find((p) => p.date === D0).value, round(1000 / 3.5 + 300));
  assert.equal(inUsd.liquidity.value, 455);
  assert.equal(inUsd.reserve.value, 100);
  // por cuenta, en su divisa: antes de la apertura el saldo es 0
  const early = analytics.getBalances(u, { from: shift(D0, -3), to: T, currency: 'PEN' });
  assert.equal(early.accounts.find((a) => a.id === pen.id).series[0].value, 0);
  assert.equal(early.accounts.find((a) => a.id === pen.id).series[3].value, 1000);
  assert.equal(early.accounts.find((a) => a.id === card.id).balance, -200);
  // filtro por cuenta
  const only = analytics.getBalances(u, { account: String(usd.id), currency: 'PEN' });
  assert.equal(only.accounts.length, 1);
  assert.equal(only.net.value, 1200);
  assert.throws(() => analytics.getBalances(u, { account: '999999' }), (e) => e.status === 404);
});
const round = (n) => Math.round(n * 100) / 100;

test('C3b.6 patrimonio, posiciones y exposición salen de la misma serie M2 y sus cifras coinciden', () => {
  const u = users.create('c36', 'h').id;
  const D0 = shift(T, -9);
  const D1 = shift(T, -4);
  rates.saveSnapshot(D0, snap(3.37));
  rates.saveSnapshot(D1, snap(3.61));
  accounts.create(u, { name: 'A', kind: 'bank', currency: 'PEN', opening_balance: 333.33, opening_date: D0 });
  const b = accounts.create(u, { name: 'B', kind: 'cash', currency: 'USD', opening_balance: 71.19, opening_date: D0 });
  const c = accounts.create(u, { name: 'C', kind: 'savings', currency: 'EUR', opening_balance: 19.99, opening_date: D0 });
  budget.addTransaction(u, tx({ account_id: b.id, currency: 'USD', amount: 13.17, date: D1 }));
  budget.addTransaction(u, tx({ account_id: c.id, currency: 'EUR', amount: 4.01, type: 'income', date: D1 }));
  for (const range of [{}, { from: shift(T, -6) }, { from: shift(T, -2), to: T }]) {
    const bal = analytics.getBalances(u, { ...range, currency: 'PEN' });
    const cents = (n) => Math.round(n * 100);
    // cada día: patrimonio = Σ de las posiciones convertidas (mismas celdas redondeadas)
    assert.equal(bal.accounts.length, 3);
    const last = bal.net.series.length - 1;
    assert.equal(cents(bal.net.value), bal.accounts.reduce((acc, a) => acc + cents(a.value), 0));
    assert.equal(cents(bal.net.value), cents(bal.net.series[last].value));
    // la exposición suma lo mismo que las posiciones
    assert.equal(cents(bal.net.value), bal.exposure.reduce((acc, e) => acc + cents(e.value), 0));
    // el mini gráfico de cada posición acaba en su saldo
    for (const a of bal.accounts) assert.equal(a.series[a.series.length - 1].value, a.balance);
    assert.ok(Math.abs(bal.exposure.reduce((acc, e) => acc + e.share, 0) - 100) < 0.2);
  }
});

test('R1/M1: las filas kind≠normal no entran en el flujo del dashboard pero sí en M2', () => {
  const u = users.create('c3k', 'h').id;
  const first = budget.addTransaction(u, tx({ amount: 100, type: 'income', date: shift(T, -3) }));
  const acc = first.accountId;
  const sums = () => ({ flow: analytics.getDashboard(u, { from: shift(T, -10), to: T }).flow, b: budget.getBudgetSummary(u, 'PEN') });
  const before = sums();
  db.prepare(`INSERT INTO transactions (description, amount, original_amount, currency, type, category, date, user_id, fx_rate, account_id, account_amount, kind)
    VALUES ('Traspaso', 500, 500, 'PEN', 'expense', 'needs', ?, ?, 1, ?, -500, 'transfer'), ('Ajuste', 7, 7, 'PEN', 'income', 'savings', ?, ?, 1, ?, 7, 'adjustment')`)
    .run(`${shift(T, -2)}T17:00:00.000Z`, u, acc, `${shift(T, -1)}T17:00:00.000Z`, u, acc);
  assert.deepEqual(sums(), before);
  assert.equal(analytics.getBalances(u, { currency: 'PEN' }).net.value, 100 - 500 + 7);
});
