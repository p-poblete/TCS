// Respuestas de error uniformes: el mensaje solo sale al cliente si el error es deliberado (lleva `status`,
// p. ej. una validación 400 o un 503 «sin tasa de cambio»). Un error inesperado (sin `status`) devuelve un
// mensaje genérico y el detalle queda solo en el registro del servidor.
const GENERIC = 'Error interno';

function publicBody(error) {
  const body = { error: error.status ? error.message : GENERIC };
  if (error.status && error.field) body.field = error.field;
  return body;
}

/** Envía el error como JSON. `fallback` es el estado para errores inesperados (500 por defecto). */
function sendError(res, error, fallback = 500, extra = {}) {
  if (!error.status) console.error('Error inesperado:', error);
  return res.status(error.status || fallback).json({ ...publicBody(error), ...(error.status ? extra : {}) });
}

module.exports = { sendError, publicBody, GENERIC };
