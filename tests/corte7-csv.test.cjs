// Corte 7 (HTTP): importación CSV con cuenta y categoría, duplicados y atomicidad (R11, C7.1-C7.5).
// BD temporal, tasas simuladas (1 USD = 4 PEN).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c7-'));
const PORT = require('./helpers/port.cjs').pickPort(8);
const BASE = `http://127.0.0.1:${PORT}/api`;
const CONTROL = path.join(temp, 'fx.json');
let server;
after(() => { server?.kill(); rmSync(temp, { recursive: true, force: true }); });

const call = (method, route, body, token) => fetch(BASE + route, {
  method,
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: body && JSON.stringify(body)
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

let token;
let visa;
const accounts = async () => (await call('GET', '/accounts', null, token)).body;
const balanceOf = async (id) => (await accounts()).find((a) => a.id === id).balance;
const categories = async () => (await call('GET', '/categories', null, token)).body;
const count = async () => (await call('GET', '/budget?currency=PEN', null, token)).body.transactions.length;
const row = (over) => ({ description: 'Compra', amount: '10', currency: 'USD', type: 'expense', category: 'wants', date: day(5), ...over });
const doImport = (transactions, extra = {}) => call('POST', '/transactions/import', { transactions, ...extra }, token);
const preview = (transactions, extra = {}) => call('POST', '/transactions/import/preview', { transactions, ...extra }, token);

test('arranque', async () => {
  writeFileSync(CONTROL, JSON.stringify({ defaultPen: 4 }));
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers/fx-sim.cjs'), path.join(__dirname, '../tcs_budget_app/server/src/app.js')], {
    env: { ...process.env, TCS_PORT: String(PORT), TCS_DB_PATH: path.join(temp, 'api.db'), JWT_SECRET: 'secreto-c7', TCS_FX_CONTROL: CONTROL, TCS_FX_RETRY_MS: '0' },
    stdio: 'ignore'
  });
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    try { up = (await fetch(`${BASE}/health`)).ok; } catch { await sleep(100); }
  }
  assert.ok(up);
  assert.equal((await call('POST', '/transactions/import/preview', { transactions: [row()] })).status, 401);
  await call('POST', '/auth/register', { username: 'csv7', password: 'clave-segura-1' });
  token = (await call('POST', '/auth/login', { username: 'csv7', password: 'clave-segura-1' })).body.token;
  visa = (await call('POST', '/accounts', { name: 'Visa USD', kind: 'credit', currency: 'USD', opening_balance: 0, opening_date: day(60) }, token)).body;
  assert.ok(visa.id);
});

test('C7.1 tarjeta en USD con cuenta destino: el saldo queda correcto (también filas en PEN)', async () => {
  const rows = [
    row({ description: 'Cena', amount: '25.50', row: 1 }),
    row({ description: 'Libros', amount: '14.50', row: 2 }),
    row({ description: 'Taxi', amount: '8', currency: 'PEN', row: 3 }) // 8 PEN = 2 USD
  ];
  const res = await doImport(rows, { default_account_id: visa.id });
  assert.equal(res.status, 201);
  assert.equal(res.body.imported, 3);
  assert.equal(await balanceOf(visa.id), -42);
});

test('la columna account manda sobre la cuenta destino', async () => {
  const ahorro = (await call('POST', '/accounts', { name: 'Cuenta sueldo', kind: 'bank', currency: 'PEN', opening_balance: 100, opening_date: day(60) }, token)).body;
  const res = await doImport([row({ description: 'Pago', amount: '20', currency: 'PEN', account: 'Cuenta sueldo' })], { default_account_id: visa.id });
  assert.equal(res.status, 201);
  assert.equal(await balanceOf(ahorro.id), 80);
  assert.equal(await balanceOf(visa.id), -42);
});

test('C7.2 cuenta inexistente rechaza el lote indicando la fila', async () => {
  const before = await count();
  const res = await doImport([row({ row: 1 }), row({ row: 2, account: 'No existe' }), row({ row: 3 })], { default_account_id: visa.id });
  assert.equal(res.status, 400);
  assert.equal(res.body.row, 2);
  assert.equal(res.body.field, 'account');
  assert.match(res.body.error, /Movimiento 2/);
  assert.match(res.body.error, /No existe/);
  assert.equal(await count(), before);
  assert.equal(await balanceOf(visa.id), -42);
  assert.equal((await doImport([row()], { default_account_id: 99999 })).status, 404);
});

