const authService = require('../services/authService');

// Exige "Authorization: Bearer <token>" y deja el usuario en req.user
module.exports = function authenticate(req, res, next) {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    res.set('WWW-Authenticate', 'Bearer');
    return res.status(401).json({ error: 'Se requiere un token Bearer' });
  }
  try {
    req.user = authService.verifyToken(token);
    return next();
  } catch (err) {
    res.set('WWW-Authenticate', 'Bearer error="invalid_token"');
    return res.status(err.status || 401).json({ error: err.status ? err.message : 'Token inválido' });
  }
};
