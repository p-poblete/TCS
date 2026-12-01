const Database = require('better-sqlite3');
const path = require('path');

// Crea o abre la base de datos en un archivo local
const db = new Database(process.env.TCS_DB_PATH || path.join(__dirname, 'budget.db'));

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

module.exports = db;
