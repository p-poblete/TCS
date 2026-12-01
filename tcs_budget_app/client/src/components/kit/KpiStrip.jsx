import { Box } from './Box';

// Franja de indicadores: un solo bloque con una celda por indicador.
// items: [{ key, label, value (texto ya formateado), tone, note, noteTone, href?, onClick? }]
// Sin href la celda no es un enlace.
export function KpiStrip({ title, items }) {
  return (
    <Box title={title}>
      <ul className="kpis">
        {items.map((item) => {
          const Tag = item.href ? 'a' : 'div';
          const linkProps = item.href ? { href: item.href, onClick: item.onClick } : {};
          return (
            <li key={item.key}>
              <Tag {...linkProps}>
                <span className="lbl">{item.label}</span>
                <span className={`val ${item.tone || ''}`}>{item.value}</span>
                {item.note && <span className={`note ${item.noteTone || ''}`}>{item.note}</span>}
              </Tag>
            </li>
          );
        })}
      </ul>
    </Box>
  );
}
