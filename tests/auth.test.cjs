// Pruebas de integración de la autenticación JWT: levanta el servidor real
// con una base SQLite temporal y un puerto aislado.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jwt = require('../tcs_budget_app/server/node_modules/jsonwebtoken');
const Database = require('../tcs_budget_app/server/node_modules/better-sqlite3');
const { io: ioClient } = require('../tcs_budget_app/client/node_modules/socket.io-client');

const SECRET = 'secreto-de-prueba-' + Date.now();
const PORT = 6190; // fijo y libre (las demás suites usan 5xxx-6xxx), sin colisiones aleatorias
const BASE = `http://127.0.0.1:${PORT}/api`;
const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-auth-'));
let server;

const call = async (method, route, { body, token } = {}) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + route, { method, headers, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
};

before(async () => {
  // Base con el esquema anterior a la autenticación y un movimiento sin dueño
  const legacy = new Database(path.join(temp, 'auth.db'));
  legacy.exec(`CREATE TABLE transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, description TEXT NOT NULL,
    amount REAL NOT NULL, original_amount REAL NOT NULL, currency TEXT NOT NULL, type TEXT NOT NULL,
    category TEXT NOT NULL, date TEXT NOT NULL)`);
  legacy.prepare(`INSERT INTO transactions (description, amount, original_amount, currency, type, category, date)
    VALUES ('Sueldo previo', 1000, 1000, 'PEN', 'income', 'savings', '2026-11-01T00:00:00.000Z')`).run();
  legacy.close();
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers/mock-rates.cjs'), path.join(__dirname, '../tcs_budget_app/server/src/app.js')], {
    env: { ...process.env, TCS_PORT: String(PORT), TCS_DB_PATH: path.join(temp, 'auth.db'), JWT_SECRET: SECRET },
    stdio: 'ignore'
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch { /* aún arrancando */ }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('El servidor no arrancó');
});
after(() => { server?.kill(); rmSync(temp, { recursive: true, force: true }); });

const credentials = { username: 'piero', password: 'clave-segura-1' };
let token;

test('Registro crea el usuario y rechaza duplicados y datos inválidos', async () => {
  const ok = await call('POST', '/auth/register', { body: credentials });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.user.username, 'piero');
  assert.equal(ok.body.user.passwordHash, undefined);
  assert.equal((await call('POST', '/auth/register', { body: { ...credentials, username: 'PIERO' } })).status, 409);
  assert.equal((await call('POST', '/auth/register', { body: { username: 'ana', password: 'corta' } })).status, 400);
  assert.equal((await call('POST', '/auth/register', { body: {} })).status, 400);
});

test('Login devuelve un JWT HS256 firmado con sujeto y expiración', async () => {
  const res = await call('POST', '/auth/login', { body: credentials });
  assert.equal(res.status, 200);
  assert.equal(res.body.tokenType, 'Bearer');
  token = res.body.token;
  const payload = jwt.verify(token, SECRET, { algorithms: ['HS256'] });
  assert.equal(payload.username, 'piero');
  assert.equal(payload.sub, String(res.body.user.id));
  assert.ok(payload.exp > payload.iat);
});

test('Login con contraseña o usuario incorrectos responde 401 genérico', async () => {
  const wrong = await call('POST', '/auth/login', { body: { ...credentials, password: 'otra-clave-123' } });
  const missing = await call('POST', '/auth/login', { body: { username: 'nadie', password: 'clave-segura-1' } });
  assert.equal(wrong.status, 401);
  assert.equal(missing.status, 401);
  assert.equal(wrong.body.error, missing.body.error);
});

