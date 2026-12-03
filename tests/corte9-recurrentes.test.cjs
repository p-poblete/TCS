// Corte 9 (HTTP): recurrentes (R10, C9.1-C9.4). BD temporal y «hoy» fijo: 2027-02-10 (febrero de 28 días) y
// 2028-02-10 (bisiesto).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { suite } = require('./helpers/c9.cjs');

const s27 = suite('c9r27', '2027-02-10', 6010);
const s28 = suite('c9r28', '2028-02-10', 6011);
after(() => { s27.stop(); s28.stop(); });

const acc = async (s, token, body) => (await s.call('POST', '/accounts', body, token)).body;
const tpl = (s, token, body) => s.call('POST', '/recurring', { type: 'expense', currency: 'PEN', day_of_month: 5, amount: 100, description: 'Plantilla', ...body }, token);
const status = async (s, token, id) => (await s.call('GET', '/recurring', null, token)).body.find((t) => t.id === id);
const balanceOf = async (s, token, id) => (await s.call('GET', '/accounts', null, token)).body.find((a) => a.id === id).balance;

test('arranque', async () => {
  assert.ok(await s27.start());
  assert.ok(await s28.start());
  assert.equal((await s27.call('GET', '/recurring')).status, 401);
});

test('validación y aislamiento por usuario', async () => {
  const token = await s27.login('usuario-r1');
  const bank = await acc(s27, token, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 5000, opening_date: '2027-01-01' });
  assert.equal((await tpl(s27, token, { account_id: bank.id, day_of_month: 32 })).status, 400);
  assert.equal((await tpl(s27, token, { account_id: bank.id, day_of_month: 0 })).status, 400);
  assert.equal((await tpl(s27, token, { account_id: bank.id, amount: 0 })).status, 400);
  assert.equal((await tpl(s27, token, { account_id: bank.id, type: 'otro' })).status, 400);
  assert.equal((await tpl(s27, token, { account_id: 9999 })).status, 404);
  assert.equal((await tpl(s27, token, { account_id: bank.id, type: 'transfer' })).status, 400); // sin destino
  const ok = await tpl(s27, token, { account_id: bank.id });
  assert.equal(ok.status, 201);
  const other = await s27.login('usuario-r1-otro');
  assert.equal((await s27.call('POST', `/recurring/${ok.body.id}/skip`, { period: '2027-02' }, other)).status, 404);
  assert.equal((await s27.call('DELETE', `/recurring/${ok.body.id}`, null, other)).status, 404);
  assert.equal((await s27.call('GET', '/recurring', null, other)).body.length, 0);
});

test('C9.1 confirmar dos veces la misma plantilla en el mismo mes es imposible (409), y una sola vez genera un movimiento', async () => {
  const token = await s27.login('usuario-r91');
  const bank = await acc(s27, token, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 5000, opening_date: '2027-01-01' });
  const t = (await tpl(s27, token, { account_id: bank.id, description: 'Alquiler', amount: 800, day_of_month: 5 })).body;
  const first = await s27.call('POST', `/recurring/${t.id}/confirm`, { period: '2027-02' }, token);
  assert.equal(first.status, 201);
  assert.equal(first.body.status, 'confirmed');
  assert.equal(await balanceOf(s27, token, bank.id), 4200);
  const again = await s27.call('POST', `/recurring/${t.id}/confirm`, { period: '2027-02' }, token);
  assert.equal(again.status, 409);
  assert.equal((await s27.call('POST', `/recurring/${t.id}/skip`, { period: '2027-02' }, token)).status, 409);
  assert.equal(await balanceOf(s27, token, bank.id), 4200); // el segundo intento no escribió nada
  const txs = (await s27.call('GET', '/budget?currency=PEN', null, token)).body.transactions.filter((x) => x.description === 'Alquiler');
  assert.equal(txs.length, 1);
  assert.equal(txs[0].date.slice(0, 10), '2027-02-05'); // vence el 5 (ya pasó): se registra ese día
  // en paralelo: exactamente una confirmación gana
  const t2 = (await tpl(s27, token, { account_id: bank.id, description: 'Gimnasio', amount: 50, day_of_month: 3 })).body;
  const race = await Promise.all([1, 2, 3].map(() => s27.call('POST', `/recurring/${t2.id}/confirm`, { period: '2027-02' }, token)));
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409, 409]);
  assert.equal(await balanceOf(s27, token, bank.id), 4150);
  // el mes siguiente es otra ejecución
  assert.equal((await s27.call('POST', `/recurring/${t.id}/confirm`, { period: '2027-03' }, token)).status, 201);
});

