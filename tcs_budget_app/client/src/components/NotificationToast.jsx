import { useEffect, useState } from 'react';
import { socket } from '../services/socketService';
import es from '../locales/es.json';
import en from '../locales/en.json';
import { alertLevel, alertLink, composeAlert } from '../utils/alertText';

// Avisos emergentes de la sala del usuario (S6). El servidor envía datos; el texto se compone aquí
// con el idioma activo. Las alertas de presupuesto enlazan al dato que las provocó (S4).
export default function NotificationToast({ lang = 'es', navigate, t }) {
  const [alerts, setAlerts] = useState([]);

  useEffect(() => {
    const handleAlert = (newAlert) => {
      setAlerts((prev) => [newAlert, ...prev].slice(0, 4));

      // Se oculta automáticamente (las de presupuesto duran más: llevan enlace)
      setTimeout(() => {
        setAlerts((prev) => prev.filter((a) => a.id !== newAlert.id));
      }, newAlert.data?.kind === 'alert' ? 10000 : 6000);
    };

    socket.on('budget_alert', handleAlert);

    return () => {
      socket.off('budget_alert', handleAlert);
    };
  }, []);

  if (alerts.length === 0) return null;

  const dismiss = (id) => setAlerts((prev) => prev.filter((a) => a.id !== id));

  return (
    <div className="fixed left-4 right-4 sm:left-auto sm:right-6 bottom-[calc(56px+env(safe-area-inset-bottom,0px)+12px)] sm:bottom-6 z-[9999] flex flex-col gap-3 sm:max-w-sm sm:w-full pointer-events-none" role="status" aria-live="polite">
      {alerts.map((alert) => {
        const { title, message } = composeAlert(alert, lang, { es, en });
        const link = alertLink(alert);
        const isBudget = alert.data?.kind === 'alert';
        const danger = isBudget && alertLevel(alert) === 'danger';
        return (
        <div
          key={alert.id}
          className={`pointer-events-auto bg-raised border border-border border-l-4 ${danger ? 'border-l-[var(--gasto)]' : 'border-l-accent'} text-text p-4 rounded-xl shadow-lg flex flex-col gap-1`}
        >
          <div className="flex justify-between items-center gap-2">
            <span className={`font-bold text-sm ${danger ? 'bad' : 'text-accent'}`}>
              {isBudget && <span aria-hidden="true">{danger ? '! ' : 'i '}</span>}{title}
            </span>
            <span className="text-[10px] text-faint">{alert.timestamp}</span>
          </div>
          <p className="text-xs text-muted mt-1">{message}</p>
          {isBudget && (
            <div className="flex gap-3 mt-1" style={{ fontSize: 12 }}>
              {link && navigate && (
                <a className="link-more" href={link.path + link.search}
                  onClick={(e) => { e.preventDefault(); navigate(link.path, link.search); dismiss(alert.id); }}>{t('bell.view')}</a>
              )}
              <button type="button" className="link-more" onClick={() => dismiss(alert.id)}>{t('bell.dismiss')}</button>
            </div>
          )}
        </div>
        );
      })}
    </div>
  );
}
