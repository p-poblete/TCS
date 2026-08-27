const Database = require('better-sqlite3');
const path = require('path');

// Crea o abre la base de datos en un archivo local
const db = new Database(path.join(__dirname, 'budget.db'));

// Inicializa la tabla de transacciones
db.exec(`
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    description TEXT NOT NULL,
    amount REAL NOT NULL,
    type TEXT CHECK(type IN ('income', 'expense')) NOT NULL,
    category TEXT CHECK(category IN ('needs', 'wants', 'savings')) NOT NULL,
    date DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

module.exports = db;
