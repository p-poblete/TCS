import { addMonths, isMonthRange, localDay, monthPeriod } from '../utils/period';

// Selector del período global: mes (por defecto) o rango de días. Escribe en la URL vía setPeriod.
export default function PeriodBar({ period, setPeriod, t, locale }) {
  const isRange = !period.p;
  const ym = period.from.slice(0, 7);
  const raw = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' })
    .format(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1, 1));
  const label = raw.charAt(0).toLocaleUpperCase(locale) + raw.slice(1);
  const nowYm = localDay().slice(0, 7);

  const setFrom = (v) => v && setPeriod({ from: v, to: v > period.to ? v : period.to, p: null });
  const setTo = (v) => v && setPeriod({ from: v < period.from ? v : period.from, to: v, p: null });

  return (
    <div className="period" role="group" aria-label={t('period.label')}>
      {isRange ? (
        <>
          <label className="period-f">
            <span className="sub">{t('period.from')}</span>
            <input type="date" className="inp" value={period.from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="period-f">
            <span className="sub">{t('period.to')}</span>
            <input type="date" className="inp" value={period.to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button type="button" className="btn" onClick={() => setPeriod(monthPeriod(isMonthRange(period.from, period.to) ? ym : nowYm))}>
            {t('period.useMonth')}
          </button>
        </>
      ) : (
        <>
          <button type="button" className="btn" aria-label={t('period.prev')} onClick={() => setPeriod(monthPeriod(addMonths(ym, -1)))}>‹</button>
          <strong className="period-m" aria-live="polite">{label}</strong>
          <button type="button" className="btn" aria-label={t('period.next')} onClick={() => setPeriod(monthPeriod(addMonths(ym, 1)))}>›</button>
          {ym !== nowYm && (
            <button type="button" className="btn" onClick={() => setPeriod(monthPeriod(nowYm))}>{t('period.thisMonth')}</button>
          )}
          <button type="button" className="btn" onClick={() => setPeriod({ from: period.from, to: period.to, p: null })}>{t('period.useRange')}</button>
        </>
      )}
    </div>
  );
}
