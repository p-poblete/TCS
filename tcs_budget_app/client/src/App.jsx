import { useState, useEffect, useRef } from 'react';
import { useTheme } from './hooks/useTheme';
import { useLanguage } from './hooks/useLanguage';
import { formatCurrency, formatDateLabel } from './utils/formatters';
import { validateTransactionForm } from './utils/validators';
import CurrencyTicker from './components/CurrencyTicker';
import NotificationToast from './components/NotificationToast';
import { TransactionTable } from './components/TransactionTable';

const API_URL = 'http://localhost:4000/api';

const emptyForm = (currency) => ({
  description: '',
  amount: '',
  currency,
  type: 'income',
  category: 'needs'
});

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const { lang, setLang, t } = useLanguage();

  // Traduce con respaldo en español si la clave aún no existe en el diccionario
  const tr = (key, fallback) => {
    const value = t(key);
    return value && value !== key ? value : fallback;
  };

  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  const [formErrors, setFormErrors] = useState({});

  // DIVISA BASE GLOBAL (Gobernada por el Ticker)
  const [tickerBase, setTickerBase] = useState('USD');

  // Filtros de búsqueda e historial
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('all');

  // Estado del Formulario (y modo edición)
  const [form, setForm] = useState(emptyForm('USD'));
  const [editingId, setEditingId] = useState(null);
  const formRef = useRef(null);

  // CONSULTA RECALCULADA SEGÚN LA MONEDA BASE SELECCIONADA
  const fetchSummary = async () => {
    try {
      const res = await fetch(`${API_URL}/budget?currency=${tickerBase}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al obtener resumen');
      setSummary(data);
      setError('');
    } catch (err) {
      console.error('Error al conectar con el backend:', err);
      setError('Error al conectar con el servidor backend');

      // Estado de respaldo para evitar pantalla congelada si falla la BD
      setSummary((prev) => prev || {
        currency: tickerBase,
        totalIncome: 0,
        totalExpenses: 0,
        balance: 0,
        spent: { needs: 0, wants: 0, savings: 0 },
        targets: { needs: 0, wants: 0, savings: 0 },
        usagePercentages: { needs: 0, wants: 0, savings: 0 },
        alerts: { needsExceeded: false, wantsExceeded: false },
        transactions: []
      });
    }
  };

  // Re-consultar cuando cambia la moneda global
  useEffect(() => {
    fetchSummary();
  }, [tickerBase]);

  const cancelEdit = () => {
    setEditingId(null);
    setFormErrors({});
    setForm(emptyForm(tickerBase));
  };

  // Cargar una transacción en el formulario para editarla (con su monto y divisa originales)
  const startEdit = (tItem) => {
    setEditingId(tItem.id);
    setError('');
    setFormErrors({});
    setForm({
      description: tItem.description || '',
      amount: String(tItem.originalAmount ?? tItem.amount ?? ''),
      currency: tItem.originalCurrency || tickerBase,
      type: tItem.type,
      category: tItem.category || 'needs'
    });
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleDelete = async (id) => {
    setError('');
    try {
      const res = await fetch(`${API_URL}/transactions/${id}`, { method: 'DELETE' });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'Error al eliminar la transacción');

      if (editingId === id) cancelEdit();
      fetchSummary();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setFormErrors({});

    // 1. Validación Regex del formulario
    const validation = validateTransactionForm(form);
    if (!validation.isValid) {
      setFormErrors(validation.errors);
      return;
    }

    const isEditing = editingId !== null;

    try {
      // 2. Envío al Backend preservando la moneda nativa (POST = crear, PUT = editar)
      const res = await fetch(
        isEditing ? `${API_URL}/transactions/${editingId}` : `${API_URL}/transactions`,
        {
          method: isEditing ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            description: form.description,
            amount: parseFloat(form.amount),
            currency: form.currency,
            type: form.type,
            category: form.category
          })
        }
      );

      const result = await res.json();

      if (!res.ok) {
        throw new Error(result.error || 'Error al guardar la transacción');
      }

      // Reiniciar formulario manteniendo la moneda del ticker activa
      setEditingId(null);
      setForm(emptyForm(tickerBase));
      fetchSummary();
    } catch (err) {
      setError(err.message);
    }
  };

  if (!summary) return (
    <div className="w-full min-h-screen flex justify-center items-center bg-white dark:bg-gray-900 text-gray-500 dark:text-gray-300 font-medium">
      Cargando tablero en {tickerBase}...
    </div>
  );

  const filteredTransactions = (summary.transactions || []).filter((tItem) => {
    const matchesSearch = tItem.description.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesType = filterType === 'all' || tItem.type === filterType;
    return matchesSearch && matchesType;
  });

  return (
    <div className="w-full min-h-screen bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100 transition-colors duration-200">

      {/* 1. CINTA DE COTIZACIONES EN TIEMPO REAL (WEBSOCKETS) */}
      <CurrencyTicker baseCurrency={tickerBase} />

      {/* 2. CONTENEDOR PRINCIPAL */}
      <div className="max-w-4xl mx-auto px-4 py-8 font-sans antialiased">

        {/* HEADER */}
        <header className="mb-8 border-b border-gray-200 dark:border-gray-700 pb-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-900 dark:text-white">
              {t('header.title')}
            </h1>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
              {t('header.subtitle')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* SELECTOR DE DIVISA GLOBAL */}
            <select
              value={tickerBase}
              onChange={(e) => {
                setTickerBase(e.target.value);
                // Mientras se edita, la divisa del formulario es la original de la transacción
                if (editingId === null) {
                  setForm((prev) => ({ ...prev, currency: e.target.value }));
                }
              }}
              className="px-3 py-2 text-sm font-medium rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-200 border border-gray-300 dark:border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
              title="Moneda base de visualización global"
            >
              <option value="USD">USD ($)</option>
              <option value="PEN">PEN (S/)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
            </select>

            {/* SELECTOR DE IDIOMA */}
            <select
              value={lang}
              onChange={(e) => setLang(e.target.value)}
              className="px-3 py-2 text-sm font-medium rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-200 border border-gray-300 dark:border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
            >
              <option value="es">🌐 Español (ES)</option>
              <option value="en">🌐 English (EN)</option>
            </select>

            {/* MODO OSCURO */}
            <button
              onClick={toggleTheme}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors"
            >
              {theme === 'light' ? t('header.darkMode') : t('header.lightMode')}
            </button>
          </div>
        </header>

        {error && (
          <div className="bg-red-50 dark:bg-red-950/40 border-l-4 border-red-500 text-red-700 dark:text-red-300 p-4 mb-6 rounded-r shadow-sm flex items-center gap-2">
            <span className="font-bold">⚠️</span> {error}
          </div>
        )}

        {/* MÉTRICAS PRINCIPALES CONVERTIDAS */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
          <div className="bg-lime-50 dark:bg-emerald-950/30 border border-lime-100 dark:border-emerald-800/40 p-5 rounded-xl shadow-md hover:shadow-lg">
            <span className="text-xs font-semibold text-green-700 dark:text-green-400 uppercase tracking-wider">
              {t('metrics.totalIncome')}
            </span>
            <p className="text-2xl font-extrabold text-green-700 dark:text-green-300 mt-1">
              {summary.currency} {formatCurrency(summary.totalIncome, lang)}
            </p>
          </div>
          <div className="bg-orange-100 dark:bg-rose-950/30 border border-orange-200 dark:border-rose-800/40 p-5 rounded-xl shadow-md hover:shadow-lg">
            <span className="text-xs font-semibold text-orange-700 dark:text-orange-400 uppercase tracking-wider">
              {t('metrics.totalExpenses')}
            </span>
            <p className="text-2xl font-extrabold text-orange-700 dark:text-orange-300 mt-1">
              {summary.currency} {formatCurrency(summary.totalExpenses, lang)}
            </p>
          </div>
          <div className="bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-800/40 p-5 rounded-xl shadow-md hover:shadow-lg">
            <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-400 uppercase tracking-wider">
              {t('metrics.netBalance')}
            </span>
            <p className="text-2xl font-extrabold text-indigo-700 dark:text-indigo-300 mt-1">
              {summary.currency} {formatCurrency(summary.balance, lang)}
            </p>
          </div>
        </div>

        {/* BARRAS DE PROGRESO DE LA REGLA 50/30/20 */}
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-6 rounded-xl shadow-md hover:shadow-lg mb-8">
          <div className="mb-5">
            <div className="flex justify-between text-sm font-medium mb-1">
              <span>{t('budgetRules.needs')}</span>
              <span className="text-gray-500 dark:text-gray-400">
                {summary.currency} {summary.spent.needs} / {t('budgetRules.limit')}: {summary.currency} {summary.targets.needs} ({summary.usagePercentages.needs}%)
              </span>
            </div>
            <div className="w-full bg-gray-100 dark:bg-gray-700 rounded-full h-2.5 overflow-hidden">
              <div
                className={`h-2.5 rounded-full ${summary.alerts.needsExceeded ? 'bg-red-500' : 'bg-blue-600'}`}
                style={{ width: `${Math.min(summary.usagePercentages.needs, 100)}%` }}
              ></div>
            </div>
          </div>

          <div className="mb-5">
            <div className="flex justify-between text-sm font-medium mb-1">
              <span>{t('budgetRules.wants')}</span>
              <span className="text-gray-500 dark:text-gray-400">
                {summary.currency} {summary.spent.wants} / {t('budgetRules.limit')}: {summary.currency} {summary.targets.wants} ({summary.usagePercentages.wants}%)
              </span>
            </div>
            <div className="w-full bg-gray-100 dark:bg-gray-700 rounded-full h-2.5 overflow-hidden">
              <div
                className={`h-2.5 rounded-full ${summary.alerts.wantsExceeded ? 'bg-red-500' : 'bg-purple-600'}`}
                style={{ width: `${Math.min(summary.usagePercentages.wants, 100)}%` }}
              ></div>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-sm font-medium mb-1">
              <span>{t('budgetRules.savings')}</span>
              <span className="text-gray-500 dark:text-gray-400">
                {summary.currency} {summary.spent.savings} / {t('budgetRules.target')}: {summary.currency} {summary.targets.savings} ({summary.usagePercentages.savings}%)
              </span>
            </div>
            <div className="w-full bg-gray-100 dark:bg-gray-700 rounded-full h-2.5 overflow-hidden">
              <div
                className="bg-emerald-500 h-2.5 rounded-full"
                style={{ width: `${Math.min(summary.usagePercentages.savings, 100)}%` }}
              ></div>
            </div>
          </div>
        </div>

        {/* FORMULARIO DE REGISTRO MULTIMONEDA (también sirve para editar) */}
        <form
          ref={formRef}
          onSubmit={handleSubmit}
          className={`bg-blue-50 dark:bg-gray-800 border p-4 rounded-xl shadow-md hover:shadow-lg mb-8 flex flex-col gap-3 ${
            editingId !== null
              ? 'border-amber-400 ring-2 ring-amber-300/60'
              : 'border-gray-200 dark:border-gray-700'
          }`}
        >
          {editingId !== null && (
            <div className="flex items-center justify-between text-xs font-semibold text-amber-700 dark:text-amber-300">
              <span>✏️ {tr('form.editing', 'Editando transacción')}</span>
              <button
                type="button"
                onClick={cancelEdit}
                className="px-2 py-1 rounded-md bg-amber-100 dark:bg-amber-900/40 hover:bg-amber-200 dark:hover:bg-amber-900/70 transition-colors"
              >
                {tr('form.cancelEdit', 'Cancelar edición')}
              </button>
            </div>
          )}

          <div className="flex flex-col md:flex-row gap-3">
            <div className="flex-grow">
              <input
                type="text"
                placeholder={t('form.descPlaceholder')}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className={`w-full px-3 py-2 bg-white dark:bg-gray-900 border ${formErrors.description ? 'border-red-500' : 'border-gray-300 dark:border-gray-600'} text-gray-900 dark:text-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm`}
              />
              {formErrors.description && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1 font-medium">{t(formErrors.description)}</p>
              )}
            </div>

            <div className="w-full md:w-32">
              <input
                type="number"
                step="0.01"
                placeholder={t('form.amountPlaceholder')}
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                className={`w-full px-3 py-2 bg-white dark:bg-gray-900 border ${formErrors.amount ? 'border-red-500' : 'border-gray-300 dark:border-gray-600'} text-gray-900 dark:text-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm`}
              />
              {formErrors.amount && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1 font-medium">{t(formErrors.amount)}</p>
              )}
            </div>

            {/* SELECCIÓN DE DIVISA DEL MOVIMIENTO */}
            <select
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value })}
              className="px-2 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-semibold"
            >
              <option value="USD">USD ($)</option>
              <option value="PEN">PEN (S/)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
            </select>

            <select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}
              className="px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            >
              <option value="income">{t('form.typeIncome')}</option>
              <option value="expense">{t('form.typeExpense')}</option>
            </select>

            {form.type === 'expense' && (
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              >
                <option value="needs">{t('form.catNeeds')}</option>
                <option value="wants">{t('form.catWants')}</option>
                <option value="savings">{t('form.catSavings')}</option>
              </select>
            )}

            <button
              type="submit"
              className={`px-5 py-2 text-white font-medium rounded-lg text-sm transition-colors shadow-sm hover:shadow-md uppercase ${
                editingId !== null ? 'bg-amber-600 hover:bg-amber-700' : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              {editingId !== null ? tr('form.saveBtn', 'Guardar cambios') : t('form.submitBtn')}
            </button>
          </div>
        </form>

        {/* CONTROLES DE BÚSQUEDA Y FILTRO */}
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-4 rounded-xl shadow-md mb-4 flex flex-col md:flex-row gap-3 items-center justify-between">
          <input
            type="text"
            placeholder={t('history.searchPlaceholder')}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full md:w-64 px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
          />
          <div className="flex gap-2 w-full md:w-auto">
            <button
              type="button"
              onClick={() => setFilterType('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${filterType === 'all' ? 'bg-blue-600 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}
            >
              {t('history.filterAll')}
            </button>
            <button
              type="button"
              onClick={() => setFilterType('income')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${filterType === 'income' ? 'bg-emerald-600 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}
            >
              {t('history.filterIncome')}
            </button>
            <button
              type="button"
              onClick={() => setFilterType('expense')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${filterType === 'expense' ? 'bg-rose-600 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}
            >
              {t('history.filterExpense')}
            </button>
          </div>
        </div>

        {/* TABLA HISTÓRICA DE MOVIMIENTOS */}
        <div>
          <div className="flex justify-between items-center mb-3 px-1">
            <h3 className="font-bold text-gray-800 dark:text-gray-200 uppercase">{t('history.title')}</h3>
            <span className="text-xs text-gray-500 dark:text-gray-400 font-medium">
              {t('history.showing', { count: filteredTransactions.length, total: (summary.transactions || []).length })}
            </span>
          </div>

          <TransactionTable
            transactions={filteredTransactions}
            activeCurrency={summary.currency}
            onEdit={startEdit}
            onDelete={handleDelete}
            t={t}
            formatDate={(date) => formatDateLabel(date, lang)}
          />
        </div>

      </div>

      {/* NOTIFICACIONES TOAST EN TIEMPO REAL (WEBSOCKETS) */}
      <NotificationToast />
    </div>
  );
}