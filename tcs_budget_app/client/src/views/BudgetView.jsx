import { useEffect, useRef, useState } from 'react';
import { Box, BulletBar } from '../components/kit';
import { formatMoney } from '../utils/formatters';
import { isMonthRange } from '../utils/period';
import { validateCategoryForm, validateLimit, validatePlannedIncome } from '../utils/validators';

const CURRENCIES = ['PEN', 'USD', 'EUR', 'GBP', 'JPY', 'CAD', 'BRL', 'MXN'];
const GROUPS = ['needs', 'wants', 'savings'];
const DASH = '—';

// Oferta de reexpresar límites e ingreso planificado tras cambiar la divisa principal (R1, R7).
export function ReexpressOffer({ currency, onDo, onLater, t, busy }) {
  return (
    <div className="alert-ok offer" role="status">
      <p><strong>{t('budget.reexpressTitle', { currency })}</strong></p>
      <p className="sub">{t('budget.reexpressBody')}</p>
      <div className="offer-act">
        <button type="button" className="btn pri" disabled={busy} onClick={onDo}>{t('budget.reexpressDo')}</button>
        <button type="button" className="btn" onClick={onLater}>{t('budget.reexpressLater')}</button>
      </div>
    </div>
  );
}

// Sección Presupuesto (R7): ingreso planificado, límites por categoría, «sin asignar» y las barras por grupo con
// límite, media de 3 meses y referencia 50/30/20. Todas las cifras las calcula el servidor
// (GET /api/budget/categories); aquí solo se formatean y se editan límites e ingreso.
export default function BudgetView({ period, search, baseCurrency, version, request, onChanged, t, locale, navigate }) {
  const month = period.p;
  const monthly = isMonthRange(period.from, period.to) && Boolean(month);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [income, setIncome] = useState({ amount: '', currency: baseCurrency });
  const [incomeError, setIncomeError] = useState('');
  const [editing, setEditing] = useState(null); // { id, amount, currency }
  const [limitError, setLimitError] = useState('');
  const [newCat, setNewCat] = useState({ name: '', group: 'needs', monthly_limit: '' });
  const [newErrors, setNewErrors] = useState({});
  const [apiError, setApiError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const focus = new URLSearchParams(search);
  const focusCat = Number(focus.get('cat')) || null;
  const focusGroup = focus.get('group');
  const scrolled = useRef('');
  const [hiddenFor, setHiddenFor] = useState(null); // divisa para la que se descartó la oferta
  const offerHidden = hiddenFor === baseCurrency;

  useEffect(() => {
    if (!monthly) return undefined;
    let alive = true;
    request(`/budget/categories?month=${month}&currency=${baseCurrency}`)
      .then(async (res) => ({ ok: res.ok, body: await res.json().catch(() => ({})) }))
      .then(({ ok, body }) => {
        if (!alive) return;
        if (!ok) throw new Error(body.error || t('budget.loadError'));
        setData(body);
        setError('');
        setIncome((prev) => (body.planned_income && prev.amount === '' ? { amount: String(body.planned_income.amount), currency: body.planned_income.currency } : prev));
      })
      .catch((err) => { if (alive) setError(err.message); });
    return () => { alive = false; };
  }, [month, monthly, baseCurrency, version, tick]);

  // Al llegar desde una alerta o una barra, la categoría o el grupo se destacan y se muestran
  useEffect(() => {
    if (!data) return;
    const key = `${focusCat}|${focusGroup}|${data.month}`;
    if (scrolled.current === key) return;
    const el = document.getElementById(focusCat ? `cat-${focusCat}` : focusGroup ? `grp-${focusGroup}` : '');
    if (el) { scrolled.current = key; el.scrollIntoView({ block: 'center' }); }
  }, [data, focusCat, focusGroup]);

  const reload = () => { setTick((n) => n + 1); onChanged?.(); };
  const money = (n) => formatMoney(n, data?.currency || baseCurrency, locale);
  const groupName = (key) => t(`budget.groups.${key}`);
  const catName = (c) => (c.is_default ? t('budget.uncategorized') : c.name);

  const write = async (route, init, okMessage) => {
    setApiError('');
    setBusy(true);
    try {
      const res = await request(route, { ...init, headers: { 'Content-Type': 'application/json' } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || t('budget.loadError'));
      setDone(okMessage || '');
      reload();
      return body;
    } catch (err) {
      setApiError(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const saveIncome = async (e) => {
    e.preventDefault();
    const bad = validatePlannedIncome(income.amount);
    setIncomeError(bad ? t(bad) : '');
    if (bad) return;
    await write('/me/preferences', { method: 'PUT', body: JSON.stringify({ planned_income: Number(income.amount), planned_income_currency: income.currency }) }, t('budget.plannedSaved'));
  };

  const saveLimit = async (e, c) => {
    e.preventDefault();
    const bad = validateLimit(editing.amount);
    setLimitError(bad ? t(bad) : '');
    if (bad) return;
    const ok = await write(`/categories/${c.id}`, { method: 'PUT', body: JSON.stringify({ monthly_limit: Number(editing.amount), currency: editing.currency }) });
    if (ok) setEditing(null);
  };

  const removeLimit = async (c) => {
    const ok = await write(`/categories/${c.id}`, { method: 'PUT', body: JSON.stringify({ monthly_limit: null }) });
    if (ok) setEditing(null);
  };

  const addCategory = async (e) => {
    e.preventDefault();
    const v = validateCategoryForm(newCat);
    setNewErrors(v.errors);
    if (!v.isValid) return;
    const body = { name: newCat.name.trim(), group: newCat.group, ...(String(newCat.monthly_limit).trim() ? { monthly_limit: Number(newCat.monthly_limit), currency: baseCurrency } : {}) };
    const ok = await write('/categories', { method: 'POST', body: JSON.stringify(body) });
    if (ok) setNewCat({ name: '', group: newCat.group, monthly_limit: '' });
  };

  const reexpress = async () => {
    const ok = await write('/categories/reexpress', { method: 'POST', body: JSON.stringify({ to_currency: baseCurrency }) }, t('budget.reexpressDone', { currency: baseCurrency }));
    if (ok) setIncome({ amount: '', currency: baseCurrency });
  };

  const head = (
    <div className="head">
      <div>
        <h1>{t('budget.title')}</h1>
        <p className="sub">{t('budget.subtitle')}</p>
      </div>
    </div>
  );

  if (!monthly) {
    return (
      <>
        {head}
        <div className="g">
          <Box title={t('budget.title')}>
            <p><strong>{t('budget.monthly')}</strong></p>
            <p className="sub">{t('budget.monthlyHint')}</p>
          </Box>
        </div>
      </>
    );
  }
  if (error && !data) return <>{head}<div className="alert-err" role="alert"><span aria-hidden="true">! </span>{error}</div></>;
  if (!data) return <>{head}<p className="note" role="status">{t('budget.loading')}</p></>;

  const planned = data.planned_income;
  const labels = { viewTable: t('kit.viewTable'), viewChart: t('kit.viewChart') };
  const tableOf = (g) => ({
    caption: t('budget.tableCaption', { group: groupName(g.key) }),
    columns: [
      { key: 'name', label: t('budget.thName') },
      { key: 'spent', label: t('budget.thSpent'), align: 'right' },
      { key: 'limit', label: g.key === 'savings' ? t('budget.objective') : t('budget.thLimit'), align: 'right' },
      { key: 'avg', label: t('budget.thAvg'), align: 'right' },
      { key: 'pct', label: t('budget.thUsed'), align: 'right' }
    ],
    rows: [
      ...g.categories.map((c) => ({
        key: `c${c.id}`, name: catName(c), spent: money(c.spent), limit: c.limit ? money(c.limit_value) : DASH,
        avg: c.avg3.value === null ? DASH : money(c.avg3.value), pct: c.pct === null ? DASH : `${c.pct}%`
      })),
      ...(g.transfers_to_savings !== null ? [{ key: 'tr', name: t('budget.transfers'), spent: money(g.transfers_to_savings), limit: DASH, avg: DASH, pct: DASH }] : []),
      { key: 'total', name: t('budget.groupTotal'), spent: money(g.spent), limit: g.limit === null ? money(g.reference.value) : money(g.limit), avg: g.avg3.value === null ? DASH : money(g.avg3.value), pct: g.pct === null ? DASH : `${g.pct}%` }
    ]
  });
  const refLabel = (g) => `${t('budget.reference', { pct: g.reference.pct })} ${g.reference.basis === 'planned' ? t('budget.referencePlanned') : t('budget.referenceIncome')}`;
  const toMovements = (c) => navigate('/movimientos', `?p=${data.month}&category=${c.id}`);

  return (
    <>
      {head}
      {data.reexpress.suggested && !offerHidden && <ReexpressOffer currency={data.currency} busy={busy} onDo={reexpress} onLater={() => setHiddenFor(baseCurrency)} t={t} />}
      {done && <div className="alert-ok" role="status"><span aria-hidden="true">+ </span>{done}</div>}
      {apiError && <div className="alert-err" role="alert"><span aria-hidden="true">! </span>{apiError}</div>}
      {data.fxUnavailable && <div className="alert-err" role="status"><span aria-hidden="true">~ </span>{t('budget.fxUnavailable')}</div>}

      <div className="g">
        <Box title={t('budget.plannedTitle')}>
          <form className="aform" onSubmit={saveIncome} noValidate>
            <div>
              <label className="lbl" htmlFor="b-income">{t('budget.plannedLabel')}</label>
              <input id="b-income" type="number" inputMode="decimal" step="0.01" min="0" className={`inp w-full${incomeError ? ' err' : ''}`} value={income.amount}
                onChange={(e) => setIncome({ ...income, amount: e.target.value })} aria-invalid={Boolean(incomeError)} aria-describedby={incomeError ? 'b-income-err' : undefined} />
              {incomeError && <p id="b-income-err" role="alert" className="bad ferr">{incomeError}</p>}
            </div>
            <div>
              <label className="lbl" htmlFor="b-income-cur">{t('budget.plannedCurrency')}</label>
              <select id="b-income-cur" className="inp w-full" value={income.currency} onChange={(e) => setIncome({ ...income, currency: e.target.value })}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="aact"><button type="submit" className="btn pri" disabled={busy}>{t('budget.plannedSave')}</button></div>
          </form>
          {planned && planned.currency !== data.currency && <p className="note">{t('budget.plannedShown', { value: money(planned.value) })}</p>}
          {data.unassigned ? (
            <div className={`unas${data.unassigned.over ? ' over' : ''}`}>
              <span className="unas-l">{data.unassigned.over ? t('budget.over') : t('budget.unassigned')}</span>
              <span className={`mid num ${data.unassigned.over ? 'bad' : ''}`}>{data.unassigned.over ? '▲ ' : ''}{money(Math.abs(data.unassigned.value))}</span>
              <span className="note">{data.unassigned.over ? t('budget.overHint', { value: money(Math.abs(data.unassigned.value)) }) : t('budget.unassignedHint', { limits: money(data.limits_total) })}</span>
            </div>
          ) : (
            <p className="note">{t('budget.plannedInvite')}</p>
          )}
        </Box>

        {GROUPS.map((key) => {
          const g = data.groups.find((x) => x.key === key);
          const hasLimit = g.limit !== null;
          const barLimit = key === 'savings' ? (g.objective || 0) : (hasLimit ? g.limit : g.reference.value);
          const barValue = key !== 'savings' && hasLimit ? g.limited_spent : g.spent;
          return (
            <div key={key} id={`grp-${key}`} className={focusGroup === key && !focusCat ? 'hl' : undefined}>
              <Box title={groupName(key)} table={tableOf(g)} labels={labels}>
                <p className="note">{refLabel(g)}</p>
                <div className={`bb${g.exceeded || g.below ? ' over' : ''}`}>
                  <div className="bb-head">
                    <span className="bb-name">{hasLimit && key !== 'savings' ? t('budget.limitsOf', { value: money(g.limit) }) : t('budget.groupTotal')}</span>
                    <span className="bb-pct">{g.pct === null ? DASH : `${g.pct}%`}{g.exceeded ? ` ▲ ${t('budget.exceeded')}` : ''}{g.below ? ` ▼ ${t('budget.below')}` : ''}</span>
                  </div>
                  <BulletBar value={barValue} limit={barLimit} avg={g.avg3.value} reference={g.reference.value} exceeded={g.exceeded}
                    ariaLabel={`${groupName(key)}: ${money(barValue)} / ${money(barLimit)}`} />
                  <div className="bb-amt">
                    {money(g.spent)} · {key === 'savings' ? t('budget.objective') : t('budget.reference', { pct: g.reference.pct })}: {money(key === 'savings' ? (g.objective || 0) : g.reference.value)}
                    {' · '}{t('budget.avg3')}: {g.avg3.value === null ? t(`reason.${g.avg3.reason}`) : money(g.avg3.value)}
                  </div>
                </div>

                <ul className="cats">
                  {g.categories.map((c) => {
                    const isEditing = editing?.id === c.id;
                    return (
                      <li key={c.id} id={`cat-${c.id}`} className={`bb${c.exceeded ? ' over' : ''}${focusCat === c.id ? ' hl' : ''}`}>
                        <div className="bb-head">
                          <button type="button" className="bb-name catlink" onClick={() => toMovements(c)} aria-label={t('budget.viewMovements', { name: catName(c) })}>{catName(c)}{c.archived ? ` (${t('budget.archived')})` : ''}</button>
                          <span className="bb-pct">{c.pct === null ? DASH : `${c.pct}%`}{c.exceeded ? ` ▲ ${t('budget.exceeded')}` : ''}</span>
                        </div>
                        <BulletBar value={c.spent} limit={c.limit ? c.limit_value : 0} avg={c.avg3.value} scaleTo={c.limit ? 0 : g.reference.value} exceeded={c.exceeded}
                          ariaLabel={`${catName(c)}: ${money(c.spent)}${c.limit ? ` / ${money(c.limit_value)}` : ''}`} />
                        <div className="bb-amt">
                          {money(c.spent)} · {key === 'savings' ? t('budget.objective') : t('budget.limit')}: {c.limit ? money(c.limit_value) : t('budget.noLimit')}
                          {c.limit && c.limit.currency !== data.currency ? ` (${formatMoney(c.limit.amount, c.limit.currency, locale)})` : ''}
                          {' · '}{t('budget.avg3')}: {c.avg3.value === null ? t(`reason.${c.avg3.reason}`) : money(c.avg3.value)}
                          {!isEditing && (
                            <button type="button" className="link-more inline" onClick={() => { setLimitError(''); setEditing({ id: c.id, amount: c.limit ? String(c.limit.amount) : '', currency: c.limit?.currency || data.currency }); }}
                              aria-label={t('budget.editLimit', { name: catName(c) })}>{c.limit ? t('budget.edit') : t('budget.setLimit')}</button>
                          )}
                        </div>
                        {isEditing && (
                          <form className="aform lim" onSubmit={(e) => saveLimit(e, c)} noValidate>
                            <div>
                              <label className="lbl" htmlFor={`l-${c.id}`}>{t('budget.limitAmount')}</label>
                              <input id={`l-${c.id}`} type="number" inputMode="decimal" step="0.01" min="0" className={`inp w-full${limitError ? ' err' : ''}`} autoFocus value={editing.amount}
                                onChange={(e) => setEditing({ ...editing, amount: e.target.value })} aria-invalid={Boolean(limitError)} aria-describedby={limitError ? `l-${c.id}-err` : undefined} />
                              {limitError && <p id={`l-${c.id}-err`} role="alert" className="bad ferr">{limitError}</p>}
                            </div>
                            <div>
                              <label className="lbl" htmlFor={`lc-${c.id}`}>{t('budget.limitCurrency')}</label>
                              <select id={`lc-${c.id}`} className="inp w-full" value={editing.currency} onChange={(e) => setEditing({ ...editing, currency: e.target.value })}>
                                {CURRENCIES.map((cur) => <option key={cur} value={cur}>{cur}</option>)}
                              </select>
                            </div>
                            <div className="aact">
                              <button type="submit" className="btn pri" disabled={busy}>{t('budget.save')}</button>
                              <button type="button" className="btn" onClick={() => setEditing(null)}>{t('budget.cancel')}</button>
                              {c.limit && <button type="button" className="btn" disabled={busy} onClick={() => removeLimit(c)}>{t('budget.removeLimit')}</button>}
                            </div>
                          </form>
                        )}
                      </li>
                    );
                  })}
                  {g.transfers_to_savings !== null && (
                    <li className="bb">
                      <div className="bb-head">
                        <span className="bb-name">{t('budget.transfers')}</span>
                        <span className="bb-pct num">{money(g.transfers_to_savings)}</span>
                      </div>
                    </li>
                  )}
                </ul>
                <p className="note">{t('budget.legend')}</p>
              </Box>
            </div>
          );
        })}

        <Box title={t('budget.addCategory')}>
          <form className="aform" onSubmit={addCategory} noValidate>
            <div>
              <label className="lbl" htmlFor="nc-name">{t('budget.categoryName')}</label>
              <input id="nc-name" className={`inp w-full${newErrors.name ? ' err' : ''}`} maxLength={40} value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value })}
                aria-invalid={Boolean(newErrors.name)} aria-describedby={newErrors.name ? 'nc-name-err' : undefined} />
              {newErrors.name && <p id="nc-name-err" role="alert" className="bad ferr">{t(newErrors.name)}</p>}
            </div>
            <div>
              <label className="lbl" htmlFor="nc-group">{t('budget.categoryGroup')}</label>
              <select id="nc-group" className="inp w-full" value={newCat.group} onChange={(e) => setNewCat({ ...newCat, group: e.target.value })}>
                {GROUPS.map((k) => <option key={k} value={k}>{groupName(k)}</option>)}
              </select>
            </div>
            <div>
              <label className="lbl" htmlFor="nc-limit">{t('budget.categoryLimit')} ({baseCurrency})</label>
              <input id="nc-limit" type="number" inputMode="decimal" step="0.01" min="0" className={`inp w-full${newErrors.monthly_limit ? ' err' : ''}`} value={newCat.monthly_limit}
                onChange={(e) => setNewCat({ ...newCat, monthly_limit: e.target.value })} aria-invalid={Boolean(newErrors.monthly_limit)} aria-describedby={newErrors.monthly_limit ? 'nc-limit-err' : undefined} />
              {newErrors.monthly_limit && <p id="nc-limit-err" role="alert" className="bad ferr">{t(newErrors.monthly_limit)}</p>}
            </div>
            <div className="aact"><button type="submit" className="btn pri" disabled={busy}>{t('budget.create')}</button></div>
          </form>
        </Box>
      </div>
    </>
  );
}
