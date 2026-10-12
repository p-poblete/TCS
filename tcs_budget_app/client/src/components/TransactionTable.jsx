import React, { useState, useEffect } from 'react';

const MENU_W = 128;
const MENU_H = 84;

export const TransactionTable = ({
  transactions = [],
  onEdit,
  onDelete,
  activeCurrency = 'USD',
  t, // función de traducción opcional (la de useLanguage)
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
    if (window.confirm(tr('table.confirmDelete', '¿Seguro que deseas eliminar esta transacción?'))) {
      onDelete(id);
    }
  };

  const categoryLabel = (category) => {
    const labels = {
      needs: tr('form.catNeeds', 'needs'),
      wants: tr('form.catWants', 'wants'),
      savings: tr('form.catSavings', 'savings')
    };
    return labels[category] || category;
  };

  const renderDate = (date) => (formatDate ? formatDate(date) : new Date(date).toLocaleDateString());

  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700 shadow-sm">
        <table className="w-full text-sm text-left text-gray-600 dark:text-gray-300">
          <thead className="text-xs font-semibold text-gray-700 uppercase bg-gray-100 dark:bg-gray-800 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">
            <tr>
              <th className="px-4 py-3">{tr('history.thDesc', 'Descripción')}</th>
              <th className="px-4 py-3">{tr('table.thTypeCat', 'Tipo / Cat.')}</th>
              <th className="px-4 py-3 text-right">{tr('table.thOriginal', 'Monto Original')}</th>
              <th className="px-4 py-3 text-right">
                {tr('table.thConverted', 'Monto Convertido')} ({activeCurrency})
              </th>
              <th className="px-4 py-3 text-center w-12">{tr('table.thActions', 'Acciones')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
            {transactions.length === 0 ? (
              <tr>
                <td colSpan="5" className="px-4 py-8 text-center text-gray-400">
                  {tr('history.empty', 'No hay transacciones registradas.')}
                </td>
              </tr>
            ) : (
              transactions.map((tx) => {
                const originalAmount = Number(tx.originalAmount ?? tx.amount ?? 0);
                const convertedAmount = Number(tx.amount ?? 0);

                return (
                  <tr key={tx.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
                    {/* Descripción y fecha */}
                    <td className="px-4 py-3">
                      <div className="font-medium text-gray-900 dark:text-gray-100">{tx.description}</div>
                      <div className="text-xs text-gray-400">{renderDate(tx.date)}</div>
                    </td>

                    {/* Tipo / Categoría */}
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${
                          tx.type === 'income'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400'
                            : 'bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-400'
                        }`}
                      >
                        {tx.type === 'income' ? tr('form.typeIncome', 'Ingreso') : categoryLabel(tx.category)}
                      </span>
                    </td>

                    {/* Valor original con divisa nativa */}
                    <td className="px-4 py-3 text-right font-mono font-medium text-gray-700 dark:text-gray-300">
                      {originalAmount.toFixed(2)}{' '}
                      <span className="text-xs text-gray-400 font-semibold">
                        {tx.originalCurrency || tx.currency}
                      </span>
                    </td>

                    {/* Monto recalculado a la moneda activa del tablero */}
                    <td
                      className={`px-4 py-3 text-right font-mono font-semibold ${
                        tx.type === 'income'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {tx.type === 'income' ? '+' : '-'}
                      {convertedAmount.toFixed(2)} {activeCurrency}
                    </td>

                    {/* Menú de 3 puntos */}
                    <td className="px-4 py-3 text-center">
                      <button
                        type="button"
                        onClick={(e) => toggleMenu(tx.id, e)}
                        className="p-1.5 rounded-md hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-500 transition-colors"
                        title={tr('table.options', 'Opciones')}
                        aria-label={tr('table.options', 'Opciones')}
                      >
                        <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                          <path d="M10 6a2 2 0 110-4 2 2 0 010 4zM10 12a2 2 0 110-4 2 2 0 010 4zM10 18a2 2 0 110-4 2 2 0 010 4z" />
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
            className="fixed z-20 bg-white dark:bg-gray-800 rounded-md shadow-lg border border-gray-200 dark:border-gray-700 py-1 text-left text-xs"
            style={{ top: openMenu.top, left: openMenu.left, width: MENU_W }}
          >
            <button
              type="button"
              onClick={() => handleEdit(menuTransaction)}
              className="w-full text-left px-4 py-2 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-2 text-gray-700 dark:text-gray-200"
            >
              <svg className="w-3.5 h-3.5 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                />
              </svg>
              {tr('table.edit', 'Editar')}
            </button>

            <button
              type="button"
              onClick={() => handleDelete(menuTransaction.id)}
              className="w-full text-left px-4 py-2 hover:bg-rose-50 dark:hover:bg-rose-900/20 text-rose-600 dark:text-rose-400 flex items-center gap-2"
            >
              <svg className="w-3.5 h-3.5 text-rose-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                />
              </svg>
              {tr('table.delete', 'Eliminar')}
            </button>
          </div>
        </>
      )}
    </>
  );
};