const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const userRepository = require('../repositories/userRepository');
const transactionRepository = require('../repositories/transactionRepository');

// El secreto se lee del entorno. En desarrollo, sin JWT_SECRET, se genera uno
// aleatorio por arranque: los tokens dejan de valer al reiniciar el servidor.
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('JWT_SECRET es obligatorio en producción');
}
if (!process.env.JWT_SECRET) {
  console.warn('⚠️  JWT_SECRET no definido: se usa un secreto temporal (solo desarrollo).');
}
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '1h';
const ISSUER = 'tcs-budget-app';
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,30}$/;
// Hash fijo para comparar aunque el usuario no exista (mismo tiempo de respuesta)
const DUMMY_HASH = bcrypt.hashSync('usuario-inexistente', 10);

const httpError = (status, message) => Object.assign(new Error(message), { status });

function validateCredentials(body) {
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!username || !password) throw httpError(400, 'Usuario y contraseña son obligatorios');
  return { username, password };
}

async function register(body) {
  const { username, password } = validateCredentials(body);
  if (!USERNAME_RE.test(username)) {
    throw httpError(400, 'El usuario debe tener 3-30 caracteres: letras, números, punto, guion o guion bajo');
  }
  // bcrypt solo usa los primeros 72 bytes: se limita en bytes, no en caracteres
  if (password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
    throw httpError(400, 'La contraseña debe tener al menos 8 caracteres y como máximo 72 bytes');
  }
  if (userRepository.findByUsername(username)) throw httpError(409, 'El usuario ya existe');
  const hash = await bcrypt.hash(password, 10);
  try {
    const user = userRepository.create(username, hash);
    // El primer usuario hereda los movimientos creados antes de la autenticación
    if (user.id === userRepository.firstId()) transactionRepository.claimOrphans(user.id);
    return user;
  } catch (err) {
    // Dos registros simultáneos: la restricción UNIQUE decide
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') throw httpError(409, 'El usuario ya existe');
    throw err;
  }
}

function signToken(user) {
  return jwt.sign({ username: user.username }, JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: JWT_EXPIRES_IN,
    issuer: ISSUER,
    subject: String(user.id)
  });
}

async function login(body) {
  const { username, password } = validateCredentials(body);
  const user = userRepository.findByUsername(username);
  const valid = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !valid) throw httpError(401, 'Usuario o contraseña incorrectos');
  const token = signToken(user);
  const { exp } = jwt.decode(token);
  return {
    token,
    tokenType: 'Bearer',
    expiresAt: new Date(exp * 1000).toISOString(),
    user: { id: user.id, username: user.username }
  };
}

// Devuelve el usuario del token o lanza 401
function verifyToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'], issuer: ISSUER });
  } catch (err) {
    throw httpError(401, err.name === 'TokenExpiredError' ? 'Token expirado' : 'Token inválido');
  }
  const user = userRepository.findById(Number(payload.sub));
  if (!user) throw httpError(401, 'Token inválido');
  return user;
}

// Sala de Socket.io con los sockets autenticados de un usuario
const userRoom = (userId) => `user:${userId}`;

module.exports = { register, login, verifyToken, signToken, userRoom };
