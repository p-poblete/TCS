import { useState, useEffect, useRef } from 'react';
import { useTheme } from './hooks/useTheme';
import { useLanguage } from './hooks/useLanguage';
import { formatDateLabel, localeOf } from './utils/formatters';
import { validateTransactionForm } from './utils/validators';
import CurrencyTicker from './components/CurrencyTicker';
import NotificationToast from './components/NotificationToast';
import OptionsMenu from './components/OptionsMenu';
import { TransactionTable } from './components/TransactionTable';
import TransferPanel from './components/TransferPanel';
import Login from './components/Login';
import Shell from './components/Shell';
import SummaryView from './views/SummaryView';
import ToolsView from './views/ToolsView';
import AccountsView from './views/AccountsView';
import ReportsView from './views/ReportsView';
import CalendarView from './views/CalendarView';
import GoalsView from './views/GoalsView';
import FxView from './views/FxView';
import BudgetView, { ReexpressOffer } from './views/BudgetView';
import AlertBell from './components/AlertBell';
import OfflineBanner from './components/OfflineBanner';
import { Box } from './components/kit';
import { useRoute } from './hooks/useRoute';
import PeriodBar from './components/PeriodBar';
import { isMonthRange, localDay, periodSearch } from './utils/period';
import { authFetch, safeFetch, clearSession, getSession, LOGOUT_EVENT } from './services/authService';
import { reconnectSocket, socket } from './services/socketService';
import es from './locales/es.json';
import en from './locales/en.json';

const dictionaries = { es, en };

const API_URL = 'http://localhost:4000/api';
const UNDO_MS = 5000;

const emptyForm = (currency) => ({
  description: '',
  amount: '',
  currency,
  type: 'income',
  category: 'needs',
  categoryId: '',
  accountId: '',
  date: localDay()
});

const savedLang = () => {
  try { return localStorage.getItem('app-lang') || 'es'; } catch { return 'es'; }
};

// Puerta de autenticación: sin token válido se muestra el login
export default function App() {
  const [session, setSession] = useState(getSession);

  useEffect(() => {
    const onLogout = () => setSession(null);
    window.addEventListener(LOGOUT_EVENT, onLogout);
    return () => window.removeEventListener(LOGOUT_EVENT, onLogout);
  }, []);

  // Al iniciar o cerrar sesión, el socket se reconecta con (o sin) el token
  const token = session?.token;
  useEffect(() => { reconnectSocket(); }, [token]);

  if (!session) {
    return (
      <>
        <OfflineBanner t={(key) => dictionaries[savedLang()]?.app?.[key.replace('app.', '')] || key} />
        <Login onLogin={setSession} lang={savedLang()} />
      </>
    );
  }
  return <Budget user={session.user} onLogout={clearSession} />;
}

