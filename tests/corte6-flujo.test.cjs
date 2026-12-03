// Corte 6 (HTTP): análisis del flujo, M1 por día, mes y categoría, estado de resultados y M13 (C6.1–C6.5).
// BD temporal, tasas simuladas (1 USD = 4 PEN).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('../tcs_budget_app/server/node_modules/better-sqlite3');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c6-'));
const PORT = require('./helpers/port.cjs').pickPort(7);
const BASE = `http://127.0.0.1:${PORT}/api`;
const CONTROL = path.join(temp, 'fx.json');
let server;
after(() => { server?.kill(); rmSync(temp, { recursive: true, force: true }); });

const call = (method, route, body, token) => fetch(BASE + route, {
  method,
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: body && JSON.stringify(body)
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const todayLima = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const T = todayLima();
const MONTH = T.slice(0, 7);
const monthsBack = (n) => { const [y, m] = MONTH.split('-').map(Number); return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 7); };
const endOf = (ym) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let token;
const catId = async (name) => (await call('GET', '/categories', null, token)).body.find((c) => c.name === name).id;
const tx = (over) => call('POST', '/transactions', { description: 'x', amount: 10, currency: 'PEN', type: 'expense', category: 'needs', date: `${monthsBack(1)}-10`, ...over }, token);
const flow = async (q) => (await call('GET', `/analytics/flow?currency=PEN&${q}`, null, token)).body;
const A = monthsBack(1);
const P = `from=${A}-01&to=${endOf(A)}`;

test('arranque y datos', async () => {
  writeFileSync(CONTROL, JSON.stringify({ defaultPen: 4 }));
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers/fx-sim.cjs'), path.join(__dirname, '../tcs_budget_app/server/src/app.js')], {
    env: { ...process.env, TCS_PORT: String(PORT), TCS_DB_PATH: path.join(temp, 'api.db'), JWT_SECRET: 'secreto-c6', TCS_FX_CONTROL: CONTROL, TCS_FX_RETRY_MS: '0' },
    stdio: 'ignore'
  });
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    try { up = (await fetch(`${BASE}/health`)).ok; } catch { await sleep(100); }
  }
  assert.ok(up);
  assert.equal((await call('GET', '/analytics/flow')).status, 401);
  await call('POST', '/auth/register', { username: 'flujo', password: 'clave-segura-1' });
  token = (await call('POST', '/auth/login', { username: 'flujo', password: 'clave-segura-1' })).body.token;
  const comida = await catId('Comida');
  const alquiler = await catId('Alquiler');
  // mes anterior (A): comida 100 + 50, alquiler 400, ocio (wants, sin categoría) 30, USD 10 = PEN 40; ingreso 2000
  await tx({ amount: 100, category_id: comida, category: undefined });
  await tx({ amount: 50, category_id: comida, category: undefined, date: `${A}-20` });
  await tx({ amount: 400, category_id: alquiler, category: undefined });
  await tx({ amount: 30, category: 'wants' });
  await tx({ amount: 10, currency: 'USD', category_id: comida, category: undefined });
  await tx({ amount: 2000, type: 'income', category: undefined });
  // dos meses antes (B): comida 200
  await tx({ amount: 200, category_id: comida, category: undefined, date: `${monthsBack(2)}-05` });
  // transferencia y ajuste de conciliación en A: no deben contar
  const a1 = (await call('POST', '/accounts', { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 1000, opening_date: `${monthsBack(5)}-01` }, token)).body;
  const a2 = (await call('POST', '/accounts', { name: 'Ahorros', kind: 'savings', currency: 'PEN', opening_balance: 0, opening_date: `${monthsBack(5)}-01` }, token)).body;
  assert.equal((await call('POST', '/transfers', { from_account_id: a1.id, to_account_id: a2.id, from_amount: 300, date: `${A}-12` }, token)).status, 201);
  assert.equal((await call('POST', `/accounts/${a1.id}/reconcile`, { balance: 12345 }, token)).status, 200);
});

test('C6.4 y C6.2: agregación por categoría excluye transferencias y ajustes', async () => {
  const f = await flow(`${P}&by=category`);
  assert.equal(f.total, 620 + 0); // 100+50+400+30+40
  const byName = Object.fromEntries(f.categories.map((c) => [c.isDefault ? `grupo:${c.group}` : c.name, c]));
  assert.equal(byName.Comida.expense, 190);
  assert.equal(byName.Alquiler.expense, 400);
  assert.equal(byName['grupo:wants'].expense, 30);
  assert.equal(f.categories.reduce((s, c) => s + c.expense, 0), f.total);
  assert.equal(byName.Comida.share, 30.6);
  // M6: un solo mes completo previo con datos (B) → Comida 200 de media
  assert.equal(f.statement.monthsAveraged, 1);
  assert.equal(byName.Comida.m6, 200);
  assert.equal(byName.Comida.vsM6, -5);
  assert.equal(f.statement.income.value, 2000);
  // el mes con la transferencia y el ajuste: nada extra en gastos ni ingresos
  assert.equal(f.statement.expense.value, 620);
  assert.equal(f.statement.net, 1380);
});

