// Puertos de prueba en 6200-6289: cada suite parte de una ranura propia y avanza hasta encontrar uno libre.
const { spawnSync } = require('node:child_process');

const BASE = 6200;
const SPAN = 90;
const PROBE = "const s=require('net').createServer();s.once('error',()=>process.exit(1));s.listen(Number(process.argv[1]),'127.0.0.1',()=>s.close(()=>process.exit(0)));";
const isFree = (port) => spawnSync(process.execPath, ['-e', PROBE, String(port)]).status === 0;
// Ranuras únicas por suite (evita que dos ficheros paralelos elijan el mismo puerto).
const SLOTS = { c9r27: 20, c9r28: 21, c9p: 22, c9a: 23, c10a: 24, c10b: 25, c11s: 26, c11p: 27, c8h: 28, c8v: 29, e1: 30, e2: 31, e3: 32, c12a: 33, c12b: 34 };
const hash = (tag) => (tag in SLOTS ? SLOTS[tag] : 40 + ([...String(tag)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 40, 7)));

/** Puerto libre del rango 6200-6289 a partir de la ranura (número o texto que se reduce a una ranura). */
function pickPort(slot) {
  const start = typeof slot === 'number' ? slot % SPAN : hash(slot);
  for (let i = 0; i < SPAN; i++) {
    const port = BASE + ((start + i) % SPAN);
    if (isFree(port)) return port;
  }
  throw new Error('Sin puertos libres en 6200-6289');
}

module.exports = { pickPort };
