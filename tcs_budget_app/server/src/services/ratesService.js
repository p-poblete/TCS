// backend/services/ratesService.js
// Fuente única de tasas de cambio para todo el backend (REST + WebSocket).
//
// Proveedor: @fawazahmed0/currency-api (gratis, sin API key, incluye PEN y
// guarda historial diario). Se usa para la tasa actual Y para las anteriores,
// así la tendencia (▲/▼) compara datos de la misma fuente.
//
// Nota: los datos se actualizan 1 vez al día. Consultamos cada 10 min y cacheamos.

const db = require('../database/db');
const dates = require('../utils/dates');

const SYMBOLS = ['USD', 'PEN', 'EUR', 'GBP', 'JPY', 'CAD', 'BRL', 'MXN'];
const REFRESH_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4000;
const MAX_PARALLEL = 4;          // R0: máximo de peticiones simultáneas
const RETRY_MS = Number(process.env.TCS_FX_RETRY_MS ?? 60 * 60 * 1000); // (ajustable solo en pruebas)
// R0: una fecha estimada se reintenta como mucho cada hora
const HISTORY_DAYS = 5;        // cuántos días atrás buscar para calcular la tendencia
const CHANGE_THRESHOLD = 0.00005; // variación relativa mínima (0.005%) para contar como cambio

const latestUrls = () => [
  'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
  'https://latest.currency-api.pages.dev/v1/currencies/usd.json'
];

const datedUrls = (date) => [
  `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${date}/v1/currencies/usd.json`,
  `https://${date}.currency-api.pages.dev/v1/currencies/usd.json`
];

let current = null;            // { date, rates: { PEN: 3.44, ... } }  (1 USD = X)
let trendInfo = {};            // 'USD_PEN' -> { trend: 'up'|'down'|'flat', changePct: number|null }

const cross = (rates, base, target) => rates[target] / rates[base];
const fmt = (n) => (n < 1 ? n.toFixed(4) : n.toFixed(2));

const shiftDate = (dateStr, days) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

