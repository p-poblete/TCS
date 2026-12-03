import { useId } from 'react';

// Barra de presupuesto en SVG propio (direccion-visual §5.8): pista de 8 px con contorno,
// lo gastado en tinta (o --gasto rayado si pasa del límite) y una marca en el límite.
// `avg` (media de 3 meses) se dibuja como una marca vertical de 1 px y `reference` (referencia 50/30/20)
// como un triángulo bajo la pista. `value`, `limit`, `avg` y `reference` son importes ya calculados por
// el servidor; aquí solo se dibuja.
export function BulletBar({ value, limit, avg = null, reference = null, scaleTo = 0, exceeded = false, color = 'var(--text)', ariaLabel }) {
  const uid = useId().replace(/:/g, '');
  const v = Math.max(0, Number(value) || 0);
  const l = Math.max(0, Number(limit) || 0);
  const a = Number.isFinite(avg) && avg > 0 ? avg : null;
  const r = Number.isFinite(reference) && reference > 0 ? reference : null;
  const scale = Math.max(v, l, a || 0, r || 0, Number(scaleTo) || 0) || 1;
  const pct = (n) => `${Math.min(100, (n / scale) * 100)}%`;
  const overStart = (l / scale) * 100;
  const marks = a !== null || r !== null;
  const H = marks ? 14 : 8;
  const y0 = marks ? 3 : 0;

  return (
    <svg width="100%" height={H} role="img" aria-label={ariaLabel} focusable="false" style={{ overflow: 'visible' }}>
      <defs>
        <pattern id={`${uid}-hatch`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="5" height="5" fill="var(--gasto)" />
          <rect width="2" height="5" fill="var(--surface)" />
        </pattern>
        <clipPath id={`${uid}-clip`}><rect y={y0} width="100%" height="8" rx="4" /></clipPath>
      </defs>
      <rect x="0.5" y={y0 + 0.5} height="7" rx="3.5" fill="none" stroke="var(--control)" style={{ width: 'calc(100% - 1px)' }} />
      <g clipPath={`url(#${uid}-clip)`}>
        {exceeded && v > l ? (
          <>
            <rect x="0" y={y0} width={`${overStart}%`} height="8" fill={color} />
            <rect x={`${overStart}%`} y={y0} width={`${100 - overStart}%`} height="8" fill={`url(#${uid}-hatch)`} />
          </>
        ) : (
          <rect x="0" y={y0} width={pct(v)} height="8" fill={exceeded ? 'var(--gasto)' : color} />
        )}
      </g>
      {l > 0 && l < scale && <rect x={pct(l)} y={y0} width="1" height="8" fill="var(--text)" />}
      {a !== null && <rect x={pct(a)} y="0" width="1" height={H} fill="var(--muted)" />}
      {r !== null && (
        <svg x={pct(r)} y={H - 5} overflow="visible" width="1" height="5"><polygon points="-4,5 4,5 0,0" fill="var(--accent)" /></svg>
      )}
    </svg>
  );
}
