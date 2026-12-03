import { useEffect, useRef, useState } from 'react';

const PAD = { top: 18, right: 4, bottom: 20, left: 4 };

// Velas de la liquidez M4 (S5) o del tipo de cambio (corte 12): apertura, cierre, máximo y mínimo ya calculados por el servidor.
// Una vela con `partial` (período incompleto) dibuja el cuerpo punteado.
// Color por sentido (subida/bajada) y además forma (cuerpo relleno o hueco), no solo color.
// Foco con teclado: flechas recorren las velas.
export function CandleChart({ candles = [], height = 200, formatValue, formatAxis, formatMonth, ariaLabel, hint }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(600);
  const [active, setActive] = useState(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setWidth(Math.max(200, Math.round(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(200, Math.round(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  if (!candles.length) return null;
  let min = Math.min(...candles.map((c) => c.low));
  let max = Math.max(...candles.map((c) => c.high));
  if (min === max) { min -= 1; max += 1; }
  const pad = (max - min) * 0.08;
  min -= pad; max += pad;
  const w = width - PAD.left - PAD.right;
  const h = height - PAD.top - PAD.bottom;
  const slot = w / candles.length;
  const bw = Math.min(28, Math.max(4, slot * 0.5));
  const y = (v) => PAD.top + (1 - (v - min) / (max - min)) * h;
  const cx = (i) => PAD.left + slot * (i + 0.5);
  const ticks = [0, 0.5, 1].map((f) => ({ v: min + (max - min) * (1 - f), y: PAD.top + f * h }));
  const at = active ?? candles.length - 1;
  const c = candles[at];
  const tipLeft = cx(at) > width / 2;
  const clamp = (i) => Math.min(candles.length - 1, Math.max(0, i));
  const onKey = (e) => {
    const keys = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: candles.length - 1 };
    if (e.key in keys) { e.preventDefault(); setActive(clamp(keys[e.key])); }
  };
  const indexAt = (e) => {
    const box = wrap.current.getBoundingClientRect();
    return clamp(Math.floor(((e.clientX - box.left - PAD.left) / Math.max(1, box.width - PAD.left - PAD.right)) * candles.length));
  };
  const summary = (k) => `${formatMonth(k.month)}: O ${formatValue(k.open)}, C ${formatValue(k.close)}, H ${formatValue(k.high)}, L ${formatValue(k.low)}`;

  return (
    <div className="chart candle" ref={wrap}>
      <div className="area-in" tabIndex={0} role="group" aria-label={`${ariaLabel}. ${hint || ''}`}
        onKeyDown={onKey} onFocus={() => setActive((a) => a ?? candles.length - 1)} onBlur={() => setActive(null)}
        onPointerMove={(e) => setActive(indexAt(e))} onPointerLeave={() => setActive(null)}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel} focusable="false">
          {ticks.map((tk) => (
            <g key={tk.y}>
              <line x1={PAD.left} x2={width - PAD.right} y1={tk.y} y2={tk.y} className="gl" />
              <text x={PAD.left} y={tk.y - 4} className="ax">{formatAxis ? formatAxis(tk.v) : tk.v.toFixed(0)}</text>
            </g>
          ))}
          {candles.map((k, i) => {
            const up = k.close >= k.open;
            const top = y(Math.max(k.open, k.close));
            const bodyH = Math.max(2, Math.abs(y(k.open) - y(k.close)));
            return (
              <g key={k.month} className={`cd ${up ? 'up' : 'dn'}${k.partial ? ' pt' : ''}${i === at && active !== null ? ' on' : ''}`}>
                <line x1={cx(i)} x2={cx(i)} y1={y(k.high)} y2={y(k.low)} className="wk" />
                <rect x={cx(i) - bw / 2} y={top} width={bw} height={bodyH} rx="1.5" className="bd" />
              </g>
            );
          })}
          <text x={PAD.left} y={height - 4} className="ax">{formatMonth(candles[0].month)}</text>
          <text x={width - PAD.right} y={height - 4} className="ax" textAnchor="end">{formatMonth(candles[candles.length - 1].month)}</text>
        </svg>
        {active !== null && (
          <div className="tip" style={{ left: cx(at), transform: `translateX(${tipLeft ? 'calc(-100% - 10px)' : '10px'})` }} aria-hidden="true">
            <span className="muted">{formatMonth(c.month)}</span>
            <b className="num">{formatValue(c.close)}</b>
            <span className="faint num">{formatValue(c.low)} – {formatValue(c.high)}</span>
          </div>
        )}
        <span className="sr" aria-live="polite">{active !== null ? summary(c) : ''}</span>
      </div>
    </div>
  );
}
