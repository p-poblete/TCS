// Utilidades de las suites del corte 9: servidor con BD temporal, tasas simuladas y «hoy» fijo (TCS_NOW).
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const shift = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// `today` (YYYY-MM-DD): el día local de Lima que verá el servidor (se fija a las 12:00 locales = 17:00 UTC).
function suite(tag, today) { // el puerto se elige libre en 6200-6289
  const port = require('./port.cjs').pickPort(tag);
  const temp = mkdtempSync(path.join(os.tmpdir(), `tcs-${tag}-`));
  const base = `http://127.0.0.1:${port}/api`;
  const control = path.join(temp, 'fx.json');
  let server;
  const call = (method, route, body, token) => fetch(base + route, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body && JSON.stringify(body)
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  const start = async () => {
    writeFileSync(control, JSON.stringify({ defaultPen: 3.7 }));
    server = spawn(process.execPath, ['-r', path.join(__dirname, 'fx-sim.cjs'), '-r', path.join(__dirname, 'clock-sim.cjs'), path.join(__dirname, '../../tcs_budget_app/server/src/app.js')], {
      env: { ...process.env, TCS_PORT: String(port), TCS_DB_PATH: path.join(temp, 'api.db'), JWT_SECRET: `secreto-${tag}`, TCS_FX_CONTROL: control, TCS_FX_RETRY_MS: '0', TCS_NOW: `${today}T17:00:00Z` },
      stdio: 'ignore'
    });
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      try { up = (await fetch(`${base}/health`)).ok; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    return up;
  };
  const stop = () => { server?.kill(); rmSync(temp, { recursive: true, force: true }); };
  const login = async (name) => {
    await call('POST', '/auth/register', { username: name, password: 'clave-segura-1' });
    return (await call('POST', '/auth/login', { username: name, password: 'clave-segura-1' })).body.token;
  };
  return { call, start, stop, login, url: `http://127.0.0.1:${port}`, dbPath: path.join(temp, 'api.db') };
}

module.exports = { suite, shift };
