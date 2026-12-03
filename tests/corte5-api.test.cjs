// Corte 5 (HTTP + WebSocket): categorías agrupadas, límites y centro de alertas (R7, S6; C5.1–C5.12).
// BD temporal, tasas simuladas (1 USD = 4 PEN).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io: ioClient } = require('../tcs_budget_app/client/node_modules/socket.io-client');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c5-'));
const PORT = require('./helpers/port.cjs').pickPort(6);
const BASE = `http://127.0.0.1:${PORT}/api`;
const CONTROL = path.join(temp, 'fx.json');
let server;
const sockets = [];
after(() => { sockets.forEach((s) => s.close()); server?.kill(); rmSync(temp, { recursive: true, force: true }); });

const call = (method, route, body, token) => fetch(BASE + route, {
  method,
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: body && JSON.stringify(body)
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const todayLima = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const shift = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
// E.5: el aviso de ahorro bajo no salta antes del día 8; «hoy» se fija al 15 si el día real es anterior.
const realToday = todayLima();
const T = Number(realToday.slice(8)) < 8 ? `${realToday.slice(0, 8)}15` : realToday;
const MONTH = T.slice(0, 7);
const monthsBack = (n) => { const [y, m] = MONTH.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 - n, 1)); return d.toISOString().slice(0, 7); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const users = {};
const register = async (name) => {
  await call('POST', '/auth/register', { username: name, password: 'clave-segura-1' });
  const token = (await call('POST', '/auth/login', { username: name, password: 'clave-segura-1' })).body.token;
  users[name] = token;
  return token;
};
const cats = async (token) => (await call('GET', '/categories', null, token)).body;
const catId = async (token, name) => (await cats(token)).find((c) => c.name === name).id;
const spend = (token, over) => call('POST', '/transactions', { description: 'Gasto', amount: 10, currency: 'PEN', type: 'expense', category: 'needs', date: T, ...over }, token);
const month = async (token, m = MONTH) => (await call('GET', `/budget/categories?month=${m}&currency=PEN`, null, token)).body;
const group = (data, key) => data.groups.find((g) => g.key === key);
const alerts = async (token, q = '') => (await call('GET', `/alerts${q}`, null, token)).body;
const connect = (token) => new Promise((resolve, reject) => {
  const s = ioClient(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], auth: { token } });
  sockets.push(s);
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});

test('arranque', async () => {
  writeFileSync(CONTROL, JSON.stringify({ defaultPen: 4 }));
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers/fx-sim.cjs'), '-r', path.join(__dirname, 'helpers/clock-sim.cjs'), path.join(__dirname, '../tcs_budget_app/server/src/app.js')], {
    env: { ...process.env, TCS_PORT: String(PORT), TCS_DB_PATH: path.join(temp, 'api.db'), JWT_SECRET: 'secreto-c5', TCS_FX_CONTROL: CONTROL, TCS_FX_RETRY_MS: '0', TCS_NOW: `${T}T17:00:00Z` },
    stdio: 'ignore'
  });
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    try { up = (await fetch(`${BASE}/health`)).ok; } catch { await sleep(100); }
  }
  assert.ok(up);
});

