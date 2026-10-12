const Database = require('better-sqlite3');
const path = require('path');

// Crea o abre la base de datos en un archivo local
const db = new Database(path.join(__dirname, 'budget.db'));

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

module.exports = db;
