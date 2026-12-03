// Corte 0: arranque con base inexistente, payload estructurado de alertas y formatMoney.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io: ioClient } = require('../tcs_budget_app/client/node_modules/socket.io-client');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c0-'));
const PORT = require('./helpers/port.cjs').pickPort(0);
const BASE = `http://127.0.0.1:${PORT}/api`;
let server;
after(() => { server?.kill(); rmSync(temp, { recursive: true, force: true }); });

const json = (method, route, body, token) => fetch(BASE + route, {
  method,
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: body && JSON.stringify(body)
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

test('C0.5 el servidor arranca con TCS_DB_PATH inexistente (y directorio padre ausente) y crea el esquema', async () => {
  const dbFile = path.join(temp, 'sub', 'nueva', 'budget.db');
  assert.equal(existsSync(dbFile), false);
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers/mock-rates.cjs'), path.join(__dirname, '../tcs_budget_app/server/src/app.js')], {
    env: { ...process.env, TCS_PORT: String(PORT), TCS_DB_PATH: dbFile, JWT_SECRET: 'secreto-c0' },
    stdio: 'ignore'
  });
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    try { up = (await fetch(`${BASE}/health`)).ok; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  assert.ok(up, 'el servidor no arrancó');
  assert.ok(existsSync(dbFile));
  const Database = require('../tcs_budget_app/server/node_modules/better-sqlite3');
  const tables = new Database(dbFile, { readonly: true }).prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
  assert.ok(tables.includes('transactions') && tables.includes('users'));
});

test('C0.2 la alerta de nuevo movimiento lleva datos estructurados (monto, divisa, descripción)', async () => {
  await json('POST', '/auth/register', { username: 'ana', password: 'clave-segura-1' });
  const { body: { token } } = await json('POST', '/auth/login', { username: 'ana', password: 'clave-segura-1' });
  const socket = ioClient(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], auth: { token } });
  after(() => socket.close());
  const alert = new Promise((resolve) => socket.on('budget_alert', resolve));
  await new Promise((resolve) => socket.on('connect', resolve));
  const res = await json('POST', '/transactions', { description: 'Taxi', amount: 50, currency: 'USD', type: 'income' }, token);
  assert.equal(res.status, 201);
  const a = await Promise.race([alert, new Promise((_, rej) => setTimeout(() => rej(new Error('sin alerta')), 3000))]);
  socket.close();
  assert.deepEqual(a.data, { kind: 'transaction', type: 'income', description: 'Taxi', amount: 50, currency: 'USD' });
  assert.ok(a.title && a.message && !a.message.includes('S/'));
});

test('C0.1/C0.2 formatMoney usa el símbolo de la divisa según la región y composeAlert traduce', async () => {
  const { formatMoney } = await import('../tcs_budget_app/client/src/utils/formatters.js');
  const { composeAlert } = await import('../tcs_budget_app/client/src/utils/alertText.js');
  const dicts = { es: require('../tcs_budget_app/client/src/locales/es.json'), en: require('../tcs_budget_app/client/src/locales/en.json') };
  const en = formatMoney(50, 'USD', 'en-US');
  const es = formatMoney(50, 'USD', 'es-PE');
  assert.match(en, /^\$50\.00$/);
  assert.ok(es.includes('50.00') && !es.includes('S/') && !/USD\s*S/.test(es));
  assert.match(formatMoney(50, 'PEN', 'es-PE'), /S\/\s?50\.00/);
  const alert = { title: 'x', message: 'y', data: { kind: 'transaction', type: 'expense', description: 'Taxi', amount: 50, currency: 'USD' } };
  assert.match(composeAlert(alert, 'en', dicts).message, /Recorded "Taxi" for \$50\.00/);
  assert.match(composeAlert(alert, 'es', dicts).message, /Se registró «Taxi» por/);
});
