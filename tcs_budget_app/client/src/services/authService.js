// Sesión JWT del frontend: guarda el token y lo envía como "Bearer" en cada petición.
const API_URL = 'http://localhost:4000/api';
const KEY = 'tcs-session';
export const LOGOUT_EVENT = 'tcs:logout';

// E.8: un fallo de red ("Failed to fetch") se convierte en un error con código `network` y mensaje en el
// idioma guardado (el mismo `app-lang` que useLanguage). Las vistas pueden usar `err.code === 'network'`.
const NETWORK_MESSAGES = {
  es: 'No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.',
  en: 'Could not reach the server. Check your connection and try again.'
};
export const isNetworkError = (err) => err?.code === 'network';
function networkError() {
  let lang = 'es';
  try { lang = localStorage.getItem('app-lang') || 'es'; } catch { /* sin almacenamiento */ }
  return Object.assign(new Error(NETWORK_MESSAGES[lang] || NETWORK_MESSAGES.es), { code: 'network' });
}
export async function safeFetch(url, options) {
  try {
    return await fetch(url, options);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw networkError();
  }
}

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
  const res = await safeFetch(`${API_URL}/auth/${route}`, {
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
  const res = await safeFetch(url, { ...options, headers });
  if (res.status === 401) clearSession();
  return res;
}
