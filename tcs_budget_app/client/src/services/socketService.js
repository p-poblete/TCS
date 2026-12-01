import { io } from 'socket.io-client';
import { getSession } from './authService';

const SOCKET_URL = 'http://localhost:4000';

// El JWT viaja en el handshake; se lee en cada (re)conexión. Sin sesión, el
// socket solo recibe el ticker público de divisas.
export const socket = io(SOCKET_URL, {
  autoConnect: true,
  transports: ['websocket'],
  auth: (cb) => cb(getSession() ? { token: getSession().token } : {})
});

// Fuerza un nuevo handshake para unirse (o salir) de la sala del usuario
export function reconnectSocket() {
  socket.disconnect().connect();
}
