# TCS — Presupuesto multidivisa

Aplicación web de finanzas personales en varias divisas, para quien cobra y gasta en soles y dólares. Proyecto del curso Tecnologías de Construcción de Software.

## Capturas

Las capturas son de una versión anterior al rediseño de la interfaz; no muestran las pantallas actuales.

| Tablero con sesión iniciada | Importación CSV |
| --- | --- |
| ![Tablero con ingresos, gastos, saldo y distribución 50/30/20](entregables/jwt/02-tablero-sesion.png) | ![Visor e importador CSV en escritorio](entregables/capturas/escritorio.png) |

Más: [inicio de sesión](entregables/jwt/01-login-error.png), [menú de opciones](entregables/jwt/03-menu-cerrar-sesion.png), [presupuesto importado](entregables/capturas/presupuesto-importado.png), [tableta](entregables/capturas/tablet.png) y [móvil](entregables/capturas/movil.png).

## Funciones principales

- Secciones de resumen, movimientos, cuentas, presupuesto, calendario, metas, informes, herramientas y divisas.
- Cuentas con saldos, transferencias y conciliación.
- Presupuesto por categorías agrupadas en necesidades, deseos y ahorro; movimientos recurrentes y metas.
- Tasas de cambio en vivo (ticker por WebSocket) y velas semanales USD/PEN.
- Alertas de presupuesto, saldo bajo, pagos próximos y tipo de cambio.
- Importación CSV/NDJSON con Web Worker y exportación CSV.
- Usuarios con JWT y datos separados por usuario.
- Interfaz en español e inglés, tema claro y oscuro, instalable como PWA (sin escritura sin conexión).

## Tecnologías

- Cliente: React 19, Vite 8, Tailwind CSS 3, Socket.io Client.
- Servidor: Node.js, Express 5, Socket.io, SQLite (better-sqlite3), bcryptjs y JSON Web Tokens. Capas controlador, servicio y repositorio.

## Requisitos e instalación

Node.js 22.12 o superior y npm. Las tasas de cambio ([currency-api](https://github.com/fawazahmed0/exchange-api)) y la página de países (`countries.dev`) necesitan internet.

```bash
git clone https://github.com/p-poblete/TCS.git
cd TCS
npm ci --prefix tcs_budget_app/server
npm ci --prefix tcs_budget_app/client
```

En una terminal, la API (puerto 4000):

```bash
npm run dev --prefix tcs_budget_app/server
```

En otra, el cliente (http://localhost:5173):

```bash
npm run dev --prefix tcs_budget_app/client
```

Abre el cliente y elige «Crear una cuenta». La base de datos SQLite se crea sola al arrancar.

Variables de entorno del servidor, todas opcionales en desarrollo:

| Variable | Uso | Por defecto |
| --- | --- | --- |
| `JWT_SECRET` | Firma de los tokens; obligatoria con `NODE_ENV=production` | Secreto temporal en cada arranque |
| `JWT_EXPIRES_IN` | Duración de la sesión | `1h` |
| `TCS_PORT` | Puerto de la API | `4000` |
| `TCS_DB_PATH` | Ruta de la base de datos | `tcs_budget_app/server/src/database/budget.db` |

El cliente apunta a `http://localhost:4000`; si cambias `TCS_PORT`, hay que cambiar también esa dirección en el código del cliente.

Compilación del cliente:

```bash
npm run build --prefix tcs_budget_app/client
```

## Tests

Con las dependencias de ambos paquetes instaladas, desde la raíz:

```bash
node --test tests/*.cjs
```

## Estructura

```
tcs_budget_app/
  client/            React + Vite; public/ contiene el visor CSV y la página de países
  server/src/        rutas, controladores, servicios, repositorios y base de datos
  server/examples/   demos de streams de objetos
tests/               pruebas con node:test
docs/                especificación y notas técnicas
entregables/         evidencias del curso
```

Documentación: [especificación](docs/spec.md), [matriz de requisitos](docs/matriz-requisitos.md), [autenticación JWT](docs/autenticacion-jwt.md), [importación CSV](docs/visor-csv.md) y [streams de objetos](docs/streams-de-objetos.md).

## Estado y limitaciones

- Proyecto académico para ejecución local; no hay despliegue ni demo en línea.
- No hay renovación de sesión ni límite de intentos de inicio de sesión.
- La API acepta peticiones desde cualquier origen (CORS abierto).

## Autoría y licencia

Piero Poblete. Licencia [MIT](LICENSE).
