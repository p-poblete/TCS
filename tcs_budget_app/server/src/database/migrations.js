const { localDay, noonIso, DEFAULT_TZ } = require('../utils/dates');

// Corte 2 (R6): reescribe cada `date` como las 12:00 locales de su día local en
// America/Lima. Idempotente: una fecha ya normalizada produce el mismo valor.
// Devuelve cuántas filas cambió.
function normalizeDates(db, tz = DEFAULT_TZ) {
  const rows = db.prepare('SELECT id, date FROM transactions').all();
  const update = db.prepare('UPDATE transactions SET date = ? WHERE id = ?');
  let changed = 0;
  db.transaction(() => {
    for (const row of rows) {
      const t = Date.parse(row.date);
      if (!Number.isFinite(t)) continue;
      const next = noonIso(localDay(new Date(t), tz), tz);
      if (next !== row.date) { update.run(next, row.id); changed++; }
    }
  })();
  return changed;
}

const hasColumn = (db, table, name) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === name);

// Corte 3a (R0, R1): caché de tasas, divisa principal del usuario y columnas de tasa
// por movimiento. Idempotente (CREATE IF NOT EXISTS y columnas solo si faltan); las
// columnas nuevas tienen valor por defecto, así las inserciones anteriores siguen válidas.
function addRateColumns(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS fx_rates (
    date TEXT NOT NULL,           -- YYYY-MM-DD
    base TEXT NOT NULL,           -- siempre USD (1 USD = rate quote)
    quote TEXT NOT NULL,
    rate REAL NOT NULL,
    PRIMARY KEY (date, base, quote)
  )`);
  if (!hasColumn(db, 'users', 'base_currency')) {
    db.exec("ALTER TABLE users ADD COLUMN base_currency TEXT NOT NULL DEFAULT 'PEN'");
  }
  if (!hasColumn(db, 'transactions', 'rate_estimated')) {
    db.exec('ALTER TABLE transactions ADD COLUMN rate_estimated INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn(db, 'transactions', 'fx_rate')) {
    db.exec('ALTER TABLE transactions ADD COLUMN fx_rate REAL NOT NULL DEFAULT 1');
    // Filas previas: tasa implícita (PEN por unidad de la divisa original).
    db.exec(`UPDATE transactions SET fx_rate = amount / original_amount
             WHERE UPPER(currency) <> 'PEN' AND original_amount > 0`);
  }
}

// Corte 3b (R2, R3): cuentas y su vínculo con los movimientos. Idempotente. Las columnas
// nuevas tienen valor por defecto, así las inserciones del contrato anterior siguen válidas.
function addAccounts(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'bank',           -- cash | bank | credit | savings
    currency TEXT NOT NULL,
    opening_balance REAL NOT NULL DEFAULT 0,
    opening_date TEXT NOT NULL,                  -- YYYY-MM-DD
    reconciled_at TEXT,                          -- YYYY-MM-DD | null
    archived INTEGER NOT NULL DEFAULT 0,
    is_default INTEGER NOT NULL DEFAULT 0
  )`);
  // A lo sumo una Principal por (usuario, divisa); el nombre es único por usuario.
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_default ON accounts (user_id, currency) WHERE is_default = 1');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_name ON accounts (user_id, name COLLATE NOCASE)');
  if (!hasColumn(db, 'transactions', 'account_id')) db.exec('ALTER TABLE transactions ADD COLUMN account_id INTEGER REFERENCES accounts(id)');
  if (!hasColumn(db, 'transactions', 'account_amount')) db.exec('ALTER TABLE transactions ADD COLUMN account_amount REAL NOT NULL DEFAULT 0');
  if (!hasColumn(db, 'transactions', 'kind')) db.exec("ALTER TABLE transactions ADD COLUMN kind TEXT NOT NULL DEFAULT 'normal'");
  if (!hasColumn(db, 'transactions', 'transfer_id')) db.exec('ALTER TABLE transactions ADD COLUMN transfer_id TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_account ON transactions (account_id, date)');
  assignAccounts(db);
  fixFxRateSemantics(db);
}

// R3: fx_rate = divisa del movimiento → divisa de la cuenta. Repara BDs que ya tenían la
// semántica de 3a/3b temprano (→PEN). Idempotente: solo toca filas incoherentes con
// account_amount (misma divisa → 1; otra divisa → |account_amount| / original_amount).
function fixFxRateSemantics(db) {
  db.exec(`UPDATE transactions SET fx_rate = 1
    WHERE kind = 'normal' AND fx_rate <> 1 AND account_id IN (SELECT a.id FROM accounts a WHERE UPPER(a.currency) = UPPER(transactions.currency))`);
  db.exec(`UPDATE transactions SET fx_rate = ABS(account_amount) / original_amount
    WHERE kind = 'normal' AND original_amount > 0 AND account_amount <> 0
      AND ABS(fx_rate * original_amount - ABS(account_amount)) > 0.011
      AND account_id IN (SELECT a.id FROM accounts a WHERE UPPER(a.currency) <> UPPER(transactions.currency))`);
}

// Asigna a «Principal <DIVISA>» (is_default=1; se crea si falta, con saldo inicial 0 y
// opening_date = día del movimiento más antiguo de esa divisa) cada movimiento sin cuenta,
// con fx_rate = 1 (la cuenta está en la divisa del movimiento) y account_amount = ±original_amount. No toca `amount`. Idempotente.
// Sin `userId` procesa todos los usuarios (los movimientos huérfanos, sin usuario, se omiten).
function assignAccounts(db, userId = null) {
  const where = `account_id IS NULL AND user_id IS NOT NULL ${userId ? 'AND user_id = ?' : ''}`;
  const args = userId ? [userId] : [];
  const groups = db.prepare(`SELECT user_id AS userId, UPPER(currency) AS currency, MIN(substr(date, 1, 10)) AS firstDay
    FROM transactions WHERE ${where} GROUP BY user_id, UPPER(currency)`).all(...args);
  const findDefault = db.prepare('SELECT id, opening_date AS openingDate FROM accounts WHERE user_id = ? AND currency = ? AND is_default = 1');
  const nameTaken = db.prepare('SELECT 1 FROM accounts WHERE user_id = ? AND name = ? COLLATE NOCASE');
  const insert = db.prepare(`INSERT INTO accounts (user_id, name, kind, currency, opening_balance, opening_date, is_default)
    VALUES (?, ?, 'bank', ?, 0, ?, 1)`);
  const setDate = db.prepare('UPDATE accounts SET opening_date = ? WHERE id = ?');
  const assign = db.prepare(`UPDATE transactions
    SET account_id = ?, fx_rate = 1, account_amount = CASE WHEN type = 'income' THEN original_amount ELSE -original_amount END
    WHERE account_id IS NULL AND user_id = ? AND UPPER(currency) = ?`);
  let changed = 0;
  db.transaction(() => {
    for (const g of groups) {
      let acc = findDefault.get(g.userId, g.currency);
      if (!acc) {
        let name = `Principal ${g.currency}`;
        for (let n = 2; nameTaken.get(g.userId, name); n++) name = `Principal ${g.currency} (${n})`;
        acc = { id: Number(insert.run(g.userId, name, g.currency, g.firstDay).lastInsertRowid) };
      } else if (g.firstDay < acc.openingDate) {
        setDate.run(g.firstDay, acc.id);
      }
      changed += assign.run(acc.id, g.userId, g.currency).changes;
    }
  })();
  return changed;
}

module.exports = { normalizeDates, addRateColumns, addAccounts, assignAccounts };