function Budget({ user, onLogout }) {
  const { theme, toggleTheme } = useTheme();
  const { lang, setLang, t } = useLanguage();
  const locale = localeOf(lang);
  const { path, search, period, navigate, setPeriod } = useRoute();

  // Traduce con respaldo en español si la clave aún no existe en el diccionario
  const tr = (key, fallback) => {
    const value = t(key);
    return value && value !== key ? value : fallback;
  };

  const [summary, setSummary] = useState(null);
  // Resumen del período (S3): cifras de GET /api/dashboard y presupuesto del mes
  const [dashboard, setDashboard] = useState(null);
  const [periodBudget, setPeriodBudget] = useState(null);
  const [flow, setFlow] = useState(null); // M1 por categoría (mapa de categorías)
  const [variation, setVariation] = useState(null); // R9: cascada del período
  const [health, setHealth] = useState(null); // M7–M9
  const [projection, setProjection] = useState(null); // M11 y recurrentes pendientes (mini calendario)
  const periodReq = useRef(0);
  // Cuentas (R2) y serie de saldos (M2/M3): el patrimonio y las posiciones salen de la misma respuesta
  const [accounts, setAccounts] = useState([]);
  // Categorías (R7, selector del alta), centro de alertas (S6) y oferta de reexpresar límites (R1, R7)
  const [categories, setCategories] = useState([]);
  const [alertList, setAlertList] = useState([]);
  const [version, setVersion] = useState(0); // sube tras cada escritura: las secciones con datos propios recargan
  const [offer, setOffer] = useState(null); // divisa a la que se ofrece reexpresar
  const [offerBusy, setOfferBusy] = useState(false);
  const categoryFilter = Number(new URLSearchParams(search).get('category')) || null;
  const [showTransfer, setShowTransfer] = useState(false); // R4: panel «Transferir» en Movimientos
  const transferBtnRef = useRef(null);
  const [noticeOk, setNoticeOk] = useState(false);
  const [notice, setNotice] = useState(''); // R5: aviso de conciliación perdida
  const lostNotice = (lost) => (lost?.length ? (setNoticeOk(false), setNotice(t('reconcile.lost', { names: lost.map((a) => a.name).join(', ') }))) : null);
  const [balances, setBalances] = useState(null);
  const [range, setRange] = useState('6M');
  const balancesReq = useRef(0);
  const [error, setError] = useState('');
  const [formErrors, setFormErrors] = useState({});

  // DIVISA PRINCIPAL (R1): preferencia del usuario guardada en el servidor; null hasta cargarla.
  // Gobierna el ticker, las cifras de todas las vistas y la divisa por defecto del formulario.
  const [tickerBase, setTickerBase] = useState(null);

  // Filtros de búsqueda e historial
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('all');

  // Estado del Formulario (y modo edición)
  const [form, setForm] = useState(emptyForm('PEN'));
  const [editingId, setEditingId] = useState(null);
  const formRef = useRef(null);

  // CONSULTA RECALCULADA SEGÚN LA MONEDA BASE SELECCIONADA
  const summaryReq = useRef(0);
  const fetchSummary = async () => {
    const id = ++summaryReq.current;
    try {
      const res = await authFetch(`${API_URL}/budget?currency=${tickerBase}&from=${period.from}&to=${period.to}${categoryFilter ? `&category_id=${categoryFilter}` : ''}`);
      const data = await res.json();
      if (id !== summaryReq.current) return;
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

  // Datos del período global: dashboard (M1, M13, proyección) y presupuesto del mes natural
  const fetchPeriod = async () => {
    const id = ++periodReq.current;
    const q = `from=${period.from}&to=${period.to}&currency=${tickerBase}`;
    const monthly = isMonthRange(period.from, period.to);
    try {
      // 3 peticiones en vez de 6: el dashboard trae anidadas la variación, la salud y la proyección (una sola
      // reconstrucción de M2 en el servidor); el presupuesto y el flujo por categoría siguen aparte.
      const [dRes, bRes, fRes] = await Promise.all([
        authFetch(`${API_URL}/dashboard?${q}&include=variation,health,projection`),
        monthly ? authFetch(`${API_URL}/budget?${q}`) : Promise.resolve(null),
        authFetch(`${API_URL}/analytics/flow?${q}&by=category`)
      ]);
      const [d, b, f] = await Promise.all([dRes.json(), bRes ? bRes.json() : null, fRes.json().catch(() => null)]);
      if (id !== periodReq.current) return;
      if (!dRes.ok) throw new Error(d.error || 'Error al obtener el dashboard');
      if (bRes && !bRes.ok) throw new Error(b.error || 'Error al obtener el presupuesto');
      const { variation: v, health: h, projectionSeries: p, ...base } = d;
      setDashboard(base);
      setFlow(fRes.ok ? f : null);
      setVariation(v || null);
      setHealth(h || null);
      setProjection(p || null);
      setPeriodBudget(b);
    } catch (err) {
      if (id !== periodReq.current) return;
      console.error('Error al cargar el período:', err);
      setError(err.message);
    }
  };

  const fetchAccounts = async () => {
    try {
      const res = await authFetch(`${API_URL}/accounts`);
      const data = await res.json();
      if (res.ok) setAccounts(data);
    } catch (err) {
      console.error('Error al cargar las cuentas:', err);
    }
  };

  const fetchCategories = async () => {
    try {
      const res = await authFetch(`${API_URL}/categories`);
      const data = await res.json();
      if (res.ok) setCategories(data);
    } catch (err) {
      console.error('Error al cargar las categorías:', err);
    }
  };

  // Campana (S6): historial persistido en el servidor
  const fetchAlerts = async () => {
    try {
      const res = await authFetch(`${API_URL}/alerts`);
      const data = await res.json();
      if (res.ok) setAlertList(data);
    } catch (err) {
      console.error('Error al cargar las alertas:', err);
    }
  };

  const readAlert = async (id) => {
    setAlertList((prev) => prev.map((a) => (a.id === id && !a.read_at ? { ...a, read_at: new Date().toISOString() } : a)));
    try { await authFetch(`${API_URL}/alerts/${id}/read`, { method: 'POST' }); } catch { fetchAlerts(); }
  };

  const readAllAlerts = async () => {
    setAlertList((prev) => prev.map((a) => (a.read_at ? a : { ...a, read_at: new Date().toISOString() })));
    try { await authFetch(`${API_URL}/alerts/read-all`, { method: 'POST' }); } catch { fetchAlerts(); }
  };

  const fetchBalances = async () => {
    const id = ++balancesReq.current;
    try {
      const res = await authFetch(`${API_URL}/analytics/balances?range=${range}&currency=${tickerBase}`);
      const data = await res.json();
      if (id !== balancesReq.current) return;
      if (!res.ok) throw new Error(data.error || 'Error al obtener los saldos');
      setBalances(data);
    } catch (err) {
      if (id === balancesReq.current) console.error('Error al cargar los saldos:', err);
    }
  };

  // Tras escribir (movimiento, cuenta) se recarga todo lo que depende de los saldos
  const refreshAll = () => {
    fetchSummary();
    fetchPeriod();
    fetchBalances();
    fetchAccounts();
    fetchCategories();
    fetchAlerts();
    setVersion((n) => n + 1);
  };
  const refreshAllRef = useRef(refreshAll);
  refreshAllRef.current = refreshAll;

  // La divisa principal persiste en el servidor: se lee al entrar
  useEffect(() => {
    let alive = true;
    authFetch(`${API_URL}/me/preferences`)
      .then((res) => res.json())
      .then((prefs) => {
        if (!alive) return;
        const base = prefs.base_currency || 'PEN';
        setTickerBase(base);
        setForm((prev) => ({ ...prev, currency: base }));
      })
      .catch(() => { if (alive) setTickerBase('PEN'); });
    return () => { alive = false; };
  }, []);

  // Alertas de la sala del usuario (S6): al llegar una de presupuesto y al reconectar, se recarga la campana
  useEffect(() => {
    fetchAlerts();
    fetchCategories();
    const onAlert = (a) => { if (a?.data?.kind === 'alert') fetchAlerts(); };
    // R11 (C7.4): una importación desde otra pestaña recarga todos los widgets sin recargar a mano
    const onImported = () => refreshAllRef.current();
    socket.on('budget_alert', onAlert);
    socket.on('budget_imported', onImported);
    socket.on('connect', fetchAlerts);
    return () => { socket.off('budget_alert', onAlert); socket.off('budget_imported', onImported); socket.off('connect', fetchAlerts); };
  }, []);

  // R1/R7: tras cambiar de divisa principal se ofrece reexpresar límites e ingreso planificado
  const checkOffer = async (currency) => {
    try {
      const res = await authFetch(`${API_URL}/budget/categories?currency=${currency}`);
      const body = await res.json();
      setOffer(res.ok && body.reexpress?.suggested ? currency : null);
    } catch { setOffer(null); }
  };

  const reexpressNow = async () => {
    setOfferBusy(true);
    try {
      const res = await authFetch(`${API_URL}/categories/reexpress`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to_currency: offer })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || tr('budget.loadError', 'Error'));
      setOffer(null);
      refreshAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setOfferBusy(false);
    }
  };

  // Cambiar la divisa principal: se guarda y, al confirmarse, se recargan los datos (S3)
  const changeBaseCurrency = async (currency) => {
    try {
      const res = await authFetch(`${API_URL}/me/preferences`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base_currency: currency })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al guardar la divisa');
      setError('');
      setTickerBase(data.base_currency);
      checkOffer(data.base_currency);
      if (editingId === null) setForm((prev) => ({ ...prev, currency: data.base_currency }));
    } catch (err) {
      setError(err.message);
    }
  };

  // Re-consultar cuando cambia la moneda global o el período
  useEffect(() => {
    if (!tickerBase) return;
    fetchSummary();
    fetchPeriod();
  }, [tickerBase, period.from, period.to, categoryFilter]);

  // Al volver al Resumen se recarga el período: la lista «Configura tu panel» y el mini calendario reflejan lo
  // que se creó en otras secciones (cuentas, presupuesto, calendario, metas). La primera carga ya la hace el efecto de arriba.
  const firstPath = useRef(true);
  useEffect(() => {
    if (firstPath.current) { firstPath.current = false; return; }
    if (tickerBase && path === '/') fetchPeriod();
  }, [path]);

  // Saldos y cuentas no dependen del período global: solo de la divisa principal y del rango
  useEffect(() => {
    if (!tickerBase) return;
    fetchBalances();
  }, [tickerBase, range]);
  useEffect(() => {
    if (tickerBase) fetchAccounts();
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
      category: tItem.category || 'needs',
      categoryId: tItem.type === 'expense' && categories.some((c) => c.id === tItem.categoryId && !c.is_default) ? String(tItem.categoryId) : '',
      date: tItem.date ? tItem.date.slice(0, 10) : localDay()
    });
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  // Borrado aplazado (R12): el movimiento se oculta y el DELETE se envía a los 5 s.
  // "Deshacer" cancela el temporizador, así que el servidor no recibe nada.
  const [confirmId, setConfirmId] = useState(null);
  const [pendingIds, setPendingIds] = useState([]);
  const pendingRef = useRef(new Map()); // id -> { timer, token }

  const sendDelete = (id, token, keepalive = false) =>
    safeFetch(`${API_URL}/transactions/${id}`, {
      method: 'DELETE',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      keepalive
    });

  const commitDelete = async (id) => {
    const entry = pendingRef.current.get(id);
    if (!entry) return;
    pendingRef.current.delete(id);
    try {
      const res = await sendDelete(id, entry.token);
      if (res.status === 401) clearSession();
      if (!res.ok && res.status !== 404) {
        const result = await res.json().catch(() => ({}));
        throw new Error(result.error || tr('delete.error', 'Error al eliminar la transacción'));
      }
      if (res.ok) lostNotice((await res.json().catch(() => ({}))).reconciliationLost);
    } catch (err) {
      setError(err.message);
    } finally {
      setPendingIds((prev) => prev.filter((x) => x !== id));
      refreshAll();
    }
  };

  const requestDelete = (id) => setConfirmId(id);

  const confirmDelete = () => {
    const id = confirmId;
    setConfirmId(null);
    if (id === null || pendingRef.current.has(id)) return;
    setError('');
    if (editingId === id) cancelEdit();
    const timer = setTimeout(() => commitDelete(id), UNDO_MS);
    pendingRef.current.set(id, { timer, token: getSession()?.token });
    setPendingIds((prev) => [...prev, id]);
  };

  const undoDelete = (id) => {
    const entry = pendingRef.current.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingRef.current.delete(id);
    setPendingIds((prev) => prev.filter((x) => x !== id));
  };

  // Al cerrar la pestaña o cerrar sesión, los borrados pendientes se envían con keepalive
  useEffect(() => {
    const flush = () => {
      pendingRef.current.forEach(({ timer, token }, id) => {
        clearTimeout(timer);
        sendDelete(id, token, true).catch(() => {});
      });
      pendingRef.current.clear();
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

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
    setNotice('');

    try {
      // 2. Envío al Backend preservando la moneda nativa (POST = crear, PUT = editar)
      const res = await authFetch(
        isEditing ? `${API_URL}/transactions/${editingId}` : `${API_URL}/transactions`,
        {
          method: isEditing ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            description: form.description,
            amount: parseFloat(form.amount),
            currency: form.currency,
            type: form.type,
            category: form.category,
            date: form.date,
            // R7: solo si se eligió; sin ella el gasto va a «Sin categoría» del grupo (al editar se conserva)
            ...(form.type === 'expense' && (form.categoryId || isEditing)
              ? { category_id: Number(form.categoryId || categories.find((c) => c.group === form.category && c.is_default)?.id || 0) || undefined }
              : {}),
            // R3: solo al crear; al editar la cuenta se conserva. Sin ella: la Principal de la divisa
            ...(!isEditing && form.accountId ? { account_id: Number(form.accountId) } : {})
          })
        }
      );

      const result = await res.json();

      if (!res.ok) {
        throw new Error(result.error || 'Error al guardar la transacción');
      }

      lostNotice(result.reconciliationLost ?? result.data?.reconciliationLost);
      // Reiniciar formulario manteniendo la moneda del ticker activa
      setEditingId(null);
      setForm(emptyForm(tickerBase));
      refreshAll();
    } catch (err) {
      setError(err.message);
    }
  };

  if (!summary || !tickerBase) return (
    <div className="w-full min-h-screen flex justify-center items-center bg-ground text-muted font-medium">
      <OfflineBanner t={t} />
      {tr('app.loading', 'Cargando tablero')}...
    </div>
  );

  // R4: las transferencias (un elemento por par) se listan junto a los movimientos; no suman en las cifras.
  const allRows = [...(summary.transactions || []), ...(categoryFilter ? [] : summary.transfers || [])]
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
  const filteredTransactions = allRows.filter((tItem) => {
    const matchesSearch = tItem.description.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesType = filterType === 'all' || tItem.type === filterType;
    return matchesSearch && matchesType;
  });

  // E.7: durante la ventana de deshacer se ocultan ambos lados de una transferencia (mismo transferId)
  const hiddenTransferIds = new Set(allRows.filter((tx) => tx.transferId && pendingIds.includes(tx.id)).map((tx) => tx.transferId));
  const isHidden = (tx) => pendingIds.includes(tx.id) || Boolean(tx.transferId && hiddenTransferIds.has(tx.transferId));

  const onTransferDone = (data, { from, to }) => {
    setShowTransfer(false);
    requestAnimationFrame(() => transferBtnRef.current?.focus());
    const lost = data.reconciliationLost?.length ? ` ${t('reconcile.lost', { names: data.reconciliationLost.map((a) => a.name).join(', ') })}` : '';
    setNotice(t('transfer.done', { from: from.name, to: to.name }) + lost);
    setNoticeOk(!lost);
    refreshAll();
  };

  const categoryName = (id) => {
    const c = categories.find((x) => x.id === id);
    return c ? (c.is_default ? t('budget.uncategorized') : c.name) : '#' + id;
  };

  const field = (hasError) => `inp${hasError ? ' err' : ''}`;

  const movements = (
    <>
      <div className="head">
        <div>
          <h1>{t('nav.movements')}</h1>
          <p className="sub">{t('movements.subtitle')}</p>
        </div>
        <button type="button" className="btn" ref={transferBtnRef} aria-expanded={showTransfer} onClick={() => setShowTransfer((v) => !v)}>{t('transfer.open')}</button>
      </div>

      <div className="g">
        {showTransfer && (
          <TransferPanel
            accounts={accounts} t={t} locale={locale} onCancel={() => { setShowTransfer(false); requestAnimationFrame(() => transferBtnRef.current?.focus()); }} onDone={onTransferDone}
            request={(route, init) => authFetch(`${API_URL}${route}`, init)}
          />
        )}

        {/* FORMULARIO DE REGISTRO MULTIMONEDA (también sirve para editar) */}
        <Box title={editingId !== null ? t('form.editing') : t('movements.formTitle')}>
          <form ref={formRef} onSubmit={handleSubmit} className="flex flex-col gap-3" noValidate>
            {editingId !== null && (
              <div>
                <button type="button" onClick={cancelEdit} className="btn">{t('form.cancelEdit')}</button>
              </div>
            )}

            <div className="flex flex-col md:flex-row md:flex-wrap gap-3 md:items-start">
              <div className="flex-grow min-w-0 md:basis-64">
                <label className="sr" htmlFor="f-desc">{t('history.thDesc')}</label>
                <input
                  id="f-desc"
                  type="text"
                  placeholder={t('form.descPlaceholder')}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className={`${field(formErrors.description)} w-full`}
                  aria-invalid={Boolean(formErrors.description)}
                />
                {formErrors.description && (
                  <p className="bad mt-1" style={{ fontSize: 12 }}>{t(formErrors.description)}</p>
                )}
              </div>

              <div className="w-full md:w-32">
                <label className="sr" htmlFor="f-amount">{t('history.thAmount')}</label>
                <input
                  id="f-amount"
                  type="number"
                  step="0.01"
                  placeholder={t('form.amountPlaceholder')}
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  className={`${field(formErrors.amount)} w-full`}
                  aria-invalid={Boolean(formErrors.amount)}
                />
                {formErrors.amount && (
                  <p className="bad mt-1" style={{ fontSize: 12 }}>{t(formErrors.amount)}</p>
                )}
              </div>

              <div className="w-full md:w-40">
                <label className="sr" htmlFor="f-date">{t('form.date')}</label>
                <input
                  id="f-date"
                  type="date"
                  value={form.date}
                  max={localDay()}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
                  className={`${field(formErrors.date)} w-full`}
                  aria-invalid={Boolean(formErrors.date)}
                />
                {formErrors.date && (
                  <p className="bad mt-1" style={{ fontSize: 12 }}>{t(formErrors.date)}</p>
                )}
              </div>

              {/* CUENTA (solo al crear; sin elegir, la Principal de la divisa) */}
              {editingId === null && (
                <select
                  aria-label={t('form.account')}
                  value={form.accountId}
                  onChange={(e) => {
                    const acc = accounts.find((a) => String(a.id) === e.target.value);
                    setForm({ ...form, accountId: e.target.value, ...(acc ? { currency: acc.currency } : {}) });
                  }}
                  className="inp shrink-0"
                >
                  <option value="">{t('form.accountAuto')}</option>
                  {accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
                </select>
              )}

              {/* SELECCIÓN DE DIVISA DEL MOVIMIENTO */}
              <select
                aria-label={lang === 'en' ? 'Currency' : 'Divisa'}
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
                className="inp shrink-0"
              >
                <option value="USD">USD ($)</option>
                <option value="PEN">PEN (S/)</option>
                <option value="EUR">EUR (€)</option>
                <option value="GBP">GBP (£)</option>
              </select>

              <select
                aria-label={t('history.thType')}
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value })}
                className="inp shrink-0"
              >
                <option value="income">{t('form.typeIncome')}</option>
                <option value="expense">{t('form.typeExpense')}</option>
              </select>

              {form.type === 'expense' && (
                <select
                  aria-label={t('history.thCategory')}
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value, categoryId: '' })}
                  className="inp shrink-0"
                >
                  <option value="needs">{t('form.catNeeds')}</option>
                  <option value="wants">{t('form.catWants')}</option>
                  <option value="savings">{t('form.catSavings')}</option>
                </select>
              )}

              {/* CATEGORÍA DENTRO DEL GRUPO (R7): solo al crear; sin elegir, «Sin categoría» del grupo */}
              {form.type === 'expense' && (
                <select
                  aria-label={t('form.category')}
                  value={form.categoryId}
                  onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                  className="inp shrink-0"
                >
                  <option value="">{t('form.categoryAuto')}</option>
                  {categories.filter((c) => c.group === form.category && !c.archived && !c.is_default).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              )}

              <button type="submit" className="btn pri shrink-0 whitespace-nowrap">
                {editingId !== null ? t('form.saveBtn') : t('form.submitBtn')}
              </button>
            </div>
          </form>
        </Box>

        {categoryFilter && (
          <div className="chipbar">
            <span className="chip">{t('movements.categoryFilter', { name: categoryName(categoryFilter) })}</span>
            <button type="button" className="btn" onClick={() => navigate('/movimientos', periodSearch(period))}>{t('movements.clearFilter')}</button>
          </div>
        )}

        {/* CONTROLES DE BÚSQUEDA Y FILTRO */}
        <div className="flex flex-col md:flex-row gap-3 md:items-center md:justify-between">
          <div className="w-full md:w-auto">
            <label className="sr" htmlFor="f-search">{t('history.searchPlaceholder')}</label>
            <input
              id="f-search"
              type="text"
              placeholder={t('history.searchPlaceholder')}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="inp w-full md:w-64"
            />
          </div>
          <div className="seg self-start" role="group" aria-label={t('history.thType')}>
            {[['all', 'history.filterAll'], ['income', 'history.filterIncome'], ['expense', 'history.filterExpense'], ['transfer', 'history.filterTransfer']].map(([value, key]) => (
              <button key={value} type="button" aria-pressed={filterType === value} onClick={() => setFilterType(value)}>
                {t(key)}
              </button>
            ))}
          </div>
        </div>

        {/* TABLA HISTÓRICA DE MOVIMIENTOS */}
        <Box
          title={t('history.title')}
          meta={t('history.showing', { count: filteredTransactions.length, total: allRows.length })}
        >
          <TransactionTable
            transactions={filteredTransactions.filter((tx) => !isHidden(tx))}
            activeCurrency={summary.currency}
            onEdit={startEdit}
            onDelete={requestDelete}
            t={t}
            locale={locale}
            categories={categories}
            formatDate={(date) => formatDateLabel(date, lang)}
          />
        </Box>
      </div>
    </>
  );

  return (
    <div className="w-full min-h-screen bg-ground text-text">
      <OfflineBanner t={t} />

      {/* CINTA DE COTIZACIONES EN TIEMPO REAL (WEBSOCKETS) */}
      <CurrencyTicker baseCurrency={tickerBase} lang={lang} />

      <Shell
        path={path} search={search} navigate={navigate} t={t} user={user} onLogout={onLogout}
        theme={theme} toggleTheme={toggleTheme} lang={lang} setLang={setLang}
      >
        <div className="row-actions">
          <AlertBell alerts={alertList} lang={lang} t={t} navigate={navigate} onRead={readAlert} onReadAll={readAllAlerts} />
          <OptionsMenu
            lang={lang} setLang={setLang} theme={theme} toggleTheme={toggleTheme}
            currency={tickerBase} transactions={summary.transactions || []}
            user={user} onLogout={onLogout}
            onCurrencyChange={changeBaseCurrency}
          />
        </div>

        {(summary.estimated || dashboard?.estimated || balances?.estimated) && (
          <div className="alert-err" role="status">
            <span aria-hidden="true">~ </span>
            {summary.fxUnavailable || dashboard?.fxUnavailable || balances?.fxUnavailable
              ? tr('fx.unavailable', 'No hay tipo de cambio disponible: se muestran cifras en PEN.')
              : tr('fx.estimated', 'Algunas cifras usan una tasa de otra fecha (estimadas).')}
          </div>
        )}

        {offer && path !== '/presupuesto' && (
          <ReexpressOffer currency={offer} busy={offerBusy} onDo={reexpressNow} onLater={() => setOffer(null)} t={t} />
        )}

        {notice && (
          <div className={noticeOk ? 'alert-ok' : 'alert-err'} role="status">
            <span aria-hidden="true">{noticeOk ? '+ ' : '~ '}</span>{notice}
            <button type="button" className="btn" style={{ marginLeft: 12, height: 24, padding: '0 8px' }} onClick={() => setNotice('')}>{t('reconcile.dismiss')}</button>
          </div>
        )}

        {error && (
          <div className="alert-err" role="alert">
            <span aria-hidden="true">! </span>{error}
          </div>
        )}

        {path !== '/herramientas' && path !== '/cuentas' && path !== '/metas' && path !== '/divisas' && <PeriodBar period={period} setPeriod={setPeriod} t={t} locale={locale} />}

        {path === '/' && (
          <SummaryView
            summary={periodBudget} dashboard={dashboard} health={health} variation={variation} catFlow={flow} balances={balances} projection={projection} range={range} setRange={setRange}
            request={(route, init) => authFetch(`${API_URL}${route}`, init)} onChanged={refreshAll}
            period={period} setPeriod={setPeriod} search={search}
            locale={locale} t={t} navigate={navigate}
          />
        )}
        {path === '/movimientos' && movements}
        {path === '/cuentas' && (
          <AccountsView
            accounts={accounts} baseCurrency={tickerBase} t={t} locale={locale}
            request={(route, init) => authFetch(`${API_URL}${route}`, init)}
            onChanged={async () => { await Promise.all([fetchAccounts(), fetchBalances()]); }}
          />
        )}
        {path === '/presupuesto' && (
          <BudgetView
            period={period} search={search} baseCurrency={tickerBase} version={version} t={t} locale={locale} navigate={navigate}
            request={(route, init) => authFetch(`${API_URL}${route}`, init)} onChanged={() => { setOffer(null); fetchAlerts(); fetchCategories(); }}
          />
        )}
        {path === '/calendario' && (
          <CalendarView
            period={period} baseCurrency={tickerBase} version={version} accounts={accounts} categories={categories} t={t} locale={locale} navigate={navigate}
            request={(route, init) => authFetch(`${API_URL}${route}`, init)} onChanged={() => { fetchAccounts(); fetchBalances(); fetchAlerts(); fetchPeriod(); }}
          />
        )}
        {path === '/metas' && (
          <GoalsView
            accounts={accounts} version={version} t={t} locale={locale}
            request={(route, init) => authFetch(`${API_URL}${route}`, init)} onChanged={() => { fetchAccounts(); fetchBalances(); fetchAlerts(); }}
          />
        )}
        {path === '/divisas' && (
          <FxView t={t} locale={locale} request={(route, init) => authFetch(`${API_URL}${route}`, init)} onChanged={fetchAlerts} />
        )}
        {path === '/informes' && (
          <ReportsView
            period={period} baseCurrency={tickerBase} version={version} t={t} locale={locale} navigate={navigate} search={search}
            request={(route, init) => authFetch(`${API_URL}${route}`, init)}
          />
        )}
        {path === '/herramientas' && <ToolsView t={t} />}
      </Shell>

      {/* CONFIRMACIÓN DE BORRADO */}
      {confirmId !== null && (
        <div
          className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/50 p-4"
          onClick={() => setConfirmId(null)}
          onKeyDown={(e) => e.key === 'Escape' && setConfirmId(null)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-delete-title"
            className="dlg p-6 max-w-sm w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="confirm-delete-title" className="font-semibold">
              {tr('delete.confirmTitle', '¿Eliminar este movimiento?')}
            </h2>
            <p className="muted mt-2">
              {tr('delete.confirmBody', 'Podrás deshacerlo durante 5 segundos.')}
            </p>
            <div className="flex justify-end gap-2 mt-5">
              <button type="button" autoFocus onClick={() => setConfirmId(null)} className="btn">
                {tr('delete.cancel', 'Cancelar')}
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                className="btn"
                style={{ background: 'var(--gasto)', color: 'var(--ground)', borderColor: 'var(--gasto)' }}
              >
                {tr('delete.confirm', 'Eliminar')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AVISO DE DESHACER */}
      {pendingIds.length > 0 && (
        <div className="fixed left-4 z-[9999] flex flex-col gap-2" style={{ bottom: 'calc(72px + env(safe-area-inset-bottom, 0px))' }} role="status" aria-live="polite">
          {pendingIds.map((id) => (
            <div key={id} className="toast text-sm px-4 py-3 flex items-center gap-4">
              <span>{tr('delete.deleted', 'Movimiento eliminado')}</span>
              <button type="button" onClick={() => undoDelete(id)} className="font-semibold">
                {tr('delete.undo', 'Deshacer')}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* NOTIFICACIONES TOAST EN TIEMPO REAL (WEBSOCKETS) */}
      <NotificationToast lang={lang} navigate={navigate} t={t} />
    </div>
  );
}
