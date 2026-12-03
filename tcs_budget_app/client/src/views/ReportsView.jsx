import { useCallback, useEffect, useRef, useState } from 'react';
import { Box } from '../components/kit';
import { formatMoney } from '../utils/formatters';
import { addMonths, monthBounds } from '../utils/period';
import { downloadCsv, statementCsvRows, evolutionCsvRows } from '../utils/csv';

const DASH = '—';
const GROUPS = ['needs', 'wants', 'savings'];

// Informes (corte 6): estado de resultados del período y evolución de 12 meses, ambos exportables a CSV.
// Todas las cifras vienen de GET /api/analytics/flow; aquí solo se formatean.
export default function ReportsView({ period, baseCurrency, version, request, t, locale, navigate, search = '' }) {
  const [stmt, setStmt] = useState(null);
  const [evo, setEvo] = useState(null);
  const [bal, setBal] = useState(null); // balance a fin de período (R9)
  const [error, setError] = useState('');

  const endMonth = period.to.slice(0, 7);
  const evoFrom = monthBounds(addMonths(endMonth, -11)).from;
  const evoTo = monthBounds(endMonth).to;

  useEffect(() => {
    let alive = true;
    const get = async (qs) => {
      const res = await request(`/analytics/flow?currency=${baseCurrency}&${qs}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || t('reports.loadError'));
      return body;
    };
    const getVar = async () => {
      const res = await request(`/analytics/variation?currency=${baseCurrency}&from=${period.from}&to=${period.to}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || t('reports.loadError'));
      return body;
    };
    Promise.all([get(`from=${period.from}&to=${period.to}&by=category`), get(`from=${evoFrom}&to=${evoTo}&by=month`), getVar()])
      .then(([s, e, v]) => { if (alive) { setStmt(s); setEvo(e); setBal(v); setError(''); } })
      .catch((err) => { if (alive) setError(err.message); });
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period.from, period.to, baseCurrency, version]);

  const cur = stmt?.currency || baseCurrency;
  const money = (n) => (n === null || n === undefined ? DASH : formatMoney(n, cur, locale));
  const pctFmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
  const vs = (value, base) => (base === null || base === undefined || base <= 0 ? null : ((value - base) / base) * 100);
  const vsText = (value, base) => { const d = vs(value, base); return d === null ? DASH : `${pctFmt.format(d)} %`; };
  const monthFmt = new Intl.DateTimeFormat(locale, { month: 'short', year: '2-digit', timeZone: 'UTC' });
  const monthLabel = (ym) => monthFmt.format(new Date(`${ym}-01T00:00:00Z`));
  const catName = (c) => (c.isDefault ? `${t('summary.uncategorized')}` : c.name);

  const s = stmt?.statement;
  const rows = [];
  if (s) {
    rows.push({ key: 'income', kind: 'grp', name: t('metrics.totalIncome'), value: s.income.value, previous: s.income.previous, m6: s.income.m6 });
    GROUPS.forEach((g) => {
      const grp = s.groups.find((x) => x.key === g);
      if (!grp || (grp.expense === 0 && grp.previous === 0 && !grp.m6)) return;
      rows.push({ key: `g-${g}`, kind: 'grp', name: t(`budgetRules.${g}`), value: grp.expense, previous: grp.previous, m6: grp.m6 });
      grp.categories.filter((c) => c.expense || c.previous || c.m6).forEach((c) => rows.push({
        key: `c-${c.id ?? g}`, kind: 'sub', name: catName(c), value: c.expense, previous: c.previous, m6: c.m6, categoryId: c.id
      }));
    });
    rows.push({ key: 'expense', kind: 'tot', name: t('metrics.totalExpenses'), value: s.expense.value, previous: s.expense.previous, m6: s.expense.m6 });
    rows.push({ key: 'net', kind: 'tot', name: t('metrics.netBalance'), value: s.net, previous: Math.round((s.income.previous - s.expense.previous) * 100) / 100, m6: s.income.m6 === null ? null : Math.round((s.income.m6 - s.expense.m6) * 100) / 100 });
  }

  const exportStatement = () => {
    if (!s) return;
    downloadCsv(`estado-resultados-${period.from}_${period.to}.csv`, statementCsvRows(rows, vs, cur));
  };
  const exportEvolution = () => {
    if (!evo) return;
    downloadCsv(`evolucion-12-meses-${evoFrom.slice(0, 7)}_${endMonth}.csv`, evolutionCsvRows(evo));
  };

  const goMonth = (ym) => navigate('/informes', `?p=${ym}`);
  const toMovements = (id) => navigate('/movimientos', `${search}${search ? '&' : '?'}category=${id}`);

  // Evolución: barras de gasto (relleno) con el ingreso como contorno. El viewBox sigue el ancho real
  // del contenedor para que el texto del eje no se escale con el SVG.
  const [W, setW] = useState(720);
  const roRef = useRef(null);
  const evoRef = useCallback((el) => {
    roRef.current?.disconnect();
    roRef.current = null;
    if (!el) return;
    const measure = () => { if (el.clientWidth) setW(el.clientWidth); };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      roRef.current = new ResizeObserver(measure);
      roRef.current.observe(el);
    }
  }, []);
  const H = 200;
  const padB = 22;
  const months = evo?.months || [];
  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.expense]));
  const slot = W / Math.max(months.length, 1);
  const barH = (v) => ((H - padB - 8) * v) / max;
  const evoTable = evo && {
    caption: t('reports.evolution'),
    columns: [
      { key: 'month', label: t('kit.thMonth') }, { key: 'income', label: t('metrics.totalIncome'), align: 'right' },
      { key: 'expense', label: t('metrics.totalExpenses'), align: 'right' }, { key: 'net', label: t('metrics.netBalance'), align: 'right' }
    ],
    rows: months.map((m) => ({ key: m.month, month: monthLabel(m.month), income: money(m.income), expense: money(m.expense), net: money(m.net) }))
  };
  const labels = { viewTable: t('kit.viewTable'), viewChart: t('kit.viewChart') };

  return (
    <>
      <div className="head">
        <div>
          <h1>{t('nav.reports')}</h1>
          <p className="sub">{t('reports.subtitle')}</p>
        </div>
      </div>
      {error && <div className="alert-err" role="alert"><span aria-hidden="true">! </span>{error}</div>}
      <div className="g">
        <Box title={t('reports.statement')} actions={<button type="button" className="btn" onClick={exportStatement} disabled={!s}>{t('reports.exportCsv')}</button>}>
          {!s ? <p className="note">{t('reports.loading')}</p> : (
            <div className="rep-scroll">
              <table className="rep-table">
                <caption className="sr">{t('reports.statement')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('kit.thCategory')}</th>
                    <th scope="col" className="r">{t('reports.period')}</th>
                    <th scope="col" className="r">{t('reports.previous')}</th>
                    <th scope="col" className="r">{t('reports.vsPrevious')}</th>
                    <th scope="col" className="r">{t('reports.avg3')}</th>
                    <th scope="col" className="r">{t('reports.vsAvg')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className={r.kind}>
                      <td>
                        {r.categoryId ? (
                          <a className="link-more" href={`/movimientos${search}${search ? '&' : '?'}category=${r.categoryId}`}
                            onClick={(e) => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); toMovements(r.categoryId); } }}>{r.name}</a>
                        ) : r.name}
                      </td>
                      <td className="r">{money(r.value)}</td>
                      <td className="r">{money(r.previous)}</td>
                      <td className="r">{vsText(r.value, r.previous)}</td>
                      <td className="r">{money(r.m6)}</td>
                      <td className="r">{vsText(r.value, r.m6)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {s && <p className="note">{s.monthsAveraged ? t('reports.avgNote', { n: s.monthsAveraged }) : t('reports.noHistory')}</p>}
        </Box>

        <Box title={`${t('reports.balance')} · ${t('reports.balanceAt')}`} meta={bal?.balance?.date}>
          {!bal ? <p className="note">{t('reports.loading')}</p> : (() => {
            const bm = (n) => formatMoney(n, bal.currency, locale);
            const row = (a) => <li key={a.id}><span>{a.name}</span><span className="num">{a.value === null ? DASH : bm(a.value)}</span></li>;
            return (
              <>
                <div className="bal-g">
                  <h3>{t('reports.assets')}</h3>
                  {bal.balance.assets.map((g) => (
                    <ul key={g.kind} className="bal-l" aria-label={t(`reports.assetKind.${g.kind}`)}>
                      {g.accounts.map(row)}
                      <li className="sub"><span>{t(`reports.assetKind.${g.kind}`)}</span><span className="num">{bm(g.total)}</span></li>
                    </ul>
                  ))}
                </div>
                <div className="bal-g">
                  <h3>{t('reports.liabilities')}</h3>
                  <ul className="bal-l">
                    {bal.balance.liabilities.accounts.map(row)}
                    <li className="sub"><span>{t('reports.liabilities')}</span><span className="num">{bm(bal.balance.liabilities.total)}</span></li>
                  </ul>
                </div>
                <ul className="bal-l"><li className="sub"><span>{t('reports.netWorth')}</span><span className="num">{bm(bal.balance.net)}</span></li></ul>
              </>
            );
          })()}
        </Box>

        <Box title={t('reports.evolution')} table={evoTable} labels={labels}
          actions={<button type="button" className="btn" onClick={exportEvolution} disabled={!evo}>{t('reports.exportCsv')}</button>}>
          {!evo ? <p className="note">{t('reports.loading')}</p> : (
            <>
              <svg ref={evoRef} className="evo" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={t('reports.evolutionAria')} focusable="false">
                <line x1="0" x2={W} y1={H - padB} y2={H - padB} stroke="var(--muted)" />
                {months.map((m, i) => {
                  const x = i * slot;
                  const bw = slot * 0.3;
                  const label = t('reports.monthCell', { month: monthLabel(m.month), income: money(m.income), expense: money(m.expense) });
                  return (
                    <a key={m.month} href={`/informes?p=${m.month}`} aria-label={label}
                      onClick={(e) => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); goMonth(m.month); } }}>
                      <title>{label}</title>
                      <rect x={x} y="0" width={slot} height={H} fill="transparent" />
                      <rect className="ei" x={x + slot * 0.18} y={H - padB - barH(m.income)} width={bw} height={Math.max(barH(m.income), 0)} rx="2" />
                      <rect className="eg" x={x + slot * 0.18 + bw + 3} y={H - padB - barH(m.expense)} width={bw} height={Math.max(barH(m.expense), 0)} rx="2" />
                      {(slot >= 52 || (months.length - 1 - i) % Math.ceil(52 / slot) === 0) && (
                        <text className="a" x={x + slot / 2} y={H - 6} textAnchor="middle">{monthLabel(m.month)}</text>
                      )}
                    </a>
                  );
                })}
              </svg>
              <p className="note">{t('reports.evolutionHint')}</p>
            </>
          )}
        </Box>
      </div>
    </>
  );
}