test('C6.1: mapa y estado de resultados dan el mismo total; M13 × días = total', async () => {
  const f = await flow(`${P}&by=category`);
  const sumGroups = f.statement.groups.reduce((s, g) => s + g.expense, 0);
  assert.equal(sumGroups, f.total);
  assert.equal(f.statement.expense.value, f.total);
  assert.equal(f.statement.groups.find((g) => g.key === 'needs').expense, 590);
  const dash = (await call('GET', `/dashboard?currency=PEN&${P}`, null, token)).body;
  assert.equal(dash.flow.expense, f.total);
  const days = Number(endOf(A).slice(8));
  assert.equal(f.elapsedDays, days);
  assert.ok(Math.abs(f.avgDailyExpense.value * f.elapsedDays - f.total) < f.elapsedDays / 2 * 0.01 + 0.01);
  assert.equal(dash.avgDailyExpense.value, f.avgDailyExpense.value);
  // mes en curso: días transcurridos hasta hoy
  const cur = await flow(`from=${MONTH}-01&to=${endOf(MONTH)}&by=category`);
  assert.equal(cur.elapsedDays, Number(T.slice(8)));
  // período anterior del estado de resultados = mes anterior; comida de B no entra en A
  assert.equal(f.statement.previousPeriod.from, `${monthsBack(2)}-01`);
  assert.equal(f.statement.expense.previous, 200);
});

test('C6.4: agregación mensual y diaria', async () => {
  const m = await flow(`from=${monthsBack(2)}-01&to=${endOf(A)}&by=month`);
  assert.deepEqual(m.months.map((x) => x.month), [monthsBack(2), A]);
  assert.deepEqual(m.months.map((x) => [x.income, x.expense]), [[0, 200], [2000, 620]]);
  assert.equal(m.months[1].net, 1380);
  const d = await flow(`${P}&by=day`);
  assert.equal(d.series.length, Number(endOf(A).slice(8)));
  assert.equal(d.series.find((x) => x.day === `${A}-10`).expense, 570);
  assert.equal(d.series.find((x) => x.day === `${A}-12`).expense, 0); // día de la transferencia
  assert.equal(d.series.reduce((s, x) => s + x.expense, 0), 620);
});

test('validación y aislamiento por usuario', async () => {
  assert.equal((await call('GET', `/analytics/flow?${P}&by=semana`, null, token)).status, 400);
  assert.equal((await call('GET', '/analytics/flow?from=2026-02-30&to=2026-03-01', null, token)).status, 400);
  assert.equal((await call('GET', `/analytics/flow?${P}&currency=XXX`, null, token)).status, 400);
  await call('POST', '/auth/register', { username: 'flujo2', password: 'clave-segura-1' });
  const t2 = (await call('POST', '/auth/login', { username: 'flujo2', password: 'clave-segura-1' })).body.token;
  const other = (await call('GET', `/analytics/flow?currency=PEN&${P}&by=category`, null, t2)).body;
  assert.equal(other.total, 0);
  assert.equal(other.avgDailyExpense.value, 0);
});

test('C6.1/C6.3: un gasto sin categoría resoluble cae en «Sin categoría» de su grupo (con id)', async () => {
  const B = monthsBack(3);
  const r = await tx({ amount: 7, category: 'wants', date: `${B}-05` });
  assert.equal(r.status, 201);
  const db = new Database(path.join(temp, 'api.db'));
  db.prepare('UPDATE transactions SET category_id = NULL WHERE id = ?').run(r.body.id);
  db.close();
  const f = await flow(`from=${B}-01&to=${endOf(B)}&by=category`);
  assert.equal(f.total, 7);
  const c = f.categories.find((x) => x.expense === 7);
  assert.ok(c && c.id && c.isDefault && c.group === 'wants');
  assert.equal(f.categories.filter((x) => x.id).reduce((s, x) => s + x.expense, 0), f.total);
});

test('C6.1: el total es la suma exacta de las categorías mostradas (3 × 0.335)', async () => {
  const B = monthsBack(4);
  for (const name of ['Comida', 'Alquiler', 'Transporte']) {
    assert.equal((await tx({ amount: 0.335, category_id: await catId(name), category: undefined, date: `${B}-05` })).status, 201);
  }
  const f = await flow(`from=${B}-01&to=${endOf(B)}&by=category`);
  const shown = Math.round(f.categories.reduce((s, c) => s + c.expense, 0) * 100) / 100;
  assert.equal(f.total, shown);
  assert.equal(f.statement.expense.value, shown);
  assert.equal(f.statement.groups.reduce((s, g) => s + g.expense, 0), Math.round(shown * 100) / 100);
});
