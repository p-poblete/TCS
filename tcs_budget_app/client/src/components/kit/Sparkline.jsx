// Serie corta en SVG propio. Recibe valores ya calculados; solo los escala y los dibuja.
export function Sparkline({ values = [], width = 120, height = 24, color = 'var(--text)', ariaLabel }) {
  const nums = values.map(Number).filter(Number.isFinite);
  if (nums.length < 2) return null;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = max - min || 1;
  const step = width / (nums.length - 1);
  const points = nums.map((n, i) => `${(i * step).toFixed(1)},${(height - 2 - ((n - min) / span) * (height - 4)).toFixed(1)}`).join(' ');
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel} focusable="false">
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
