import { useEffect, useRef, useState } from 'react';
import { Box } from '../components/kit';
import { formatMoney } from '../utils/formatters';

const DASH = '—';
const UNDO_MS = 5000;
const emptyForm = { name: '', target: '', deadline: '', account_id: '' };

// Metas (R8): dinero apartado dentro de una cuenta. Todas las cifras (efectivo, progreso, ritmo, disponible,
// lo que falta) las calcula el servidor (GET /api/goals); aquí solo se muestran y se envían las acciones.
// Eliminar sigue la regla común (R12): se oculta la fila, «Deshacer» 5 s y el DELETE se envía al terminar.
export default function GoalsView({ accounts, version, request, onChanged, t, locale }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  const [move, setMove] = useState(null); // { id, kind: 'allocate' | 'release', amount }
  const [moveError, setMoveError] = useState('');
  const [confirmId, setConfirmId] = useState(null);
  const [hidden, setHidden] = useState([]);
  const pending = useRef(new Map()); // id -> timer
  const errRef = useRef(null);
  const newBtn = useRef(null);

  useEffect(() => {
    let alive = true;
    request('/goals')
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || t('goals.loadError'));
        if (alive) { setData(body); setError(''); }
      })
      .catch((err) => { if (alive) setError(err.message); });
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, tick]);

  useEffect(() => { if (error) errRef.current?.focus(); }, [error]);

  // Al salir de la vista, los borrados pendientes se envían ya (keepalive)
  useEffect(() => {
    const flush = () => {
      pending.current.forEach((timer, id) => {
        clearTimeout(timer);
        request(`/goals/${id}`, { method: 'DELETE', keepalive: true }).catch(() => {});
      });
      pending.current.clear();
    };
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reload = () => { setTick((n) => n + 1); onChanged?.(); };
  const money = (n, c) => formatMoney(n, c, locale);
  const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const dateFmt = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const fmtDay = (d) => dateFmt.format(new Date(`${d}T00:00:00Z`));

  const openAccounts = accounts.filter((a) => !a.archived && a.kind !== 'credit');
  const goals = (data?.goals || []).filter((g) => !hidden.includes(g.id));
  const summary = data?.accounts || [];
  const short = summary.filter((a) => a.shortfall > 0);

  const write = async (route, init, okMessage) => {
    setError('');
    setBusy(true);
    try {
      const res = await request(route, { ...init, headers: { 'Content-Type': 'application/json' } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { const e = new Error(body.error || t('goals.loadError')); e.field = body.field; throw e; }
      if (okMessage) setNotice(okMessage);
      reload();
      return body;
    } catch (err) {
      return { error: err.message, field: err.field };
    } finally {
      setBusy(false);
    }
  };

  const closeForm = () => {
    setFormOpen(false); setEditingId(null); setForm(emptyForm); setErrors({});
    requestAnimationFrame(() => newBtn.current?.focus());
  };

  const openForm = (g) => {
    setNotice('');
    setErrors({});
    setEditingId(g ? g.id : null);
    setForm(g ? { name: g.name, target: String(g.target), deadline: g.deadline || '', account_id: String(g.account_id) } : { ...emptyForm, account_id: openAccounts[0] ? String(openAccounts[0].id) : '' });
    setFormOpen(true);
    requestAnimationFrame(() => document.getElementById('g-name')?.focus());
  };

  const validate = () => {
    const e = {};
    if (!form.name.trim() || form.name.trim().length > 60) e.name = t('goals.errName');
    const target = Number(form.target);
    if (form.target === '' || !Number.isFinite(target) || target <= 0) e.target = t('goals.errTarget');
    if (!form.account_id) e.account_id = t('goals.errAccount');
    return e;
  };

  const submit = async (e) => {
    e.preventDefault();
    const bad = validate();
    setErrors(bad);
    const first = ['name', 'target', 'account_id'].find((k) => bad[k]);
    if (first) { requestAnimationFrame(() => document.getElementById(`g-${first}`)?.focus()); return; }
    const body = { name: form.name.trim(), target: Number(form.target), deadline: form.deadline || null, account_id: Number(form.account_id) };
    const res = await write(editingId ? `/goals/${editingId}` : '/goals', { method: editingId ? 'PUT' : 'POST', body: JSON.stringify(body) }, t('goals.saved'));
    if (res.error) {
      setErrors({ [res.field || 'name']: res.error });
      requestAnimationFrame(() => document.getElementById(`g-${res.field || 'name'}`)?.focus());
    } else closeForm();
  };

  const submitMove = async (e) => {
    e.preventDefault();
    const amount = Number(move.amount);
    if (move.amount === '' || !Number.isFinite(amount) || amount <= 0) { setMoveError(t('goals.errAmount')); return; }
    const res = await write(`/goals/${move.id}/${move.kind}`, { method: 'POST', body: JSON.stringify({ amount }) }, t(move.kind === 'allocate' ? 'goals.allocated' : 'goals.released'));
    if (res.error) { setMoveError(res.error); return; }
    setMove(null); setMoveError('');
  };

  const requestRemove = (id) => {
    setConfirmId(null);
    setHidden((h) => [...h, id]);
    pending.current.set(id, setTimeout(async () => {
      pending.current.delete(id);
      const res = await request(`/goals/${id}`, { method: 'DELETE' }).catch(() => null);
      if (!res || (!res.ok && res.status !== 404)) setError(t('goals.deleteError'));
      setHidden((h) => h.filter((x) => x !== id));
      reload();
    }, UNDO_MS));
  };

  const undoRemove = (id) => {
    clearTimeout(pending.current.get(id));
    pending.current.delete(id);
    setHidden((h) => h.filter((x) => x !== id));
  };

  const field = (k) => `inp w-full${errors[k] ? ' err' : ''}`;
  const fieldErr = (k) => errors[k] && <p id={`g-${k}-err`} role="alert" className="bad ferr">{errors[k]}</p>;
  const aria = (k) => ({ 'aria-invalid': Boolean(errors[k]), 'aria-describedby': errors[k] ? `g-${k}-err` : undefined });

  const statusChip = (g) => {
    if (g.status === 'overdue') return <span className="chip out">{t('goals.overdue')}</span>;
    if (g.status === 'done') return <span className="chip in">{t('goals.done')}</span>;
    return null;
  };

  const paceText = (g) => {
    if (!g.deadline) return null;
    if (g.status === 'overdue') return t('goals.overdue');
    if (g.pace === null) return null;
    return t('goals.pace', { amount: money(g.pace, g.currency), months: g.months_left });
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>{t('nav.goals')}</h1>
          <p className="sub">{t('goals.subtitle')}</p>
        </div>
      </div>

      <div className="g">
        {error && <div className="alert-err" role="alert" tabIndex={-1} ref={errRef}><span aria-hidden="true">! </span>{error}</div>}
        {notice && <div className="alert-ok" role="status">{notice}</div>}

        {short.map((a) => (
          <div key={a.account_id} className="alert-err" role="status">
            <span aria-hidden="true">~ </span>{t('goals.shortfall', { amount: money(a.shortfall, a.currency) })} <span className="muted">({a.name})</span>
          </div>
        ))}

        <Box
          title={t('goals.listTitle')}
          meta={goals.length ? String(goals.length) : undefined}
          toolbar={(
            <button type="button" ref={newBtn} className="btn" aria-expanded={formOpen} disabled={!openAccounts.length}
              onClick={() => (formOpen && !editingId ? closeForm() : openForm(null))}>
              {formOpen && !editingId ? t('goals.closeForm') : t('goals.new')}
            </button>
          )}
        >
          {formOpen && (
            <form onSubmit={submit} className="aform tform" noValidate onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); closeForm(); } }}>
              <div>
                <label className="lbl" htmlFor="g-name">{t('goals.fName')}</label>
                <input id="g-name" className={field('name')} value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} {...aria('name')} />
                {fieldErr('name')}
              </div>
              <div>
                <label className="lbl" htmlFor="g-target">{t('goals.fTarget')}</label>
                <input id="g-target" type="number" step="0.01" min="0" inputMode="decimal" className={field('target')} value={form.target}
                  onChange={(e) => setForm({ ...form, target: e.target.value })} {...aria('target')} />
                {fieldErr('target')}
              </div>
              <div>
                <label className="lbl" htmlFor="g-account_id">{t('goals.fAccount')}</label>
                <select id="g-account_id" className={field('account_id')} value={form.account_id} onChange={(e) => setForm({ ...form, account_id: e.target.value })} {...aria('account_id')}>
                  <option value="">{DASH}</option>
                  {openAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
                </select>
                {fieldErr('account_id')}
              </div>
              <div>
                <label className="lbl" htmlFor="g-deadline">{t('goals.fDeadline')}</label>
                <input id="g-deadline" type="date" className={field('deadline')} value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} {...aria('deadline')} />
                {fieldErr('deadline') || <p className="note">{t('goals.fDeadlineHint')}</p>}
              </div>
              <div className="aact">
                <button type="submit" className="btn pri" disabled={busy}>{t('goals.save')}</button>
                <button type="button" className="btn" onClick={closeForm}>{t('goals.cancel')}</button>
              </div>
            </form>
          )}

          {data && goals.length === 0 && !formOpen && <p className="note">{openAccounts.length ? t('goals.empty') : t('goals.noAccounts')}</p>}

          {goals.length > 0 && (
            <ul className="clist">
              {goals.map((g) => {
                const paceLine = paceText(g);
                const active = move?.id === g.id;
                return (
                  <li key={g.id} className="goal">
                    <div className="gn">
                      <b>{g.name}</b>
                      <span className="chip">{g.account_name}</span>
                      {statusChip(g)}
                    </div>
                    <div className="ga num">{money(g.effective, g.currency)} <span className="muted">/ {money(g.target, g.currency)}</span></div>
                    <div className="gb">
                      <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, g.progress)}
                        aria-label={t('goals.progressAria', { name: g.name, pct: num.format(g.progress) })}>
                        <span style={{ width: `${Math.min(100, Math.max(0, g.progress))}%` }} className={g.status === 'overdue' ? 'late' : ''} />
                      </div>
                      <span className="num gp">{num.format(g.progress)} %</span>
                    </div>
                    <div className="gm muted">
                      {g.effective < g.allocated && <span className="bad">{t('goals.partial', { allocated: money(g.allocated, g.currency) })}</span>}
                      {g.deadline ? <span>{t('goals.until', { date: fmtDay(g.deadline) })}</span> : <span>{t('goals.noDeadline')}</span>}
                      {paceLine && <span className={g.status === 'overdue' ? 'bad' : ''}>{paceLine}</span>}
                    </div>
                    {active && (
                      <form className="gmove" onSubmit={submitMove} noValidate onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setMove(null); setMoveError(''); } }}>
                        <label className="lbl" htmlFor={`g-amt-${g.id}`}>{t(move.kind === 'allocate' ? 'goals.allocateLabel' : 'goals.releaseLabel', { currency: g.currency })}</label>
                        <input id={`g-amt-${g.id}`} type="number" step="0.01" min="0" inputMode="decimal" className={`inp${moveError ? ' err' : ''}`} value={move.amount} autoFocus
                          aria-invalid={Boolean(moveError)} aria-describedby={moveError ? `g-amt-${g.id}-err` : undefined}
                          onChange={(e) => setMove({ ...move, amount: e.target.value })} />
                        <button type="submit" className="btn pri" disabled={busy}>{t(move.kind === 'allocate' ? 'goals.allocate' : 'goals.release')}</button>
                        <button type="button" className="btn" onClick={() => { setMove(null); setMoveError(''); }}>{t('goals.cancel')}</button>
                        {moveError && <p id={`g-amt-${g.id}-err`} role="alert" className="bad ferr">{moveError}</p>}
                      </form>
                    )}
                    <div className="cact gx">
                      <button type="button" className="btn pri" onClick={() => { setMove({ id: g.id, kind: 'allocate', amount: '' }); setMoveError(''); }}>{t('goals.allocate')}</button>
                      <button type="button" className="btn" disabled={g.allocated <= 0} onClick={() => { setMove({ id: g.id, kind: 'release', amount: '' }); setMoveError(''); }}>{t('goals.release')}</button>
                      <button type="button" className="btn" onClick={() => openForm(g)}>{t('goals.edit')}</button>
                      {confirmId === g.id ? (
                        <>
                          <button type="button" className="btn danger" onClick={() => requestRemove(g.id)}>{t('goals.deleteYes')}</button>
                          <button type="button" className="btn" onClick={() => setConfirmId(null)}>{t('goals.cancel')}</button>
                        </>
                      ) : (
                        <button type="button" className="btn" onClick={() => setConfirmId(g.id)}>{t('goals.delete')}</button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Box>

        {summary.some((a) => a.allocated > 0 || a.shortfall > 0) && (
          <Box title={t('goals.accountsTitle')}>
            <ul className="clist">
              {summary.filter((a) => a.allocated > 0).map((a) => (
                <li key={a.account_id} className="crow">
                  <div className="cn"><b>{a.name}</b><span className="chip">{a.currency}</span></div>
                  <div className="ca num">{money(a.available, a.currency)}</div>
                  <div className="cm muted">{t('goals.accountLine', { balance: money(a.balance, a.currency), allocated: money(a.allocated, a.currency) })}</div>
                </li>
              ))}
            </ul>
          </Box>
        )}
      </div>

      {hidden.length > 0 && (
        <div className="fixed left-4 z-[9999] flex flex-col gap-2" style={{ bottom: 'calc(72px + env(safe-area-inset-bottom, 0px))' }} role="status" aria-live="polite">
          {hidden.map((id) => (
            <div key={id} className="toast text-sm px-4 py-3 flex items-center gap-4">
              <span>{t('goals.deleted')}</span>
              <button type="button" className="btn" onClick={() => undoRemove(id)}>{t('goals.undo')}</button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
