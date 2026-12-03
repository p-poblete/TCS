import { useState } from 'react';
import { Box } from './kit';

// S8: lista «Configura tu panel». Cada paso se marca cuando el servidor ve el dato (dashboard.setup) y enlaza
// a la sección que lo completa. El paso de límites ofrece repartir el ingreso planificado 50/30/20.
const STEPS = [
  { key: 'accounts', to: '/cuentas' },
  { key: 'income', to: '/presupuesto' },
  { key: 'limits', to: '/presupuesto' },
  { key: 'recurring', to: '/calendario' },
  { key: 'goals', to: '/metas' }
];

export default function SetupChecklist({ setup, t, search = '', navigate, request, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!setup || setup.complete) return null;

  const go = (to) => (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };

  const suggest = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await request('/categories/suggest-limits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apply: true }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t('setup.suggestError'));
      await onChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box title={t('setup.title')} meta={t('setup.progress', { done: setup.done, total: setup.total })}>
      <p className="sub">{t('setup.intro')}</p>
      <ol className="setup">
        {STEPS.map(({ key, to }) => {
          const done = Boolean(setup.steps[key]);
          return (
            <li key={key} className={done ? 'done' : ''}>
              <span className="mark" aria-hidden="true">{done ? '[x]' : '[ ]'}</span>
              <span className="st">
                <a href={`${to}${search}`} onClick={go(to)}>{t(`setup.${key}`)}</a>
                <span className="note"> {done ? t('setup.done') : t(`setup.${key}Hint`)}</span>
              </span>
              {key === 'limits' && !done && setup.steps.income && (
                <button type="button" className="btn" disabled={busy} onClick={suggest}>{t('setup.suggest')}</button>
              )}
              <span className="sr">{done ? t('setup.done') : t('setup.pending')}</span>
            </li>
          );
        })}
      </ol>
      {error && <p className="note bad" role="alert">{error}</p>}
    </Box>
  );
}
