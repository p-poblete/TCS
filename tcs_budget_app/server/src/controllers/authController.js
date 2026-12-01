const authService = require('../services/authService');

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
      return res.status(200).json(await authService.login(req.body));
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
