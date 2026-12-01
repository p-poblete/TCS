import { useEffect, useState } from 'react';
import { socket } from '../services/socketService';
import { fetchExchangeRatesWithTrend } from '../services/currencyService';

const TREND_STYLES = {
  up: { arrow: '▲', cls: 'up', label: 'Subió' },
  down: { arrow: '▼', cls: 'dn', label: 'Bajó' },
  flat: { arrow: '▬', cls: 'fl', label: 'Sin cambio' }
};

export default function CurrencyTicker({ baseCurrency = 'USD', lang = 'es' }) {
  const en = lang === 'en';
  const [rates, setRates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdate, setLastUpdate] = useState('');
  const [connected, setConnected] = useState(socket.connected);
  const [paused, setPaused] = useState(false);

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

    const onConnect = () => { setConnected(true); subscribe(); };
    const onDisconnect = () => setConnected(false);

    loadInitial();
    setConnected(socket.connected);
    subscribe();

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('currency_update', handleCurrencyUpdate);

    return () => {
      cancelled = true;
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('currency_update', handleCurrencyUpdate);
    };
  }, [baseCurrency]);

  if (loading) {
    return (
      <div className="ticker ticker-msg" role="status">
        {en ? 'Connecting rates channel' : 'Conectando canal WebSockets'} ({baseCurrency})...
      </div>
    );
  }

  if (rates.length === 0) {
    return (
      <div className="ticker ticker-msg bad" role="status">
        {en ? 'Exchange rates unavailable' : 'Tasas de cambio no disponibles'}{error ? `: ${error}` : ''}
      </div>
    );
  }

  const pairs = rates.map((item, index) => {
    const style = TREND_STYLES[item.trend] || TREND_STYLES.flat;
    const tooltip = item.change
      ? `${style.label} ${item.change} respecto al último cambio`
      : style.label;
    return (
      <span key={`${item.symbol}-${index}`} className="pair" title={tooltip}>
        <span className="pc">{baseCurrency}/{item.symbol}</span>
        <span className="pv">{item.rate}</span>
        <span className={`pd ${style.cls}`}>
          {style.arrow}{item.change ? ` ${item.change}` : ''}
        </span>
      </span>
    );
  });

  return (
    <div className={`ticker${paused ? ' paused' : ''}`}>
      <span className={`live${connected ? '' : ' off'}`} title={lastUpdate || undefined}>
        <span className="dot" aria-hidden="true" />
        <span className="lt">{connected ? (en ? 'live' : 'en vivo') : (en ? 'offline' : 'sin conexión')}</span>
      </span>

      {/* La cinta se duplica solo para el bucle continuo; el duplicado se oculta a lectores */}
      <div className="tk-view">
        <div className="tk-track">
          <div className="tk-set">{pairs}</div>
          <div className="tk-set" aria-hidden="true">{pairs}</div>
        </div>
      </div>

      <button type="button" className="tk-btn" aria-pressed={paused}
        aria-label={paused ? (en ? 'Resume rates' : 'Reanudar cotizaciones') : (en ? 'Pause rates' : 'Pausar cotizaciones')}
        onClick={() => setPaused((v) => !v)}>
        <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
          <path d={paused ? 'M8 5v14l11-7z' : 'M9 5v14M15 5v14'} />
        </svg>
      </button>
    </div>
  );
}
