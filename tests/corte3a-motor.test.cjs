// Corte 3a (en proceso): migración v3, sin ninguna tasa, límite de 4 peticiones, reintento horario y ticker.
const { test, mock, after } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c3am-'));
process.env.TCS_DB_PATH = path.join(temp, 'test.db');
const rates = require('../tcs_budget_app/server/src/services/ratesService');
const db = require('../tcs_budget_app/server/src/database/db');
const Database = require('../tcs_budget_app/server/node_modules/better-sqlite3');
const { addRateColumns } = require('../tcs_budget_app/server/src/database/migrations');
const users = require('../tcs_budget_app/server/src/repositories/userRepository');
const budget = require('../tcs_budget_app/server/src/services/budgetService');
const analytics = require('../tcs_budget_app/server/src/services/analyticsService');
after(() => { mock.timers.reset(); db.close(); rmSync(temp, { recursive: true, force: true }); });

const snap = (date, pen = 3.5) => ({ date, rates: { USD: 1, PEN: pen, EUR: 0.9, GBP: 0.8, JPY: 150, CAD: 1.35, BRL: 5, MXN: 17 } });
const tx = (over) => ({ description: 'Mov', amount: 10, currency: 'USD', type: 'expense', category: 'needs', ...over });
const todayLima = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const shift = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

