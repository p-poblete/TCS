// backend/services/ratesService.js
// Fuente única de tasas de cambio para todo el backend (REST + WebSocket).
//
// Proveedor: @fawazahmed0/currency-api (gratis, sin API key, incluye PEN y
// guarda historial diario). Se usa para la tasa actual Y para las anteriores,
// así la tendencia (▲/▼) compara datos de la misma fuente.
//
// Nota: los datos se actualizan 1 vez al día. Consultamos cada 10 min y cacheamos.

const SYMBOLS = ['USD', 'PEN', 'EUR', 'GBP', 'JPY', 'CAD', 'BRL', 'MXN'];
const REFRESH_MS = 10 * 60 * 1000;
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
const history = new Map();     // 'YYYY-MM-DD' -> { date, rates }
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
      const res = await fetch(url);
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
  const latest = await fetchSnapshot(latestUrls());

  // Días anteriores (más reciente primero). Solo se descargan los que faltan.
  const wanted = Array.from({ length: HISTORY_DAYS }, (_, i) => shiftDate(latest.date, -(i + 1)));
  await Promise.allSettled(
    wanted
      .filter((d) => !history.has(d))
      .map(async (d) => {
        history.set(d, await fetchSnapshot(datedUrls(d)));
      })
  );
  for (const key of [...history.keys()]) {
    if (!wanted.includes(key)) history.delete(key);
  }
  const past = wanted.map((d) => history.get(d)).filter(Boolean);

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
}

function getRates(base = 'USD') {
  base = base.toUpperCase();
  if (!current) throw new Error('Tasas aún no disponibles');
  if (!current.rates[base]) throw new Error(`Moneda no soportada: ${base}`);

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
  if (!current) throw new Error('Tasas aún no disponibles');
  if (!current.rates[from] || !current.rates[to]) throw new Error('Moneda no soportada');
  return parseFloat(amount) * cross(current.rates, from, to);
}

function startBroadcast(io) {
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
    } catch (err) {
      // Si falla, seguimos con la última tasa buena en caché.
      console.warn('ratesService: no se pudo actualizar:', err.message);
    }
  };

  tick();
  setInterval(tick, REFRESH_MS);
}

module.exports = { refresh, getRates, convert, startBroadcast, SYMBOLS };