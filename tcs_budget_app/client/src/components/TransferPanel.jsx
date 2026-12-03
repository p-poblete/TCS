import { useEffect, useRef, useState } from 'react';
import { Box } from './kit';
import { formatMoney } from '../utils/formatters';
import { validateTransferForm } from '../utils/validators';
import { localDay } from '../utils/period';

// R4: formulario «Transferir» (Cuentas y Movimientos). El servidor crea el par de filas; aquí solo se capturan los datos.
export default function TransferPanel({ accounts, request, onDone, onCancel, t, locale }) {
  const active = accounts.filter((a) => !a.archived);
  const [form, setForm] = useState(() => ({
    from_account_id: String(active[0]?.id ?? ''), to_account_id: String(active[1]?.id ?? ''),
    from_amount: '', to_amount: '', date: localDay(), description: ''
  }));
  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState('');
  const errRef = useRef(null);
  const from = active.find((a) => String(a.id) === form.from_account_id);
  const to = active.find((a) => String(a.id) === form.to_account_id);
  const crossCurrency = Boolean(from && to && from.currency !== to.currency);

  useEffect(() => { document.getElementById('t-from')?.focus(); }, []);
  useEffect(() => { if (apiError) errRef.current?.focus(); }, [apiError]);

  const field = (hasError) => `inp${hasError ? ' err' : ''}`;
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const submit = async (e) => {
    e.preventDefault();
    const v = validateTransferForm(form, from, to);
    setErrors(v.errors);
    setApiError('');
    if (!v.isValid) {
      const bad = ['from', 'to', 'from_amount', 'to_amount', 'date'].find((k) => v.errors[k]);
      requestAnimationFrame(() => document.getElementById(`t-${bad}`)?.focus());
      return;
    }
    try {
      const res = await request('/transfers', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from_account_id: from.id, to_account_id: to.id, from_amount: Number(form.from_amount),
          ...(crossCurrency ? { to_amount: Number(form.to_amount) } : {}), date: form.date,
          description: form.description.trim() || t('transfer.defaultDesc')
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t('transfer.error'));
      onDone(data, { from, to });
    } catch (err) {
      setApiError(err.message);
    }
  };

  const label = (a) => `${a.name} · ${a.currency}`;
  const balanceHint = (a) => (a ? <p className="muted ferr">{t('transfer.balance')}: {formatMoney(a.balance, a.currency, locale)}</p> : null);
  return (
    <Box title={t('transfer.title')}>
      {active.length < 2 ? (
        <>
          <p className="note">{t('transfer.needTwo')}</p>
          <div className="aact"><button type="button" className="btn" onClick={onCancel}>{t('transfer.cancel')}</button></div>
        </>
      ) : (
        <form onSubmit={submit} className="aform" noValidate onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onCancel(); } }}>
          {apiError && <div className="alert-err" role="alert" tabIndex={-1} ref={errRef} style={{ gridColumn: '1 / -1' }}><span aria-hidden="true">! </span>{apiError}</div>}
          <div>
            <label className="lbl" htmlFor="t-from">{t('transfer.from')}</label>
            <select id="t-from" className={`${field(errors.from)} w-full`} value={form.from_account_id} onChange={(e) => set({ from_account_id: e.target.value })}>
              {active.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}
            </select>
            {balanceHint(from)}
          </div>
          <div>
            <label className="lbl" htmlFor="t-to">{t('transfer.to')}</label>
            <select id="t-to" className={`${field(errors.to)} w-full`} value={form.to_account_id} onChange={(e) => set({ to_account_id: e.target.value })}
              aria-invalid={Boolean(errors.to)} aria-describedby={errors.to ? 't-to-err' : undefined}>
              {active.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}
            </select>
            {balanceHint(to)}
            {errors.to && <p id="t-to-err" role="alert" className="bad ferr">{t(errors.to)}</p>}
          </div>
          <div>
            <label className="lbl" htmlFor="t-from_amount">{t('transfer.amount')}{from ? ` (${from.currency})` : ''}</label>
            <input id="t-from_amount" type="number" inputMode="decimal" step="0.01" min="0" className={`${field(errors.from_amount)} w-full`} value={form.from_amount}
              onChange={(e) => set({ from_amount: e.target.value })} aria-invalid={Boolean(errors.from_amount)} aria-describedby={errors.from_amount ? 't-fa-err' : undefined} />
            {errors.from_amount && <p id="t-fa-err" role="alert" className="bad ferr">{t(errors.from_amount)}</p>}
          </div>
          {crossCurrency && (
            <div>
              <label className="lbl" htmlFor="t-to_amount">{t('transfer.received')} ({to.currency})</label>
              <input id="t-to_amount" type="number" inputMode="decimal" step="0.01" min="0" className={`${field(errors.to_amount)} w-full`} value={form.to_amount}
                onChange={(e) => set({ to_amount: e.target.value })} aria-invalid={Boolean(errors.to_amount)} aria-describedby={errors.to_amount ? 't-ta-err' : 't-ta-hint'} />
              {errors.to_amount ? <p id="t-ta-err" role="alert" className="bad ferr">{t(errors.to_amount)}</p> : <p id="t-ta-hint" className="muted ferr">{t('transfer.receivedHint')}</p>}
            </div>
          )}
          <div>
            <label className="lbl" htmlFor="t-date">{t('transfer.date')}</label>
            <input id="t-date" type="date" max={localDay()} className={`${field(errors.date)} w-full`} value={form.date}
              onChange={(e) => set({ date: e.target.value })} aria-invalid={Boolean(errors.date)} aria-describedby={errors.date ? 't-date-err' : undefined} />
            {errors.date && <p id="t-date-err" role="alert" className="bad ferr">{t(errors.date)}</p>}
          </div>
          <div>
            <label className="lbl" htmlFor="t-desc">{t('transfer.description')}</label>
            <input id="t-desc" className="inp w-full" maxLength={120} placeholder={t('transfer.defaultDesc')} value={form.description} onChange={(e) => set({ description: e.target.value })} />
          </div>
          <div className="aact">
            <button type="submit" className="btn pri">{t('transfer.submit')}</button>
            <button type="button" className="btn" onClick={onCancel}>{t('transfer.cancel')}</button>
          </div>
        </form>
      )}
    </Box>
  );
}
