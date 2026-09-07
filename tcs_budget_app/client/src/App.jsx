import { useState, useEffect } from 'react';
import { useTheme } from './hooks/useTheme';
import { formatCurrency, formatDateLabel } from './utils/formatters';

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('all');

  const [form, setForm] = useState({
    description: '',
    amount: '',
    type: 'income',
    category: 'needs'
  });

  const fetchSummary = async () => {
    try {
      const res = await fetch('http://localhost:4000/api/budget');
      const data = await res.json();
      setSummary(data);
    } catch (err) {
      setError('Error al conectar con el servidor backend');
    }
  };

  useEffect(() => {
    fetchSummary();
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    try {
      const res = await fetch('http://localhost:4000/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          amount: parseFloat(form.amount)
        })
      });

      const result = await res.json();

      if (!res.ok) {
        throw new Error(result.error || 'Error al guardar');
      }

      setForm({ description: '', amount: '', type: 'income', category: 'needs' });
      fetchSummary();
    } catch (err) {
      setError(err.message);
    }
  };

  if (!summary) return (
    <div className="w-full min-h-screen flex justify-center items-center bg-white dark:bg-gray-900 text-gray-500 dark:text-gray-300 font-medium">
      Cargando datos...
    </div>
  );

  const filteredTransactions = summary.transactions.filter((t) => {
    const matchesSearch = t.description.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesType = filterType === 'all' || t.type === filterType;
    return matchesSearch && matchesType;
  });

  return (
    <div className="w-full min-h-screen bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100 transition-colors duration-200 py-8">
      
      <div className="max-w-4xl mx-auto px-4 font-sans antialiased">
        
        {/* HEADER */}
        <header className="mb-8 border-b border-gray-200 dark:border-gray-700 pb-4 flex justify-between items-center">
          <div>
            <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Gestor de Presupuesto Mensual</h1>
          </div>

          <button
            onClick={toggleTheme}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors flex items-center gap-2"
          >
            {theme === 'light' ? 'Modo Oscuro' : 'Modo Claro'}
          </button>
        </header>

        {error && (
          <div className="bg-red-50 dark:bg-red-950/40 border-l-4 border-red-500 text-red-700 dark:text-red-300 p-4 mb-6 rounded-r shadow-sm flex items-center gap-2">
            <span className="font-bold">⚠️</span> {error}
          </div>
        )}

        {/* TARJETAS DE MÉTRICAS */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
          <div className="bg-lime-50 dark:bg-emerald-950/30 border border-lime-100 dark:border-emerald-800/40 p-5 rounded-xl shadow-md hover:shadow-lg">
            <span className="text-xs font-semibold text-green-700 dark:text-green-400 uppercase tracking-wider">Ingresos Totales</span>
            <p className="text-2xl font-extrabold text-green-700 dark:text-green-300 mt-1">{formatCurrency(summary.totalIncome)}</p>
          </div>
          <div className="bg-orange-100 dark:bg-rose-950/30 border border-orange-200 dark:border-rose-800/40 p-5 rounded-xl shadow-md hover:shadow-lg">
            <span className="text-xs font-semibold text-orange-700 dark:text-orange-400 uppercase tracking-wider">Gastos Totales</span>
            <p className="text-2xl font-extrabold text-orange-700 dark:text-orange-300 mt-1">{formatCurrency(summary.totalExpenses)}</p>
          </div>
          <div className="bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-800/40 p-5 rounded-xl shadow-md hover:shadow-lg">
            <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-400 uppercase tracking-wider">Balance Neto</span>
            <p className="text-2xl font-extrabold text-indigo-700 dark:text-indigo-300 mt-1">{formatCurrency(summary.balance)}</p>
          </div>
        </div>

        {/* SECCIÓN REGLA 50/30/20 & BARRAS DE PROGRESO */}
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-6 rounded-xl shadow-md hover:shadow-lg mb-8">
          <div className="mb-5">
            <div className="flex justify-between text-sm font-medium mb-1">
              <span>Necesidades Básicas (50%)</span>
              <span className="text-gray-500 dark:text-gray-400">{formatCurrency(summary.spent.needs)} / Límite: {formatCurrency(summary.targets.needs)} ({summary.usagePercentages.needs}%)</span>
            </div>
            <div className="w-full bg-gray-100 dark:bg-gray-700 rounded-full h-2.5 overflow-hidden">
              <div 
                className={`h-2.5 rounded-full ${summary.alerts.needsExceeded ? 'bg-red-500' : 'bg-blue-600'}`}
                style={{ width: `${Math.min(summary.usagePercentages.needs, 100)}%` }}
              ></div>
            </div>
            {summary.alerts.needsExceeded && (
              <p className="text-xs text-red-600 dark:text-red-400 font-semibold mt-1">Has superado el límite recomendado para Necesidades.</p>
            )}
          </div>

          <div className="mb-5">
            <div className="flex justify-between text-sm font-medium mb-1">
              <span>Deseos (30%)</span>
              <span className="text-gray-500 dark:text-gray-400">{formatCurrency(summary.spent.wants)} / Límite: {formatCurrency(summary.targets.wants)} ({summary.usagePercentages.wants}%)</span>
            </div>
            <div className="w-full bg-gray-100 dark:bg-gray-700 rounded-full h-2.5 overflow-hidden">
              <div 
                className={`h-2.5 rounded-full ${summary.alerts.wantsExceeded ? 'bg-red-500' : 'bg-purple-600'}`}
                style={{ width: `${Math.min(summary.usagePercentages.wants, 100)}%` }}
              ></div>
            </div>
            {summary.alerts.wantsExceeded && (
              <p className="text-xs text-red-600 dark:text-red-400 font-semibold mt-1">Has superado el límite recomendado para Deseos.</p>
            )}
          </div>

          <div>
            <div className="flex justify-between text-sm font-medium mb-1">
              <span>Ahorro (20%)</span>
              <span className="text-gray-500 dark:text-gray-400">{formatCurrency(summary.spent.savings)} / Meta: {formatCurrency(summary.targets.savings)} ({summary.usagePercentages.savings}%)</span>
            </div>
            <div className="w-full bg-gray-100 dark:bg-gray-700 rounded-full h-2.5 overflow-hidden">
              <div 
                className="bg-emerald-500 h-2.5 rounded-full" 
                style={{ width: `${Math.min(summary.usagePercentages.savings, 100)}%` }}
              ></div>
            </div>
          </div>
        </div>

        {/* FORMULARIO DE REGISTRO */}
        <form onSubmit={handleSubmit} className="bg-blue-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-4 rounded-xl shadow-md hover:shadow-lg mb-8 flex flex-col md:flex-row gap-3">
          <input
            type="text"
            placeholder="Descripción (ej. Alquiler, Sueldo)"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="flex-grow px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            required
          />
          <input
            type="number"
            placeholder="Monto"
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
            className="w-full md:w-32 px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            required
          />
          <select
            value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value })}
            className="px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
          >
            <option value="income">Ingreso</option>
            <option value="expense">Gasto</option>
          </select>

          {form.type === 'expense' && (
            <select
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            >
              <option value="needs">Necesidades (50%)</option>
              <option value="wants">Deseos (30%)</option>
              <option value="savings">Ahorro (20%)</option>
            </select>
          )}

          <button
            type="submit"
            className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg text-sm transition-colors shadow-sm hover:shadow-md uppercase"
          >
            Registrar
          </button>
        </form>

        {/* CONTROLES DE FILTRO (STATEFUL #2) */}
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-4 rounded-xl shadow-md mb-4 flex flex-col md:flex-row gap-3 items-center justify-between">
          <input
            type="text"
            placeholder="Buscar movimiento..."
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
              Todos
            </button>
            <button
              type="button"
              onClick={() => setFilterType('income')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${filterType === 'income' ? 'bg-emerald-600 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}
            >
              Ingresos
            </button>
            <button
              type="button"
              onClick={() => setFilterType('expense')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${filterType === 'expense' ? 'bg-rose-600 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}
            >
              Gastos
            </button>
          </div>
        </div>

        {/* TABLA HISTÓRICA DE MOVIMIENTOS */}
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-md hover:shadow-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center">
            <h3 className="font-bold text-gray-800 dark:text-gray-200 uppercase">Historial</h3>
            <span className="text-xs text-gray-500 dark:text-gray-400 font-medium">
              Mostrando {filteredTransactions.length} de {summary.transactions.length}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-600 dark:text-gray-300">
              <thead className="bg-gray-50 dark:bg-gray-900/50 text-gray-700 dark:text-gray-300 uppercase text-xs border-b border-gray-200 dark:border-gray-700">
                <tr>
                  <th className="px-6 py-3">Fecha</th>
                  <th className="px-6 py-3">Descripción</th>
                  <th className="px-6 py-3">Tipo</th>
                  <th className="px-6 py-3">Categoría</th>
                  <th className="px-6 py-3 text-right">Monto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {filteredTransactions.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="px-6 py-4 text-center text-gray-400">No se encontraron movimientos.</td>
                  </tr>
                ) : (
                  filteredTransactions.map((t) => (
                    <tr key={t.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                      <td className="px-6 py-4 text-xs text-gray-400">{formatDateLabel(t.date)}</td>
                      <td className="px-6 py-4 font-medium text-gray-900 dark:text-gray-100">{t.description}</td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${t.type === 'income' ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300' : 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300'}`}>
                          {t.type === 'income' ? 'Ingreso' : 'Gasto'}
                        </span>
                      </td>
                      <td className="px-6 py-4 capitalize">{t.category}</td>
                      <td className="px-6 py-4 text-right font-bold text-gray-900 dark:text-gray-100">{formatCurrency(t.amount)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

      </div>
    </div>
  );
}