test('C7.3 reimportar el mismo extracto marca todas las filas como duplicadas', async () => {
  const rows = [
    row({ description: 'Cena', amount: '25.50', row: 1 }),
    row({ description: 'Libros', amount: '14.50', row: 2 }),
    row({ description: 'Taxi', amount: '8', currency: 'PEN', row: 3 })
  ];
  const res = await preview(rows, { default_account_id: visa.id });
  assert.equal(res.status, 200);
  assert.equal(res.body.duplicates, 3);
  assert.deepEqual(res.body.rows.map((r) => [r.row, r.duplicate]), [[1, true], [2, true], [3, true]]);
  // otra cuenta, otro importe u otro día no son duplicados
  const other = await preview([
    { ...rows[0], row: 1 },
    { ...rows[1], row: 2, amount: '14.51' },
    { ...rows[0], row: 3, date: day(6) },
    { ...rows[0], row: 4, description: 'Otra' }
  ]);
  assert.deepEqual(other.body.rows.map((r) => r.duplicate), [false, false, false, false]);
  // la vista previa no escribe
  assert.equal(await balanceOf(visa.id), -42);
});

test('C7.5 category_name: crea en el grupo de la fila; en otro grupo rechaza el lote indicando la fila', async () => {
  const cats = await categories();
  const comida = cats.find((c) => c.name === 'Comida');
  assert.ok(comida);
  const before = await count();
  const nameBefore = (await categories()).length;
  // fila 1 crearía «Cine club»; la fila 2 usa «Comida» en otro grupo → nada se escribe, tampoco la categoría nueva
  const otherGroup = comida.group === 'wants' ? 'needs' : 'wants';
  const bad = await doImport([
    row({ row: 1, category_name: 'Cine club' }),
    row({ row: 2, category: otherGroup, category_name: 'Comida' })
  ], { default_account_id: visa.id });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.row, 2);
  assert.equal(bad.body.field, 'category_name');
  assert.equal(await count(), before);
  assert.equal((await categories()).length, nameBefore);
  // un conflicto dentro del propio lote también se rechaza
  const clash = await doImport([
    row({ row: 1, category: 'wants', category_name: 'Nueva X' }),
    row({ row: 2, category: 'needs', category_name: 'nueva x' })
  ]);
  assert.equal(clash.status, 400);
  assert.equal(clash.body.row, 2);
  // lote válido: existente (sin grupo, toma el suyo) y nueva en el grupo de la fila
  const ok = await doImport([
    row({ row: 1, category: '', category_name: 'Comida', description: 'Menú' }),
    row({ row: 2, category: 'wants', category_name: 'Cine club', description: 'Entrada' }),
    row({ row: 3, category: 'wants', category_name: 'cine club', description: 'Entrada 2' })
  ], { default_account_id: visa.id });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const after = await categories();
  assert.equal(after.length, nameBefore + 1);
  assert.equal(after.find((c) => c.name === 'Cine club').group, 'wants');
  const rows = (await call('GET', '/budget?currency=PEN', null, token)).body.transactions;
  const cine = after.find((c) => c.name === 'Cine club').id;
  const menu = rows.find((t) => t.description === 'Menú');
  assert.equal(menu.category, comida.group);
  assert.equal(rows.filter((t) => t.description.startsWith('Entrada')).length, 2);
  assert.ok(cine);
});

test('C7.4 el servidor avisa a la sala del usuario (budget_imported) para recargar los widgets', async () => {
  const src = require('node:fs').readFileSync(path.join(__dirname, '../tcs_budget_app/server/src/controllers/budgetController.js'), 'utf8');
  assert.match(src, /emit\('budget_imported'/);
  const app = require('node:fs').readFileSync(path.join(__dirname, '../tcs_budget_app/client/src/App.jsx'), 'utf8');
  assert.match(app, /socket\.on\('budget_imported'/);
});
