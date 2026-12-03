import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { createHash } from 'node:crypto'

// public/ se sirve sin resolver índices de directorio en el servidor de Vite.
const STATIC_PAGES = ['visor-csv', 'paises']

function csvViewerRoute() {
  const redirect = (server) => {
    server.middlewares.use((req, res, next) => {
      const url = new URL(req.url, 'http://localhost')
      const page = STATIC_PAGES.find(name => url.pathname === `/${name}` || url.pathname === `/${name}/`)
      if (page) {
        res.writeHead(302, { Location: `/${page}/index.html${url.search}` })
        res.end()
        return
      }
      next()
    })
  }
  return { name: 'csv-viewer-route', configureServer: redirect, configurePreviewServer: redirect }
}

// PWA sin dependencias: emite `sw.js` en el build con la lista de archivos (con hash) del armazón.
// Estrategia: precarga el armazón; las navegaciones van a la red y, sin conexión, caen al armazón en caché;
// los estáticos del mismo origen salen de la caché. La API (otro origen) nunca se cachea: sin escritura sin conexión.
const PUBLIC_SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/favicon.ico', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png', '/icons/apple-touch-icon.png']

function shellServiceWorker() {
  return {
    name: 'shell-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter((f) => f !== 'sw.js').map((f) => `/${f}`)
      const files = [...new Set([...PUBLIC_SHELL, ...built])].sort()
      const version = createHash('sha1').update(files.join('|')).digest('hex').slice(0, 10)
      const source = `// Generado por vite.config.js (shellServiceWorker). No editar.
const CACHE = 'tcs-shell-${version}';
const SHELL = ${JSON.stringify(files, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tcs-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    // Páginas estáticas (visor CSV, países) con su propia caché; la app (SPA) cae al armazón guardado
    event.respondWith(
      fetch(request).catch(() => caches.match(request, { ignoreVary: true }).then((hit) => hit || caches.match('/', { ignoreVary: true })))
    );
    return;
  }
  event.respondWith(
    caches.match(request, { ignoreVary: true }).then((hit) => hit || fetch(request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((cache) => cache.put(request, copy)); }
      return res;
    }))
  );
});
`
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

export default defineConfig({
  plugins: [csvViewerRoute(), react(), shellServiceWorker()],
})
