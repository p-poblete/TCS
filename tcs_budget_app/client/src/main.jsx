import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './terminal.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// PWA: el service worker solo existe en el build (lo emite vite.config.js); en desarrollo no se registra.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* sin SW la app funciona igual, solo sin modo sin conexión */ })
  })
}