test('la migración v3 es idempotente, conserva datos y rellena fx_rate de filas previas', () => {
  const old = new Database(':memory:');
  old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, timezone TEXT NOT NULL DEFAULT 'America/Lima');
    CREATE TABLE transactions (id INTEGER PRIMARY KEY, description TEXT, amount REAL, original_amount REAL, currency TEXT, type TEXT, category TEXT, date TEXT, user_id INTEGER);
    INSERT INTO users (id, username) VALUES (1, 'u');
    INSERT INTO transactions VALUES (1, 'a', 35, 10, 'USD', 'expense', 'needs', '2026-01-01T17:00:00.000Z', 1), (2, 'b', 50, 50, 'PEN', 'income', 'savings', '2026-01-02T17:00:00.000Z', 1);`);
  addRateColumns(old);
  addRateColumns(old); // segunda pasada: no falla ni duplica
  const rows = old.prepare('SELECT id, amount, fx_rate, rate_estimated FROM transactions ORDER BY id').all();
  assert.deepEqual(rows, [{ id: 1, amount: 35, fx_rate: 3.5, rate_estimated: 0 }, { id: 2, amount: 50, fx_rate: 1, rate_estimated: 0 }]);
  assert.equal(old.prepare('SELECT base_currency FROM users').get().base_currency, 'PEN');
  // una inserción del contrato anterior (sin columnas nuevas) sigue siendo válida
  old.prepare('INSERT INTO transactions (description, amount, original_amount, currency, type, category, date, user_id) VALUES (?,?,?,?,?,?,?,?)').run('c', 1, 1, 'PEN', 'income', 'savings', 'x', 1);
  assert.equal(db.pragma('user_version', { simple: true }), 8);
  old.close();
});

test('sin ninguna tasa: 503 al escribir en USD, PEN sin tasa, lecturas solo en PEN con aviso', () => {
  const u = users.create('sin', 'h').id;
  assert.throws(() => budget.addTransaction(u, tx()), (e) => e.status === 503 && /No hay tipo de cambio disponible/.test(e.message));
  const pen = budget.addTransaction(u, tx({ currency: 'PEN', amount: 80 }));
  assert.equal(pen.amount, 80);
  assert.equal(pen.fxRate, 1);
  assert.equal(pen.rateEstimated, false);
  const sum = budget.getBudgetSummary(u, 'USD');
  assert.equal(sum.currency, 'PEN');
  assert.equal(sum.estimated, true);
  assert.equal(sum.fxUnavailable, true);
  assert.equal(sum.totalExpenses, 80);
  const dash = analytics.getDashboard(u, {}, new Date());
  assert.equal(dash.currency, 'PEN');
  assert.equal(dash.estimated, false);
  const usd = analytics.getDashboard(u, { currency: 'USD' });
  assert.equal(usd.currency, 'PEN');
  assert.equal(usd.estimated, true);
  assert.equal(usd.flow.expense, 80);
});

test('R0: lectura con tasa posterior (estimada) cuando no hay anterior; escritura exige anterior', async () => {
  const day = shift(todayLima(), -30);
  rates.saveSnapshot(day, snap(day, 4).rates);
  assert.deepEqual(rates.rateOn(shift(day, -5), 'PEN', 'USD', 'read'), { rate: 1 / 4, estimated: true });
  assert.equal(rates.rateOn(shift(day, -5), 'USD', 'PEN', 'write'), null);
  assert.deepEqual(rates.rateOn(day, 'USD', 'PEN', 'write'), { rate: 4, estimated: false });
  assert.deepEqual(rates.rateOn(shift(day, 9), 'USD', 'PEN', 'write'), { rate: 4, estimated: true });
});

test('R0: como mucho 4 peticiones simultáneas al rellenar fechas', async () => {
  let live = 0;
  let peak = 0;
  rates.fetchDay = async (date) => {
    live++; peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, 15));
    live--;
    return snap(date);
  };
  const days = Array.from({ length: 12 }, (_, i) => shift('2025-03-01', i));
  const res = await rates.ensureDays(days);
  assert.equal(res.fetched.length, 12);
  assert.ok(peak <= 4 && peak > 1, `pico ${peak}`);
});

test('R0: una fecha estimada se reintenta como mucho una vez por hora y se corrige al volver la API', async () => {
  const u = users.create('hora', 'h').id;
  const day = shift(todayLima(), -12);
  const before = shift(day, -3);
  rates.saveSnapshot(before, snap(before, 3).rates);
  const calls = [];
  let down = true;
  rates.fetchDay = async (date) => { calls.push(date); if (down) throw new Error('caída'); return snap(date, 3.6); };
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const created = budget.addTransaction(u, tx({ date: day }));
  assert.equal(created.rateEstimated, true);
  assert.equal(created.amount, 30);
  await rates.retryEstimated(u);
  await rates.retryEstimated(u); // dentro de la hora: no se vuelve a pedir
  assert.equal(calls.filter((d) => d === day).length, 1);
  mock.timers.tick(61 * 60 * 1000);
  await rates.retryEstimated(u);
  assert.equal(calls.filter((d) => d === day).length, 2);
  down = false;
  mock.timers.tick(61 * 60 * 1000);
  await rates.retryEstimated(u);
  const row = db.prepare('SELECT amount, fx_rate, rate_estimated FROM transactions WHERE id = ?').get(created.id);
  assert.deepEqual(row, { amount: 36, fx_rate: 1, rate_estimated: 0 });
  mock.timers.reset();
});

test('R0: cada refresco del ticker guarda la tasa del día en fx_rates', async () => {
  const today = todayLima();
  rates.fetchLatest = async () => snap(today, 3.33);
  rates.fetchDay = async (date) => snap(date, 3.33);
  await rates.refresh();
  assert.equal(rates.snapshotOn(today).PEN, 3.33);
  assert.equal(db.prepare("SELECT rate FROM fx_rates WHERE date = ? AND quote = 'PEN'").get(today).rate, 3.33);
});

test('R0: lecturas simultáneas descargan cada fecha una vez y nunca hay más de 4 en vuelo', async () => {
  const days = Array.from({ length: 9 }, (_, i) => shift(todayLima(), -200 - i));
  const calls = [];
  let inflight = 0;
  let peak = 0;
  rates.fetchDay = async (date) => {
    calls.push(date); inflight++; peak = Math.max(peak, inflight);
    await new Promise((r) => setTimeout(r, 15));
    inflight--;
    return snap(date);
  };
  const [a, b] = await Promise.all([rates.ensureDays(days), rates.ensureDays(days.slice(0, 6))]);
  assert.equal(calls.length, 9);
  assert.equal(new Set(calls).size, 9);
  assert.ok(peak <= 4 && peak > 1, `pico ${peak}`);
  assert.equal(a.fetched.length, 9);
  assert.equal(b.fetched.length, 6);
});

test('R0: con la API caída, una segunda escritura en USD dentro de la hora no llama a la API y responde rápido', async () => {
  const u = users.create('caida', 'h').id;
  const day = shift(todayLima(), -300);
  rates.saveSnapshot(shift(day, -2), snap(shift(day, -2), 3).rates);
  const calls = [];
  rates.fetchDay = async (date) => { calls.push(date); await new Promise((r) => setTimeout(r, 300).unref()); throw new Error('caída'); };
  const t0 = Date.now();
  const first = await (async () => { await budget.prepareRates(u, tx({ date: day })); return budget.addTransaction(u, tx({ date: day })); })();
  assert.ok(Date.now() - t0 < 4000, 'la primera escritura espera un tiempo acotado (< 4 s)');
  assert.equal(first.rateEstimated, true);
  assert.equal(first.amount, 30);
  const t1 = Date.now();
  await budget.prepareRates(u, tx({ date: day }));
  const second = budget.addTransaction(u, tx({ date: day }));
  assert.ok(Date.now() - t1 < 200, 'la segunda no espera');
  assert.equal(second.rateEstimated, true);
  assert.equal(calls.filter((d) => d === day).length, 1);
  await rates.ensureDays([day]); // lectura/otra vía dentro de la hora: tampoco pide
  assert.equal(calls.filter((d) => d === day).length, 1);
});

test('R0: refresh() con la API de fechas caída pide cada fecha una vez por hora y nunca supera 4 en vuelo', async () => {
  const today = shift(todayLima(), 400);
  const wanted = Array.from({ length: 5 }, (_, i) => shift(today, -(i + 1)));
  const calls = [];
  let inflight = 0;
  let peak = 0;
  rates.fetchLatest = async () => snap(today, 3.4);
  rates.fetchDay = async (date) => {
    calls.push(date); inflight++; peak = Math.max(peak, inflight);
    await new Promise((r) => setTimeout(r, 15));
    inflight--;
    if (date !== wanted[0]) throw new Error('caída parcial'); // solo una fecha responde
    return snap(date, 3.3);
  };
  const extra = Array.from({ length: 6 }, (_, i) => shift(today, -500 - i));
  await Promise.all([rates.refresh(), rates.ensureDays(extra), rates.refresh(), rates.ensureDays(wanted)]);
  await rates.refresh();
  await rates.refresh();
  for (const d of [...wanted, ...extra]) assert.equal(calls.filter((c) => c === d).length, 1, `${d} pedida más de una vez`);
  assert.ok(peak <= 4, `pico ${peak}`);
  assert.equal(rates.snapshotOn(wanted[0]).PEN, 3.3);
});

test('R3: con cuenta en PEN, fx_rate es divisa→cuenta, y la corrección recalcula amount, fx_rate y account_amount', async () => {
  const accounts = require('../tcs_budget_app/server/src/repositories/accountRepository');
  const u = users.create('r3', 'h').id;
  const day = shift(todayLima(), -20);
  const before = shift(day, -3);
  rates.saveSnapshot(before, snap(before, 3).rates);
  const acc = accounts.create(u, { name: 'Soles', kind: 'bank', currency: 'PEN', openingBalance: 0, openingDate: before });
  rates.fetchDay = async () => { throw new Error('caída'); };
  const created = budget.addTransaction(u, tx({ date: day, accountId: acc.id }));
  const get = () => db.prepare('SELECT amount, fx_rate, account_amount, rate_estimated FROM transactions WHERE id = ?').get(created.id);
  assert.deepEqual(get(), { amount: 30, fx_rate: 3, account_amount: -30, rate_estimated: 1 });
  rates.saveSnapshot(day, snap(day, 3.6).rates);
  assert.deepEqual(get(), { amount: 36, fx_rate: 3.6, account_amount: -36, rate_estimated: 0 });
});
