import { useEffect, useState } from 'react';
import { socket } from '../services/socketService';
import es from '../locales/es.json';
import en from '../locales/en.json';
import { composeAlert } from '../utils/alertText';

const currentLang = () => {
  try { return localStorage.getItem('app-lang') || 'es'; } catch { return 'es'; }
};

export default function NotificationToast() {
  const [alerts, setAlerts] = useState([]);

  useEffect(() => {
    const handleAlert = (newAlert) => {
      console.log('⚡ Alerta WebSocket recibida en el cliente:', newAlert);
      setAlerts((prev) => [newAlert, ...prev]);

      // Se oculta automáticamente tras 6 segundos
      setTimeout(() => {
        setAlerts((prev) => prev.filter((a) => a.id !== newAlert.id));
      }, 6000);
    };

    socket.on('budget_alert', handleAlert);

    return () => {
      socket.off('budget_alert', handleAlert);
    };
  }, []);

  if (alerts.length === 0) return null;

  return (
    <div className="fixed left-4 right-4 sm:left-auto sm:right-6 bottom-[calc(56px+env(safe-area-inset-bottom,0px)+12px)] sm:bottom-6 z-[9999] flex flex-col gap-3 sm:max-w-sm sm:w-full pointer-events-none">
      {alerts.map((alert) => {
        const { title, message } = composeAlert(alert, currentLang(), { es, en });
        return (
        <div
          key={alert.id}
          className="pointer-events-auto bg-raised border border-border border-l-4 border-l-accent text-text p-4 rounded-xl shadow-lg flex flex-col gap-1 transition-all duration-300 ease-in-out transform translate-y-0"
        >
          <div className="flex justify-between items-center">
            <span className="font-bold text-sm text-accent">{title}</span>
            <span className="text-[10px] text-faint">{alert.timestamp}</span>
          </div>
          <p className="text-xs text-muted mt-1">{message}</p>
        </div>
        );
      })}
    </div>
  );
}