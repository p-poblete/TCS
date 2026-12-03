import { useEffect, useRef, useState } from 'react';
import { squarify } from '../../utils/treemap';

// Mapa de categorías (direccion-visual §5.3): el área es el gasto; el tono, el cambio frente a la media de 3 meses.
// Sube ≥ 10 % → tinte de gasto; baja ≥ 10 % → tinte de ingreso; si no, neutro. Cada recuadro lleva ▲/▼ además del tinte.
// `items` = [{ key, name, value, delta (% o null), href, ariaLabel, amount (texto) }]; `onSelect(item)` abre el detalle.
const HEIGHT = 260;

export function Treemap({ items, ariaLabel, onSelect }) {
  const host = useRef(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = host.current;
    if (!el) return undefined;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cells = width ? squarify(items, width, HEIGHT) : [];

  return (
    <div ref={host} className="tmap" style={{ height: HEIGHT }}>
      <svg width={width} height={HEIGHT} viewBox={`0 0 ${width || 1} ${HEIGHT}`} role="group" aria-label={ariaLabel}>
        {cells.map((c) => {
          const up = c.delta !== null && c.delta >= 10;
          const dn = c.delta !== null && c.delta <= -10;
          const arrow = up ? '▲ ' : dn ? '▼ ' : '';
          const x = c.x + 1;
          const y = c.y + 1;
          const w = c.w - 2;
          const h = c.h - 2;
          const aw = w - 16;
          const fits = Math.floor(aw / 6.8) - arrow.length; // caracteres que caben
          const fullName = (c.name.length + arrow.length) * 6.8 <= aw;
          const showName = h >= 20 && (fullName || fits >= 3);
          const shownName = fullName ? c.name : `${c.name.slice(0, Math.max(fits - 1, 1))}…`;
          const showAmt = showName && h >= 38 && c.amount.length * 7.3 <= aw;
          const activate = (e) => {
            if (e.button !== undefined && (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;
            e.preventDefault();
            onSelect?.(c);
          };
          return (
            <a key={c.key} href={c.href} className="tm-a" aria-label={c.ariaLabel} onClick={activate}>
              <rect className={`tm${up ? ' up' : dn ? ' dn' : ''}`} rx="6" x={x} y={y} width={Math.max(w, 0)} height={Math.max(h, 0)}>
                <title>{c.ariaLabel}</title>
              </rect>
              {(showName || (!showName && w >= 24 && h >= 20 && arrow)) && (
                <text className="tm-n" x={x + 8} y={y + 16} pointerEvents="none">{arrow}{showName ? shownName : ''}</text>
              )}
              {showAmt && <text className="tm-v" x={x + 8} y={y + 32} pointerEvents="none">{c.amount}</text>}
            </a>
          );
        })}
      </svg>
    </div>
  );
}
