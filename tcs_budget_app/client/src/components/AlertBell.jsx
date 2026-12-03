import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import es from '../locales/es.json';
import en from '../locales/en.json';
import { alertLevel, alertLink, composeAlert } from '../utils/alertText';

// Campana del centro de alertas (S6): historial persistido, marca de leída y enlace al dato (S4).
// `alerts` viene de GET /api/alerts; el texto se compone con el idioma activo.
export default function AlertBell({ alerts, lang, t, navigate, onRead, onReadAll }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const button = useRef(null);
  const unread = alerts.filter((a) => !a.read_at).length;

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (root.current && !root.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const go = (alert) => {
    const link = alertLink(alert);
    if (!alert.read_at) onRead(alert.id);
    setOpen(false);
    if (link) navigate(link.path, link.search);
  };
  const when = (iso) => new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'es-PE', { day: 'numeric', month: 'short' }).format(new Date(iso));

  return (
    <div className="bell" ref={root}>
      <button type="button" ref={button} className="btn bell-btn" aria-haspopup="true" aria-expanded={open}
        aria-label={t('bell.label', { count: unread })} onClick={() => setOpen((v) => !v)}>
        <Icon name="bell" />
        {unread > 0 && <span className="bell-n num" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="bell-panel menu" role="region" aria-label={t('bell.title')}>
          <div className="bell-head">
            <strong>{t('bell.title')}</strong>
            <button type="button" className="link-more" disabled={unread === 0} onClick={onReadAll}>{t('bell.readAll')}</button>
          </div>
          {alerts.length === 0 ? (
            <p className="note" style={{ padding: 8 }}>{t('bell.empty')}</p>
          ) : (
            <ul className="bell-list">
              {alerts.map((a) => {
                const { title, message } = composeAlert(a, lang, { es, en });
                const level = alertLevel(a);
                const link = alertLink(a);
                return (
                  <li key={a.id} className={`bell-item${a.read_at ? ' seen' : ''}`}>
                    <button type="button" className="bell-row" onClick={() => go(a)} aria-describedby={`bell-m-${a.id}`}>
                      <span className={`bell-ic ${level === 'danger' ? 'bad' : 'warn'}`} aria-hidden="true">{level === 'danger' ? '!' : 'i'}</span>
                      <span className="bell-tx">
                        <span className="bell-t">{title}{!a.read_at && <span className="sr"> ({t('bell.unread')})</span>}</span>
                        <span className="bell-m" id={`bell-m-${a.id}`}>{message}</span>
                        <span className="bell-d">{when(a.created_at)}{link ? ` · ${t('bell.view')}` : ''}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
