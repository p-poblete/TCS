import { useId, useState } from 'react';
import { Icon } from '../icons';

// Bloque titulado (direccion-visual §5.3). Si recibe `table`, ofrece «ver como tabla»:
// `table` = { columns: [{ key, label, align }], rows: [{ key, ...celdas }], caption }.
export function Box({ title, meta, actions, toolbar, table, labels, children, className = '' }) {
  const id = useId();
  const [asTable, setAsTable] = useState(false);
  const toggleLabel = asTable ? labels?.viewChart : labels?.viewTable;

  return (
    <section className={`box ${className}`} aria-labelledby={id}>
      <header>
        <div className="ht">
          <h2 id={id}>{title}{meta && <span className="f"> · {meta}</span>}</h2>
        </div>
        {(table || actions) && (
          <div className="hr">
            {actions}
            {table && (
              <button type="button" className="ctl" aria-pressed={asTable} aria-label={toggleLabel} title={toggleLabel}
                onClick={() => setAsTable((v) => !v)}>
                <Icon name={asTable ? 'chart' : 'rows'} /><span className="ctl-t">{toggleLabel}</span>
              </button>
            )}
          </div>
        )}
      </header>
      <div className="bd">
        {toolbar && <div className="tb">{toolbar}</div>}
        {table && asTable ? <DataTable {...table} /> : children}
      </div>
    </section>
  );
}

export function DataTable({ columns, rows, caption }) {
  return (
    <div className="vtable">
      <table>
        <caption className="sr">{caption}</caption>
        <thead>
          <tr>{columns.map((c) => <th key={c.key} scope="col" className={c.align === 'right' ? 'r' : ''}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              {columns.map((c) => <td key={c.key} className={c.align === 'right' ? 'r' : ''}>{row[c.key]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
