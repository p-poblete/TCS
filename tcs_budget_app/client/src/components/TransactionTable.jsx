import React, { useState, useEffect } from 'react';
import { formatMoney } from '../utils/formatters';

const MENU_W = 128;
const MENU_H = 76;

export const TransactionTable = ({
  transactions = [],
  onEdit,
  onDelete,
  activeCurrency = 'USD',
  t, // función de traducción opcional (la de useLanguage)
  locale = 'es-PE',
  categories = [],
  formatDate // función opcional (isoDate) => string
}) => {
  // { id, top, left } -> el menú usa position: fixed para que el contenedor
  // con scroll horizontal no lo recorte en las últimas filas.
  const [openMenu, setOpenMenu] = useState(null);

  // Traduce con respaldo en español si la clave no existe todavía
  const tr = (key, fallback) => {
    if (!t) return fallback;
    const value = t(key);
    return value && value !== key ? value : fallback;
  };

  const closeMenu = () => setOpenMenu(null);

  // Cerrar el menú al hacer scroll o redimensionar (la posición fija quedaría desfasada)
  useEffect(() => {
    if (!openMenu) return undefined;
    window.addEventListener('scroll', closeMenu, true);
    window.addEventListener('resize', closeMenu);
    return () => {
      window.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('resize', closeMenu);
    };
  }, [openMenu]);

  const toggleMenu = (id, e) => {
    if (openMenu && openMenu.id === id) {
      closeMenu();
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const openUp = rect.bottom + MENU_H + 8 > window.innerHeight;
    setOpenMenu({
      id,
      top: openUp ? rect.top - MENU_H - 4 : rect.bottom + 4,
      left: Math.max(8, rect.right - MENU_W)
    });
  };

  const menuTransaction = openMenu ? transactions.find((tx) => tx.id === openMenu.id) : null;

  const handleEdit = (tx) => {
    closeMenu();
    if (onEdit) onEdit(tx);
  };

  const handleDelete = (id) => {
    closeMenu();
    if (!onDelete) return;
    onDelete(id);
  };

  const categoryLabel = (category) => {
    const labels = {
      needs: tr('form.catNeeds', 'needs'),
      wants: tr('form.catWants', 'wants'),
      savings: tr('form.catSavings', 'savings')
    };
    return labels[category] || category;
  };

  // Nombre de la categoría (R7); «Sin categoría» y filas antiguas sin categoryId caen al grupo.
  const categoryName = (tx) => {
    const c = categories.find((x) => x.id === tx.categoryId);
    if (!c) return null;
    return c.is_default ? tr('budget.uncategorized', 'Sin categoría') : c.name;
  };

  const renderDate = (date) => (formatDate ? formatDate(date) : new Date(date).toLocaleDateString());

  return (
    <>
      <div className="vtable">
        <table className="dt">
          <caption className="sr">{tr('history.title', 'Historial')}</caption>
          <thead>
            <tr>
              <th scope="col">{tr('history.thDesc', 'Descripción')}</th>
              <th scope="col">{tr('table.thTypeCat', 'Tipo / Cat.')}</th>
              <th scope="col" className="r">{tr('table.thOriginal', 'Monto original')}</th>
              <th scope="col" className="r">
                {tr('table.thConverted', 'Monto convertido')} ({activeCurrency})
              </th>
              <th scope="col" className="r"><span className="sr">{tr('table.thActions', 'Acciones')}</span></th>
            </tr>
          </thead>
          <tbody>
            {transactions.length === 0 ? (
              <tr>
                <td colSpan="5" className="muted" style={{ textAlign: 'center', padding: '24px 8px' }}>
                  {tr('history.empty', 'No hay transacciones registradas.')}
                </td>
              </tr>
            ) : (
              transactions.map((tx) => {
                const originalAmount = Number(tx.originalAmount ?? tx.amount ?? 0);
                const convertedAmount = Number(tx.amount ?? 0);
                const isTransfer = tx.kind === 'transfer';
                const optionsLabel = tr('table.options', 'Opciones').replace('{{name}}', tx.description);

                return (
                  <tr key={tx.id}>
                    <td>
                      <div style={{ fontWeight: 500 }}>{tx.description}</div>
                      <div className="faint" style={{ fontSize: 12, lineHeight: '16px' }}>
                        {renderDate(tx.date)}
                        {isTransfer && ` · ${tr('transfer.route', '{{from}} → {{to}}').replace('{{from}}', tx.from.name).replace('{{to}}', tx.to.name)}`}
                      </div>
                    </td>

                    <td>
                      {isTransfer ? (
                        <span className="chip">{'⇄ '}{tr('transfer.badge', 'Transferencia')}</span>
                      ) : (
                        <>
                        <span className={`chip ${tx.type === 'income' ? 'in' : 'out'}`}>
                          {tx.type === 'income' ? '▲ ' : '▼ '}
                          {tx.type === 'income' ? tr('form.typeIncome', 'Ingreso') : (categoryName(tx) || categoryLabel(tx.category))}
                        </span>
                        {tx.type !== 'income' && categoryName(tx) && (
                          <span className="faint" style={{ fontSize: 12, marginLeft: 6 }}>{categoryLabel(tx.category)}</span>
                        )}
                        </>
                      )}
                    </td>

                    <td className="r">
                      {formatMoney(originalAmount, tx.originalCurrency || tx.currency || activeCurrency, locale)}
                      {isTransfer && tx.to.currency !== tx.from.currency && (
                        <div className="faint" style={{ fontSize: 12, lineHeight: '16px' }}>{'→ '}{formatMoney(tx.to.amount, tx.to.currency, locale)}</div>
                      )}
                    </td>

                    <td className={`r ${isTransfer ? 'muted' : tx.type === 'income' ? 'good' : 'bad'}`} style={{ fontWeight: 500 }}>
                      {!isTransfer && (tx.type === 'income' ? '+' : '\u2212')}
                      {formatMoney(convertedAmount, activeCurrency, locale)}
                    </td>

                    <td className="r">
                      <button
                        type="button"
                        onClick={(e) => toggleMenu(tx.id, e)}
                        className="rowbtn"
                        title={optionsLabel}
                        aria-label={optionsLabel}
                        aria-haspopup="menu"
                        aria-expanded={openMenu?.id === tx.id}
                      >
                        <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M5 12h.01M12 12h.01M19 12h.01" />
                        </svg>
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Menú contextual (fuera del contenedor con scroll) */}
      {openMenu && menuTransaction && (
        <>
          <div className="fixed inset-0 z-10" onClick={closeMenu} />

          <div
            role="menu"
            className="menu fixed z-20"
            style={{ top: openMenu.top, left: openMenu.left, width: MENU_W }}
            onKeyDown={(e) => e.key === 'Escape' && closeMenu()}
          >
            {menuTransaction.kind !== 'transfer' && (
              <button type="button" role="menuitem" autoFocus onClick={() => handleEdit(menuTransaction)}>
                {tr('table.edit', 'Editar')}
              </button>
            )}
            <button type="button" role="menuitem" className="bad" autoFocus={menuTransaction.kind === 'transfer'} onClick={() => handleDelete(menuTransaction.id)}>
              {tr('table.delete', 'Eliminar')}
            </button>
          </div>
        </>
      )}
    </>
  );
};
