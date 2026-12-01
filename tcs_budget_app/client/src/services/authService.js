// Sesión JWT del frontend: guarda el token y lo envía como "Bearer" en cada petición.
const API_URL = 'http://localhost:4000/api';
const KEY = 'tcs-session';
export const LOGOUT_EVENT = 'tcs:logout';

export function getSession() {
  try {
    const session = JSON.parse(localStorage.getItem(KEY));
    if (session?.token && Date.parse(session.expiresAt) > Date.now()) return session;
  } catch { /* sesión corrupta o almacenamiento bloqueado */ }
  return null;
}

export function clearSession() {
  try { localStorage.removeItem(KEY); } catch { /* sin almacenamiento */ }
  window.dispatchEvent(new Event(LOGOUT_EVENT));
}

async function post(route, body) {
  const res = await fetch(`${API_URL}/auth/${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error HTTP ${res.status}`);
  return data;
}

export async function login(username, password) {
  const { token, expiresAt, user } = await post('login', { username, password });
  const session = { token, expiresAt, user };
  localStorage.setItem(KEY, JSON.stringify(session));
  return session;
}

export const register = (username, password) => post('register', { username, password });

// fetch con "Authorization: Bearer <token>"; un 401 cierra la sesión
export async function authFetch(url, options = {}) {
  const session = getSession();
  const headers = new Headers(options.headers);
  if (session) headers.set('Authorization', `Bearer ${session.token}`);
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) clearSession();
  return res;
}
