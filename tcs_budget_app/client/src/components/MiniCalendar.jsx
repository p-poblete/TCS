import { Box, Sparkline } from './kit';
import { formatMoney } from '../utils/formatters';

// Mini calendario del Resumen (spec §Resumen, fila 3): próximos pagos y proyección de la liquidez (M11).
// Todo viene de GET /api/dashboard?include=projection (la misma proyección de Calendario); aquí solo se formatea.
const NEXT = 5;

export default function MiniCalendar({ projection, className = '', t, locale, search = '', navigate }) {
  const go = (to) => (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  const link = { href: `/calendario${search}`, onClick: go('/calendario') };
  const labels = { viewTable: t('kit.viewTable'), viewChart: t('kit.viewChart') };

  if (!projection) {
    return <Box className={className} title={t('summary.miniCalTitle')}><p className="note">{t('summary.miniCalUnavailable')}</p></Box>;
  }
  const cur = projection.currency;
  const money = (n) => formatMoney(n, cur, locale);
  const dayFmt = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const fmtDay = (d) => dayFmt.format(new Date(`${d}T00:00:00Z`));
  const approx = projection.estimated ? '≈ ' : '';
  const series = projection.series || [];
  const in30 = series[30];
  const pending = (projection.pending || []).slice(0, NEXT);
  const sign = (p) => (p.type === 'income' ? '+' : p.type === 'expense' ? '−' : '↔');

  const table = {
    caption: t('summary.miniCalTitle'),
    columns: [{ key: 'due', label: t('kit.thDate') }, { key: 'what', label: t('kit.thStep') }, { key: 'amount', label: t('kit.thValue'), align: 'right' }],
    rows: pending.map((p) => ({ key: `${p.template_id}|${p.period}`, due: fmtDay(p.due), what: p.description, amount: `${sign(p)} ${formatMoney(p.amount, p.currency, locale)}` }))
  };

  return (
    <Box className={className} title={t('summary.miniCalTitle')} table={pending.length ? table : null} labels={labels}>
      <div className="fig">
        <span className="mid num">{approx}{money(projection.liquidity)}</span>
        <span className="muted">{t('summary.miniCalNow')}</span>
      </div>
      {in30 && (
        <div className="mini-fc">
          <Sparkline values={series.map((p) => p.value)} width={160} height={28} color={projection.low ? 'var(--gasto)' : 'var(--text)'} ariaLabel={t('summary.miniCalAria')} />
          <span className="num">{approx}{money(in30.value)} <span className="muted">{t('summary.miniCal30')}</span></span>
        </div>
      )}
      {projection.low && <p className="note bad">{t('calendar.lowAt', { date: fmtDay(projection.low.date) })}</p>}
      {pending.length === 0 ? (
        <p className="note">{t('summary.miniCalEmpty')} <a className="link-more inline" {...link}>{t('reason.no_recurring')}</a></p>
      ) : (
        <>
          <p className="note exp-t">{t('summary.miniCalNext')}</p>
          <ul className="pos">
            {pending.map((p) => (
              <li key={`${p.template_id}|${p.period}`}>
                <a className="prow" {...link}>
                  <span className="pn"><span className="num muted">{fmtDay(p.due)}</span> {p.description}</span>
                  <span className="pa num">{sign(p)} {formatMoney(p.amount, p.currency, locale)}</span>
                </a>
              </li>
            ))}
          </ul>
          <a className="link-more" {...link}>{t('summary.miniCalMore')}</a>
        </>
      )}
    </Box>
  );
}