test('C5.1 y C5.2: semilla, «Sin categoría» del grupo y coherencia grupo/categoría', async () => {
  assert.equal((await call('GET', '/categories')).status, 401);
  const t = await register('cat1');
  const list = await cats(t);
  assert.deepEqual(list.filter((c) => c.group === 'needs').map((c) => c.name), ['Alquiler', 'Comida', 'Transporte', 'Servicios', 'Salud']);
  assert.deepEqual(list.filter((c) => c.group === 'savings').map((c) => c.name), ['Ahorro', 'Inversión']);
  assert.ok(list.every((c) => c.monthly_limit === null));
  // POST sin category_id → «Sin categoría» del grupo; el grupo lo fija `category`
  assert.equal((await spend(t, { amount: 100, category: 'needs' })).status, 201);
  assert.equal((await spend(t, { amount: 30, category: 'wants' })).status, 201);
  const data = await month(t);
  const sinNeeds = group(data, 'needs').categories.find((c) => c.is_default);
  assert.equal(sinNeeds.spent, 100);
  assert.equal(group(data, 'wants').categories.find((c) => c.is_default).spent, 30);
  assert.equal(group(data, 'needs').spent, 100);
  // los totales por grupo del 50/30/20 son los de siempre
  const b = (await call('GET', '/budget?currency=PEN', null, t)).body;
  assert.deepEqual(b.spent, { needs: 100, wants: 30, savings: 0 });
  // con category_id y sin `category`, el grupo sale de la categoría
  const comida = await catId(t, 'Comida');
  const r = await spend(t, { amount: 20, category: undefined, category_id: comida });
  assert.equal(r.status, 201);
  assert.equal(r.body.data.category, 'needs');
  // C5.2: category incoherente con category_id → 400
  const bad = await spend(t, { category: 'wants', category_id: comida });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /grupo/);
  assert.equal((await spend(t, { category_id: 99999 })).status, 404);
  assert.equal((await spend(t, { category_id: 'abc' })).status, 400);
  // otro usuario no puede usar una categoría ajena
  const o = await register('cat1b');
  assert.equal((await spend(o, { category_id: comida })).status, 404);
  // edición: conserva la categoría si el grupo no cambia; cambia a «Sin categoría» del nuevo grupo si cambia
  const id = r.body.data.id;
  assert.equal((await call('PUT', `/transactions/${id}`, { description: 'Gasto', amount: 25, currency: 'PEN', type: 'expense', category: 'needs', date: T }, t)).status, 200);
  assert.equal(group(await month(t), 'needs').categories.find((c) => c.id === comida).spent, 25);
  assert.equal((await call('PUT', `/transactions/${id}`, { description: 'Gasto', amount: 25, currency: 'PEN', type: 'expense', category: 'wants', date: T }, t)).status, 200);
  assert.equal(group(await month(t), 'needs').categories.find((c) => c.id === comida)?.spent ?? 0, 0);
});

test('PUT /transactions/:id cambia la categoría dentro del grupo y valida coherencia', async () => {
  const t = users.cat1;
  const comida = await catId(t, 'Comida');
  const transporte = await catId(t, 'Transporte');
  const id = (await spend(t, { category_id: comida })).body.data.id;
  const put = (over) => call('PUT', `/transactions/${id}`, { description: 'Gasto', amount: 10, currency: 'PEN', type: 'expense', category: 'needs', date: T, ...over }, t);
  const ok = await put({ category_id: transporte });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.categoryId, transporte);
  const fila = (await call('GET', `/budget?currency=PEN&from=${MONTH}-01&to=${T}`, null, t)).body.transactions.find((x) => x.id === id);
  assert.equal(fila.categoryId, transporte);
  // grupo incoherente → 400; categoría ajena → 404; el gasto no cambia
  assert.equal((await put({ category: 'wants', category_id: transporte })).status, 400);
  assert.equal((await put({ category_id: 99999 })).status, 404);
  assert.equal((await call('GET', `/budget?currency=PEN&from=${MONTH}-01&to=${T}`, null, t)).body.transactions.find((x) => x.id === id).categoryId, transporte);
});

test('categorías: alta, edición, unicidad y archivo', async () => {
  const t = users.cat1;
  const nueva = await call('POST', '/categories', { name: 'Mascotas', group: 'needs', monthly_limit: 80, currency: 'PEN' }, t);
  assert.equal(nueva.status, 201);
  assert.equal(nueva.body.group, 'needs');
  assert.equal((await call('POST', '/categories', { name: 'mascotas', group: 'wants' }, t)).status, 400); // único por usuario, sea cual sea el grupo
  assert.equal((await call('POST', '/categories', { name: 'X', group: 'otro' }, t)).status, 400);
  assert.equal((await call('POST', '/categories', { name: 'Y', group: 'needs', monthly_limit: -5 }, t)).status, 400);
  assert.equal((await call('PUT', `/categories/${nueva.body.id}`, { group: 'wants' }, t)).status, 400); // el grupo no se edita
  const edit = await call('PUT', `/categories/${nueva.body.id}`, { name: 'Mascotas y vet', monthly_limit: 120 }, t);
  assert.equal(edit.body.monthly_limit, 120);
  assert.equal((await call('PUT', `/categories/${nueva.body.id}`, { monthly_limit: null }, t)).body.monthly_limit, null);
  const sin = (await cats(t)).find((c) => c.is_default && c.group === 'needs');
  assert.equal((await call('PUT', `/categories/${sin.id}`, { archived: true }, t)).status, 400);
  assert.equal((await call('PUT', `/categories/${nueva.body.id}`, { archived: true }, t)).body.archived, true);
  assert.equal((await spend(t, { category_id: nueva.body.id })).status, 400); // archivada: no admite movimientos
  assert.equal((await call('PUT', '/categories/99999', { name: 'Z' }, t)).status, 404);
  assert.equal((await call('PUT', `/categories/${nueva.body.id}`, { name: 'Robo' }, users.cat1b)).status, 404);
});

