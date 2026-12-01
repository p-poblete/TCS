import { useEffect, useId, useMemo, useRef, useState } from 'react';

const PAD = { top: 18, right: 4, bottom: 20, left: 4 };

// Área con línea de lectura (S5). Recibe la serie ya calculada por el servidor
// ([{ date, value }]); aquí solo se escala y se dibuja. Foco con teclado: flechas
// recorren los puntos, Inicio/Fin saltan a los extremos y Enter lo selecciona.
export function AreaChart({ series = [], height = 200, formatValue, formatAxis, formatDate, ariaLabel, hint, onSelect, estimated = false, selectLabel }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(600);
  const [active, setActive] = useState(null);
  const gid = `ga${useId().replace(/\W/g, '')}`;

  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setWidth(Math.max(200, Math.round(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(200, Math.round(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  const geo = useMemo(() => {
    const values = series.map((p) => p.value);
    if (!values.length) return null;
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (min === max) { min -= 1; max += 1; }
    const pad = (max - min) * 0.08;
    min -= pad; max += pad;
    const w = width - PAD.left - PAD.right;
    const h = height - PAD.top - PAD.bottom;
    const x = (i) => PAD.left + (series.length > 1 ? (i / (series.length - 1)) * w : w / 2);
    const y = (v) => PAD.top + (1 - (v - min) / (max - min)) * h;
    // Con más puntos que píxeles se dibuja una de cada n (la lectura usa todos)
    const step = Math.max(1, Math.floor(series.length / (w / 2)));
    const idx = [];
    for (let i = 0; i < series.length; i += step) idx.push(i);
    if (idx[idx.length - 1] !== series.length - 1) idx.push(series.length - 1);
    const line = idx.map((i, n) => `${n ? 'L' : 'M'}${x(i).toFixed(1)} ${y(series[i].value).toFixed(1)}`).join('');
    const base = height - PAD.bottom;
    const area = `${line}L${x(series.length - 1).toFixed(1)} ${base}L${x(0).toFixed(1)} ${base}Z`;
    const ticks = [0, 0.5, 1].map((f) => { const v = min + (max - min) * (1 - f); return { v, y: PAD.top + f * h }; });
    return { x, y, line, area, ticks, base };
  }, [series, width, height]);

  if (!geo) return null;
  const at = active ?? series.length - 1;
  const point = series[at];
  const px = geo.x(at);
  const clamp = (i) => Math.min(series.length - 1, Math.max(0, i));
  const indexAt = (e) => {
    const box = wrap.current.getBoundingClientRect();
    const rel = (e.clientX - box.left - PAD.left) / Math.max(1, box.width - PAD.left - PAD.right);
    return clamp(Math.round(rel * (series.length - 1)));
  };
  const fromPointer = (e) => setActive(indexAt(e));
  const onKey = (e) => {
    const keys = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: series.length - 1, PageUp: at - 7, PageDown: at + 7 };
    if (e.key in keys) { e.preventDefault(); setActive(clamp(keys[e.key])); }
    else if (e.key === 'Enter' && onSelect) { e.preventDefault(); onSelect(point.date); }
  };
  const tipLeft = px > width / 2;

  return (
    <div className="chart area" ref={wrap}>
      <div className="area-in" tabIndex={0} role="group" aria-label={`${ariaLabel}. ${hint || ''}`}
        onKeyDown={onKey} onFocus={() => setActive((a) => a ?? series.length - 1)} onBlur={() => setActive(null)}
        onPointerMove={fromPointer} onPointerLeave={() => setActive(null)}
        onClick={(e) => { const i = indexAt(e); setActive(i); if (onSelect) onSelect(series[i].date); }}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel} focusable="false">
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: 'var(--text)', stopOpacity: 0.14 }} />
              <stop offset="1" style={{ stopColor: 'var(--text)', stopOpacity: 0 }} />
            </linearGradient>
            <pattern id={`${gid}h`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="4" style={{ stroke: 'var(--faint)' }} strokeWidth="1.5" />
            </pattern>
          </defs>
          {geo.ticks.map((tk) => (
            <g key={tk.y}>
              <line x1={PAD.left} x2={width - PAD.right} y1={tk.y} y2={tk.y} className="gl" />
              <text x={PAD.left} y={tk.y - 4} className="ax">{formatAxis ? formatAxis(tk.v) : tk.v.toFixed(0)}</text>
            </g>
          ))}
          <path d={geo.area} style={{ fill: `url(#${gid})` }} />
          <path d={geo.line} fill="none" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" style={{ stroke: 'var(--text)' }} />
          {estimated && <path d={geo.line} fill="none" strokeWidth="1.5" strokeDasharray="2 3" style={{ stroke: 'var(--faint)' }} />}
          <text x={PAD.left} y={height - 4} className="ax">{formatDate(series[0].date)}</text>
          <text x={width - PAD.right} y={height - 4} className="ax" textAnchor="end">{formatDate(series[series.length - 1].date)}</text>
          {active !== null && (
            <g pointerEvents="none">
              <line x1={px} x2={px} y1={PAD.top} y2={geo.base} style={{ stroke: 'var(--accent)' }} strokeWidth="1" />
              <circle cx={px} cy={geo.y(point.value)} r="4" style={{ fill: 'var(--surface)', stroke: 'var(--accent)' }} strokeWidth="1.5" />
            </g>
          )}
        </svg>
        {active !== null && (
          <div className="tip" style={{ left: px, transform: `translateX(${tipLeft ? 'calc(-100% - 10px)' : '10px'})` }} aria-hidden="true">
            <span className="muted">{formatDate(point.date)}</span>
            <b className="num">{estimated ? '≈ ' : ''}{formatValue(point.value)}</b>
            {onSelect && selectLabel && <span className="faint">{selectLabel(point.date)}</span>}
          </div>
        )}
        <span className="sr" aria-live="polite">{active !== null ? `${formatDate(point.date)}: ${formatValue(point.value)}` : ''}</span>
      </div>
    </div>
  );
}
