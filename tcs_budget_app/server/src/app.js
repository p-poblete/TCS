const express = require('express');
const http = require('http'); // Módulo HTTP nativo
const { Server } = require('socket.io'); // Servidor WebSocket
const cors = require('cors');
const budgetController = require('./controllers/budgetController');
const analyticsController = require('./controllers/analyticsController');
const authController = require('./controllers/authController');
const preferencesController = require('./controllers/preferencesController');
const accountController = require('./controllers/accountController');
const authenticate = require('./middlewares/authenticate');
const authService = require('./services/authService');
const rates = require('./services/ratesService');

const app = express();

// 1. MIDDLEWARES PRINCIPALES (Deben ir al inicio)
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json({ limit: '5mb' }));

// 2. CREAR SERVIDOR HTTP SOBRE EXPRESS
const server = http.createServer(app);

// 3. INICIALIZAR SOCKET.IO CON CORS HABILITADO
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// Guardar la instancia de socket en Express para usarla en los controladores
app.set('io', io);

// 4. GESTIÓN DE CONEXIONES WEBSOCKET
// El JWT viaja en el handshake (auth.token). Sin token la conexión se acepta
// solo para el ticker público; un token inválido se rechaza.
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next();
  try {
    socket.data.user = authService.verifyToken(token);
    return next();
  } catch (err) {
    return next(new Error(err.message));
  }
});

io.on('connection', (socket) => {
  console.log('⚡ Cliente conectado mediante WebSocket:', socket.id);
  const ownRoom = socket.data.user ? authService.userRoom(socket.data.user.id) : null;
  if (ownRoom) {
    socket.join(ownRoom);
    rates.retryEstimated(socket.data.user.id).catch(() => {}); // R0: al reconectar
  }

  // Suscripción de moneda base para el CurrencyTicker
  socket.on('subscribe_currency', (baseCurrency) => {
    if (!baseCurrency) return;

    const base = String(baseCurrency).toUpperCase();
    if (!rates.SYMBOLS.includes(base)) return;

    // Limpiar salas anteriores para no acumular eventos de múltiples divisas
    const rooms = Array.from(socket.rooms).filter((room) => room !== socket.id && room !== ownRoom);
    rooms.forEach((room) => socket.leave(room));

    socket.join(base);
    console.log(`📌 Cliente ${socket.id} suscrito a la sala de moneda: ${base}`);

    // Enviar las tasas actuales de inmediato (sin esperar al próximo refresco)
    try {
      const payload = { ...rates.getRates(base), timestamp: new Date().toLocaleTimeString() };
      socket.emit('currency_update', payload);
      socket.emit(`currency_update_${base}`, payload);
    } catch (err) {
      console.warn('Tasas aún no disponibles para el cliente:', err.message);
    }
  });

  socket.on('disconnect', () => {
    console.log('❌ Cliente desconectado:', socket.id);
  });
});

// 5. TASAS DE CAMBIO REALES (consulta al proveedor cada 10 min y emite por WebSocket)
rates.startBroadcast(io);

// 6. RUTAS DE LA API REST
// Autenticación (públicas: registro y login; /me exige token)
app.post('/api/auth/register', (req, res) => authController.register(req, res));
app.post('/api/auth/login', (req, res) => authController.login(req, res));
app.get('/api/auth/me', authenticate, (req, res) => authController.me(req, res));

// Preferencias del usuario (divisa principal, zona horaria)
app.get('/api/me/preferences', authenticate, (req, res) => preferencesController.get(req, res));
app.put('/api/me/preferences', authenticate, (req, res) => preferencesController.update(req, res));

// Presupuesto y movimientos: requieren "Authorization: Bearer <token>"
app.get('/api/budget', authenticate, (req, res) => budgetController.getSummary(req, res));
app.get('/api/analytics/balances', authenticate, (req, res) => analyticsController.getBalances(req, res));
app.get('/api/dashboard', authenticate, (req, res) => analyticsController.getDashboard(req, res));
app.post('/api/transactions/import', authenticate, (req, res) => budgetController.importTransactions(req, res));
app.post('/api/transactions', authenticate, (req, res) => budgetController.createTransaction(req, res));

// Cuentas (R2): CRUD básico, archivar y desarchivar
app.get('/api/accounts', authenticate, (req, res) => accountController.list(req, res));
app.post('/api/accounts', authenticate, (req, res) => accountController.create(req, res));
app.put('/api/accounts/:id', authenticate, (req, res) => accountController.update(req, res));
app.get('/api/accounts/:id/balance', authenticate, (req, res) => accountController.balanceOn(req, res));
app.post('/api/accounts/:id/reconcile', authenticate, (req, res) => accountController.reconcile(req, res));
app.post('/api/accounts/:id/archive', authenticate, (req, res) => accountController.archive(req, res));
app.post('/api/accounts/:id/unarchive', authenticate, (req, res) => accountController.unarchive(req, res));

// Tasas de cambio con tendencia para una moneda base
app.get('/api/rates/:base', (req, res) => {
  try {
    res.json(rates.getRates(req.params.base));
  } catch (err) {
    res.status(503).json({ error: err.message });
  }
});

// Conversión: /api/convert?amount=100&from=USD&to=PEN
app.get('/api/convert', (req, res) => {
  const { amount, from, to = 'PEN' } = req.query;
  const value = parseFloat(amount);

  if (!from || Number.isNaN(value)) {
    return res.status(400).json({ error: 'Parámetros inválidos: se requiere amount y from' });
  }

  try {
    const result = rates.convert(value, from, to);
    res.json({ amount: value, from: from.toUpperCase(), to: to.toUpperCase(), result });
  } catch (err) {
    res.status(503).json({ error: err.message });
  }
});

// Ruta de diagnóstico / Healthcheck
app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'OK', socketClients: io.engine.clientsCount });
});

// Actualizar registro
app.put('/api/transactions/:id', authenticate, (req, res) => budgetController.updateTransaction(req, res));

// Borrar registro
app.delete('/api/transactions/:id', authenticate, (req, res) => budgetController.deleteTransaction(req, res));

// 7. ENCENDIDO DEL SERVIDOR HTTP
const PORT = Number(process.env.TCS_PORT || 4000);
server.listen(PORT, () => {
  console.log(`🚀 Servidor Backend + WebSockets corriendo en http://localhost:${PORT}`);
});