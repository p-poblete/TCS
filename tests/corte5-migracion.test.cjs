// Corte 5 (C5.1): la migración v5 asigna «Sin categoría» del grupo sin cambiar los totales por grupo,
// es idempotente y deja una copia previa del archivo. Se prueba sobre una BD en versión 4.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('../tcs_budget_app/server/node_modules/better-sqlite3');

const temp = mkdtempSync(path.join(os.tmpdir(), 'tcs-c5m-'));
const DB = path.join(temp, 'mig.db');
after(() => rmSync(temp, { recursive: true, force: true }));

const DB_JS = path.join(__dirname, '../tcs_budget_app/server/src/database/db.js');
const open = () => spawnSync(process.execPath, ['-e', `const db=require(${JSON.stringify(DB_JS)});console.log(db.pragma('user_version',{simple:true}))`], { env: { ...process.env, TCS_DB_PATH: DB }, encoding: 'utf8' });
const byGroup = (db) => db.prepare("SELECT category, ROUND(SUM(amount), 2) AS total FROM transactions WHERE kind = 'normal' AND type = 'expense' GROUP BY category ORDER BY category").all();

test('C5.1: migración v4 → v5 con copia previa, «Sin categoría» por grupo y totales intactos', () => {
  assert.equal(open().stdout.trim(), '8'); // crea el esquema actual
  // se devuelve a la versión 4: sin movimientos con category_id y con gastos de varios grupos
  const raw = new Database(DB);
  raw.pragma('user_version = 4');
  raw.prepare("INSERT INTO users (username, password_hash, created_at) VALUES ('m', 'h', 'x'), ('n', 'h', 'x')").run();
  const ins = raw.prepare(`INSERT INTO transactions (description, amount, original_amount, currency, type, category, date, user_id, kind)
    VALUES (?, ?, ?, 'PEN', ?, ?, '2026-11-10T17:00:00.000Z', ?, ?)`);
  ins.run('Sueldo', 1000, 1000, 'income', 'savings', 1, 'normal');
  ins.run('Alquiler', 400, 400, 'expense', 'needs', 1, 'normal');
  ins.run('Cine', 60, 60, 'expense', 'wants', 1, 'normal');
  ins.run('Fondo', 90, 90, 'expense', 'savings', 2, 'normal');
  ins.run('Traspaso', 70, 70, 'expense', 'savings', 1, 'transfer'); // las transferencias no llevan categoría
  const before = byGroup(raw);
  raw.close();

  assert.equal(open().stdout.trim(), '8');
  assert.ok(existsSync(`${DB}.pre-corte5.bak`), 'copia previa a la migración');
  const db = new Database(DB);
  assert.deepEqual(byGroup(db), before); // los totales por grupo no cambian
  const rows = db.prepare(`SELECT t.description, c.name, c.grp, c.is_default, t.user_id, c.user_id AS cu
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id ORDER BY t.id`).all();
  assert.deepEqual(rows.map((r) => [r.description, r.name, r.grp]), [
    ['Sueldo', null, null],
    ['Alquiler', 'Sin categoría', 'needs'],
    ['Cine', 'Sin categoría', 'wants'],
    ['Fondo', 'Sin categoría', 'savings'],
    ['Traspaso', null, null]
  ]);
  assert.ok(rows.filter((r) => r.name).every((r) => r.is_default === 1 && r.user_id === r.cu));
  // cada usuario recibió la semilla de R7 (sin límites)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM categories WHERE user_id = 1 AND is_default = 0').get().n, 10);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM categories WHERE is_default = 0 AND monthly_limit IS NOT NULL').get().n, 0);

  // idempotente: otra vez en v4 no duplica «Sin categoría» ni la semilla ni cambia las asignaciones
  const snapshot = JSON.stringify(db.prepare('SELECT * FROM categories ORDER BY id').all());
  db.pragma('user_version = 4');
  db.close();
  assert.equal(open().stdout.trim(), '8');
  const again = new Database(DB, { readonly: true });
  assert.equal(JSON.stringify(again.prepare('SELECT * FROM categories ORDER BY id').all()), snapshot);
  assert.deepEqual(byGroup(again), before);
  again.close();
});