test('C9.2 una plantilla del día 31 vence el 28 de febrero (2027) y el 29 (2028, bisiesto)', async () => {
  for (const [s, due, year] of [[s27, '2027-02-28', '2027'], [s28, '2028-02-29', '2028']]) {
    const token = await s.login(`usuario-r92-${year}`);
    const bank = await acc(s, token, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 1000, opening_date: `${year}-01-01` });
    const t = (await tpl(s, token, { account_id: bank.id, description: 'Seguro', amount: 100, day_of_month: 31 })).body;
    assert.equal((await status(s, token, t.id)).due, due);
    const cal = (await s.call('GET', `/analytics/calendar?month=${year}-02&currency=PEN`, null, token)).body;
    const day = cal.days.find((d) => d.items.some((i) => i.template_id === t.id));
    assert.equal(day.day, due);
    assert.equal(cal.pending.find((p) => p.template_id === t.id).due, due);
    // en meses de 31 días sigue siendo el 31
    const march = (await s.call('GET', `/analytics/calendar?month=${year}-03&currency=PEN`, null, token)).body;
    assert.equal(march.days.find((d) => d.items.length).day, `${year}-03-31`);
  }
});

test('C9.3 «Omitir» no vuelve a mostrar la plantilla ese mes, pero sí el siguiente', async () => {
  const token = await s27.login('usuario-r93');
  const bank = await acc(s27, token, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 1000, opening_date: '2027-01-01' });
  const t = (await tpl(s27, token, { account_id: bank.id, description: 'Suscripción', amount: 30, day_of_month: 20 })).body;
  assert.equal((await status(s27, token, t.id)).status, 'pending');
  const skip = await s27.call('POST', `/recurring/${t.id}/skip`, { period: '2027-02' }, token);
  assert.equal(skip.status, 201);
  assert.equal(skip.body.status, 'skipped');
  assert.equal((await status(s27, token, t.id)).status, 'skipped');
  const proj = (await s27.call('GET', '/analytics/projection?currency=PEN', null, token)).body;
  assert.deepEqual(proj.pending.map((p) => p.period), ['2027-03']); // febrero ya no; marzo (día 20) cae dentro de 60 días
  assert.equal(proj.series.find((p) => p.date === '2027-02-20').value, 1000);
  assert.equal(await balanceOf(s27, token, bank.id), 1000); // omitir no escribe movimientos
  assert.equal((await s27.call('POST', `/recurring/${t.id}/skip`, { period: '2027-02' }, token)).status, 409);
  assert.equal((await s27.call('POST', `/recurring/${t.id}/confirm`, { period: '2027-02' }, token)).status, 409);
  assert.equal((await s27.call('POST', `/recurring/${t.id}/skip`, { period: '2027-13' }, token)).status, 400);
});

test('C9.4 borrar el movimiento confirmado deja la plantilla pendiente; sin DELETE (deshacer) todo sigue igual', async () => {
  const token = await s27.login('usuario-r94');
  const bank = await acc(s27, token, { name: 'Banco', kind: 'bank', currency: 'PEN', opening_balance: 1000, opening_date: '2027-01-01' });
  const card = await acc(s27, token, { name: 'Ahorro', kind: 'savings', currency: 'PEN', opening_balance: 0, opening_date: '2027-01-01' });
  const t = (await tpl(s27, token, { account_id: bank.id, description: 'Internet', amount: 90, day_of_month: 4 })).body;
  const conf = (await s27.call('POST', `/recurring/${t.id}/confirm`, { period: '2027-02' }, token)).body;
  // «Deshacer» es un borrado aplazado en el cliente: si se pulsa, el servidor no recibe nada y ambas cosas siguen como estaban
  assert.equal((await status(s27, token, t.id)).status, 'confirmed');
  assert.equal(await balanceOf(s27, token, bank.id), 910);
  // si llega el DELETE: el movimiento desaparece y la plantilla vuelve a pendiente
  assert.equal((await s27.call('DELETE', `/transactions/${conf.transaction_id}`, null, token)).status, 200);
  assert.equal((await status(s27, token, t.id)).status, 'pending');
  assert.equal(await balanceOf(s27, token, bank.id), 1000);
  assert.equal((await s27.call('POST', `/recurring/${t.id}/confirm`, { period: '2027-02' }, token)).status, 201);
  assert.equal(await balanceOf(s27, token, bank.id), 910);
  // transferencia recurrente: borrar cualquier fila del par la deja pendiente
  const tt = (await tpl(s27, token, { type: 'transfer', account_id: bank.id, to_account_id: card.id, description: 'Ahorro mensual', amount: 200, day_of_month: 6 })).body;
  const c2 = (await s27.call('POST', `/recurring/${tt.id}/confirm`, { period: '2027-02' }, token)).body;
  assert.ok(c2.transfer_id);
  assert.equal(await balanceOf(s27, token, card.id), 200);
  assert.equal((await status(s27, token, tt.id)).status, 'confirmed');
  assert.equal((await s27.call('DELETE', `/transfers/${c2.transfer_id}`, null, token)).status, 200);
  assert.equal((await status(s27, token, tt.id)).status, 'pending');
  assert.equal(await balanceOf(s27, token, card.id), 0);
  // borrar una plantilla conserva los movimientos ya generados
  assert.equal((await s27.call('DELETE', `/recurring/${t.id}`, null, token)).status, 200);
  assert.equal(await balanceOf(s27, token, bank.id), 910);
  assert.equal((await s27.call('GET', '/recurring', null, token)).body.length, 1);
});
