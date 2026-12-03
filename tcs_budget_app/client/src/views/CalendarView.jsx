import { useEffect, useRef, useState } from 'react';
import { AreaChart, Box, KpiStrip } from '../components/kit';
import { formatMoney } from '../utils/formatters';

const DASH = '—';
const TYPES = ['expense', 'income', 'transfer'];
const emptyForm = { description: '', type: 'expense', amount: '', account_id: '', to_account_id: '', category_id: '', day_of_month: '1' };

// Calendario (S7, R10): un solo lugar para el pasado (gasto por día, M1) y el futuro (recurrentes pendientes
// con Confirmar y Omitir, saldo previsto M11) más las plantillas. Todas las cifras las calcula el servidor
// (GET /api/analytics/calendar y /api/recurring); aquí solo se formatean y se confirman u omiten pagos.
export default function CalendarView({ period, baseCurrency, version, accounts, categories, request, onChanged, t, locale, navigate }) {
  const month = period.p || period.from.slice(0, 7);
  const [data, setData] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tick, setTick] = useState(0);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  const [confirmDelete, setConfirmDelete] = useState(null);
  const errRef = useRef(null);
  const formBtn = useRef(null);

  useEffect(() => {
    let alive = true;
    const get = async (route) => {
      const res = await request(route);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || t('calendar.loadError'));
      return body;
    };
    Promise.all([get(`/analytics/calendar?month=${month}&currency=${baseCurrency}`), get('/recurring')])
      .then(([cal, list]) => { if (alive) { setData(cal); setTemplates(list); setError(''); } })
      .catch((err) => { if (alive) setError(err.message); });
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, baseCurrency, version, tick]);

  useEffect(() => { if (error) errRef.current?.focus(); }, [error]);

  const cur = data?.currency || baseCurrency;
  const money = (n) => (n === null || n === undefined ? DASH : formatMoney(n, cur, locale));
  const moneyIn = (n, c) => formatMoney(n, c, locale);
  const dateFmt = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const shortFmt = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const fmtDay = (d) => dateFmt.format(new Date(`${d}T00:00:00Z`));
  const fmtShort = (d) => shortFmt.format(new Date(`${d}T00:00:00Z`));
  const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
  const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const statusText = (s) => t(`calendar.${s}`);
  const typeText = (k) => t(`calendar.types.${k}`);
  const reload = () => { setTick((n) => n + 1); onChanged?.(); };

  // Día elegido: por defecto hoy (si está en el mes) o el primero
  const days = data?.days || [];
  const activeDay = days.find((d) => d.day === selected) || days.find((d) => d.state === 'today') || days[0] || null;

  // Cuadrícula L–D: huecos antes del día 1
  const lead = days.length ? (new Date(`${days[0].day}T00:00:00Z`).getUTCDay() + 6) % 7 : 0;
  const weekdayFmt = new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' });
  const weekdays = Array.from({ length: 7 }, (_, i) => weekdayFmt.format(new Date(Date.UTC(2024, 0, 1 + i)))); // 1 ene 2024 = lunes
  const heat = (d) => (d.expense > 0 && data.maxExpense > 0 ? Math.max(0.12, d.expense / data.maxExpense) : 0);

  const cellLabel = (d) => {
    if (d.state === 'future') {
      const n = d.items.length;
      return n === 0 ? fmtDay(d.day) : n === 1 ? t('calendar.cellOne', { date: fmtDay(d.day) }) : t('calendar.cellFuture', { date: fmtDay(d.day), count: n });
    }
    return t('calendar.cell', { date: fmtDay(d.day), expense: money(d.expense || 0) });
  };

  // Franja del mes: M10 (% de fijos) y la proyección de saldo M11
  const fixed = data?.fixed;
  const series = data?.projection?.series || [];
  const next14 = series.slice(0, 15);
  const minNext = next14.length ? next14.reduce((m, p) => (p.value < m.value ? p : m), next14[0]) : null;
  const low = data?.projection?.low;
  const kpis = data ? [
    {
      key: 'fixed', label: t('calendar.fixedTitle'),
      value: fixed && fixed.value !== null && fixed.value !== undefined ? `${num.format(fixed.value)} %` : DASH,
      note: fixed && fixed.value !== null && fixed.value !== undefined
        ? t('calendar.fixedNote', { confirmed: money(fixed.confirmed), pending: money(fixed.pending) })
        : `${DASH} · ${t(`reason.${fixed?.reason || 'no_data'}`)}`
    },
    { key: 'fixedAmount', label: t('calendar.fixedAmount'), value: money(fixed?.amount ?? 0) },
    { key: 'liq', label: t('calendar.liquidityNow'), value: money(data.projection.liquidity) },
    {
      key: 'min', label: t('calendar.minForecast'), value: minNext ? money(minNext.value) : DASH,
      tone: low ? 'bad' : '', note: low ? t('calendar.lowAt', { date: fmtShort(low.date) }) : t('calendar.okNote'), noteTone: low ? 'bad' : ''
    },
    { key: 'end', label: t('calendar.endForecast'), value: series.length ? money(series[series.length - 1].value) : DASH }
  ] : [];

  const forecastTable = series.length ? {
    caption: t('calendar.forecastTitle'),
    columns: [{ key: 'date', label: t('kit.thDate') }, { key: 'value', label: t('calendar.forecastCol'), align: 'right' }],
    rows: series.map((p) => ({ key: p.date, date: fmtDay(p.date), value: money(p.value) }))
  } : null;
  const gridTable = days.length ? {
    caption: t('calendar.gridTitle'),
    columns: [
      { key: 'date', label: t('kit.thDate') },
      { key: 'expense', label: t('calendar.dayExpense'), align: 'right' },
      { key: 'balance', label: t('calendar.balanceForecast'), align: 'right' },
      { key: 'items', label: t('calendar.pendingTitle') }
    ],
    rows: days.map((d) => ({
      key: d.day, date: fmtDay(d.day), expense: d.expense === undefined ? DASH : money(d.expense),
      balance: d.balance === null ? DASH : money(d.balance),
      items: d.items.map((i) => `${i.description} (${statusText(i.status)})`).join(', ') || DASH
    }))
  } : null;
  const tableLabels = { viewTable: t('kit.viewTable'), viewChart: t('kit.viewChart') };

  const write = async (route, init, okMessage) => {
    setError('');
    setBusy(true);
    try {
      const res = await request(route, { ...init, headers: { 'Content-Type': 'application/json' } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || t('calendar.loadError'));
      setNotice(okMessage || '');
      reload();
      return body;
    } catch (err) {
      setError(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const act = (kind, item, monthOfItem) => write(
    `/recurring/${item.template_id}/${kind}`,
    { method: 'POST', body: JSON.stringify({ period: monthOfItem }) },
    t(kind === 'confirm' ? 'calendar.confirmedDone' : 'calendar.skippedDone', { name: item.description })
  );

  const itemRow = (item, itemMonth, key) => (
    <li key={key} className={`crow${item.overdue ? ' over' : ''}`}>
      <div className="cn">
        <b>{item.description}</b>
        <span className="chip">{typeText(item.type)}</span>
        {item.status && item.status !== 'pending' && <span className={`chip${item.status === 'confirmed' ? ' in' : ''}`}>{statusText(item.status)}</span>}
        {item.overdue && <span className="chip out">{t('calendar.overdue')}</span>}
      </div>
      <div className={`ca num ${item.type === 'income' ? 'good' : ''}`}>{moneyIn(item.amount, item.currency)}</div>
      <div className="cm muted">{t('calendar.dueOn', { date: fmtDay(item.due) })}</div>
      {(!item.status || item.status === 'pending') && (
        <div className="cact">
          <button type="button" className="btn pri" disabled={busy} onClick={() => act('confirm', item, itemMonth)}>{t('calendar.confirm')}</button>
          <button type="button" className="btn" disabled={busy} onClick={() => act('skip', item, itemMonth)}>{t('calendar.skip')}</button>
        </div>
      )}
    </li>
  );

  // Plantillas: alta, edición y borrado
  const openForm = (tpl) => {
    setErrors({});
    setNotice('');
    setConfirmDelete(null);
    if (tpl) {
      setEditingId(tpl.id);
      setForm({ description: tpl.description, type: tpl.type, amount: String(tpl.amount), account_id: String(tpl.account_id), to_account_id: tpl.to_account_id ? String(tpl.to_account_id) : '', category_id: tpl.category_id ? String(tpl.category_id) : '', day_of_month: String(tpl.day_of_month) });
    } else {
      setEditingId(null);
      setForm({ ...emptyForm, account_id: accounts.find((a) => !a.archived)?.id ? String(accounts.find((a) => !a.archived).id) : '' });
    }
    setFormOpen(true);
    requestAnimationFrame(() => document.getElementById('rt-desc')?.focus());
  };
  const closeForm = () => { setFormOpen(false); setEditingId(null); requestAnimationFrame(() => formBtn.current?.focus()); };

  const validate = () => {
    const e = {};
    if (!form.description.trim()) e.description = t('calendar.errDescription');
    if (form.amount.trim() === '' || !(Number(form.amount) > 0)) e.amount = t('calendar.errAmount');
    const day = Number(form.day_of_month);
    if (!Number.isInteger(day) || day < 1 || day > 31) e.day_of_month = t('calendar.errDay');
    if (!form.account_id) e.account_id = t('calendar.errAccount');
    if (form.type === 'transfer' && (!form.to_account_id || form.to_account_id === form.account_id)) e.to_account_id = t('calendar.errToAccount');
    return e;
  };

  const submit = async (e) => {
    e.preventDefault();
    const bad = validate();
    setErrors(bad);
    const first = ['description', 'amount', 'day_of_month', 'account_id', 'to_account_id'].find((k) => bad[k]);
    if (first) { requestAnimationFrame(() => document.getElementById(`rt-${first}`)?.focus()); return; }
    const body = {
      description: form.description.trim(), type: form.type, amount: Number(form.amount), account_id: Number(form.account_id),
      day_of_month: Number(form.day_of_month),
      ...(form.type === 'transfer' ? { to_account_id: Number(form.to_account_id) } : {}),
      ...(form.type === 'expense' ? { category_id: form.category_id ? Number(form.category_id) : null } : {})
    };
    const ok = await write(editingId ? `/recurring/${editingId}` : '/recurring', { method: editingId ? 'PUT' : 'POST', body: JSON.stringify(body) }, t('calendar.templateSaved'));
    if (ok) closeForm();
  };

  const remove = async (tpl) => {
    const ok = await write(`/recurring/${tpl.id}`, { method: 'DELETE' }, t('calendar.templateDeleted'));
    if (ok) setConfirmDelete(null);
  };

  const field = (k) => `inp w-full${errors[k] ? ' err' : ''}`;
  const fieldErr = (k) => errors[k] && <p id={`rt-${k}-err`} role="alert" className="bad ferr">{errors[k]}</p>;
  const aria = (k) => ({ 'aria-invalid': Boolean(errors[k]), 'aria-describedby': errors[k] ? `rt-${k}-err` : undefined });
  const openAccounts = accounts.filter((a) => !a.archived);
  const expenseCategories = (categories || []).filter((c) => !c.archived);
  const accountName = (id) => accounts.find((a) => a.id === id)?.name || '';
  const toMovements = (d) => navigate('/movimientos', `?from=${d}&to=${d}`);

  const pending = data?.pending || [];

  return (
    <>
      <div className="head">
        <div>
          <h1>{t('nav.calendar')}</h1>
          <p className="sub">{t('calendar.subtitle')}</p>
        </div>
      </div>

      <div className="g">
        {error && <div className="alert-err" role="alert" tabIndex={-1} ref={errRef}><span aria-hidden="true">! </span>{error}</div>}
        {notice && <div className="alert-ok" role="status">{notice}</div>}

        {data && <KpiStrip title={t('calendar.kpiTitle')} items={kpis} />}

        {data && (
          <Box
            title={t('calendar.gridTitle')}
            meta={month}
            table={gridTable}
            labels={tableLabels}
            toolbar={(
              <ul className="legend" aria-label={t('calendar.gridTitle')}>
                <li><span className="swatch heat" aria-hidden="true" />{t('calendar.legendHeat')}</li>
                <li><span className="dot" aria-hidden="true" />{t('calendar.legendPay')}</li>
                <li><span className="dot done" aria-hidden="true" />{t('calendar.legendDone')}</li>
                <li><span className="swatch today" aria-hidden="true" />{t('calendar.legendToday')}</li>
              </ul>
            )}
          >
            <div className="cal" role="group" aria-label={t('calendar.gridTitle')}>
              {weekdays.map((w, i) => <span key={i} className="dow" aria-hidden="true">{w}</span>)}
              {Array.from({ length: lead }, (_, i) => <span key={`pad${i}`} className="pad" aria-hidden="true" />)}
              {days.map((d) => (
                <button
                  key={d.day} type="button" aria-label={cellLabel(d)} aria-pressed={activeDay?.day === d.day}
                  className={`day ${d.state}`} style={d.state !== 'future' ? { '--heat': heat(d) } : undefined}
                  onClick={() => setSelected(d.day)}
                >
                  <span className="dn">{Number(d.day.slice(8))}</span>
                  {d.items.length > 0 && (
                    <span className="dots" aria-hidden="true">
                      {d.items.slice(0, 3).map((i, n) => <span key={n} className={`dot${i.status === 'confirmed' ? ' done' : i.status === 'skipped' ? ' skip' : ''}`} />)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </Box>
        )}

        {data && activeDay && (
          <Box title={t('calendar.dayTitle', { date: fmtDay(activeDay.day) })}>
            {activeDay.state !== 'future' ? (
              <div className="dsum">
                <span><span className="muted">{t('calendar.dayIncome')}</span> <b className="num good">{money(activeDay.income || 0)}</b></span>
                <span><span className="muted">{t('calendar.dayExpense')}</span> <b className="num bad">{money(activeDay.expense || 0)}</b></span>
                {!activeDay.income && !activeDay.expense && <span className="muted">{t('calendar.dayNoMoves')}</span>}
              </div>
            ) : null}
            {activeDay.balance !== null && (
              <div className="dsum"><span><span className="muted">{t('calendar.balanceForecast')}</span> <b className="num">{money(activeDay.balance)}</b></span></div>
            )}
            {activeDay.items.length > 0 && <ul className="clist">{activeDay.items.map((i) => itemRow(i, month, `${i.template_id}-${i.due}`))}</ul>}
            {activeDay.state !== 'future' && (
              <a className="link-more" href={`/movimientos?from=${activeDay.day}&to=${activeDay.day}`}
                onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); toMovements(activeDay.day); }}>
                {t('calendar.dayMoves')}
              </a>
            )}
          </Box>
        )}

        {data && (
          <Box title={t('calendar.pendingTitle')} meta={pending.length ? String(pending.length) : undefined}>
            {pending.length === 0
              ? <p className="note">{t('calendar.pendingEmpty')}</p>
              : <ul className="clist">{pending.map((p) => itemRow({ ...p, status: 'pending', overdue: p.due < data.today }, p.period, `${p.template_id}-${p.period}`))}</ul>}
          </Box>
        )}

        {data && series.length > 1 && (
          <Box title={t('calendar.forecastTitle')} table={forecastTable} labels={tableLabels}>
            <AreaChart
              series={series} estimated={data.estimated} ariaLabel={t('calendar.forecastAria')} hint={t('calendar.forecastHint')}
              formatValue={money} formatAxis={(v) => compact.format(v)} formatDate={fmtDay}
            />
            <p className="note">{t('calendar.forecastHint')}</p>
          </Box>
        )}

        <Box
          title={t('calendar.templatesTitle')}
          toolbar={(
            <button type="button" ref={formBtn} className="btn" aria-expanded={formOpen} disabled={!openAccounts.length}
              onClick={() => (formOpen && !editingId ? closeForm() : openForm(null))}>
              {formOpen && !editingId ? t('calendar.closeForm') : t('calendar.newTemplate')}
            </button>
          )}
        >
          {formOpen && (
            <form onSubmit={submit} className="aform tform" noValidate onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); closeForm(); } }}>
              <div>
                <label className="lbl" htmlFor="rt-desc">{t('calendar.fDescription')}</label>
                <input id="rt-desc" className={field('description')} value={form.description} maxLength={120}
                  onChange={(e) => setForm({ ...form, description: e.target.value })} {...aria('description')} />
                {fieldErr('description')}
              </div>
              <div>
                <label className="lbl" htmlFor="rt-type">{t('calendar.fType')}</label>
                <select id="rt-type" className="inp w-full" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value, to_account_id: '', category_id: '' })}>
                  {TYPES.map((k) => <option key={k} value={k}>{typeText(k)}</option>)}
                </select>
              </div>
              <div>
                <label className="lbl" htmlFor="rt-amount">{t('calendar.fAmount')}</label>
                <input id="rt-amount" type="number" step="0.01" min="0" inputMode="decimal" className={field('amount')} value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })} {...aria('amount')} />
                {fieldErr('amount')}
              </div>
              <div>
                <label className="lbl" htmlFor="rt-account_id">{t('calendar.fAccount')}</label>
                <select id="rt-account_id" className={field('account_id')} value={form.account_id} onChange={(e) => setForm({ ...form, account_id: e.target.value })} {...aria('account_id')}>
                  <option value="">{DASH}</option>
                  {openAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
                </select>
                {fieldErr('account_id')}
              </div>
              {form.type === 'transfer' && (
                <div>
                  <label className="lbl" htmlFor="rt-to_account_id">{t('calendar.fToAccount')}</label>
                  <select id="rt-to_account_id" className={field('to_account_id')} value={form.to_account_id} onChange={(e) => setForm({ ...form, to_account_id: e.target.value })} {...aria('to_account_id')}>
                    <option value="">{DASH}</option>
                    {openAccounts.filter((a) => String(a.id) !== form.account_id).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
                  </select>
                  {fieldErr('to_account_id')}
                </div>
              )}
              {form.type === 'expense' && (
                <div>
                  <label className="lbl" htmlFor="rt-category">{t('calendar.fCategory')}</label>
                  <select id="rt-category" className="inp w-full" value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
                    <option value="">{t('calendar.noCategory')}</option>
                    {expenseCategories.filter((c) => !c.is_default).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className="lbl" htmlFor="rt-day_of_month">{t('calendar.fDay')}</label>
                <input id="rt-day_of_month" type="number" min="1" max="31" step="1" inputMode="numeric" className={field('day_of_month')} value={form.day_of_month}
                  onChange={(e) => setForm({ ...form, day_of_month: e.target.value })} {...aria('day_of_month')} />
                {fieldErr('day_of_month') || <p className="note">{t('calendar.fDayHint')}</p>}
              </div>
              <div className="aact">
                <button type="submit" className="btn pri" disabled={busy}>{t('calendar.save')}</button>
                <button type="button" className="btn" onClick={closeForm}>{t('calendar.cancel')}</button>
              </div>
            </form>
          )}
          {templates.length === 0 && !formOpen && <p className="note">{t('calendar.templatesEmpty')}</p>}
          {templates.length > 0 && (
            <ul className="clist">
              {templates.map((tpl) => (
                <li key={tpl.id} className="crow">
                  <div className="cn">
                    <b>{tpl.description}</b>
                    <span className="chip">{typeText(tpl.type)}</span>
                    <span className="chip">{accountName(tpl.account_id)}{tpl.to_account_id ? ` → ${accountName(tpl.to_account_id)}` : ''}</span>
                  </div>
                  <div className={`ca num ${tpl.type === 'income' ? 'good' : ''}`}>{moneyIn(tpl.amount, tpl.currency)}</div>
                  <div className="cm muted">
                    {t('calendar.everyMonth', { day: tpl.day_of_month })} · {t('calendar.statusThisMonth', { status: statusText(tpl.status) })}
                  </div>
                  <div className="cact">
                    <button type="button" className="btn" onClick={() => openForm(tpl)}>{t('calendar.edit')}</button>
                    {confirmDelete === tpl.id ? (
                      <>
                        <button type="button" className="btn danger" disabled={busy} onClick={() => remove(tpl)}>{t('calendar.deleteYes')}</button>
                        <button type="button" className="btn" onClick={() => setConfirmDelete(null)}>{t('calendar.cancel')}</button>
                      </>
                    ) : (
                      <button type="button" className="btn" onClick={() => setConfirmDelete(tpl.id)}>{t('calendar.delete')}</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Box>
      </div>
    </>
  );
}
