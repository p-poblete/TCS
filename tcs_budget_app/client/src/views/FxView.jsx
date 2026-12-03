import { useEffect, useState } from 'react';
import { Box, CandleChart } from '../components/kit';
import { validateUsdThreshold } from '../utils/validators';

// Divisas (corte 12): velas semanales USD/PEN con los cierres diarios guardados (GET /api/fx/candles) y
// el umbral «USD ≥ X» de las preferencias. Las velas las calcula el servidor; aquí solo se muestran.
export default function FxView({ request, onChanged, t, locale }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [threshold, setThreshold] = useState('');
  const [thError, setThError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    request('/fx/candles?pair=USD-PEN')
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || t('fx.loadError'));
        if (alive) { setData(body); setError(''); }
      })
      .catch((err) => { if (alive) { setData(null); setError(err.message); } });
    request('/me/preferences').then((res) => res.json()).then((p) => { if (alive) setThreshold(p.usd_alert_threshold ? String(p.usd_alert_threshold) : ''); }).catch(() => {});
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async (e) => {
    e.preventDefault();
    setNotice('');
    const code = validateUsdThreshold(threshold);
    if (code) { setThError(t(code)); return; }
    setThError('');
    setBusy(true);
    try {
      const value = threshold.trim() === '' ? null : Number(threshold);
      const res = await request('/me/preferences', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usd_alert_threshold: value }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setThError(body.error || t('fx.alertSaveError')); return; }
      setNotice(value === null ? t('fx.alertCleared') : t('fx.alertSaved'));
      setTimeout(() => onChanged?.(), 600); // la alerta, si cruza, se evalúa en segundo plano
    } catch {
      setThError(t('fx.alertSaveError'));
    } finally {
      setBusy(false);
    }
  };

  const num = (n) => Number(n).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const fmtWeek = (d) => day.format(new Date(`${d}T00:00:00Z`));
  const candles = (data?.candles || []).map((c) => ({ ...c, month: c.week }));
  const table = {
    caption: t('fx.candlesTitle'),
    columns: [
      { key: 'week', label: t('fx.thWeek') },
      { key: 'open', label: t('fx.thOpen'), align: 'right' },
      { key: 'high', label: t('fx.thHigh'), align: 'right' },
      { key: 'low', label: t('fx.thLow'), align: 'right' },
      { key: 'close', label: t('fx.thClose'), align: 'right' },
      { key: 'days', label: t('fx.thDays'), align: 'right' }
    ],
    rows: candles.map((c) => ({
      key: c.week, week: `${fmtWeek(c.week)}${c.partial ? ` (${t('fx.partial')})` : ''}`,
      open: num(c.open), high: num(c.high), low: num(c.low), close: num(c.close), days: c.days
    }))
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>{t('nav.fx')}</h1>
          <p className="sub">{t('fx.subtitle')}</p>
        </div>
      </div>

      <div className="g">
        {error && <div className="alert-err" role="alert"><span aria-hidden="true">! </span>{error}</div>}

        {data && (
          <Box title={t('fx.candlesTitle')} meta={data.latest ? t('fx.latest', { date: data.latest.date }) : undefined}
            table={candles.length ? table : undefined} labels={{ viewTable: t('kit.viewTable'), viewChart: t('kit.viewChart') }}>
            {candles.length === 0 ? <p className="note">{t('fx.empty')}</p> : (
              <>
                <div className="fig"><span className="mid num">{num(data.latest.rate)}</span></div>
                <CandleChart
                  candles={candles} ariaLabel={t('fx.candlesAria')} hint={t('summary.chartHint')}
                  formatValue={num} formatAxis={(v) => v.toFixed(2)} formatMonth={fmtWeek}
                />
                {candles.some((c) => c.partial) && <p className="note">{t('fx.partialNote')}</p>}
              </>
            )}
          </Box>
        )}

        <Box
          title={t('fx.alertTitle')}
          toolbar={(
            <form className="lowform" onSubmit={save} noValidate>
              <label className="lbl" htmlFor="fx-th">{t('fx.alertLabel')}</label>
              <input id="fx-th" type="number" min="0" max="1000" step="0.0001" inputMode="decimal" className={`inp${thError ? ' err' : ''}`}
                value={threshold} onChange={(e) => setThreshold(e.target.value)} aria-invalid={Boolean(thError)} aria-describedby={thError ? 'fx-th-err' : undefined} />
              <button type="submit" className="btn" disabled={busy}>{t('fx.alertSave')}</button>
            </form>
          )}
        >
          {thError && <p id="fx-th-err" role="alert" className="bad ferr">{thError}</p>}
          {notice && <p role="status" className="good">{notice}</p>}
          <p className="note">{t('fx.alertHint')}</p>
        </Box>
      </div>
    </>
  );
}