test('Las rutas protegidas exigen bearer token', async () => {
  const none = await call('GET', '/budget?currency=PEN');
  assert.equal(none.status, 401);
  assert.match(none.headers.get('www-authenticate'), /Bearer/);
  assert.equal((await call('POST', '/transactions', { body: { description: 'x', amount: 1, currency: 'PEN', type: 'income' } })).status, 401);
  assert.equal((await call('DELETE', '/transactions/1')).status, 401);
  assert.equal((await call('POST', '/transactions/import', { body: { transactions: [] } })).status, 401);

  const me = await call('GET', '/auth/me', { token });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.username, 'piero');
  const budget = await call('GET', '/budget?currency=PEN', { token });
  assert.equal(budget.status, 200);
  assert.ok(Array.isArray(budget.body.transactions));
});

test('Rechaza tokens alterados, con otro secreto o expirados', async () => {
  const [h, p, s] = token.split('.');
  const tampered = [h, Buffer.from(JSON.stringify({ ...jwt.decode(token), sub: '999' })).toString('base64url'), s].join('.');
  const foreign = jwt.sign({ username: 'piero' }, 'otro-secreto', { subject: '1', issuer: 'tcs-budget-app' });
  const expired = jwt.sign({ username: 'piero', exp: Math.floor(Date.now() / 1000) - 10 }, SECRET, { subject: '1', issuer: 'tcs-budget-app' });
  const none = [Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url'), p, ''].join('.');
  for (const bad of [tampered, foreign, none, 'basura']) {
    assert.equal((await call('GET', '/auth/me', { token: bad })).status, 401);
  }
  const exp = await call('GET', '/auth/me', { token: expired });
  assert.equal(exp.status, 401);
  assert.equal(exp.body.error, 'Token expirado');
});

const connect = (auth) => new Promise((resolve, reject) => {
  const socket = ioClient(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], auth, reconnection: false });
  socket.on('connect', () => resolve(socket));
  socket.on('connect_error', (err) => { socket.close(); reject(err); });
});

test('Cada usuario ve y modifica solo sus movimientos; el primero hereda los previos', async () => {
  const before = await call('GET', '/budget?currency=PEN', { token });
  assert.deepEqual(before.body.transactions.map(t => t.description), ['Sueldo previo']);

  const ana = { username: 'ana', password: 'clave-segura-2' };
  assert.equal((await call('POST', '/auth/register', { body: ana })).status, 201);
  const anaToken = (await call('POST', '/auth/login', { body: ana })).body.token;
  const anaBudget = await call('GET', '/budget?currency=PEN', { token: anaToken });
  assert.equal(anaBudget.body.transactions.length, 0);
  assert.equal(anaBudget.body.totalIncome, 0);

  const id = before.body.transactions[0].id;
  const edit = { description: 'Robo', amount: 1, currency: 'PEN', type: 'income' };
  assert.equal((await call('PUT', `/transactions/${id}`, { token: anaToken, body: edit })).status, 404);
  assert.equal((await call('DELETE', `/transactions/${id}`, { token: anaToken })).status, 404);
  const after = await call('GET', '/budget?currency=PEN', { token });
  assert.deepEqual(after.body.transactions.map(t => t.description), ['Sueldo previo']);
});

test('Las alertas por WebSocket llegan solo al usuario dueño; token inválido se rechaza', async () => {
  await assert.rejects(connect({ token: 'basura' }), /Token inválido/);
  const anaToken = (await call('POST', '/auth/login', { body: { username: 'ana', password: 'clave-segura-2' } })).body.token;
  const mine = await connect({ token });
  const other = await connect({ token: anaToken });
  const anonymous = await connect({});
  const received = { mine: [], other: [], anonymous: [] };
  mine.on('budget_alert', a => received.mine.push(a));
  other.on('budget_alert', a => received.other.push(a));
  anonymous.on('budget_alert', a => received.anonymous.push(a));
  try {
    const res = await call('POST', '/transactions', { token, body: { description: 'Café', amount: 5, currency: 'PEN', type: 'expense', category: 'wants' } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await new Promise(r => setTimeout(r, 300));
    assert.ok(received.mine.length >= 1);
    assert.equal(received.other.length, 0);
    assert.equal(received.anonymous.length, 0);
  } finally {
    [mine, other, anonymous].forEach(s => s.close());
  }
});
