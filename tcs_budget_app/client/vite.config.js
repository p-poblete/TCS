import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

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

export default defineConfig({
  plugins: [csvViewerRoute(), react()],
})
