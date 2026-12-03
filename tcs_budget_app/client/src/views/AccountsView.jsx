import { useEffect, useRef, useState } from 'react';
import { Box } from '../components/kit';
import TransferPanel from '../components/TransferPanel';
import { formatMoney } from '../utils/formatters';
import { validateAccountForm, validateReconcileForm } from '../utils/validators';
import { localDay } from '../utils/period';

const KINDS = ['bank', 'cash', 'savings', 'credit'];
const CURRENCIES = ['PEN', 'USD', 'EUR', 'GBP', 'JPY', 'CAD', 'BRL', 'MXN'];

const emptyForm = (currency) => ({ name: '', kind: 'bank', currency, opening_balance: '0', opening_date: localDay() });

// Sección Cuentas (R2): lista con saldos, alta y edición básica, archivar y desarchivar.
// Los saldos los calcula el servidor (GET /api/accounts); aquí solo se muestran.
export default function AccountsView({ accounts, baseCurrency, onChanged, request, t, locale }) {
  const [form, setForm] = useState(() => emptyForm(baseCurrency));
  const [editingId, setEditingId] = useState(null);
  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState('');
  // R5: panel de conciliación (una cuenta a la vez) con vista previa del saldo de la app a la fecha elegida
  const [recon, setRecon] = useState(null); // { id, balance, date }
  const [reconErrors, setReconErrors] = useState({});
  const [preview, setPreview] = useState(null); // saldo de la app a recon.date; null = calculando
  const [done, setDone] = useState('');
  const [transferOpen, setTransferOpen] = useState(false); // R4
  const transferBtnRef = useRef(null);
  const errRef = useRef(null);
  const reconId = recon?.id ?? null;
  const reconAccount = recon ? accounts.find((a) => a.id === recon.id) : null;
  const editing = editingId !== null;
  // S6: umbral del aviso de saldo bajo (en la divisa principal); vive en las preferencias
  const [low, setLow] = useState('0');
  const [lowError, setLowError] = useState('');
  useEffect(() => {
    let alive = true;
    request('/me/preferences').then((res) => res.json()).then((p) => { if (alive) setLow(String(p.low_balance_threshold ?? 0)); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const saveLow = async (e) => {
    e.preventDefault();
    const n = Number(low);
    if (low.trim() === '' || !Number.isFinite(n) || n < 0) { setLowError(t('calendar.errAmount')); return; }
    setLowError('');
    if (await send('/me/preferences', 'PUT', { low_balance_threshold: n })) setDone(t('accounts.lowBalanceSaved'));
  };

  useEffect(() => {
    if (!recon || !/^\d{4}-\d{2}-\d{2}$/.test(recon.date)) return undefined;
    let alive = true;
    setPreview(null);
    request(`/accounts/${recon.id}/balance?date=${recon.date}`)
      .then((res) => res.json())
      .then((data) => { if (alive) setPreview(Number.isFinite(data.balance) ? data.balance : undefined); })
      .catch(() => { if (alive) setPreview(undefined); });
    return () => { alive = false; };
  }, [recon?.id, recon?.date]);
  // Foco al campo de fecha al abrir el panel de conciliación
  useEffect(() => { if (reconId !== null) document.getElementById('r-date')?.focus(); }, [reconId]);
  useEffect(() => { if (apiError) errRef.current?.focus(); }, [apiError]);
  const closeRecon = () => {
    const id = recon?.id;
    setRecon(null); setReconErrors({});
    if (id !== undefined) requestAnimationFrame(() => document.getElementById(`recon-btn-${id}`)?.focus());
  };
  const active = accounts.filter((a) => !a.archived);
  const archived = accounts.filter((a) => a.archived);
  const field = (hasError) => `inp${hasError ? ' err' : ''}`;
  const kindLabel = (k) => t(`accounts.kinds.${k}`);

  const reset = () => { setEditingId(null); setErrors({}); setApiError(''); setForm(emptyForm(baseCurrency)); };

  const startRecon = (a) => {
    setDone('');
    setApiError('');
    setReconErrors({});
    setRecon({ id: a.id, balance: String(a.balance), date: localDay() });
  };

  const submitRecon = async (e) => {
    e.preventDefault();
    const v = validateReconcileForm(recon, reconAccount);
    setReconErrors(v.errors);
    if (!v.isValid) {
      const bad = v.errors.date ? 'r-date' : 'r-bal';
      requestAnimationFrame(() => document.getElementById(bad)?.focus());
      return;
    }
    setApiError('');
    try {
      const res = await request(`/accounts/${recon.id}/reconcile`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ balance: Number(recon.balance), date: recon.date })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Error');
      await onChanged();
      setDone(data.adjustment
        ? t('reconcile.done', { amount: formatMoney(data.adjustment.accountAmount, reconAccount.currency, locale) })
        : t('reconcile.doneNoAdj'));
      setRecon(null);
    } catch (err) {
      setApiError(err.message);
    }
  };

  const diff = recon && Number.isFinite(preview) && /^-?\d+(\.\d{1,2})?$/.test(recon.balance.trim())
    ? Math.round((Number(recon.balance) - preview) * 100) / 100 : null;

  const startEdit = (a) => {
    setEditingId(a.id);
    setErrors({});
    setApiError('');
    setForm({ name: a.name, kind: a.kind, currency: a.currency, opening_balance: String(a.opening_balance), opening_date: a.opening_date });
  };

  const send = async (path, method, body) => {
    setApiError('');
    try {
      const res = await request(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const data = await res.json().catch(() => ({}));
      // E.1: el servidor rechaza pasar a crédito una cuenta con metas; el error va junto al campo Tipo
      if (res.status === 409 && data.field === 'kind') { setErrors((prev) => ({ ...prev, kind: 'accounts.errKindGoals' })); return false; }
      if (!res.ok) throw new Error(data.error || 'Error');
      await onChanged();
      return true;
    } catch (err) {
      setApiError(err.message);
      return false;
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    const v = validateAccountForm(form);
    setErrors(v.errors);
    if (!v.isValid) return;
    const body = { name: form.name.trim(), kind: form.kind, opening_balance: Number(form.opening_balance), opening_date: form.opening_date };
    const ok = editing
      ? await send(`/accounts/${editingId}`, 'PUT', body)
      : await send('/accounts', 'POST', { ...body, currency: form.currency });
    if (ok) reset();
  };

  const row = (a) => (
    <li key={a.id} className="arow">
      <div className="an">
        <b>{a.name}</b>
        <span className="chip">{kindLabel(a.kind)}</span>
        <span className="chip">{a.currency}</span>
        {a.is_default ? <span className="chip in">{t('accounts.principal')}</span> : null}
      </div>
      <div className="ab num">{formatMoney(a.balance, a.currency, locale)}</div>
      <div className="am muted">
        <span className="mdate">{t('accounts.openingDate')}: {a.opening_date}</span>
        {a.reconciled_at
          ? <span className="chip in">{t('reconcile.reconciledOn', { date: a.reconciled_at })}</span>
          : <span className="chip">{t('reconcile.never')}</span>}
      </div>
      <div className="aa">
        {!a.archived && <button type="button" id={`recon-btn-${a.id}`} className="btn" onClick={() => startRecon(a)}>{t('reconcile.open')}</button>}
        {!a.archived && <button type="button" className="btn" onClick={() => startEdit(a)}>{t('accounts.edit')}</button>}
        {a.archived
          ? <button type="button" className="btn" onClick={() => send(`/accounts/${a.id}/unarchive`, 'POST')}>{t('accounts.unarchive')}</button>
          : <button type="button" className="btn" onClick={() => send(`/accounts/${a.id}/archive`, 'POST')}>{t('accounts.archive')}</button>}
      </div>
    </li>
  );

  return (
    <>
      <div className="head">
        <div>
          <h1>{t('nav.accounts')}</h1>
          <p className="sub">{t('accounts.subtitle')}</p>
        </div>
        <button type="button" className="btn" ref={transferBtnRef} aria-expanded={transferOpen} onClick={() => { setDone(''); setTransferOpen((v) => !v); }}>{t('transfer.open')}</button>
      </div>

      <div className="g">
        {apiError && <div className="alert-err" role="alert" tabIndex={-1} ref={errRef}><span aria-hidden="true">! </span>{apiError}</div>}

        {done && (
          <div className="alert-ok" role="status">{done}</div>
        )}

        {transferOpen && (
          <TransferPanel
            accounts={accounts} request={request} t={t} locale={locale} onCancel={() => { setTransferOpen(false); requestAnimationFrame(() => transferBtnRef.current?.focus()); }}
            onDone={async (data, { from, to }) => {
              setTransferOpen(false);
              requestAnimationFrame(() => transferBtnRef.current?.focus());
              const lost = data.reconciliationLost?.length ? ` ${t('reconcile.lost', { names: data.reconciliationLost.map((a) => a.name).join(', ') })}` : '';
              setDone(t('transfer.done', { from: from.name, to: to.name }) + lost);
              await onChanged();
            }}
          />
        )}

        <Box title={t('accounts.listTitle')}>
          {active.length ? <ul className="alist">{active.map(row)}</ul> : <p className="note">{t('accounts.empty')}</p>}
        </Box>

        <Box
          title={t('accounts.lowBalanceTitle')}
          toolbar={(
            <form className="lowform" onSubmit={saveLow} noValidate>
              <label className="lbl" htmlFor="low-th">{t('accounts.lowBalanceLabel', { currency: baseCurrency })}</label>
              <input id="low-th" type="number" min="0" step="0.01" inputMode="decimal" className={`inp${lowError ? ' err' : ''}`} value={low}
                onChange={(e) => setLow(e.target.value)} aria-invalid={Boolean(lowError)} aria-describedby={lowError ? 'low-th-err' : undefined} />
              <button type="submit" className="btn">{t('accounts.lowBalanceSave')}</button>
            </form>
          )}
        >
          {lowError && <p id="low-th-err" role="alert" className="bad ferr">{lowError}</p>}
          <p className="note">{t('accounts.lowBalanceHint')}</p>
        </Box>

        {recon && reconAccount && (
          <Box title={t('reconcile.title', { name: reconAccount.name })}>
            <form onSubmit={submitRecon} className="aform" noValidate
              onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); closeRecon(); } }}>
              <div>
                <label className="lbl" htmlFor="r-date">{t('reconcile.date')}</label>
                <input id="r-date" type="date" min={reconAccount.reconciled_at && reconAccount.reconciled_at > reconAccount.opening_date ? reconAccount.reconciled_at : reconAccount.opening_date}
                  max={localDay()} className={`${field(reconErrors.date)} w-full`} value={recon.date}
                  onChange={(e) => setRecon({ ...recon, date: e.target.value })} aria-invalid={Boolean(reconErrors.date)} aria-describedby={reconErrors.date ? 'r-date-err' : undefined} />
                {reconErrors.date && <p id="r-date-err" role="alert" className="bad ferr">{t(reconErrors.date)}</p>}
              </div>
              <div>
                <label className="lbl" htmlFor="r-bal">{t('reconcile.balance')} ({reconAccount.currency})</label>
                <input id="r-bal" type="number" step="0.01" className={`${field(reconErrors.balance)} w-full`} value={recon.balance}
                  onChange={(e) => setRecon({ ...recon, balance: e.target.value })} aria-invalid={Boolean(reconErrors.balance)} aria-describedby={reconErrors.balance ? 'r-bal-err' : undefined} />
                {reconErrors.balance && <p id="r-bal-err" role="alert" className="bad ferr">{t(reconErrors.balance)}</p>}
              </div>
              <div className="rpreview" aria-live="polite">
                <span className="muted">{t('reconcile.appBalance')}</span>
                <b className="num">{Number.isFinite(preview) ? formatMoney(preview, reconAccount.currency, locale) : t('reconcile.loading')}</b>
                {diff !== null && (
                  <span className={diff === 0 ? 'muted' : diff > 0 ? 'good' : 'bad'}>
                    {t('reconcile.difference')}: <b className="num">{formatMoney(diff, reconAccount.currency, locale)}</b>
                    {' · '}{diff === 0 ? t('reconcile.noDiff') : t('reconcile.willCreate', { amount: formatMoney(diff, reconAccount.currency, locale) })}
                  </span>
                )}
              </div>
              <div className="aact">
                <button type="submit" className="btn pri">{t('reconcile.apply')}</button>
                <button type="button" className="btn" onClick={closeRecon}>{t('reconcile.cancel')}</button>
              </div>
            </form>
          </Box>
        )}

        <Box title={editing ? t('accounts.editTitle') : t('accounts.newTitle')}>
          <form onSubmit={submit} className="aform" noValidate>
            <div>
              <label className="lbl" htmlFor="a-name">{t('accounts.name')}</label>
              <input id="a-name" className={`${field(errors.name)} w-full`} value={form.name} maxLength={60}
                onChange={(e) => setForm({ ...form, name: e.target.value })} aria-invalid={Boolean(errors.name)} />
              {errors.name && <p className="bad ferr">{t(errors.name)}</p>}
            </div>
            <div>
              <label className="lbl" htmlFor="a-kind">{t('accounts.kind')}</label>
              <select id="a-kind" className={`${field(errors.kind)} w-full`} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}
                aria-invalid={Boolean(errors.kind)} aria-describedby={errors.kind ? 'a-kind-err' : undefined}>
                {KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}
              </select>
              {errors.kind && <p id="a-kind-err" className="bad ferr">{t(errors.kind)}</p>}
            </div>
            <div>
              <label className="lbl" htmlFor="a-cur">{t('accounts.currency')}</label>
              <select id="a-cur" className="inp w-full" value={form.currency} disabled={editing}
                title={editing ? t('accounts.currencyFixed') : undefined} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="lbl" htmlFor="a-bal">{t('accounts.openingBalance')}</label>
              <input id="a-bal" type="number" step="0.01" className={`${field(errors.opening_balance)} w-full`} value={form.opening_balance}
                onChange={(e) => setForm({ ...form, opening_balance: e.target.value })} aria-invalid={Boolean(errors.opening_balance)} />
              {errors.opening_balance && <p className="bad ferr">{t(errors.opening_balance)}</p>}
            </div>
            <div>
              <label className="lbl" htmlFor="a-date">{t('accounts.openingDate')}</label>
              <input id="a-date" type="date" max={localDay()} className={`${field(errors.opening_date)} w-full`} value={form.opening_date}
                onChange={(e) => setForm({ ...form, opening_date: e.target.value })} aria-invalid={Boolean(errors.opening_date)} />
              {errors.opening_date && <p className="bad ferr">{t(errors.opening_date)}</p>}
            </div>
            <div className="aact">
              <button type="submit" className="btn pri">{editing ? t('accounts.save') : t('accounts.create')}</button>
              {editing && <button type="button" className="btn" onClick={reset}>{t('accounts.cancel')}</button>}
            </div>
          </form>
        </Box>

        {archived.length > 0 && (
          <Box title={t('accounts.archivedTitle')}>
            <ul className="alist">{archived.map(row)}</ul>
          </Box>
        )}
      </div>
    </>
  );
}
