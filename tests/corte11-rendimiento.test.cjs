// Corte 11 (rendimiento): GET /api/dashboard responde en menos de 300 ms con 10 000 movimientos (C11.3).
// Datos sintéticos insertados directamente en una BD temporal; «hoy» fijo: 2027-02-10, puerto 6200.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { suite, shift } = require('./helpers/c9.cjs');
const Database = require('../tcs_budget_app/server/node_modules/better-sqlite3');

const s = suite('c11p', '2027-02-10', 6200);
after(() => s.stop());
const LIMIT_MS = 300;
const N = 10000;

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Cada GET /dashboard lanza la evaluación de alertas en segundo plano (no retrasa la respuesta); se espera a que
// termine para que la petición siguiente no compita con ella por el mismo hilo.
const timed = async (route, token) => {
  await sleep(400);
  const t0 = performance.now();
  const r = await s.call('GET', route, null, token);
  return { ms: performance.now() - t0, status: r.status, body: r.body };
};

test('arranque y datos sintéticos', async () => {
  assert.ok(await s.start());
  const token = await s.login('usuario-rendimiento');
  const mk = async (body) => (await s.call('POST', '/accounts', { opening_balance: 5000, opening_date: '2026-01-01', ...body }, token)).body;
  const bank = await mk({ name: 'Banco', kind: 'bank', currency: 'PEN' });
  const usd = await mk({ name: 'Dólares', kind: 'bank', currency: 'USD' });
  const card = await mk({ name: 'Visa', kind: 'credit', currency: 'PEN', opening_balance: 0 });
  const rec = await s.call('POST', '/recurring', { type: 'expense', currency: 'PEN', day_of_month: 5, amount: 100, description: 'Alquiler', account_id: bank.id }, token);
  assert.equal(rec.status, 201);

  const db = new Database(s.dbPath);
  const userId = db.prepare('SELECT id FROM users WHERE username = ?').get('usuario-rendimiento').id;
  const cats = db.prepare('SELECT id, grp AS g FROM categories WHERE user_id = ? AND is_default = 0').all(userId);
  const insert = db.prepare(`INSERT INTO transactions (description, amount, original_amount, currency, type, category, date, user_id, fx_rate, rate_estimated, account_id, account_amount, kind, category_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'normal', ?)`);
  const fx = db.prepare("INSERT OR REPLACE INTO fx_rates (date, base, quote, rate) VALUES (?, 'USD', ?, ?)");
  const groups = ['needs', 'wants', 'savings'];
  db.transaction(() => {
    // tasas de cada día del rango (así la prueba mide el cálculo y no la descarga simulada de tasas)
    for (let d = '2026-01-01'; d <= '2027-02-10'; d = shift(d, 1)) {
      for (const [q, r] of [['PEN', 3.7], ['EUR', 0.9], ['GBP', 0.8], ['JPY', 150], ['CAD', 1.35], ['BRL', 5], ['MXN', 17]]) fx.run(d, q, r);
      fx.run(d, 'USD', 1);
    }
    for (let i = 0; i < N; i++) {
      const day = shift('2026-02-01', i % 375); // 12 meses largos hasta 2027-02-10
      const income = i % 9 === 0;
      const acc = [bank, usd, card][i % 3];
      const amount = 5 + (i % 97);
      const group = groups[i % 3];
      const cat = income ? null : cats.find((c, k) => c.g === group && k >= 0)?.id ?? null;
      const cur = acc.currency;
      const pen = cur === 'USD' ? amount * 3.7 : amount;
      insert.run(`Mov ${i}`, pen, amount, cur, income ? 'income' : 'expense', group, `${day}T17:00:00.000Z`, userId, 1, acc.id, income ? amount : -amount, cat);
    }
  })();
  db.close();
  assert.equal(new Database(s.dbPath, { readonly: true }).prepare('SELECT COUNT(*) AS n FROM transactions WHERE user_id = ?').get(userId).n >= N, true);
});

for (const cur of ['PEN', 'USD']) {
  test(`C11.3 GET /api/dashboard con ${N} movimientos responde en menos de ${LIMIT_MS} ms (${cur})`, async () => {
    const token = (await s.call('POST', '/auth/login', { username: 'usuario-rendimiento', password: 'clave-segura-1' })).body.token;
    const route = `/dashboard?from=2027-02-01&to=2027-02-28&currency=${cur}&include=variation,health,projection`;
    // La primera petición calienta cachés y JIT del proceso (no es lo que mide el criterio): se informa, no se exige.
    const first = await timed(route, token);
    assert.equal(first.status, 200);
    assert.equal(first.body.currency, cur);
    assert.ok(first.body.variation && first.body.health && first.body.projectionSeries, `trae variación, salud y proyección (${Object.keys(first.body)})`);
    const runs = [];
    for (let i = 0; i < 5; i++) {
      const r = await timed(route, token);
      assert.equal(r.status, 200);
      runs.push(r.ms);
    }
    console.log(`  ${cur}: primera ${first.ms.toFixed(0)} ms · mediana ${median(runs).toFixed(0)} ms · máx ${Math.max(...runs).toFixed(0)} ms`);
    // La suite completa corre en paralelo con otras (CPU compartida): se exige la mediana, no el peor caso
    assert.ok(median(runs) < LIMIT_MS, `mediana ${median(runs).toFixed(0)} ms (límite ${LIMIT_MS})`);
  });
}
