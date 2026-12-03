import { useState } from 'react';
import { AreaChart, Box, BulletBar, CandleChart, KpiStrip, Sparkline, Treemap, Waterfall } from '../components/kit';
import MiniCalendar from '../components/MiniCalendar';
import SetupChecklist from '../components/SetupChecklist';
import { formatMoney } from '../utils/formatters';
import { isMonthRange, monthPeriod } from '../utils/period';

const GROUPS = [
  { key: 'needs', nameKey: 'budgetRules.needs', limitKey: 'budgetRules.limit', alert: 'needsExceeded' },
  { key: 'wants', nameKey: 'budgetRules.wants', limitKey: 'budgetRules.limit', alert: 'wantsExceeded' },
  { key: 'savings', nameKey: 'budgetRules.savings', limitKey: 'budgetRules.target', alert: null }
];

// Resumen del corte 1: franja de indicadores y presupuesto 50/30/20 con el kit S5.
// Todas las cifras vienen de GET /api/budget; aquí solo se formatean.
const DASH = '—';

const RANGES = [['1M', '1M'], ['3M', '3M'], ['6M', '6M'], ['1A', '1A'], ['all', 'summary.allTime']];
const SEGMENT_FILL = ['var(--text)', 'var(--muted)', 'var(--faint)', 'var(--control)', 'var(--accent)'];

