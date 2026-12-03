// CSV de Informes (C6.5): comillas RFC 4180 y neutralización de fórmulas en celdas de texto.
const cell = (v) => {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const toCsv = (rows) => rows.map((r) => r.map(cell).join(',')).join('\r\n');

// Descarga en el navegador (BOM para que Excel respete UTF-8).
export const downloadCsv = (filename, rows) => {
  const blob = new Blob([`﻿${toCsv(rows)}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const round1 = (n) => Math.round(n * 10) / 10;

// Filas del estado de resultados exportado; `vs(a, b)` devuelve la variación % o null.
export const statementCsvRows = (rows, vs, cur) => [
  ['row', 'name', 'period', 'previous', 'avg_3_months', 'vs_previous_pct', 'vs_avg_pct', 'currency'],
  ...rows.map((r) => {
    const p = vs(r.value, r.previous);
    const m = vs(r.value, r.m6);
    return [r.kind === 'sub' ? 'category' : r.kind === 'grp' ? 'group' : 'total', r.name, r.value, r.previous, r.m6,
      p === null ? '' : round1(p), m === null ? '' : round1(m), cur];
  })
];

export const evolutionCsvRows = (evo) => [
  ['month', 'income', 'expense', 'net', 'currency'],
  ...evo.months.map((m) => [m.month, m.income, m.expense, m.net, evo.currency])
];
