// Utilidades comunes de las suites del corte 8 (servidor con BD temporal y tasas simuladas).
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const todayLima = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const shift = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const addMonths = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

function suite(tag, fx) {
  const temp = mkdtempSync(path.join(os.tmpdir(), `tcs-${tag}-`));
  const port = 5900 + Math.floor(Math.random() * 90);
  const base = `http://127.0.0.1:${port}/api`;
  const control = path.join(temp, 'fx.json');
  let server;
  const call = (method, route, body, token) => fetch(base + route, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body && JSON.stringify(body)
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  const start = async () => {
    writeFileSync(control, JSON.stringify(fx));
    server = spawn(process.execPath, ['-r', path.join(__dirname, 'fx-sim.cjs'), path.join(__dirname, '../../tcs_budget_app/server/src/app.js')], {
      env: { ...process.env, TCS_PORT: String(port), TCS_DB_PATH: path.join(temp, 'api.db'), JWT_SECRET: `secreto-${tag}`, TCS_FX_CONTROL: control, TCS_FX_RETRY_MS: '0' },
      stdio: 'ignore'
    });
    let up = false;
    for (let i = 0; i < 50 && !up; i++) {
      try { up = (await fetch(`${base}/health`)).ok; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    return up;
  };
  const stop = () => { server?.kill(); rmSync(temp, { recursive: true, force: true }); };
  const login = async (name) => {
    await call('POST', '/auth/register', { username: name, password: 'clave-segura-1' });
    return (await call('POST', '/auth/login', { username: name, password: 'clave-segura-1' })).body.token;
  };
  return { call, start, stop, login };
}

module.exports = { suite, todayLima, shift, addMonths };