test('C5.6 y C5.7: ingreso planificado editable y «sin asignar»', async () => {
  const t = await register('plan');
  assert.equal((await month(t)).unassigned, null); // sin ingreso planificado: invitación a fijarlo
  assert.equal((await call('PUT', '/me/preferences', { planned_income: -5 }, t)).status, 400);
  const put = await call('PUT', '/me/preferences', { planned_income: 5000, planned_income_currency: 'PEN' }, t);
  assert.equal(put.status, 200);
  assert.equal(put.body.planned_income, 5000);
  assert.equal((await call('GET', '/me/preferences', null, t)).body.planned_income, 5000);
  await call('PUT', `/categories/${await catId(t, 'Comida')}`, { monthly_limit: 1000, currency: 'PEN' }, t);
  await call('PUT', `/categories/${await catId(t, 'Ocio')}`, { monthly_limit: 500, currency: 'PEN' }, t);
  let data = await month(t);
  assert.deepEqual(data.unassigned, { value: 3500, over: false });
  await call('PUT', `/categories/${await catId(t, 'Alquiler')}`, { monthly_limit: 4000, currency: 'PEN' }, t);
  data = await month(t);
  assert.deepEqual(data.unassigned, { value: -500, over: true }); // sobreasignado
  assert.equal(data.planned_income.value, 5000);
  // se edita de nuevo y se puede quitar
  await call('PUT', '/me/preferences', { planned_income: 6000 }, t);
  assert.equal((await month(t)).unassigned.value, 500);
  await call('PUT', '/me/preferences', { planned_income: null }, t);
  assert.equal((await month(t)).unassigned, null);
  assert.equal((await call('GET', '/me/preferences', null, t)).body.planned_income, undefined);
  assert.equal((await call('GET', '/budget/categories?month=2026-13', null, t)).status, 400);
});

test('C5.3 y C5.10: superar el límite crea una sola alerta por categoría y mes, estructurada y por la sala del usuario', async () => {
  const t = await register('lim');
  const other = await register('lim2');
  const comida = await catId(t, 'Comida');
  await call('PUT', `/categories/${comida}`, { monthly_limit: 100, currency: 'PEN' }, t);
  const mine = await connect(t);
  const theirs = await connect(other);
  const got = []; const stranger = [];
  mine.on('budget_alert', (a) => got.push(a));
  theirs.on('budget_alert', (a) => stranger.push(a));
  assert.equal((await spend(t, { amount: 60, category_id: comida })).status, 201);
  assert.equal((await alerts(t)).filter((a) => a.type === 'limit_exceeded').length, 0);
  assert.equal((await spend(t, { amount: 90, category_id: comida })).status, 201); // 150 > 100
  assert.equal((await spend(t, { amount: 10, category_id: comida })).status, 201); // sigue superado: no repite
  await sleep(300);
  const list = (await alerts(t)).filter((a) => a.type === 'limit_exceeded');
  assert.equal(list.length, 1);
  assert.equal(list[0].scope, `category:${comida}`);
  assert.equal(list[0].period, MONTH);
  assert.equal(list[0].read_at, null);
  assert.deepEqual(list[0].params, { category_id: comida, name: 'Comida', group: 'needs', spent: 150, limit: 100, currency: 'PEN' });
  // C5.10: llegan por la sala del usuario con datos estructurados (sin texto), y las de otro usuario no
  const limitMsgs = got.filter((a) => a.data?.kind === 'alert' && a.data.type === 'limit_exceeded');
  assert.equal(limitMsgs.length, 1);
  assert.equal(limitMsgs[0].data.params.name, 'Comida');
  assert.equal(limitMsgs[0].data.scope, `category:${comida}`);
  assert.ok(got.some((a) => a.data?.kind === 'transaction')); // las alertas de movimiento siguen llegando
  assert.equal(stranger.length, 0);
  // marca de leída
  assert.equal((await alerts(t, '?unread=1')).filter((a) => a.type === 'limit_exceeded').length, 1); // (el saldo negativo del usuario también avisa de saldo bajo, S6)
  const read = await call('POST', `/alerts/${list[0].id}/read`, null, t);
  assert.ok(read.body.read_at);
  assert.equal((await alerts(t, '?unread=1')).filter((a) => a.type === 'limit_exceeded').length, 0);
  assert.equal((await call('POST', `/alerts/${list[0].id}/read`, null, other)).status, 404);
  assert.equal((await call('POST', '/alerts/read-all', null, t)).status, 200);
  assert.equal((await call('GET', '/alerts')).status, 401);
  // el cálculo de la barra coincide con el de la alerta
  const c = group(await month(t), 'needs').categories.find((x) => x.id === comida);
  assert.equal(c.exceeded, true);
  assert.equal(c.pct, 160);
  // al reconectar se reevalúa sin duplicar
  mine.close();
  const again = await connect(t);
  await sleep(200);
  again.close();
  assert.equal((await alerts(t)).filter((a) => a.type === 'limit_exceeded').length, 1);
  // un límite superado en otro mes (fecha pasada) crea su propia alerta de ese mes
  const prev = shift(`${MONTH}-01`, -5);
  await spend(t, { amount: 300, category_id: comida, date: prev });
  const months = (await alerts(t)).filter((a) => a.type === 'limit_exceeded').map((a) => a.period).sort();
  assert.deepEqual(months, [prev.slice(0, 7), MONTH].sort());
});

