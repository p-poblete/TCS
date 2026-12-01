import { useId } from 'react';

// Barra de presupuesto en SVG propio (direccion-visual §5.8): pista de 8 px con contorno,
// lo gastado en tinta (o --gasto rayado si pasa del límite) y una marca en el límite.
// `value` y `limit` son importes ya calculados por el servidor; aquí solo se dibuja.
export function BulletBar({ value, limit, exceeded = false, color = 'var(--text)', ariaLabel }) {
  const uid = useId().replace(/:/g, '');
  const v = Math.max(0, Number(value) || 0);
  const l = Math.max(0, Number(limit) || 0);
  const scale = Math.max(v, l) || 1;
  const pct = (n) => `${Math.min(100, (n / scale) * 100)}%`;
  const limitX = (l / scale) * 100;
  const overStart = (l / scale) * 100;

  return (
    <svg width="100%" height="8" role="img" aria-label={ariaLabel} focusable="false">
      <defs>
        <pattern id={`${uid}-hatch`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="5" height="5" fill="var(--gasto)" />
          <rect width="2" height="5" fill="var(--surface)" />
        </pattern>
        <clipPath id={`${uid}-clip`}><rect width="100%" height="8" rx="4" /></clipPath>
      </defs>
      <rect x="0.5" y="0.5" height="7" rx="3.5" fill="none" stroke="var(--control)" style={{ width: 'calc(100% - 1px)' }} />
      <g clipPath={`url(#${uid}-clip)`}>
        {exceeded && v > l ? (
          <>
            <rect x="0" y="0" width={`${overStart}%`} height="8" fill={color} />
            <rect x={`${overStart}%`} y="0" width={`${100 - overStart}%`} height="8" fill={`url(#${uid}-hatch)`} />
          </>
        ) : (
          <rect x="0" y="0" width={pct(v)} height="8" fill={exceeded ? 'var(--gasto)' : color} />
        )}
      </g>
      {l > 0 && v > l && <rect x={`${limitX}%`} y="0" width="1" height="8" fill="var(--text)" />}
    </svg>
  );
}
