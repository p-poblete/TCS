// Corte 12 (C12.1): velas semanales USD/PEN con los cierres diarios de fx_rates (GET /api/fx/candles).
// BD temporal, «hoy» fijo 2027-02-10 (miércoles). Solo se leen tasas guardadas: nada se inventa.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('../tcs_budget_app/server/node_modules/better-sqlite3');
const { suite } = require('./helpers/c9.cjs');

const s = suite('c12a', '2027-02-10');
after(() => s.stop());

const seed = (rows) => {
  const db = new Database(s.dbPath);
  const stmt = db.prepare("INSERT OR REPLACE INTO fx_rates (date, base, quote, rate) VALUES (?, 'USD', 'PEN', ?)");
  for (const [date, rate] of rows) stmt.run(date, rate);
  db.close();
};
const candles = (token, q = '') => s.call('GET', `/fx/candles${q}`, null, token);

test('arranque', async () => {
  assert.ok(await s.start());
});

test('C12.1 sin token responde 401; par y rango inválidos responden 400', async () => {
  assert.equal((await s.call('GET', '/fx/candles?pair=USD-PEN')).status, 401);
  const token = await s.login('fx-validacion');
  for (const q of ['?pair=PEN-USD', '?pair=USD-XXX', '?pair=USD', '?pair=USD-USD', '?pair=USD-PEN&from=2027-02-01', '?pair=USD-PEN&from=nope&to=2027-02-10',
    '?pair=USD-PEN&from=2027-02-10&to=2027-02-01', '?pair=USD-PEN&from=2015-01-01&to=2027-02-10']) {
    assert.equal((await candles(token, q)).status, 400, q);
  }
});

test('C12.1 sin tasas guardadas: respuesta vacía, sin inventar nada', async () => {
  const token = await s.login('fx-vacio');
  const res = await candles(token, '?pair=USD-PEN&from=2027-01-01&to=2027-02-10');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.candles, []);
  assert.equal(res.body.latest, null);
});

test('C12.1 agregación semanal: apertura = primer cierre, cierre = último, máx/mín de los cierres; semanas pobres o en curso son parciales', async () => {
  seed([
    ['2027-01-25', 3.60], ['2027-01-26', 3.70], ['2027-01-27', 3.55], ['2027-01-28', 3.65], ['2027-01-29', 3.62], // semana completa (5 cierres)
    ['2027-02-01', 3.64], ['2027-02-02', 3.66], // pocos cierres
    ['2027-02-08', 3.68], ['2027-02-09', 3.69] // semana en curso
  ]);
  const token = await s.login('fx-velas');
  const res = await candles(token, '?pair=USD-PEN&from=2027-01-25&to=2027-02-10');
  assert.equal(res.status, 200);
  assert.equal(res.body.pair, 'USD-PEN');
  const [w1, w2, w3] = res.body.candles;
  assert.equal(res.body.candles.length, 3);
  assert.deepEqual(w1, { week: '2027-01-25', from: '2027-01-25', to: '2027-01-29', open: 3.6, high: 3.7, low: 3.55, close: 3.62, days: 5, partial: false });
  assert.equal(w2.week, '2027-02-01');
  assert.equal(w2.open, 3.64);
  assert.equal(w2.close, 3.66);
  assert.equal(w2.days, 2);
  assert.equal(w2.partial, true);
  assert.equal(w3.week, '2027-02-08');
  assert.equal(w3.partial, true);
  assert.deepEqual(res.body.latest, { date: '2027-02-09', rate: 3.69 });
  // un rango que corta la semana usa solo los cierres dentro del rango
  const cut = await candles(token, '?pair=usd-pen&from=2027-01-27&to=2027-01-29');
  assert.equal(cut.body.candles.length, 1);
  assert.equal(cut.body.candles[0].open, 3.55);
  assert.equal(cut.body.candles[0].high, 3.65);
  assert.equal(cut.body.candles[0].partial, false); // 3 cierres y semana ya terminada
});
