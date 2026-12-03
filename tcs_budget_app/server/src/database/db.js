const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const { normalizeDates, addRateColumns, addAccounts, addCategories, addRecurring, addGoals, addFxThreshold } = require('./migrations');

// Crea o abre la base de datos en un archivo local
const dbPath = process.env.TCS_DB_PATH || path.join(__dirname, 'budget.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);

// Copia de seguridad previa a una migración. Un `copyFileSync` del archivo ignora lo que aún está en el WAL;
// `VACUUM INTO` genera una copia consistente (WAL incluido) y es síncrona, como exige la migración al cargar el
// módulo (`db.backup()` de better-sqlite3 es asíncrona y no puede ir antes de la migración).
function backupDb(suffix) {
  const target = `${dbPath}${suffix}`;
  fs.rmSync(target, { force: true }); // VACUUM INTO exige que el destino no exista
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
}

// Inicializa la tabla de transacciones
db.exec(`
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    description TEXT NOT NULL,
    amount REAL NOT NULL,           -- Monto normalizado en moneda base por defecto
    original_amount REAL NOT NULL,  -- Monto en la divisa ingresada por el usuario
    currency TEXT NOT NULL,         -- Divisa del ingreso/gasto ('USD', 'PEN', 'EUR', etc.)
    type TEXT NOT NULL,             -- 'income' o 'expense'
    category TEXT NOT NULL,         -- 'needs', 'wants', 'savings'
    date TEXT NOT NULL
  );
`);

// Usuarios para la autenticación JWT (la contraseña se guarda como hash bcrypt)
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

// Migración: cada movimiento pertenece a un usuario. Las filas anteriores a la
// autenticación quedan con user_id NULL y las reclama el primer usuario registrado.
const hasUserId = db.prepare('PRAGMA table_info(transactions)').all().some((c) => c.name === 'user_id');
if (!hasUserId) {
  db.exec('ALTER TABLE transactions ADD COLUMN user_id INTEGER REFERENCES users(id)');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions (user_id, date)');

// Corte 2: zona horaria del usuario (R6) con valor por defecto.
const hasTimezone = db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'timezone');
if (!hasTimezone) {
  db.exec("ALTER TABLE users ADD COLUMN timezone TEXT NOT NULL DEFAULT 'America/Lima'");
}

// Corte 2: normalización de fechas (R6), una sola vez (user_version 2) y con copia
// de seguridad previa del archivo cuando hay movimientos.
if (db.pragma('user_version', { simple: true }) < 2) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM transactions').get();
  if (n > 0) backupDb('.pre-corte2.bak');
  normalizeDates(db);
  db.pragma('user_version = 2');
}

// Corte 3a: tasas históricas y divisa principal (user_version 3).
if (db.pragma('user_version', { simple: true }) < 3) {
  db.transaction(() => {
    addRateColumns(db);
    db.pragma('user_version = 3');
  })();
}

// Corte 3b: cuentas y migración de movimientos a «Principal <DIVISA>» (user_version 4),
// con copia de seguridad previa del archivo cuando hay movimientos.
if (db.pragma('user_version', { simple: true }) < 4) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM transactions').get();
  if (n > 0) backupDb('.pre-corte3b.bak');
  db.transaction(() => {
    addAccounts(db);
    db.pragma('user_version = 4');
  })();
}

// Corte 5: categorías agrupadas, ingreso planificado y alertas (user_version 5), con copia
// de seguridad previa del archivo cuando hay movimientos.
if (db.pragma('user_version', { simple: true }) < 5) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM transactions').get();
  if (n > 0) backupDb('.pre-corte5.bak');
  db.transaction(() => {
    addCategories(db);
    db.pragma('user_version = 5');
  })();
}

// Corte 9: recurrentes y umbral de saldo bajo (user_version 6). Solo añade tablas y una columna.
if (db.pragma('user_version', { simple: true }) < 6) {
  db.transaction(() => {
    addRecurring(db);
    db.pragma('user_version = 6');
  })();
}

// Corte 10: metas como dinero apartado (user_version 7). Solo añade una tabla.
if (db.pragma('user_version', { simple: true }) < 7) {
  db.transaction(() => {
    addGoals(db);
    db.pragma('user_version = 7');
  })();
}

// Corte 12: umbral de tipo de cambio USD (user_version 8). Solo añade una columna.
if (db.pragma('user_version', { simple: true }) < 8) {
  db.transaction(() => {
    addFxThreshold(db);
    db.pragma('user_version = 8');
  })();
}

module.exports = db;
