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

const GROUPS = ['needs', 'wants', 'savings'];
const SEED = {
  needs: ['Alquiler', 'Comida', 'Transporte', 'Servicios', 'Salud'],
  wants: ['Ocio', 'Restaurantes', 'Suscripciones'],
  savings: ['Ahorro', 'Inversión']
};
const UNCATEGORIZED = 'Sin categoría';

// Corte 5 (R7, S6): categorías agrupadas, ingreso planificado y centro de alertas. Idempotente:
// tablas con IF NOT EXISTS y columnas solo si faltan. Las columnas nuevas admiten valor por defecto.
function addCategories(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    grp TEXT NOT NULL,                      -- needs | wants | savings (en la API: «group»)
    monthly_limit REAL,                     -- null = sin límite
    currency TEXT NOT NULL DEFAULT 'PEN',   -- divisa del límite
    archived INTEGER NOT NULL DEFAULT 0,
    is_default INTEGER NOT NULL DEFAULT 0   -- 1 = «Sin categoría» del grupo
  )`);
  // Nombre único por usuario (sea cual sea el grupo); «Sin categoría» es única por grupo.
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_name ON categories (user_id, name COLLATE NOCASE) WHERE is_default = 0');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_default ON categories (user_id, grp) WHERE is_default = 1');
  db.exec(`CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    type TEXT NOT NULL,
    scope TEXT NOT NULL,
    period TEXT NOT NULL,
    params TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    read_at TEXT,
    UNIQUE (user_id, type, scope, period)
  )`);
  if (!hasColumn(db, 'users', 'planned_income')) db.exec('ALTER TABLE users ADD COLUMN planned_income REAL');
  if (!hasColumn(db, 'users', 'planned_income_currency')) db.exec('ALTER TABLE users ADD COLUMN planned_income_currency TEXT');
  if (!hasColumn(db, 'transactions', 'category_id')) db.exec('ALTER TABLE transactions ADD COLUMN category_id INTEGER REFERENCES categories(id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_category ON transactions (category_id)');
  for (const { id } of db.prepare('SELECT id FROM users').all()) seedCategories(db, id);
  assignCategories(db);
}

// Semilla de R7 (sin límite) para un usuario sin categorías. Devuelve cuántas creó.
function seedCategories(db, userId) {
  if (db.prepare('SELECT 1 FROM categories WHERE user_id = ? LIMIT 1').get(userId)) return 0;
  const insert = db.prepare('INSERT INTO categories (user_id, name, grp) VALUES (?, ?, ?)');
  let n = 0;
  db.transaction(() => {
    for (const g of GROUPS) for (const name of SEED[g]) { insert.run(userId, name, g); n++; }
  })();
  return n;
}

// «Sin categoría» de un grupo (se crea si no existe).
function uncategorizedOf(db, userId, group) {
  const found = db.prepare('SELECT id FROM categories WHERE user_id = ? AND grp = ? AND is_default = 1').get(userId, group);
  if (found) return found.id;
  return Number(db.prepare('INSERT INTO categories (user_id, name, grp, is_default) VALUES (?, ?, ?, 1)').run(userId, UNCATEGORIZED, group).lastInsertRowid);
}

// Asigna «Sin categoría» del grupo a cada gasto normal sin category_id. Los ingresos, transferencias y ajustes
// no llevan categoría. No toca `category` ni `amount`, así que los totales por grupo no cambian. Idempotente.
function assignCategories(db, userId = null) {
  const where = `category_id IS NULL AND user_id IS NOT NULL AND kind = 'normal' AND type = 'expense' ${userId ? 'AND user_id = ?' : ''}`;
  const args = userId ? [userId] : [];
  const groups = db.prepare(`SELECT user_id AS userId, category AS grp FROM transactions WHERE ${where} GROUP BY user_id, category`).all(...args);
  const assign = db.prepare("UPDATE transactions SET category_id = ? WHERE category_id IS NULL AND kind = 'normal' AND type = 'expense' AND user_id = ? AND category = ?");
  let changed = 0;
  db.transaction(() => {
    for (const g of groups) {
      if (!GROUPS.includes(g.grp)) continue;
      changed += assign.run(uncategorizedOf(db, g.userId, g.grp), g.userId, g.grp).changes;
    }
  })();
  return changed;
}

// Corte 9 (R10, S6): plantillas recurrentes, sus ejecuciones por mes y el umbral de saldo bajo. Idempotente.
function addRecurring(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS recurring_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    description TEXT NOT NULL,
    type TEXT NOT NULL,                       -- income | expense | transfer
    amount REAL NOT NULL,
    currency TEXT NOT NULL,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    to_account_id INTEGER REFERENCES accounts(id),   -- solo transferencias
    category_id INTEGER REFERENCES categories(id),   -- solo gastos
    day_of_month INTEGER NOT NULL,
    created_at TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS recurring_runs (
    template_id INTEGER NOT NULL REFERENCES recurring_templates(id),
    period TEXT NOT NULL,                     -- YYYY-MM
    status TEXT NOT NULL,                     -- confirmed | skipped
    transaction_id INTEGER,                   -- fila generada (origen, si es transferencia)
    transfer_id TEXT,                         -- par de la transferencia generada
    PRIMARY KEY (template_id, period)
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_recurring_runs_tx ON recurring_runs (transaction_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_recurring_runs_transfer ON recurring_runs (transfer_id)');
  if (!hasColumn(db, 'users', 'low_balance_threshold')) db.exec('ALTER TABLE users ADD COLUMN low_balance_threshold REAL NOT NULL DEFAULT 0');
}

// Corte 10 (R8): metas como dinero apartado. Solo añade una tabla. Idempotente.
function addGoals(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    target REAL NOT NULL,
    deadline TEXT,                            -- YYYY-MM-DD o NULL
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    allocated REAL NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_goals_account ON goals (account_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_goals_user ON goals (user_id)');
}

// Corte 12 (C12.2): umbral «USD ≥ X» (PEN por USD; 0 = sin alerta) en las preferencias. Solo añade una columna. Idempotente.
function addFxThreshold(db) {
  if (!hasColumn(db, 'users', 'fx_usd_threshold')) db.exec('ALTER TABLE users ADD COLUMN fx_usd_threshold REAL NOT NULL DEFAULT 0');
}

module.exports = { addFxThreshold, normalizeDates, addRateColumns, addAccounts, addRecurring, addGoals, assignAccounts, addCategories, seedCategories, assignCategories, uncategorizedOf, GROUPS, UNCATEGORIZED };
