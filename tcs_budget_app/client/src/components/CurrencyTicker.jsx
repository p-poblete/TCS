import { useEffect, useState } from 'react';
import { socket } from '../services/socketService';
import { fetchExchangeRatesWithTrend } from '../services/currencyService';

const TREND_STYLES = {
  up: { arrow: '▲', color: 'text-emerald-400', label: 'Subió' },
  down: { arrow: '▼', color: 'text-rose-400', label: 'Bajó' },
  flat: { arrow: '▬', color: 'text-gray-400', label: 'Sin cambio' }
};

export default function CurrencyTicker({ baseCurrency = 'USD' }) {
  const [rates, setRates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdate, setLastUpdate] = useState('');

  useEffect(() => {
    let cancelled = false;

    const loadInitial = async () => {
      setLoading(true);
      setError('');
      setLastUpdate('');

      const data = await fetchExchangeRatesWithTrend(baseCurrency);
      if (cancelled) return; // evita pisar datos si cambió la moneda base mientras cargaba

      setRates((data.rates || []).filter((r) => r.symbol !== baseCurrency));
      if (data.error) setError(data.error);
      setLoading(false);
    };

    // Re-suscribe también tras una reconexión del socket (ej. el backend se reinició)
    const subscribe = () => socket.emit('subscribe_currency', baseCurrency);

    const handleCurrencyUpdate = (data) => {
      if (data.base === baseCurrency) {
        setRates(data.rates.filter((r) => r.symbol !== baseCurrency));
        setLastUpdate(data.timestamp);
        setError('');
        setLoading(false);
      }
    };

    loadInitial();
    subscribe();

    socket.on('connect', subscribe);
    socket.on('currency_update', handleCurrencyUpdate);

    return () => {
      cancelled = true;
      socket.off('connect', subscribe);
      socket.off('currency_update', handleCurrencyUpdate);
    };
  }, [baseCurrency]);

  if (loading) {
    return (
      <div className="w-full bg-gray-900 text-gray-400 border-b border-gray-800 py-2 px-4 text-xs font-mono text-center">
        Conectando canal WebSockets ({baseCurrency})...
      </div>
    );
  }

  if (rates.length === 0) {
    return (
      <div className="w-full bg-gray-900 text-rose-400 border-b border-gray-800 py-2 px-4 text-xs font-mono text-center">
        Tasas de cambio no disponibles{error ? `: ${error}` : ''}
      </div>
    );
  }

  const repeatedRates = [...rates, ...rates, ...rates, ...rates];

  return (
    <div className="w-full bg-gray-900 text-gray-200 border-b border-gray-800 py-2 overflow-hidden whitespace-nowrap shadow-sm text-xs font-mono select-none flex items-center">
      <style>{`
        @keyframes marqueeSeamless {
          0% { transform: translateX(0); }
          100% { transform: translateX(-50%); }
        }
        .animate-marquee-seamless {
          display: flex;
          width: max-content;
          animation: marqueeSeamless 30s linear infinite;
        }
        .animate-marquee-seamless:hover {
          animation-play-state: paused;
        }
      `}</style>

      <div className="animate-marquee-seamless">
        {repeatedRates.map((item, index) => {
          const style = TREND_STYLES[item.trend] || TREND_STYLES.flat;
          const tooltip = item.change
            ? `${style.label} ${item.change} respecto al último cambio`
            : style.label;

          return (
            <div
              key={`${item.symbol}-${index}`}
              className="flex items-center shrink-0"
              title={tooltip}
            >
              <span className="mx-3 text-gray-500 font-bold">/</span>
              <span className={`font-semibold tracking-tight ${item.trend === 'flat' ? 'text-gray-100' : style.color}`}>
                {baseCurrency}/{item.symbol} = {item.rate}
              </span>

              <span className={`ml-1.5 font-bold ${style.color}`}>{style.arrow}</span>

              {item.change && (
                <span className={`ml-1 text-[10px] ${style.color}`}>{item.change}</span>
              )}
            </div>
          );
        })}
      </div>

      {lastUpdate && (
        <span className="ml-auto mr-4 hidden md:inline-block text-[10px] text-emerald-400 font-bold bg-gray-800 px-2 py-0.5 rounded border border-emerald-500/30 shrink-0">
          ● LIVE {lastUpdate}
        </span>
      )}
    </div>
  );
}