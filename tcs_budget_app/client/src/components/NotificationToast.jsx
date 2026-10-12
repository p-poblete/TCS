import { useEffect, useState } from 'react';
import { socket } from '../services/socketService';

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
    <div className="fixed bottom-6 right-6 z-[9999] flex flex-col gap-3 max-w-sm w-full pointer-events-none">
      {alerts.map((alert) => (
        <div
          key={alert.id}
          className="pointer-events-auto bg-gray-900 border-l-4 border-amber-500 text-white p-4 rounded-xl shadow-2xl flex flex-col gap-1 transition-all duration-300 ease-in-out transform translate-y-0"
        >
          <div className="flex justify-between items-center">
            <span className="font-bold text-sm text-amber-400">{alert.title}</span>
            <span className="text-[10px] text-gray-400">{alert.timestamp}</span>
          </div>
          <p className="text-xs text-gray-200 mt-1">{alert.message}</p>
        </div>
      ))}
    </div>
  );
}