test('C5.4: con límite solo en Comida, pagar el alquiler no dispara la alerta del grupo needs', async () => {
  const t = await register('grp');
  await call('PUT', `/categories/${await catId(t, 'Comida')}`, { monthly_limit: 500, currency: 'PEN' }, t);
  await call('PUT', '/me/preferences', { planned_income: 2000 }, t); // referencia needs = 1000
  await spend(t, { amount: 50, category_id: await catId(t, 'Comida') });
  await spend(t, { amount: 1800, category_id: await catId(t, 'Alquiler') }); // supera la referencia total, pero no tiene límite
  const needs = group(await month(t), 'needs');
  assert.equal(needs.limit, 500);
  assert.equal(needs.limited_spent, 50);
  assert.equal(needs.exceeded, false);
  assert.equal(needs.spent, 1850); // el consumo total se muestra frente a la referencia, sin alerta
  assert.equal(needs.reference.value, 1000);
  assert.equal((await alerts(t)).filter((a) => a.type === 'limit_exceeded').length, 0);
  // sin ningún límite en el grupo wants, la alerta usa la referencia (30 % de 2000 = 600) y el consumo total
  await spend(t, { amount: 700, category: 'wants' });
  const wants = (await alerts(t)).filter((a) => a.type === 'limit_exceeded');
  assert.deepEqual(wants.map((a) => [a.scope, a.params.limit, a.params.spent]), [['group:wants', 600, 700]]);
});

test('C5.5: ahorrar por encima del objetivo no avisa; ir por debajo sí', async () => {
  const above = await register('ahorra');
  await spend(above, { amount: 300, category: 'savings' });
  await call('PUT', '/me/preferences', { planned_income: 1000 }, above); // objetivo = 20 % = 200
  await spend(above, { amount: 10, category: 'needs' });
  await call('GET', `/dashboard?from=${MONTH}-01&to=${T}`, null, above);
  assert.equal(group(await month(above), 'savings').below, false);
  assert.equal((await alerts(above)).filter((a) => a.type === 'savings_low').length, 0);
  const below = await register('ahorra2');
  await call('PUT', '/me/preferences', { planned_income: 1000 }, below);
  await spend(below, { amount: 50, category: 'savings' });
  const low = (await alerts(below)).filter((a) => a.type === 'savings_low');
  assert.equal(low.length, 1); // mes en curso, una sola vez
  assert.equal(low[0].period, MONTH);
  assert.deepEqual(low[0].params, { group: 'savings', spent: 50, objective: 200, currency: 'PEN', closed: false });
  await spend(below, { amount: 5, category: 'savings' });
  assert.equal((await alerts(below)).filter((a) => a.type === 'savings_low').length, 1);
  // con límite en una categoría de ahorro, el límite es el objetivo mínimo y superarlo no avisa
  const goal = await catId(below, 'Ahorro');
  await call('PUT', `/categories/${goal}`, { monthly_limit: 40, currency: 'PEN' }, below);
  await spend(below, { amount: 100, category_id: goal });
  const s = group(await month(below), 'savings');
  assert.equal(s.objective, 40);
  assert.equal(s.exceeded, false);
  assert.equal(s.below, false);
});

