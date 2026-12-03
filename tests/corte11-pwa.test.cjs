// Corte 11 (PWA, C11.2): manifest instalable, iconos, favicon, service worker del armazón y aviso sin conexión.
// Se compila el cliente con `vite build` en una carpeta temporal y se comprueban los archivos resultantes.
// Esta suite no levanta servidor (no necesita BD ni puerto).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync, readFileSync, existsSync, statSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const client = path.join(__dirname, '../tcs_budget_app/client');
const out = mkdtempSync(path.join(os.tmpdir(), 'tcs-pwa-'));
const read = (f) => readFileSync(path.join(out, f), 'utf8');
const pngSize = (file) => {
  const b = readFileSync(path.join(out, file));
  assert.equal(b.subarray(1, 4).toString(), 'PNG', `${file} es un PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

before(() => {
  execFileSync(process.execPath, [path.join(client, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', out, '--emptyOutDir'], { cwd: client, stdio: 'ignore' });
});
after(() => rmSync(out, { recursive: true, force: true }));

test('C11.2 el manifest es instalable: nombre, inicio, modo standalone e iconos 192/512/maskable que existen', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.ok(m.name && m.short_name);
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, '/');
  assert.ok(m.background_color && m.theme_color);
  const png = m.icons.filter((i) => i.type === 'image/png');
  assert.ok(png.some((i) => i.sizes === '192x192'));
  assert.ok(png.some((i) => i.sizes === '512x512' && i.purpose === 'any'));
  assert.ok(png.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
  for (const i of m.icons) assert.ok(existsSync(path.join(out, i.src)), `${i.src} existe`);
  assert.deepEqual(pngSize('icons/icon-192.png'), [192, 192]);
  assert.deepEqual(pngSize('icons/icon-512.png'), [512, 512]);
});

test('C11.2 el HTML enlaza manifest y favicon (sin 404 de /favicon.ico) y registra el service worker', () => {
  const html = read('index.html');
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /<link rel="icon"[^>]*href="\/favicon\.svg"/);
  assert.ok(existsSync(path.join(out, 'favicon.ico')) && statSync(path.join(out, 'favicon.ico')).size > 0);
  const js = readFileSync(path.join(out, html.match(/src="\/(assets\/[^"]+\.js)"/)[1]), 'utf8');
  assert.match(js, /serviceWorker/);
  assert.match(js, /\/sw\.js/);
});

test('C11.2 el service worker precarga el armazón con los archivos del build y sirve el armazón sin conexión', async () => {
  const src = read('sw.js');
  const handlers = {};
  const cached = new Map();
  const cacheApi = {
    open: async () => ({ addAll: async (list) => list.forEach((u) => cached.set(u, 'copia')), put: async () => {} }),
    keys: async () => [], delete: async () => true,
    match: async (req) => { const u = typeof req === 'string' ? req : new URL(req.url).pathname; return cached.has(u) ? { fromCache: u } : undefined; }
  };
  const sandbox = {
    self: { addEventListener: (type, fn) => { handlers[type] = fn; }, location: { origin: 'http://app.test' }, skipWaiting: async () => {}, clients: { claim: async () => {} } },
    caches: cacheApi, URL, fetch: async () => { throw new Error('sin red'); }, Promise
  };
  vm.runInNewContext(src, sandbox);
  assert.ok(handlers.install && handlers.activate && handlers.fetch);

  // install: precarga todos los archivos del build (js y css con hash) además del armazón estático
  let waiting;
  handlers.install({ waitUntil: (p) => { waiting = p; } });
  await waiting;
  const html = read('index.html');
  for (const asset of [html.match(/src="(\/assets\/[^"]+\.js)"/)[1], html.match(/href="(\/assets\/[^"]+\.css)"/)[1], '/', '/manifest.webmanifest']) {
    assert.ok(cached.has(asset), `${asset} precargado`);
  }

  // fetch sin red: una navegación de la SPA (/cuentas) recibe el armazón guardado; la API de otro origen no se intercepta
  let answer;
  handlers.fetch({ request: { method: 'GET', mode: 'navigate', url: 'http://app.test/cuentas' }, respondWith: (p) => { answer = p; } });
  assert.deepEqual(await answer, { fromCache: '/' });
  let intercepted = false;
  handlers.fetch({ request: { method: 'GET', mode: 'cors', url: 'http://localhost:4000/api/dashboard' }, respondWith: () => { intercepted = true; } });
  handlers.fetch({ request: { method: 'POST', mode: 'cors', url: 'http://app.test/x' }, respondWith: () => { intercepted = true; } });
  assert.equal(intercepted, false);
});

test('C11.2 el aviso «sin conexión» existe en ambos idiomas y está conectado al armazón', () => {
  const es = require('../tcs_budget_app/client/src/locales/es.json');
  const en = require('../tcs_budget_app/client/src/locales/en.json');
  assert.ok(es.app.offline && en.app.offline);
  const app = readFileSync(path.join(client, 'src/App.jsx'), 'utf8');
  assert.ok((app.match(/<OfflineBanner/g) || []).length >= 3, 'login, carga y panel muestran el aviso');
  assert.match(readFileSync(path.join(client, 'src/hooks/useOnline.js'), 'utf8'), /addEventListener\('offline'/);
});

test('C11.1 las claves de «Configura tu panel» y de los estados vacíos existen en es y en', () => {
  const es = require('../tcs_budget_app/client/src/locales/es.json');
  const en = require('../tcs_budget_app/client/src/locales/en.json');
  const keys = (obj, prefix = '') => Object.entries(obj).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
  const esKeys = keys(es);
  const enKeys = new Set(keys(en));
  assert.deepEqual(esKeys.filter((k) => !enKeys.has(k)), []);
  for (const step of ['accounts', 'income', 'limits', 'recurring', 'goals']) {
    assert.ok(es.setup[step] && es.setup[`${step}Hint`] && en.setup[step] && en.setup[`${step}Hint`], step);
  }
  for (const k of ['patrimonyEmpty', 'cascadeEmpty', 'mapEmpty', 'miniCalEmpty', 'budgetNoIncome', 'noAccounts']) assert.ok(es.summary[k] && en.summary[k], k);
});
