import { useEffect, useRef, useState } from 'react';

export default function OptionsMenu({ lang, setLang, theme, toggleTheme, currency, onCurrencyChange, transactions, user, onLogout }) {
  const [open, setOpen] = useState(false);
  const container = useRef(null);
  const trigger = useRef(null);
  const en = lang === 'en';

  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!container.current?.contains(event.target)) setOpen(false); };
    const escape = event => {
      if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    };
    const focusOutside = event => { if (!container.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    document.addEventListener('focusin', focusOutside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      document.removeEventListener('focusin', focusOutside);
    };
  }, [open]);

  const exportCSV = () => {
    const fields = ['id', 'description', 'amount', 'originalAmount', 'currency', 'originalCurrency', 'type', 'category', 'date'];
    const cell = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const text = '\uFEFF' + fields.join(',') + '\r\n' + transactions.map(tx =>
      fields.map(key => cell(key === 'currency' ? currency : tx[key])).join(',')
    ).join('\r\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `presupuesto-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setOpen(false);
    trigger.current?.focus();
  };

  const action = 'block w-full text-left px-3 py-2 min-h-11 rounded-md text-sm hover:bg-gray-100 dark:hover:bg-gray-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500';
  const select = 'min-h-11 w-32 px-2 py-2 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm';

  return (
    <div ref={container} className="relative self-end sm:self-auto">
      <button ref={trigger} type="button" onClick={() => setOpen(value => !value)}
        aria-expanded={open} aria-controls="budget-options"
        className="flex items-center gap-3 min-h-11 px-4 py-2 text-sm font-medium rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500">
        {en ? 'Options' : 'Opciones'}
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d={open ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} /></svg>
      </button>
      {open && (
        <div id="budget-options" role="group" aria-label={en ? 'Budget options' : 'Opciones del presupuesto'}
          className="absolute right-0 top-full mt-2 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-2 shadow-lg text-gray-800 dark:text-gray-100">
          {user && (
            <p className="px-3 pt-1 pb-2 text-xs text-gray-500 dark:text-gray-400">
              {en ? 'Signed in as' : 'Sesión de'} <strong className="text-gray-800 dark:text-gray-100">{user.username}</strong>
            </p>
          )}
          <button type="button" onClick={exportCSV} className={action}>{en ? 'Export CSV' : 'Exportar CSV'}</button>
          <a href="/visor-csv/index.html" className={action}>{en ? 'Import file' : 'Importar archivo'}</a>
          <a href="/paises/index.html" className={action}>{en ? 'Countries by region' : 'Países por región'}</a>
          <div className="border-t border-gray-200 dark:border-gray-700 my-2" />
          <label className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            {en ? 'Currency' : 'Divisa'}
            <select value={currency} onChange={event => onCurrencyChange(event.target.value)} className={select}>
              <option value="USD">USD ($)</option><option value="PEN">PEN (S/)</option><option value="EUR">EUR (€)</option><option value="GBP">GBP (£)</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            {en ? 'Language' : 'Idioma'}
            <select value={lang} onChange={event => setLang(event.target.value)} className={select}>
              <option value="es">Español</option><option value="en">English</option>
            </select>
          </label>
          <div className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span>{en ? 'Theme' : 'Tema'}</span>
            <button type="button" onClick={toggleTheme} aria-pressed={theme === 'dark'} className="min-h-11 w-32 px-2 py-2 rounded-md border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700">
              {theme === 'dark' ? (en ? 'Dark' : 'Oscuro') : (en ? 'Light' : 'Claro')}
            </button>
          </div>
          {onLogout && (
            <>
              <div className="border-t border-gray-200 dark:border-gray-700 my-2" />
              <button type="button" onClick={onLogout} className={`${action} text-red-700 dark:text-red-300`}>{en ? 'Sign out' : 'Cerrar sesión'}</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