export default function SummaryView({ summary, dashboard, health, variation, catFlow, balances, projection, range, setRange, period, setPeriod, search = '', locale, t, navigate, request, onChanged }) {
  const [seriesKind, setSeriesKind] = useState('patrimony'); // Patrimonio (línea) | Liquidez (velas)
  const currency = dashboard?.currency || summary?.currency || 'PEN';
  const money = (n) => formatMoney(n, currency, locale);
  const go = (to) => (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  const link = { href: `/movimientos${search}`, onClick: go('/movimientos') };

  // Una métrica del servidor puede venir como { value: null, reason }: «—» + motivo traducido
  const metricText = (m) => (m && m.value !== null && m.value !== undefined ? money(m.value) : DASH);
  const reasonText = (m) => (m?.reason ? t(`reason.${m.reason}`) : '');
  const pct = new Intl.NumberFormat(locale, { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
  // Diferencia frente a M6 (la calcula el servidor); sin historial: «—» y el motivo
  const vsNote = (m) => {
    if (!dashboard) return undefined;
    if (m.value === null || m.value === undefined) return `${DASH} · ${reasonText(m)}`;
    return `${m.value > 0 ? '▲' : m.value < 0 ? '▼' : '='} ${pct.format(m.value)} % ${t('summary.vsM6')}`;
  };

  const flow = dashboard?.flow;
  const proj = dashboard?.projection;
  const kpis = [
    { key: 'income', label: t('metrics.totalIncome'), value: flow ? money(flow.income) : DASH, tone: 'good', note: dashboard && vsNote(dashboard.vsM6.income), ...link },
    { key: 'expenses', label: t('metrics.totalExpenses'), value: flow ? money(flow.expense) : DASH, tone: 'bad', note: dashboard && vsNote(dashboard.vsM6.expense), ...link },
    { key: 'balance', label: t('metrics.netBalance'), value: flow ? money(flow.net) : DASH, ...link },
    { key: 'avg', label: t('summary.avgDaily'), value: metricText(dashboard?.avgDailyExpense), note: reasonText(dashboard?.avgDailyExpense) || undefined },
    {
      key: 'projection',
      label: t('summary.projection'),
      value: proj ? metricText(proj) : DASH,
      note: dashboard ? (proj ? reasonText(proj) || undefined : t('summary.projectionOnlyCurrent')) : undefined
    }
  ];
  // M7–M9 (S7): misma franja, cada uno con su diferencia frente a la media de 3 meses
  const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const healthItem = (key, m, unit) => {
    const value = m && m.value !== null && m.value !== undefined ? `${num.format(m.value)}${unit}` : DASH;
    let note;
    if (health && m) {
      if (m.value === null || m.value === undefined) note = `${DASH} · ${reasonText(m)}`;
      else if (m.diff !== null && m.diff !== undefined) {
        const u = unit.trim() === '%' ? ` ${t('summary.pts')}` : ` ${unit.trim()}`;
        note = `${m.diff > 0 ? '▲' : m.diff < 0 ? '▼' : '='} ${pct.format(m.diff)}${u} ${t('summary.vsAvg3')}`;
      }
    }
    return { key, label: t(`summary.${key}`), value, note };
  };
  kpis.push(
    healthItem('savingsRate', health?.savingsRate, ' %'),
    healthItem('cushion', health?.cushion, ` ${t('summary.monthsUnit')}`),
    healthItem('debtToIncome', health?.debtToIncome, ' %'),
    // M10 (S7): % de fijos; sin recurrentes enlaza al Calendario para añadirlos
    { ...healthItem('fixedShare', health?.fixedShare, ' %'), href: `/calendario${search}`, onClick: go('/calendario') }
  );

  // Un «—» siempre lleva su motivo a la vista (no solo en un title): sin motivo del servidor, «Sin datos»
  kpis.forEach((k) => { if (k.value === DASH && !k.note && dashboard) k.note = t('reason.no_data'); });

  // Patrimonio (M3) y posiciones (M2): todo viene de GET /api/analytics/balances
  const base = balances?.currency || currency;
  const baseMoney = (n) => formatMoney(n, base, locale);
  const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
  const dateFmt = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
  const monthFmt = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const fmtDate = (d) => dateFmt.format(new Date(`${d}T00:00:00Z`));
  const approx = balances?.estimated ? '≈ ' : '';
  const net = balances?.net;
  const change = net?.change;
  const shown = (balances?.accounts || []).filter((a) => !a.archived || a.balance !== 0);
  const goMonth = (date) => setPeriod?.(monthPeriod(date.slice(0, 7)));
  const goAccounts = { href: `/cuentas${search}`, onClick: go('/cuentas') };

  const patrimonyTable = net && {
    caption: t('summary.patrimony'),
    columns: [{ key: 'date', label: t('kit.thDate') }, { key: 'value', label: t('kit.thValue'), align: 'right' }],
    rows: net.series.map((p) => ({ key: p.date, date: fmtDate(p.date), value: `${approx}${baseMoney(p.value)}` }))
  };
  // Velas de liquidez (M4): el servidor calcula apertura, cierre, máximo y mínimo de cada mes
  const candles = balances?.liquidity?.candles || [];
  const liqNow = balances?.liquidity;
  const fmtMonth = (ym) => new Intl.DateTimeFormat(locale, { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`));
  const candleTable = candles.length ? {
    caption: t('summary.liquidityTitle'),
    columns: [
      { key: 'month', label: t('kit.thMonth') }, { key: 'open', label: t('kit.thOpen'), align: 'right' },
      { key: 'close', label: t('kit.thClose'), align: 'right' }, { key: 'high', label: t('kit.thHigh'), align: 'right' },
      { key: 'low', label: t('kit.thLow'), align: 'right' }
    ],
    rows: candles.map((c) => ({ key: c.month, month: fmtMonth(c.month), open: baseMoney(c.open), close: baseMoney(c.close), high: baseMoney(c.high), low: baseMoney(c.low) }))
  } : null;
  const seriesGroup = (
    <div className="rngs srs" role="group" aria-label={t('summary.series')}>
      {[['patrimony', 'summary.seriesPatrimony'], ['liquidity', 'summary.seriesLiquidity']].map(([k, label]) => (
        <button key={k} type="button" className="rng" aria-pressed={seriesKind === k} onClick={() => setSeriesKind(k)}>{t(label)}</button>
      ))}
    </div>
  );

  // Cascada (R9): el patrimonio final es el mismo del gráfico y del balance
  const wfLabel = { initial: 'wfInitial', income: 'wfIncome', needs: 'wfNeeds', wants: 'wfWants', savings: 'wfSavings', adjustments: 'wfAdjustments', openings: 'wfOpenings', fx: 'wfFx', final: 'wfFinal' };
  const wfLink = { needs: '/movimientos', wants: '/movimientos', savings: '/movimientos', income: '/movimientos', adjustments: '/movimientos', fx: '/cuentas', openings: '/cuentas' };
  const wfMoney = (n) => formatMoney(n, variation?.currency || base, locale);
  const wfSteps = (variation?.steps || []).map((st) => ({
    ...st, label: t(`summary.${wfLabel[st.key]}`),
    ...(wfLink[st.key] ? { href: `${wfLink[st.key]}${search}`, onClick: go(wfLink[st.key]) } : {})
  }));
  const cascadeEmpty = variation && variation.steps.every((st) => st.value === 0);
  const wfTable = variation && {
    caption: t('summary.cascade'),
    columns: [{ key: 'step', label: t('kit.thStep') }, { key: 'value', label: t('kit.thValue'), align: 'right' }],
    rows: wfSteps.map((st) => ({ key: st.key, step: st.label, value: wfMoney(st.value) }))
  };

  const positionsTable = balances && {
    caption: t('summary.positions'),
    columns: [
      { key: 'name', label: t('kit.thAccount') },
      { key: 'cur', label: t('kit.thCurrency') },
      { key: 'bal', label: t('kit.thBalance'), align: 'right' },
      { key: 'base', label: t('kit.thInBase'), align: 'right' },
      { key: 'share', label: t('kit.thShare'), align: 'right' }
    ],
    rows: [
      ...shown.map((a) => ({ key: `a${a.id}`, name: a.name, cur: a.currency, bal: formatMoney(a.balance, a.currency, locale), base: a.value === null ? DASH : `${approx}${baseMoney(a.value)}`, share: DASH })),
      ...balances.exposure.map((e) => ({ key: `e${e.currency}`, name: `${t('summary.exposure')} · ${e.currency}`, cur: e.currency, bal: formatMoney(e.amount, e.currency, locale), base: `${approx}${baseMoney(e.value)}`, share: `${e.share.toLocaleString(locale, { maximumFractionDigits: 1 })} %` }))
    ]
  };
  // Mapa de categorías (M1 por categoría): clic → Movimientos de esa categoría y período (S4)
  const flowMoney = (n) => formatMoney(n, catFlow?.currency || currency, locale);
  const mapCats = (catFlow?.categories || []).filter((c) => c.expense > 0 && c.id);
  const catName = (c) => (c.isDefault ? `${t('summary.uncategorized')} · ${t(`budgetRules.${c.group}`)}` : c.name);
  const catHref = (c) => `/movimientos${search}${search ? '&' : '?'}category=${c.id}`;
  const deltaText = (c) => (c.vsM6 === null || c.vsM6 === undefined ? DASH : `${c.vsM6 > 0 ? '▲' : c.vsM6 < 0 ? '▼' : '='} ${pct.format(c.vsM6)} %`);
  const treeItems = mapCats.map((c) => ({
    key: c.id, id: c.id, name: catName(c), value: c.expense, delta: c.vsM6, amount: flowMoney(c.expense), href: catHref(c),
    ariaLabel: t('summary.mapCell', { name: catName(c), amount: flowMoney(c.expense), delta: deltaText(c) })
  }));
  const mapTable = catFlow && {
    caption: t('summary.map'),
    columns: [
      { key: 'name', label: t('kit.thCategory') },
      { key: 'spent', label: t('kit.thSpent'), align: 'right' },
      { key: 'share', label: t('kit.thShareExp'), align: 'right' },
      { key: 'delta', label: t('kit.thVsM6'), align: 'right' }
    ],
    rows: mapCats.map((c) => ({
      key: c.id, name: catName(c), spent: flowMoney(c.expense),
      share: c.share === null ? DASH : `${c.share.toLocaleString(locale, { maximumFractionDigits: 1 })} %`, delta: deltaText(c)
    }))
  };
  const rangeGroup = (
    <div className="rngs" role="group" aria-label={t('summary.range')}>
      {RANGES.map(([value, label]) => (
        <button key={value} type="button" className="rng" aria-pressed={range === value} onClick={() => setRange(value)}>
          {label.includes('.') ? t(label) : label}
        </button>
      ))}
    </div>
  );

  const rows = summary ? GROUPS.map((g) => ({
    ...g,
    name: t(g.nameKey),
    limitLabel: t(g.limitKey),
    spent: summary.spent[g.key],
    limit: summary.targets[g.key],
    pct: summary.usagePercentages[g.key],
    exceeded: g.alert ? Boolean(summary.alerts?.[g.alert]) : false
  })) : [];

  const table = {
    caption: t('summary.budgetTitle'),
    columns: [
      { key: 'name', label: t('kit.thCategory') },
      { key: 'spent', label: t('kit.thSpent'), align: 'right' },
      { key: 'limit', label: t('kit.thLimit'), align: 'right' },
      { key: 'pct', label: t('kit.thUsed'), align: 'right' }
    ],
    rows: rows.map((r) => ({ key: r.key, name: r.name, spent: money(r.spent), limit: money(r.limit), pct: `${r.pct}%` }))
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>{t('nav.summary')}</h1>
          <p className="sub">{t('summary.subtitle')}</p>
        </div>
      </div>

      <div className="g">
        <SetupChecklist setup={dashboard?.setup} t={t} search={search} navigate={navigate} request={request} onChanged={onChanged} />

        <KpiStrip title={t('summary.kpiTitle')} items={kpis} />

        {balances && net && shown.length === 0 && (
          <Box title={t('summary.patrimony')}>
            <p className="note">{t('summary.patrimonyEmpty')} <a className="link-more inline" {...goAccounts}>{t('summary.addAccount')}</a></p>
          </Box>
        )}

        {balances && net && shown.length > 0 && (
          seriesKind === 'liquidity' ? (
            <Box title={t('summary.liquidityTitle')} toolbar={<>{seriesGroup}{rangeGroup}</>} table={candleTable} labels={{ viewTable: t('kit.viewTable'), viewChart: t('kit.viewChart') }}>
              <div className="fig">
                <span className="mid num">{approx}{baseMoney(liqNow.value)}</span>
              </div>
              {candles.length > 0 && (
                <CandleChart
                  candles={candles} ariaLabel={t('summary.candlesAria')} hint={t('summary.chartHint')}
                  formatValue={baseMoney} formatAxis={(v) => compact.format(v)} formatMonth={fmtMonth}
                />
              )}
              <p className="note">{t('summary.liquidityNote')}</p>
            </Box>
          ) : (
          <Box title={t('summary.patrimony')} toolbar={<>{seriesGroup}{rangeGroup}</>} table={patrimonyTable} labels={{ viewTable: t('kit.viewTable'), viewChart: t('kit.viewChart') }}>
            <div className="fig">
              <span className="mid num">{approx}{baseMoney(net.value)}</span>
              {change && (
                <span className={`num ${change.value > 0 ? 'good' : change.value < 0 ? 'bad' : 'muted'}`}>
                  {change.value > 0 ? '▲' : change.value < 0 ? '▼' : '='} {baseMoney(Math.abs(change.value))}
                  {change.pct !== null && change.pct !== undefined ? ` (${change.pct.toLocaleString(locale, { maximumFractionDigits: 1 })} %)` : ''}
                  <span className="muted"> {t('summary.change')}</span>
                </span>
              )}
            </div>
            <AreaChart
              series={net.series} estimated={balances.estimated} ariaLabel={`${t('summary.patrimony')}, ${fmtDate(net.series[0].date)} – ${fmtDate(net.series[net.series.length - 1].date)}`}
              hint={t('summary.chartHint')} formatValue={baseMoney} formatAxis={(v) => compact.format(v)} formatDate={fmtDate}
              onSelect={goMonth} selectLabel={(d) => t('summary.openMonth', { month: monthFmt.format(new Date(`${d.slice(0, 7)}-01T00:00:00Z`)) })}
            />
            <p className="note">{t('summary.chartHint')}{balances.estimated ? ` · ${t('summary.estimatedFx')}` : ''}</p>
          </Box>
          )
        )}

        {variation && (
          cascadeEmpty ? (
            <Box title={t('summary.cascade')}>
              <p className="note">{t('summary.cascadeEmpty')} <a className="link-more inline" {...goAccounts}>{t('summary.addAccount')}</a></p>
            </Box>
          ) : (
            <Box title={t('summary.cascade')} table={wfTable} labels={{ viewTable: t('kit.viewTable'), viewChart: t('kit.viewChart') }}>
              <Waterfall steps={wfSteps} formatValue={wfMoney} ariaLabel={t('summary.cascadeAria')} />
              <p className="note">{t('summary.cascadeNote')}{variation.estimated ? ` · ${t('summary.estimatedFx')}` : ''}</p>
            </Box>
          )
        )}

        {!isMonthRange(period.from, period.to) ? (
          <Box className="half" title={t('summary.budgetTitle')}>
            <p><strong>{t('summary.budgetMonthly')}</strong></p>
            <p className="sub">{t('summary.budgetMonthlyHint')}</p>
          </Box>
        ) : summary && (
        <Box className="half" title={t('summary.budgetTitle')} table={table} labels={{ viewTable: t('kit.viewTable'), viewChart: t('kit.viewChart') }}>
          {rows.map((r) => (
            <div key={r.key} className={`bb${r.exceeded ? ' over' : ''}`}>
              <div className="bb-head">
                <span className="bb-name">{r.name}</span>
                <span className="bb-pct">{r.pct}%{r.exceeded ? ` ▲ ${t('summary.exceeded')}` : ''}</span>
              </div>
              <BulletBar value={r.spent} limit={r.limit} exceeded={r.exceeded} ariaLabel={`${r.name}: ${r.pct}%`} />
              <div className="bb-amt">{money(r.spent)} · {r.limitLabel}: {money(r.limit)}</div>
            </div>
          ))}
          {dashboard?.setup && !dashboard.setup.steps.income && (
            <p className="note">{t('summary.budgetNoIncome')} <a className="link-more inline" href={`/presupuesto${search}`} onClick={go('/presupuesto')}>{t('summary.budgetSetIncome')}</a></p>
          )}
        </Box>
        )}

        <MiniCalendar className="half" projection={projection} t={t} locale={locale} search={search} navigate={navigate} />

        {catFlow && (
          <Box className="half" title={t('summary.map')} table={mapTable} labels={{ viewTable: t('kit.viewTable'), viewChart: t('kit.viewChart') }}>
            {treeItems.length === 0 ? (
              <p className="note">{t('summary.mapEmpty')}</p>
            ) : (
              <>
                <Treemap items={treeItems} ariaLabel={t('summary.mapAria')} onSelect={(c) => navigate('/movimientos', `${search}${search ? '&' : '?'}category=${c.id}`)} />
                <p className="note tm-leg">{t('summary.mapHint')}</p>
              </>
            )}
          </Box>
        )}

        {balances && (
          <Box className="half" title={t('summary.positions')} table={positionsTable} labels={{ viewTable: t('kit.viewTable'), viewChart: t('kit.viewChart') }}>
            {shown.length === 0 ? (
              <p className="note">{t('summary.noAccounts')} <a className="link-more" {...goAccounts}>{t('summary.addAccount')}</a></p>
            ) : (
              <>
                <ul className="pos">
                  {shown.map((a) => (
                    <li key={a.id}>
                      <a className="prow" {...{ href: `/cuentas${search}`, onClick: go('/cuentas') }}>
                        <span className="pn">{a.name}<span className="chip">{a.kind === 'credit' ? t('summary.liability') : a.currency}</span></span>
                        <Sparkline values={a.series.map((p) => p.value)} width={96} height={22} ariaLabel={`${a.name}`} />
                        <span className="pa num">
                          {formatMoney(a.balance, a.currency, locale)}
                          {a.currency !== base && a.value !== null && <span className="muted"> ≈ {baseMoney(a.value)}</span>}
                        </span>
                      </a>
                      {a.allocated > 0 && <p className="note pavail">{t('summary.available', { amount: formatMoney(a.available, a.currency, locale) })}</p>}
                    </li>
                  ))}
                </ul>
                <div className="prow tot"><span className="pn"><b>{t('summary.patrimony')}</b></span><span className="pa num"><b>{approx}{baseMoney(net.value)}</b></span></div>
                <div className="prow"><span className="pn">{t('summary.liquidity')}</span><span className="pa num">{baseMoney(balances.liquidity.value)}</span></div>
                <div className="prow"><span className="pn">{t('summary.reserve')}</span><span className="pa num">{baseMoney(balances.reserve.value)}</span></div>
                <p className="note exp-t">{t('summary.exposure')}</p>
                <svg className="expbar" height="8" role="img" focusable="false"
                  aria-label={balances.exposure.map((e) => `${e.currency} ${e.share} %`).join(', ')}>
                  {balances.exposure.map((e, i) => {
                    const before = balances.exposure.slice(0, i).reduce((acc, x) => acc + x.share, 0);
                    return <rect key={e.currency} x={`${before}%`} y="0" width={`${e.share}%`} height="8" strokeWidth="1" style={{ fill: SEGMENT_FILL[i % SEGMENT_FILL.length], stroke: 'var(--surface)' }} />;
                  })}
                </svg>
                <ul className="legp">
                  {balances.exposure.map((e, i) => (
                    <li key={e.currency}>
                      <i className="sw" style={{ background: SEGMENT_FILL[i % SEGMENT_FILL.length] }} aria-hidden="true" />
                      <span>{e.currency}</span>
                      <b className="num">{approx}{baseMoney(e.value)} · {e.share.toLocaleString(locale, { maximumFractionDigits: 1 })} %</b>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Box>
        )}
      </div>
    </>
  );
}
