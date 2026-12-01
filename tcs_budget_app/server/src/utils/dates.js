// Fechas y zona horaria (R6). Los días locales son cadenas YYYY-MM-DD; un movimiento
// se guarda en ISO a las 12:00 locales del día elegido (17:00 UTC en Lima).
const DEFAULT_TZ = 'America/Lima';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;

const pad = (n) => String(n).padStart(2, '0');

const isValidTimezone = (tz) => {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
};

const parts = (date, tz) => {
  const out = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(date).forEach((p) => { if (p.type !== 'literal') out[p.type] = Number(p.value); });
  return out;
};

// Día local (YYYY-MM-DD) de un instante en la zona dada.
const localDay = (date, tz = DEFAULT_TZ) => {
  const p = parts(date, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
};

// ¿Es un día de calendario real (2026-02-30 no lo es)?
const isValidDay = (s) => {
  if (typeof s !== 'string' || !DAY_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

// Instante ISO de las 12:00 locales del día dado (dos pasadas por si cambia el desfase).
const noonIso = (day, tz = DEFAULT_TZ) => {
  const utcNoon = Date.parse(`${day}T12:00:00Z`);
  const offsetAt = (ms) => {
    const p = parts(new Date(ms), tz);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  };
  let guess = utcNoon - offsetAt(utcNoon);
  guess = utcNoon - offsetAt(guess);
  return new Date(guess).toISOString();
};

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const monthOf = (day) => day.slice(0, 7);
const monthStart = (ym) => `${ym}-01`;
const monthEnd = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
};
const addMonths = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
const isNaturalMonth = (from, to) => monthOf(from) === monthOf(to) && from === monthStart(monthOf(from)) && to === monthEnd(monthOf(to));

module.exports = {
  DEFAULT_TZ, isValidTimezone, localDay, isValidDay, noonIso, addDays, daysBetween,
  monthOf, monthStart, monthEnd, addMonths, isNaturalMonth
};