test('C5.8: el consumo de savings incluye las transferencias netas a cuentas de ahorro', async () => {
  const t = await register('trf');
  const acc = async (name, kind) => (await call('POST', '/accounts', { name, kind, currency: 'PEN', opening_balance: 1000, opening_date: shift(T, -20) }, t)).body;
  const bank = await acc('Banco', 'bank');
  const cash = await acc('Efectivo', 'cash');
  const s1 = await acc('Ahorro 1', 'savings');
  const s2 = await acc('Ahorro 2', 'savings');
  const tr = (from, to, amount) => call('POST', '/transfers', { from_account_id: from.id, to_account_id: to.id, from_amount: amount, date: T }, t);
  assert.equal((await tr(bank, s1, 300)).status, 201);
  assert.equal((await tr(cash, s2, 100)).status, 201);
  assert.equal((await tr(s1, s2, 50)).status, 201); // entre cuentas de ahorro: no cuenta
  assert.equal((await tr(bank, cash, 70)).status, 201); // ninguna es de ahorro
  let sv = group(await month(t), 'savings');
  assert.equal(sv.transfers_to_savings, 400);
  assert.equal(sv.spent, 400);
  await spend(t, { amount: 25, category: 'savings' });
  sv = group(await month(t), 'savings');
  assert.equal(sv.spent, 425);
  assert.equal(sv.transfers_to_savings, 400);
  // retirar de ahorro a una cuenta operativa resta (neto)
  assert.equal((await tr(s1, bank, 150)).status, 201);
  assert.equal(group(await month(t), 'savings').transfers_to_savings, 250);
});

test('C5.9: al cambiar la divisa principal se ofrece reexpresar los límites', async () => {
  const t = await register('divisas');
  const comida = await catId(t, 'Comida');
  await call('PUT', `/categories/${comida}`, { monthly_limit: 100, currency: 'USD' }, t);
  await call('PUT', '/me/preferences', { planned_income: 500, planned_income_currency: 'USD' }, t);
  let data = await month(t);
  assert.equal(data.reexpress.suggested, true); // la principal es PEN y los límites están en USD
  const c = group(data, 'needs').categories.find((x) => x.id === comida);
  assert.equal(c.limit_value, 400); // 100 USD × 4 a la tasa de hoy
  assert.equal(data.unassigned.value, 2000 - 400);
  assert.equal((await call('POST', '/categories/reexpress', { to_currency: 'XXX' }, t)).status, 400);
  const re = await call('POST', '/categories/reexpress', { to_currency: 'PEN' }, t);
  assert.equal(re.status, 200);
  const after = (await cats(t)).find((x) => x.id === comida);
  assert.equal(after.monthly_limit, 400);
  assert.equal(after.currency, 'PEN');
  assert.deepEqual((await call('GET', '/me/preferences', null, t)).body.planned_income, 2000);
  data = await month(t);
  assert.equal(data.reexpress.suggested, false);
  assert.equal(data.unassigned.value, 1600);
  // al pasar a USD vuelve a ofrecerse
  await call('PUT', '/me/preferences', { base_currency: 'USD' }, t);
  assert.equal((await call('GET', '/budget/categories', null, t)).body.reexpress.suggested, true);
  await call('PUT', '/me/preferences', { base_currency: 'PEN' }, t);
});

