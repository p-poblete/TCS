// Cascada (S5): patrimonio inicial → pasos → patrimonio final. Una fila por paso, con barra a escala común.
// steps: [{ key, label, value, kind?: 'total', href?, onClick? }]. Ingreso/gasto/efecto cambiario usan colores
// con significado y el signo (+/−) va siempre en el texto, así que no depende solo del color.
const TONE = { income: 'ing', needs: 'gas', wants: 'gas', savings: 'gas', adjustments: 'aju', openings: 'ape', fx: 'fxe' };

export function Waterfall({ steps = [], formatValue, ariaLabel }) {
  if (!steps.length) return null;
  // Escala: acumulados de cada paso (inicio y fin de cada barra)
  const spans = steps.map((s, i) => {
    if (s.kind === 'total') return { from: Math.min(0, s.value), to: Math.max(0, s.value) };
    const end = steps.slice(0, i + 1).reduce((acc, x) => (x.kind === 'total' ? x.value : acc + x.value), 0);
    const from = end - s.value;
    return { from: Math.min(from, end), to: Math.max(from, end) };
  });
  const lo = Math.min(0, ...spans.map((s) => s.from));
  const hi = Math.max(0, ...spans.map((s) => s.to));
  const range = hi - lo || 1;
  return (
    <ul className="wf" aria-label={ariaLabel}>
      {steps.map((s, i) => {
        const Tag = s.href ? 'a' : 'div';
        const props = s.href ? { href: s.href, onClick: s.onClick } : {};
        const left = ((spans[i].from - lo) / range) * 100;
        const width = Math.max(((spans[i].to - spans[i].from) / range) * 100, 0.8);
        const text = s.kind === 'total' ? formatValue(s.value) : `${s.value > 0 ? '+' : s.value < 0 ? '−' : ''}${formatValue(Math.abs(s.value))}`;
        return (
          <li key={s.key}>
            <Tag {...props} className={`wf-row ${s.kind === 'total' ? 'tot' : ''}`} aria-label={`${s.label}: ${text}`}>
              <span className="wf-n">{s.label}</span>
              <span className="wf-t" aria-hidden="true"><i className={`wf-b ${s.kind === 'total' ? 'tot' : TONE[s.key] || ''}`} style={{ left: `${left}%`, width: `${width}%` }} /></span>
              <span className="wf-v num">{text}</span>
            </Tag>
          </li>
        );
      })}
    </ul>
  );
}
