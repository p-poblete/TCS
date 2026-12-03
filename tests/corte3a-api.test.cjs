// Corte 3a (HTTP): C3a.1–C3a.6 con la API de tasas simulada (caída y recuperación) y BD temporal.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('../tcs_budget_app/server/node_modules/better-sqlite3');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c3a-'));
const PORT = require('./helpers/port.cjs').pickPort(2);
const BASE = `http://127.0.0.1:${PORT}/api`;
const CONTROL = path.join(temp, 'fx.json');
const DB = path.join(temp, 'api.db');
let server;
after(() => { server?.kill(); rmSync(temp, { recursive: true, force: true }); });

const control = (c) => writeFileSync(CONTROL, JSON.stringify(c));
const requested = () => (existsSync(`${CONTROL}.log`) ? readFileSync(`${CONTROL}.log`, 'utf8').split('\n').filter(Boolean) : []);
const call = (method, route, body, token) => fetch(BASE + route, {
  method,
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: body && JSON.stringify(body)
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const todayLima = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const shift = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const T = todayLima();
const [A, B, C, D, E, F, G] = [-20, -15, -10, -40, -5, -3, -8].map((n) => shift(T, n));
const dbRow = (description) => { const d = new Database(DB, { readonly: true }); try { return d.prepare('SELECT amount, fx_rate, rate_estimated FROM transactions WHERE description = ?').get(description); } finally { d.close(); } };
const tx = (description, amount, currency, date, type = 'expense') => ({ description, amount, currency, type, category: 'needs', date });
const users = {};
const signup = async (name) => {
  await call('POST', '/auth/register', { username: name, password: 'clave-segura-1' });
  users[name] = (await call('POST', '/auth/login', { username: name, password: 'clave-segura-1' })).body.token;
  return users[name];
};

test('arranque', async () => {
  control({ pen: { [A]: 3.6, [B]: 3.4, [E]: 3.2, [F]: 3.8, [G]: 3.7 } });
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers/fx-sim.cjs'), path.join(__dirname, '../tcs_budget_app/server/src/app.js')], {
    env: { ...process.env, TCS_PORT: String(PORT), TCS_DB_PATH: DB, JWT_SECRET: 'secreto-c3a', TCS_FX_CONTROL: CONTROL, TCS_FX_RETRY_MS: '0' },
    stdio: 'ignore'
  });
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    try { up = (await fetch(`${BASE}/health`)).ok; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(up);
  await signup('cora');
});

test('C3a.1 una escritura usa la tasa del día del movimiento', async () => {
  const t = users.cora;
  const a = await call('POST', '/transactions', tx('USD en A', 100, 'USD', A), t);
  const b = await call('POST', '/transactions', tx('USD en B', 100, 'USD', B), t);
  assert.equal(a.status, 201);
  assert.equal(a.body.data.amount, 360);
  assert.equal(b.body.data.amount, 340);
  assert.deepEqual(dbRow('USD en A'), { amount: 360, fx_rate: 1, rate_estimated: 0 });
  assert.ok(requested().includes(A) && requested().includes(B));
});

test('C3a.2 con la API caída: tasa anterior más cercana (estimada), 503 sin tasas, PEN sin tasa', async () => {
  const t = users.cora;
  control({ down: true });
  const est = await call('POST', '/transactions', tx('USD estimado', 10, 'USD', C), t);
  assert.equal(est.status, 201);
  assert.equal(est.body.data.amount, 34); // tasa de B (3,4), la anterior más cercana a C
  assert.deepEqual(dbRow('USD estimado'), { amount: 34, fx_rate: 1, rate_estimated: 1 });
  const none = await call('POST', '/transactions', tx('USD sin tasa', 10, 'USD', D), t); // D es anterior a toda tasa guardada
  assert.equal(none.status, 503);
  assert.equal(none.body.error, 'No hay tipo de cambio disponible');
  assert.equal(dbRow('USD sin tasa'), undefined);
  const pen = await call('POST', '/transactions', tx('PEN en PEN', 50, 'PEN', D), t);
  assert.equal(pen.status, 201);
  assert.deepEqual(dbRow('PEN en PEN'), { amount: 50, fx_rate: 1, rate_estimated: 0 });
  // el cambio también se rechaza al editar
  const edit = await call('PUT', `/transactions/${est.body.data.id}`, tx('USD estimado', 10, 'USD', D), t);
  assert.equal(edit.status, 503);
});

test('C3a.3 una lectura con la API caída responde estimated:true y no falla', async () => {
  const t = users.cora;
  control({ down: true });
  const budget = await call('GET', '/budget?currency=USD', null, t);
  assert.equal(budget.status, 200);
  assert.equal(budget.body.currency, 'USD');
  assert.equal(budget.body.estimated, true); // la fila de C usa una tasa de otro día
  const dash = await call('GET', '/dashboard?currency=USD', null, t);
  assert.equal(dash.status, 200);
  assert.equal(dash.body.estimated, true);
  // con tasas exactas en todas las fechas de la consulta no hay aviso
  const exact = await call('GET', `/budget?currency=USD&from=${A}&to=${B}`, null, t);
  assert.equal(exact.status, 200);
});

test('C3a.4 la divisa principal recalcula con la tasa de cada fecha y persiste tras cerrar sesión', async () => {
  control({ pen: { [A]: 3.6, [B]: 3.4, [E]: 3.2, [F]: 3.8, [G]: 3.7 } });
  const t = await signup('dora');
  await call('POST', '/transactions', tx('Sueldo', 1000, 'PEN', E, 'income'), t);
  await call('POST', '/transactions', tx('Cena', 380, 'PEN', F), t);
  assert.deepEqual((await call('GET', '/me/preferences', null, t)).body, { base_currency: 'PEN', timezone: 'America/Lima' });
  assert.equal(requested().includes(F), false); // los movimientos en PEN no piden tasa
  assert.equal((await call('PUT', '/me/preferences', { base_currency: 'XXX' }, t)).status, 400);
  assert.equal((await call('PUT', '/me/preferences', { timezone: 'No/Existe' }, t)).status, 400);
  const put = await call('PUT', '/me/preferences', { base_currency: 'USD' }, t);
  assert.equal(put.status, 200);
  assert.equal(put.body.base_currency, 'USD');
  assert.ok(requested().includes(E) && requested().includes(F)); // relleno en lote de las fechas que faltaban
  const dash = await call('GET', `/dashboard?from=${E}&to=${F}`, null, t); // sin currency: manda la principal
  assert.equal(dash.body.currency, 'USD');
  assert.equal(dash.body.flow.income, 312.5);   // 1000 / 3,2
  assert.equal(dash.body.flow.expense, 100);    // 380 / 3,8
  assert.equal(dash.body.estimated, false);
  // currency explícito manda sobre la principal
  assert.equal((await call('GET', `/dashboard?from=${E}&to=${F}&currency=PEN`, null, t)).body.flow.income, 1000);
  // persiste tras cerrar sesión
  const again = (await call('POST', '/auth/login', { username: 'dora', password: 'clave-segura-1' })).body.token;
  assert.equal((await call('GET', '/me/preferences', null, again)).body.base_currency, 'USD');
  assert.equal((await call('GET', `/budget?from=${E}&to=${F}`, null, again)).body.currency, 'USD');
  assert.equal((await call('GET', '/me/preferences')).status, 401);
});

test('C3a.5 los totales en PEN de GET /api/budget no cambian aunque la principal sea otra', async () => {
  const t = (await call('POST', '/auth/login', { username: 'dora', password: 'clave-segura-1' })).body.token;
  const res = await call('GET', `/budget?currency=PEN&from=${E}&to=${F}`, null, t);
  assert.equal(res.body.currency, 'PEN');
  assert.equal(res.body.totalIncome, 1000);
  assert.equal(res.body.totalExpenses, 380);
  assert.equal(res.body.balance, 620);
  assert.equal('estimated' in res.body, false);
  assert.deepEqual(Object.keys(res.body).sort(), ['alerts', 'balance', 'currency', 'spent', 'targets', 'totalExpenses', 'totalIncome', 'transactions', 'usagePercentages']);
});

test('C3a.6 la API cae el día 10 y vuelve el 12: al iniciar sesión se corrigen las filas estimadas', async () => {
  const t = await signup('eli');
  control({ unavailable: [G], pen: { [G]: 3.7 } }); // la tasa de G aún no está publicada
  const est = await call('POST', '/transactions', tx('USD pendiente', 10, 'USD', G), t);
  assert.equal(est.status, 201);
  assert.deepEqual(dbRow('USD pendiente'), { amount: 34, fx_rate: 1, rate_estimated: 1 });
  // sigue sin publicarse: iniciar sesión no la corrige
  await call('POST', '/auth/login', { username: 'eli', password: 'clave-segura-1' });
  assert.equal(dbRow('USD pendiente').rate_estimated, 1);
  control({ pen: { [G]: 3.7 } }); // vuelve la API
  const before = requested().filter((d) => d === G).length;
  await call('POST', '/auth/login', { username: 'eli', password: 'clave-segura-1' });
  assert.ok(requested().filter((d) => d === G).length > before); // se piden las tasas de esa fecha
  assert.deepEqual(dbRow('USD pendiente'), { amount: 37, fx_rate: 1, rate_estimated: 0 });
  const budget = await call('GET', `/budget?currency=PEN&from=${G}&to=${G}`, null, t);
  assert.equal(budget.body.totalExpenses, 37);
});
