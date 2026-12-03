const authService = require('../services/authService');
const rates = require('../services/ratesService');
const alertService = require('../services/alertService');

const fail = (res, error) => res.status(error.status || 500).json({ error: error.status ? error.message : 'Error interno' });

class AuthController {
  // POST /api/auth/register
  async register(req, res) {
    try {
      const user = await authService.register(req.body);
      return res.status(201).json({ user: { id: user.id, username: user.username } });
    } catch (error) {
      return fail(res, error);
    }
  }

  // POST /api/auth/login → { token, tokenType, expiresAt, user }
  async login(req, res) {
    try {
      const session = await authService.login(req.body);
      // R0: al iniciar sesión se reintentan las fechas con tasas estimadas (acotado: no retrasa el login).
      await rates.retryEstimatedBounded(session.user.id);
      alertService.evaluateInBackground(session.user.id); // S6: al iniciar sesión (sin esperar; sin socket aún: queda en la campana)
      return res.status(200).json(session);
    } catch (error) {
      return fail(res, error);
    }
  }

  // GET /api/auth/me (protegida)
  me(req, res) {
    return res.status(200).json({ user: req.user });
  }
}

module.exports = new AuthController();
