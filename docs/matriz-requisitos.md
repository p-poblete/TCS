# Matriz de trazabilidad — Proyecto final TCS

App: `tcs_budget_app` (servidor Express + SQLite, cliente React/Vite). Pruebas en `tests/` (`node --test tests/*.cjs`).
Rutas relativas a `tcs_budget_app/` salvo las de `tests/`.

| # | Requisito | Dónde está (capa / archivo) | Prueba automatizada | Cómo se demuestra en vivo |
|---|---|---|---|---|
| 1 | Arquitectura n-capas | Rutas en `server/src/app.js` → `controllers/*Controller.js` → `services/*Service.js` → `repositories/*Repository.js` → `database/db.js` (SQLite). Ejemplo completo: alta de movimiento `budgetController` → `budgetService` → `transactionRepository`. | Cubierta a través de la API real: `corte2-api`, `corte3a-api`, `corte4-api` | Registrar un gasto en Presupuesto y ver cómo cambian el Resumen y el saldo de la cuenta. Seguir la petición capa por capa en el código. |
| 2 | API REST | Recursos `/api/transactions`, `/api/accounts`, `/api/transfers`, `/api/categories`, `/api/goals`, `/api/recurring`, `/api/dashboard`, `/api/auth/*`. Verbos GET/POST/PUT/DELETE; códigos 201, 400, 401, 404, 409. | `auth.test.cjs`, `corte2-api`, `corte3a-api`, `corte4-api` | Pestaña Red del navegador al crear o borrar; o `curl` con token (ver guion abajo). |
| 3 | Web Workers | `client/public/visor-csv/csv-worker.js` (lectura por bloques, parser CSV/NDJSON) y `visor-csv/app.js` (crea el Worker, progreso, cancelación). | `csv-worker.test.cjs` (parser), `corte7-csv.test.cjs` (importación) | Opciones → Importar archivo → elegir CSV: progreso, vista previa paginada, la interfaz no se bloquea; confirmar importación. |
| 4 | Llamadas asíncronas | `client/src/services/authService.js` (`authFetch`), `currencyService.js`, carga de datos en `App.jsx` y vistas (`async/await`, `Promise`); actividad de países en `client/public/paises/app.js` con `AbortController`. | Indirecta (API). Sin prueba propia del cliente. | Cambiar el período o la divisa: los widgets se recargan sin recargar la página. `/paises/index.html` al elegir región (necesita internet). |
| 5 | Autenticación JWT | `server/src/services/authService.js` (bcrypt, firma HS256, expiración 1 h, `verify`), `middlewares/authenticate.js` (Bearer), cliente `services/authService.js` (401 cierra sesión), `components/Login.jsx`. | `auth.test.cjs` (HS256, 401 genérico, Bearer, token alterado/expirado, datos por usuario) | Login con clave errónea → error; login correcto; dos usuarios ven datos distintos; Cerrar sesión. Token en DevTools → localStorage. |
| 6 | WebSocket (Socket.io) | `server/src/app.js` (`io.use` valida el token del handshake, sala `user:<id>`), emisión de alertas en `alertService.js`, ticker en `ratesService.js`; cliente `services/socketService.js`, `CurrencyTicker.jsx`, `AlertBell.jsx`. | `auth.test.cjs` (alerta solo al dueño, token inválido rechazado), `corte0.test.cjs`, `matriz-requisitos.test.cjs` (ticker público sin token) | Ticker de divisas en vivo; registrar un gasto que supere el límite de una categoría → la campana recibe la alerta sin recargar. |
| 7 | Internacionalización (i18n) | `client/src/locales/es.json` y `en.json`, `hooks/useLanguage.js`, selector en `OptionsMenu.jsx`, formatos con `Intl` en `utils/formatters.js`. Alertas del servidor traducidas en `utils/alertText.js`. | `corte0.test.cjs` (formato de moneda), `corte11-pwa.test.cjs` (paridad de claves es/en), `matriz-requisitos.test.cjs` (fechas y moneda por idioma) | Opciones → Idioma: textos, fechas, números y moneda cambian al instante. |
| 8 | Validadores (frontend y backend) | Frontend `client/src/utils/validators.js` (usado en formularios de `App.jsx`, `BudgetView.jsx`). Backend en servicios: `budgetService.js`, `accountService.js`, `categoryService.js`, `analyticsService.js`, `preferencesService.js`. | Backend: `corte3a-api`, `corte11-puesta-en-marcha.test.cjs`, `corteE-endurecimiento` (topes). Frontend: `matriz-requisitos.test.cjs` | Enviar un movimiento sin descripción, con monto negativo o con fecha futura → mensaje en el formulario; con `curl` el servidor responde 400 aunque se salte el cliente. |

## Huecos detectados (2026-12-02)

- [x] Prueba de `client/src/utils/validators.js` (frontend) → `tests/matriz-requisitos.test.cjs`.
- [x] Prueba del ticker público: conexión sin token recibe `currency_update` → ídem.
- [x] Prueba de formatos i18n de fecha y moneda en es y en → ídem.
- La expiración del JWT se prueba de forma automática; en vivo requiere arrancar con `JWT_EXPIRES_IN` corto.
- Países depende de un servicio externo: en la demo, tener una captura de respaldo.

## Verificación

Pendiente de completar al cerrar el corte de endurecimiento: suite completa, build y recorrido de la demo en navegador.
