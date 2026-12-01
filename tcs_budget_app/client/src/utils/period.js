// Período global (S3): mes o rango de días locales (YYYY-MM-DD) que vive en la URL.
// Aquí solo se interpreta y se serializa; las cifras las calcula el servidor.
const pad = (n) => String(n).padStart(2, '0');
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const isValidDay = (s) => {
  if (typeof s !== 'string' || !DAY_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

// Día local del navegador de una fecha (por defecto, hoy)
export const localDay = (date = new Date()) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const monthBounds = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return { from: `${ym}-01`, to: `${ym}-${pad(new Date(y, m, 0).getDate())}` };
};

export const addMonths = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

export const isMonthRange = (from, to) => {
  const ym = from.slice(0, 7);
  const b = monthBounds(ym);
  return from === b.from && to === b.to;
};

export const monthPeriod = (ym) => ({ ...monthBounds(ym), p: ym });

export const defaultPeriod = () => monthPeriod(localDay().slice(0, 7));

// «?p=2026-11» o «?from=…&to=…»; cualquier otra cosa vuelve al mes en curso.
export const parsePeriod = (search) => {
  const q = new URLSearchParams(search);
  const p = q.get('p');
  if (p && MONTH_RE.test(p)) return monthPeriod(p);
  const from = q.get('from');
  const to = q.get('to');
  if (isValidDay(from) && isValidDay(to) && from <= to) return { from, to, p: null };
  return defaultPeriod();
};

export const periodSearch = (period) => {
  const q = new URLSearchParams();
  if (period.p) q.set('p', period.p);
  else { q.set('from', period.from); q.set('to', period.to); }
  return `?${q.toString()}`;
};