test('C5.11: alertas de cuenta sin conciliar (>30 días) y de tasa estimada sin corregir', async () => {
  const t = await register('conc');
  const old = (await call('POST', '/accounts', { name: 'Vieja', kind: 'bank', currency: 'PEN', opening_balance: 10, opening_date: shift(T, -45) }, t)).body;
  const fresh = (await call('POST', '/accounts', { name: 'Nueva', kind: 'bank', currency: 'PEN', opening_balance: 10, opening_date: shift(T, -10) }, t)).body;
  await call('GET', `/dashboard?from=${MONTH}-01&to=${T}`, null, t); // al cargar el Resumen
  let list = (await alerts(t)).filter((a) => a.type === 'unreconciled');
  assert.equal(list.length, 1);
  assert.equal(list[0].scope, `account:${old.id}`);
  assert.equal(list[0].period, shift(shift(T, -45), 30)); // día en que se cumplen 30 días
  assert.deepEqual([list[0].params.name, list[0].params.days, list[0].params.since], ['Vieja', 45, shift(T, -45)]);
  assert.ok(!list.some((a) => a.scope === `account:${fresh.id}`));
  await call('GET', `/dashboard?from=${MONTH}-01&to=${T}`, null, t);
  assert.equal((await alerts(t)).filter((a) => a.type === 'unreconciled').length, 1); // una sola
  // conciliar cierra el ciclo: ya no hay otra alerta nueva
  assert.equal((await call('POST', `/accounts/${old.id}/reconcile`, { balance: 10 }, t)).status, 200);
  await call('GET', `/dashboard?from=${MONTH}-01&to=${T}`, null, t);
  assert.equal((await alerts(t)).filter((a) => a.type === 'unreconciled').length, 1);

  // tasa estimada: hay tasa del día d1 (se guarda) pero no la de d2 (API sin esa fecha)
  const d1 = shift(T, -8);
  const d2 = shift(T, -7);
  assert.equal((await spend(t, { amount: 10, currency: 'USD', date: d1 })).status, 201);
  writeFileSync(CONTROL, JSON.stringify({ defaultPen: 4, unavailable: [d2] }));
  assert.equal((await spend(t, { amount: 10, currency: 'USD', date: d2 })).status, 201);
  const est = (await alerts(t)).filter((a) => a.type === 'estimated_rate');
  assert.deepEqual(est.map((a) => [a.scope, a.period, a.read_at === null]), [['rate', d2, true]]);
  // llega la tasa real: la fila se corrige y la alerta deja de estar pendiente
  writeFileSync(CONTROL, JSON.stringify({ defaultPen: 4 }));
  await spend(t, { amount: 1 }); // dispara el reintento
  await sleep(500);
  await call('GET', `/dashboard?from=${MONTH}-01&to=${T}`, null, t);
  assert.equal((await alerts(t, '?unread=1')).filter((a) => a.type === 'estimated_rate').length, 0);
});

test('C5.12: las barras traen límite, media de 3 meses y referencia 50/30/20', async () => {
  const t = await register('barras');
  await call('PUT', '/me/preferences', { planned_income: 2000 }, t);
  const comida = await catId(t, 'Comida');
  await call('PUT', `/categories/${comida}`, { monthly_limit: 100, currency: 'PEN' }, t);
  for (const n of [1, 2, 3]) assert.equal((await spend(t, { amount: 300, category_id: comida, date: `${monthsBack(n)}-10` })).status, 201);
  await spend(t, { amount: 40, category_id: comida });
  const data = await month(t);
  const needs = group(data, 'needs');
  const c = needs.categories.find((x) => x.id === comida);
  assert.equal(c.limit_value, 100);
  assert.equal(c.spent, 40);
  assert.equal(c.pct, 40);
  assert.deepEqual(c.avg3, { value: 300 });
  assert.deepEqual(needs.reference, { value: 1000, pct: 50, basis: 'planned' });
  assert.equal(needs.avg3.value, 300);
  assert.equal(group(data, 'wants').reference.value, 600);
  assert.equal(group(data, 'savings').reference.value, 400);
  const ocio = group(data, 'wants').categories.find((x) => x.name === 'Ocio');
  assert.deepEqual([ocio.spent, ocio.avg3, ocio.limit], [0, { value: 0 }, null]);
  // primer mes de datos: sin media
  const nuevo = await register('barras2');
  await spend(nuevo, { amount: 5 });
  const d2 = await month(nuevo);
  assert.deepEqual(group(d2, 'needs').avg3, { value: null, reason: 'no_history' });
  assert.equal(group(d2, 'needs').reference.basis, 'income');
  // GET /api/budget admite el filtro por categoría sin cambiar el contrato
  const filtered = (await call('GET', `/budget?currency=PEN&category_id=${comida}`, null, t)).body;
  assert.ok(filtered.transactions.length > 0 && filtered.transactions.every((x) => x.description === 'Gasto'));
  assert.equal((await call('GET', '/budget?category_id=zz', null, t)).status, 400);
});
