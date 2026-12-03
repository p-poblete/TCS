// Corte 6 (C6.5): CSV de Informes, escape RFC 4180, separador/decimales y filas exportadas.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../tcs_budget_app/client/src/utils/csv.js')).href);

test('toCsv escapa comas, comillas y saltos de línea; decimales con punto', async () => {
  const { toCsv } = await load();
  const out = toCsv([['a,b', 'di"jo', 'l1\nl2', 12.5, null, undefined, 0]]);
  assert.equal(out, '"a,b","di""jo","l1\nl2",12.5,,,0');
  assert.equal(toCsv([['x', 1], ['y', 2]]), 'x,1\r\ny,2');
});

test('toCsv neutraliza fórmulas en texto pero no en números negativos', async () => {
  const { toCsv } = await load();
  assert.equal(toCsv([['=SUM(A1)', '@x', -5]]), "'=SUM(A1),'@x,-5");
});

test('statementCsvRows: tipos de fila, variaciones redondeadas y vacíos', async () => {
  const { statementCsvRows, toCsv } = await load();
  const vs = (v, b) => (b === null || b === undefined || b <= 0 ? null : ((v - b) / b) * 100);
  const rows = [
    { kind: 'grp', name: 'Necesidades', value: 590, previous: 200, m6: null },
    { kind: 'sub', name: 'Comida, bebida', value: 190, previous: 200, m6: 200 },
    { kind: 'tot', name: 'Gasto', value: 620, previous: 0, m6: 0 }
  ];
  const out = statementCsvRows(rows, vs, 'PEN');
  assert.equal(out[0].length, 8);
  assert.deepEqual(out[1], ['group', 'Necesidades', 590, 200, null, 195, '', 'PEN']);
  assert.deepEqual(out[2], ['category', 'Comida, bebida', 190, 200, 200, -5, -5, 'PEN']);
  assert.deepEqual(out[3], ['total', 'Gasto', 620, 0, 0, '', '', 'PEN']);
  assert.ok(toCsv(out).includes('"Comida, bebida"'));
});

test('evolutionCsvRows: una fila por mes con la moneda', async () => {
  const { evolutionCsvRows } = await load();
  const out = evolutionCsvRows({ currency: 'USD', months: [{ month: '2026-01', income: 1, expense: 2.5, net: -1.5 }] });
  assert.deepEqual(out, [['month', 'income', 'expense', 'net', 'currency'], ['2026-01', 1, 2.5, -1.5, 'USD']]);
});
