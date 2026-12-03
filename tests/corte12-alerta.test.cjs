// Corte 12 (C12.2): alerta «USD ≥ X» en el centro de alertas al cruzar el umbral, sin duplicar por día.
// BD temporal, «hoy» fijo 2027-02-10; la tasa del día se inserta en fx_rates como lo haría el refresco del ticker.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('../tcs_budget_app/server/node_modules/better-sqlite3');
const { io: ioClient } = require('../tcs_budget_app/client/node_modules/socket.io-client');
const { suite } = require('./helpers/c9.cjs');

const s = suite('c12b', '2027-02-10');
after(() => s.stop());

const seed = (rows) => {
  const db = new Database(s.dbPath);
  const stmt = db.prepare("INSERT OR REPLACE INTO fx_rates (date, base, quote, rate) VALUES (?, 'USD', 'PEN', ?)");
  for (const [date, rate] of rows) stmt.run(date, rate);
  db.close();
};
const fxAlerts = async (token) => (await s.call('GET', '/alerts', null, token)).body.filter((a) => a.type === 'fx_threshold');
const waitFor = async (fn) => { for (let i = 0; i < 40; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } return null; };

test('arranque', async () => {
  assert.ok(await s.start());
});

test('C12.2 el umbral se valida (> 0, tope 1000) y se guarda en las preferencias; null lo quita', async () => {
  const token = await s.login('fx-umbral');
  for (const bad of [0, -1, 'x', 1001, true]) {
    const res = await s.call('PUT', '/me/preferences', { usd_alert_threshold: bad }, token);
    assert.equal(res.status, 400, String(bad));
    assert.equal(res.body.field, 'usd_alert_threshold');
  }
  const ok = await s.call('PUT', '/me/preferences', { usd_alert_threshold: 3.75 }, token);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.usd_alert_threshold, 3.75);
  assert.equal((await s.call('GET', '/me/preferences', null, token)).body.usd_alert_threshold, 3.75);
  const off = await s.call('PUT', '/me/preferences', { usd_alert_threshold: null }, token);
  assert.equal(off.status, 200);
  assert.equal(off.body.usd_alert_threshold, undefined);
});

test('C12.2 la alerta aparece al cruzar el umbral, llega por la sala del usuario y no se duplica', async () => {
  const token = await s.login('fx-alerta');
  const other = await s.login('fx-sin-umbral');
  seed([['2027-02-09', 3.69]]);
  assert.equal((await s.call('PUT', '/me/preferences', { usd_alert_threshold: 3.75 }, token)).status, 200);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal((await fxAlerts(token)).length, 0); // 3.69 < 3.75: aún no cruza

  const socket = ioClient(s.url, { auth: { token }, transports: ['websocket'] });
  const pushed = new Promise((resolve) => socket.on('budget_alert', (a) => { if (a.data?.type === 'fx_threshold') resolve(a); }));
  await new Promise((resolve, reject) => { socket.on('connect', resolve); socket.on('connect_error', reject); });

  seed([['2027-02-10', 3.8]]); // la tasa del día cruza 3.75
  assert.equal((await s.call('PUT', '/me/preferences', { usd_alert_threshold: 3.75 }, token)).status, 200);
  const list = await waitFor(async () => { const l = await fxAlerts(token); return l.length ? l : null; });
  assert.ok(list, 'la alerta debe aparecer');
  assert.equal(list.length, 1);
  assert.equal(list[0].scope, 'fx:USD-PEN');
  assert.equal(list[0].period, '2027-02-10');
  assert.deepEqual(list[0].params, { pair: 'USD-PEN', rate: 3.8, threshold: 3.75, date: '2027-02-10' });
  const msg = await Promise.race([pushed, new Promise((r) => setTimeout(() => r(null), 3000))]);
  socket.close();
  assert.ok(msg, 'la alerta se emite por la sala del usuario');
  assert.equal(msg.data.params.rate, 3.8);

  // reevaluar el mismo día (preferencias, Resumen, reconexión) no crea otra
  await s.call('PUT', '/me/preferences', { usd_alert_threshold: 3.75 }, token);
  await s.call('GET', '/dashboard?from=2027-02-01&to=2027-02-28&currency=PEN', null, token);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal((await fxAlerts(token)).length, 1);
  // sin umbral no hay alerta
  assert.equal((await fxAlerts(other)).length, 0);
});

test('C12.2 una tasa que ya estaba por encima del umbral el día anterior no es un cruce', async () => {
  const token = await s.login('fx-sin-cruce');
  assert.equal((await s.call('PUT', '/me/preferences', { usd_alert_threshold: 3.5 }, token)).status, 200); // 3.69 y 3.80 ya ≥ 3.5
  await new Promise((r) => setTimeout(r, 600));
  assert.equal((await fxAlerts(token)).length, 0);
});
