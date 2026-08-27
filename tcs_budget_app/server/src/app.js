const express = require('express');
const cors = require('cors');
const budgetController = require('./controllers/budgetController');

const app = express();

// Middlewares
app.use(cors()); // Permite peticiones desde la UI en React
app.use(express.json()); // Parsea el cuerpo de las peticiones a JSON

// Rutas de la API
app.get('/api/budget', (req, res) => budgetController.getSummary(req, res));
app.post('/api/transactions', (req, res) => budgetController.createTransaction(req, res));

// Puerto y encendido del servidor
const PORT = 4000;
app.listen(PORT, () => {
  console.log(`Servidor Backend corriendo en http://localhost:${PORT}`);
});