async function fetchSnapshot(urls) {
  let lastError;
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const rates = {};
      for (const s of SYMBOLS) {
        const v = data.usd?.[s.toLowerCase()];
        if (typeof v !== 'number') throw new Error(`Falta la moneda ${s}`);
        rates[s] = v;
      }
      return { date: data.date, rates };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

async function refresh() {
  await acquire(); // R0: la tasa actual también cuenta para el límite de peticiones simultáneas
  let latest;
  try { latest = await module.exports.fetchLatest(); } finally { release(); }

  // Días anteriores (más reciente primero): se piden por la vía coordinada (límite global,
  // promesa compartida y reintento horario) y se leen de fx_rates.
  const wanted = Array.from({ length: HISTORY_DAYS }, (_, i) => shiftDate(latest.date, -(i + 1)));
  await ensureDays(wanted);
  const past = wanted.map((d) => snapshotOn(d)).filter(Boolean).map((rates) => ({ rates }));

  // Tendencia por par: compara contra el día anterior más reciente cuyo valor
  // haya sido distinto (así el fin de semana no se queda siempre en "sin cambio").
  const next = {};
  for (const b of SYMBOLS) {
    for (const t of SYMBOLS) {
      if (b === t) continue;
      const now = cross(latest.rates, b, t);
      let info = { trend: 'flat', changePct: null };

      for (const snap of past) {
        const old = cross(snap.rates, b, t);
        if (Math.abs(now - old) / old > CHANGE_THRESHOLD) {
          info = {
            trend: now > old ? 'up' : 'down',
            changePct: ((now - old) / old) * 100
          };
          break;
        }
      }
      next[`${b}_${t}`] = info;
    }
  }

  current = latest;
  trendInfo = next;
  // R0: cada refresco guarda la tasa del día en fx_rates (solo tasas reales publicadas).
  try { saveSnapshot(latest.date, latest.rates); } catch (err) { console.warn('ratesService: no se pudo guardar la tasa del día:', err.message); }
}

function getRates(base = 'USD') {
  base = base.toUpperCase();
  if (!SYMBOLS.includes(base)) throw Object.assign(new Error(`Moneda no soportada: ${base}`), { status: 400 });
  if (!current) throw new Error('Tasas aún no disponibles');
  if (!current.rates[base]) throw Object.assign(new Error(`Moneda no soportada: ${base}`), { status: 400 });

  return {
    base,
    date: current.date,
    rates: SYMBOLS.filter((s) => s !== base).map((symbol) => {
      const info = trendInfo[`${base}_${symbol}`] || { trend: 'flat', changePct: null };
      return {
        symbol,
        rate: fmt(cross(current.rates, base, symbol)),
        trend: info.trend,
        change:
          info.changePct === null
            ? null
            : `${info.changePct > 0 ? '+' : '-'}${Math.abs(info.changePct).toFixed(2)}%`
      };
    })
  };
}

// Lanza error si no puede convertir: NUNCA devuelve el monto sin convertir,
// porque eso guardaría 100 USD como 100 PEN en el presupuesto.
function convert(amount, from, to = 'PEN') {
  from = from.toUpperCase();
  to = to.toUpperCase();
  if (from === to) return parseFloat(amount);
  if (!SYMBOLS.includes(from) || !SYMBOLS.includes(to)) throw Object.assign(new Error('Moneda no soportada'), { status: 400 });
  if (!current) throw new Error('Tasas aún no disponibles');
  if (!current.rates[from] || !current.rates[to]) throw Object.assign(new Error('Moneda no soportada'), { status: 400 });
  return parseFloat(amount) * cross(current.rates, from, to);
}

// ---------------------------------------------------------------------------
// R0: tasas históricas por fecha con caché en SQLite (fx_rates).
// Se guarda un snapshot por fecha (1 USD = X de cada divisa); el cruce entre dos
// divisas se calcula a partir de él. Solo se guardan tasas reales publicadas: las
// estimaciones viven en las filas de transactions con rate_estimated = 1.
// ---------------------------------------------------------------------------
const snapshotCache = new Map(); // 'YYYY-MM-DD' -> { USD: 1, PEN: 3.4, ... }

const round2 = (n) => Math.round(n * 100) / 100;

const insertRate = () => db.prepare('INSERT OR REPLACE INTO fx_rates (date, base, quote, rate) VALUES (?, ?, ?, ?)');

function saveSnapshot(date, ratesByQuote) {
  const stmt = insertRate();
  db.transaction(() => {
    for (const quote of SYMBOLS) {
      if (typeof ratesByQuote[quote] === 'number' && ratesByQuote[quote] > 0) stmt.run(date, 'USD', quote, ratesByQuote[quote]);
    }
  })();
  snapshotCache.delete(date);
  correctEstimated(date);
}

function snapshotOn(date) {
  if (snapshotCache.has(date)) return snapshotCache.get(date);
  const rows = db.prepare("SELECT quote, rate FROM fx_rates WHERE date = ? AND base = 'USD'").all(date);
  const snap = rows.length ? Object.fromEntries(rows.map((r) => [r.quote, r.rate])) : null;
  if (snap) snapshotCache.set(date, snap);
  return snap;
}

const nearestDate = (date, direction) => (direction === 'before'
  ? db.prepare("SELECT MAX(date) AS d FROM fx_rates WHERE base = 'USD' AND date < ?").get(date)
  : db.prepare("SELECT MIN(date) AS d FROM fx_rates WHERE base = 'USD' AND date > ?").get(date))?.d || null;

const crossOf = (snap, from, to) => (snap && snap[from] > 0 && snap[to] > 0 ? snap[to] / snap[from] : null);

/**
 * Tasa from→to de un día. `mode`:
 *  - 'write': la del día o la más cercana anterior (estimated=true); si no hay, null.
 *  - 'read': la del día, la anterior más cercana o la posterior más cercana.
 * Devuelve { rate, estimated } o null si no hay ninguna.
 */
function rateOn(day, from, to, mode = 'read') {
  from = from.toUpperCase();
  to = to.toUpperCase();
  if (from === to) return { rate: 1, estimated: false };
  const exact = crossOf(snapshotOn(day), from, to);
  if (exact) return { rate: exact, estimated: false };
  // Se prueban las fechas cercanas hasta hallar una que tenga ambas divisas.
  for (const direction of mode === 'write' ? ['before'] : ['before', 'after']) {
    const found = nearestDate(day, direction);
    const rate = found && crossOf(snapshotOn(found), from, to);
    if (rate) return { rate, estimated: true };
  }
  return null;
}

// Descarga una fecha concreta (una petición trae todas las divisas). Reemplazable en pruebas.
const fetchDay = (date) => fetchSnapshot(datedUrls(date));
const fetchLatest = () => fetchSnapshot(latestUrls());

// Estado de descargas: promesa compartida por fecha, último intento (caché negativa:
// un fallo también cuenta como intento) y limitador global de peticiones simultáneas.
const inflight = new Map();      // 'YYYY-MM-DD' -> Promise<boolean>
const lastRetry = new Map();     // 'YYYY-MM-DD' -> instante del último intento
let active = 0;
const waiting = [];
const acquire = () => (active < MAX_PARALLEL ? (active++, Promise.resolve()) : new Promise((r) => waiting.push(r)));
const release = () => { const n = waiting.shift(); if (n) n(); else active--; };

async function downloadDay(date) {
  await acquire();
  try {
    const snap = await module.exports.fetchDay(date);
    if (snap.date && snap.date !== date) throw new Error(`El proveedor devolvió ${snap.date} en vez de ${date}`);
    saveSnapshot(date, snap.rates);
    return true;
  } catch {
    return false;
  } finally {
    release();
  }
}

/**
 * Pide al proveedor las fechas que faltan en fx_rates. Máx. 4 peticiones simultáneas en todo
 * el proceso, una sola descarga por fecha aunque haya llamadas concurrentes, y cada fecha se
 * pide como mucho una vez por hora. Nunca lanza: { fetched, failed }.
 */
async function ensureDays(days) {
  const missing = [...new Set(days)].filter((d) => dates.isValidDay(d) && !snapshotOn(d));
  const now = Date.now();
  const fetched = [];
  const failed = [];
  await Promise.all(missing.map(async (date) => {
    let p = inflight.get(date);
    if (!p) {
      if (now - (lastRetry.get(date) || 0) < RETRY_MS) { failed.push(date); return; }
      for (const [d, t] of lastRetry) if (now - t >= RETRY_MS) lastRetry.delete(d); // acota el mapa
      lastRetry.set(date, now);
      p = downloadDay(date).finally(() => inflight.delete(date));
      inflight.set(date, p);
    }
    (await p ? fetched : failed).push(date);
  }));
  return { fetched, failed };
}

// Como ensureDays pero sin esperar más de `ms` (la descarga sigue en segundo plano).
const ensureDaysBounded = (days, ms = 1500) => Promise.race([
  ensureDays(days).catch(() => null),
  new Promise((resolve) => setTimeout(resolve, ms).unref())
]);

const txDay = (date, tz) => dates.localDay(new Date(date), tz || dates.DEFAULT_TZ);

// Filas estimadas (de un usuario o de todos) con su día local.
function estimatedRows(userId, day) {
  const rows = db.prepare(`SELECT t.id, t.date, t.currency, t.original_amount AS orig, t.type, t.user_id AS userId, u.timezone AS tz,
      a.currency AS accCur, a.reconciled_at AS reconciledAt, t.kind, t.transfer_id AS transferId
    FROM transactions t LEFT JOIN users u ON u.id = t.user_id LEFT JOIN accounts a ON a.id = t.account_id
    WHERE t.rate_estimated = 1 ${userId ? 'AND t.user_id = ?' : ''}
    ${day ? 'AND substr(t.date, 1, 10) BETWEEN ? AND ?' : ''}`)
    .all(...(userId ? [userId] : []), ...(day ? [shiftDate(day, -1), shiftDate(day, 1)] : []));
  return rows.map((r) => ({ ...r, day: txDay(r.date, r.tz) }));
}

/**
 * Corrección de estimaciones (R0): cuando existe la tasa real de `date`, recalcula
 * amount y fx_rate de las filas estimadas de ese día y pone rate_estimated=0.
 * account_amount (R2) se recalcula solo si la cuenta no está conciliada a esa fecha; si lo está,
 * se conserva (la diferencia queda en el efecto cambiario, R9).
 */
function correctEstimated(date) {
  const rows = estimatedRows(null, date).filter((r) => r.day === date);
  if (!rows.length) return 0;
  const update = db.prepare('UPDATE transactions SET amount = ?, fx_rate = ?, rate_estimated = 0 WHERE id = ?');
  const updateAccount = db.prepare('UPDATE transactions SET account_amount = ? WHERE id = ?');
  let changed = 0;
  db.transaction(() => {
    const done = new Set();
    for (const row of rows) {
      if (row.kind === 'transfer' && row.transferId) {
        // R4: ambas filas valen en PEN lo que vale el origen; importes y fx_rate de cada lado no cambian
        if (done.has(row.transferId)) continue;
        const origin = db.prepare("SELECT original_amount AS orig, currency FROM transactions WHERE transfer_id = ? AND kind = 'transfer' AND type = 'expense'").get(row.transferId);
        const rate = origin && rateOn(date, origin.currency, 'PEN', 'write');
        if (!rate || rate.estimated) continue;
        db.prepare("UPDATE transactions SET amount = ?, rate_estimated = 0 WHERE transfer_id = ? AND kind = 'transfer'").run(round2(origin.orig * rate.rate), row.transferId);
        done.add(row.transferId);
        changed++;
        continue;
      }
      const r = rateOn(date, row.currency, 'PEN', 'write');
      if (!r || r.estimated) continue;
      const inAccount = row.accCur ? rateOn(date, row.currency, row.accCur, 'write') : { rate: 1, estimated: false };
      if (!inAccount || inAccount.estimated) continue;
      // R3: amount (PEN) con la tasa →PEN; fx_rate es →divisa de la cuenta (→PEN si la fila no tiene cuenta).
      update.run(round2(row.orig * r.rate), row.accCur ? inAccount.rate : r.rate, row.id);
      if (row.accCur && !(row.reconciledAt && row.reconciledAt >= date)) {
        updateAccount.run(round2((row.type === 'income' ? 1 : -1) * row.orig * inAccount.rate), row.id);
      }
      changed++;
    }
  })();
  return changed;
}

/**
 * Reintenta las fechas con filas estimadas (de un usuario o de todos): como mucho una vez
 * por hora cada fecha. Corrige las filas cuyas tasas ya están disponibles.
 */
async function retryEstimated(userId = null) {
  const days = [...new Set(estimatedRows(userId).map((r) => r.day))];
  if (!days.length) return { fetched: [], failed: [] };
  return ensureDays(days);
}

// Como retryEstimated pero sin esperar más de `ms` (el reintento sigue en segundo plano).
const retryEstimatedBounded = (userId, ms = 3000) => Promise.race([
  retryEstimated(userId).catch(() => null),
  new Promise((resolve) => setTimeout(resolve, ms).unref())
]);

// Rellena en lote las fechas de movimientos de un usuario que aún no tienen tasa.
async function backfillUser(userId) {
  const rows = db.prepare('SELECT DISTINCT t.date, u.timezone AS tz FROM transactions t LEFT JOIN users u ON u.id = t.user_id WHERE t.user_id = ?').all(userId);
  // Muchos movimientos comparten fecha: el día local se resuelve una vez por fecha distinta
  const cache = new Map();
  const dayOf = (r) => {
    const key = `${r.tz}|${r.date}`;
    if (!cache.has(key)) cache.set(key, txDay(r.date, r.tz));
    return cache.get(key);
  };
  return ensureDays(rows.map(dayOf));
}

const backfillUserBounded = (userId, ms = 2500) => Promise.race([
  backfillUser(userId).catch(() => null),
  new Promise((resolve) => setTimeout(resolve, ms).unref())
]);

function startBroadcast(io, onRefresh) {
  const emitAll = () => {
    SYMBOLS.forEach((base) => {
      const payload = { ...getRates(base), timestamp: new Date().toLocaleTimeString() };
      io.to(base).emit('currency_update', payload);
      io.emit(`currency_update_${base}`, payload);
    });
  };

  const tick = async () => {
    try {
      await refresh();
      emitAll();
      try { onRefresh?.(); } catch (err) { console.warn('ratesService: onRefresh falló:', err.message); } // C12.2
      retryEstimated().catch(() => {}); // R0: cada refresco del ticker reintenta fechas estimadas
    } catch (err) {
      // Si falla, seguimos con la última tasa buena en caché.
      console.warn('ratesService: no se pudo actualizar:', err.message);
    }
  };

  tick();
  setInterval(tick, REFRESH_MS);
}

module.exports = {
  refresh, getRates, convert, startBroadcast, SYMBOLS,
  rateOn, ensureDays, ensureDaysBounded, saveSnapshot, snapshotOn, fetchDay, fetchLatest, correctEstimated,
  retryEstimated, retryEstimatedBounded, backfillUser, backfillUserBounded
};