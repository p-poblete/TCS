import { useState, useEffect } from 'react';

export default function App() {
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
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

  if (!summary) return <div className="flex justify-center items-center h-screen text-gray-500 font-medium">Cargando datos...</div>;

  return (
    <div className="max-w-4xl mx-auto my-10 px-4 font-sans antialiased text-gray-800">
      <header className="mb-8 border-b pb-4">
        <h1 className="text-3xl font-bold text-gray-900">Presupuesto Mensual</h1>
        <p className="text-sm text-gray-500 mt-1">Arquitectura Web N-Capas</p>
      </header>

      {error && (
        <div className="bg-red-50 border-l-4 border-red-500 text-red-700 p-4 mb-6 rounded-r shadow-sm flex items-center gap-2">
          <span className="font-bold">⚠️</span> {error}
        </div>
      )}

      {/* TARJETAS DE MÉTRICAS */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        <div className="bg-lime-50 p-5 rounded-xl shadow-md hover:shadow-lg">
          <span className="text-xs font-semibold text-green-700 uppercase tracking-wider">Ingresos Totales</span>
          <p className="text-2xl font-extrabold text-green-700 mt-1">${summary.totalIncome.toFixed(2)}</p>
        </div>
        <div className="bg-orange-100  p-5 rounded-xl shadow-md hover:shadow-lg">
          <span className="text-xs font-semibold text-orange-700 uppercase tracking-wider">Gastos Totales</span>
          <p className="text-2xl font-extrabold text-orange-700 mt-1">${summary.totalExpenses.toFixed(2)}</p>
        </div>
        <div className="bg-indigo-50 p-5 rounded-xl shadow-md hover:shadow-lg">
          <span className="text-xs font-semibold text-indigo-700 uppercase tracking-wider">Balance Neto</span>
          <p className="text-2xl font-extrabold text-indigo-700 mt-1">${summary.balance.toFixed(2)}</p>
        </div>
      </div>

      {/* SECCIÓN REGLA 50/30/20 & BARRAS DE PROGRESO */}
      <div className="bg-white border border-gray-200 p-6 rounded-xl shadow-md hover:shadow-lg mb-8">
        {/*<h2 className="text-lg font-bold text-gray-900 mb-4 uppercase">Distribución Actual</h2>*/}
        
        {/* Necesidades (50%) */}
        <div className="mb-5">
          <div className="flex justify-between text-sm font-medium mb-1">
            <span>Necesidades Básicas (50%)</span>
            <span className="text-gray-500">${summary.spent.needs} / Límite: ${summary.targets.needs.toFixed(2)} ({summary.usagePercentages.needs}%)</span>
          </div>
          <div className="w-full bg-gray-100 rounded-full h-2.5 overflow-hidden">
            <div 
              className={`h-2.5 rounded-full ${summary.alerts.needsExceeded ? 'bg-red-500' : 'bg-blue-600'}`}
              style={{ width: `${Math.min(summary.usagePercentages.needs, 100)}%` }}
            ></div>
          </div>
          {summary.alerts.needsExceeded && (
            <p className="text-xs text-red-600 font-semibold mt-1">Has superado el límite recomendado para Necesidades.</p>
          )}
        </div>

        {/* Deseos (30%) */}
        <div className="mb-5">
          <div className="flex justify-between text-sm font-medium mb-1">
            <span>Deseos (30%)</span>
            <span className="text-gray-500">${summary.spent.wants} / Límite: ${summary.targets.wants.toFixed(2)} ({summary.usagePercentages.wants}%)</span>
          </div>
          <div className="w-full bg-gray-100 rounded-full h-2.5 overflow-hidden">
            <div 
              className={`h-2.5 rounded-full ${summary.alerts.wantsExceeded ? 'bg-red-500' : 'bg-purple-600'}`}
              style={{ width: `${Math.min(summary.usagePercentages.wants, 100)}%` }}
            ></div>
          </div>
          {summary.alerts.wantsExceeded && (
            <p className="text-xs text-red-600 font-semibold mt-1">Has superado el límite recomendado para Deseos.</p>
          )}
        </div>

        {/* Ahorro (20%) */}
        <div>
          <div className="flex justify-between text-sm font-medium mb-1">
            <span>Ahorro (20%)</span>
            <span className="text-gray-500">${summary.spent.savings} / Meta: ${summary.targets.savings.toFixed(2)} ({summary.usagePercentages.savings}%)</span>
          </div>
          <div className="w-full bg-gray-100 rounded-full h-2.5 overflow-hidden">
            <div 
              className="bg-emerald-500 h-2.5 rounded-full" 
              style={{ width: `${Math.min(summary.usagePercentages.savings, 100)}%` }}
            ></div>
          </div>
        </div>
      </div>

      {/* FORMULARIO DE REGISTRO */}
      <form onSubmit={handleSubmit} className="bg-blue-50 border border-gray-200 p-4 rounded-xl shadow-md hover:shadow-lg mb-8 flex flex-col md:flex-row gap-3">
        <input
          type="text"
          placeholder="Descripción (ej. Alquiler, Sueldo)"
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          className="flex-grow px-3 py-2 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
          required
        />
        <input
          type="number"
          placeholder="Monto"
          value={form.amount}
          onChange={(e) => setForm({ ...form, amount: e.target.value })}
          className="w-full md:w-32 px-3 py-2 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
          required
        />
        <select
          value={form.type}
          onChange={(e) => setForm({ ...form, type: e.target.value })}
          className="px-3 py-2 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
        >
          <option value="income">Ingreso</option>
          <option value="expense">Gasto</option>
        </select>

        {form.type === 'expense' && (
          <select
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
            className="px-3 py-2 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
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

      {/* TABLA HISTÓRICA DE MOVIMIENTOS */}
      <div className="bg-white border border-gray-200 rounded-xl shadow-md hover:shadow-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200">
          <h3 className="font-bold text-gray-800 uppercase">Historial</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-gray-700 uppercase text-xs border-b border-gray-200">
              <tr>
                <th className="px-6 py-3">Fecha</th>
                <th className="px-6 py-3">Descripción</th>
                <th className="px-6 py-3">Tipo</th>
                <th className="px-6 py-3">Categoría</th>
                <th className="px-6 py-3 text-right">Monto</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {summary.transactions.length === 0 ? (
                <tr>
                  <td colSpan="5" className="px-6 py-4 text-center text-gray-400">No hay movimientos registrados.</td>
                </tr>
              ) : (
                summary.transactions.map((t) => (
                  <tr key={t.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-6 py-4 text-xs text-gray-400">{t.date}</td>
                    <td className="px-6 py-4 font-medium text-gray-900">{t.description}</td>
                    <td className="px-6 py-4">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${t.type === 'income' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                        {t.type === 'income' ? 'Ingreso' : 'Gasto'}
                      </span>
                    </td>
                    <td className="px-6 py-4 capitalize">{t.category}</td>
                    <td className="px-6 py-4 text-right font-bold text-gray-900">${t.amount.toFixed(2)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}