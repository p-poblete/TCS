// Matriz de requisitos (docs/matriz-requisitos.md): cubre los huecos de validadores del cliente,
// ticker público por WebSocket e i18n de fechas.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io: ioClient } = require('../tcs_budget_app/client/node_modules/socket.io-client');

const UTILS = '../tcs_budget_app/client/src/utils';
const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-mz-'));
let server;
after(() => { server?.kill(); rmSync(temp, { recursive: true, force: true }); });

const ayer = () => { const d = new Date(); d.setDate(d.getDate() - 1); return d.toLocaleDateString('en-CA'); };
const manana = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toLocaleDateString('en-CA'); };

test('Req. 8 validadores del frontend: movimiento', async () => {
  const { validateTransactionForm } = await import(`${UTILS}/validators.js`);
  assert.equal(validateTransactionForm({ description: 'Almuerzo', amount: '12.50', date: ayer() }).isValid, true);
  const mal = validateTransactionForm({ description: 'ab', amount: '-5', date: manana() });
  assert.equal(mal.isValid, false);
  assert.deepEqual(mal.errors, { description: 'form.invalidDesc', amount: 'form.invalidAmount', date: 'form.futureDate' });
  assert.equal(validateTransactionForm({ description: 'Pago', amount: '0' }).errors.amount, 'form.invalidAmount');
  assert.equal(validateTransactionForm({ description: 'Pago', amount: '1.234' }).errors.amount, 'form.invalidAmount');
  assert.equal(validateTransactionForm({ description: 'Pago<script>', amount: '1' }).errors.description, 'form.invalidDesc');
});

test('Req. 8 validadores del frontend: cuenta, transferencia y presupuesto', async () => {
  const v = await import(`${UTILS}/validators.js`);
  assert.equal(v.validateAccountForm({ name: 'BCP', opening_balance: '100.00', opening_date: ayer() }).isValid, true);
  assert.deepEqual(Object.keys(v.validateAccountForm({ name: '', opening_balance: 'x', opening_date: manana() }).errors).sort(),
    ['name', 'opening_balance', 'opening_date']);
  const a = { id: 1, currency: 'PEN' };
  const b = { id: 2, currency: 'USD' };
  assert.equal(v.validateTransferForm({ from_amount: '10', to_amount: '3', date: ayer() }, a, b).isValid, true);
  assert.equal(v.validateTransferForm({ from_amount: '10', date: ayer() }, a, a).errors.to, 'transfer.errSame');
  assert.equal(v.validateTransferForm({ from_amount: '10', date: ayer() }, a, b).errors.to_amount, 'transfer.errReceived');
  assert.equal(v.validateLimit('0'), 'budget.errLimit');
  assert.equal(v.validateLimit('250'), null);
  assert.equal(v.validatePlannedIncome('0'), null);
  assert.equal(v.validatePlannedIncome('-1'), 'budget.errIncome');
});

test('Req. 7 i18n: fechas y moneda según el idioma', async () => {
  const { formatDateLabel, formatMoney, localeOf } = await import(`${UTILS}/formatters.js`);
  assert.equal(localeOf('en'), 'en-US');
  assert.equal(localeOf('es'), 'es-PE');
  const es = formatDateLabel('2026-03-05T12:00:00.000Z', 'es');
  const en = formatDateLabel('2026-03-05T12:00:00.000Z', 'en');
  assert.match(es, /5/); assert.match(es, /mar/i); assert.match(es, /2026/);
  assert.equal(en, 'Mar 5, 2026');
  assert.notEqual(es, en);
  assert.notEqual(formatMoney(1234.5, 'PEN', 'es-PE'), formatMoney(1234.5, 'PEN', 'en-US'));
});

test('Req. 6 WebSocket: el ticker público llega sin token y un token falso se rechaza', async () => {
  const PORT = require('./helpers/port.cjs').pickPort('mz-ws');
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers/mock-rates.cjs'), path.join(__dirname, '../tcs_budget_app/server/src/app.js')], {
    env: { ...process.env, TCS_PORT: String(PORT), TCS_DB_PATH: path.join(temp, 'mz.db'), JWT_SECRET: 'secreto-mz' },
    stdio: 'ignore'
  });
  const URL = `http://127.0.0.1:${PORT}`;
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    up = await fetch(`${URL}/api/health`).then((r) => r.ok, () => false);
    if (!up) await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(up, 'el servidor no arrancó');

  // Sin token: conexión aceptada y tasas del ticker tras suscribirse (las tasas se cargan al arrancar)
  let payload = null;
  for (let i = 0; i < 20 && !payload; i++) {
    const anon = ioClient(URL, { transports: ['websocket'], reconnection: false });
    payload = await new Promise((resolve) => {
      const t = setTimeout(() => resolve(null), 500);
      anon.on('currency_update', (p) => { clearTimeout(t); resolve(p); });
      anon.on('connect', () => anon.emit('subscribe_currency', 'USD'));
    });
    anon.close();
  }
  assert.ok(payload, 'no llegó currency_update sin token');
  assert.equal(payload.base, 'USD');
  const pen = payload.rates.find((r) => r.symbol === 'PEN');
  assert.ok(pen && Number(pen.rate) > 0);

  // Token falso: el handshake se rechaza
  const err = await new Promise((resolve) => {
    const bad = ioClient(URL, { transports: ['websocket'], reconnection: false, auth: { token: 'falso.token.jwt' } });
    bad.on('connect', () => { bad.close(); resolve(null); });
    bad.on('connect_error', (e) => { bad.close(); resolve(e); });
  });
  assert.ok(err, 'un token falso no debería conectar');
});
