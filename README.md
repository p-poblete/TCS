# TCS — Presupuesto multidivisa

Finanzas personales en varias divisas, para quien cobra y gasta en soles y dólares. Proyecto del curso Tecnologías de Construcción de Software.

![TCS en escritorio y en móvil, con el resumen de ingresos, gastos y saldo del mes](docs/capturas/portada.png)

Datos ficticios.

## Qué hace

- **Cuentas:** saldos, transferencias y conciliación.
- **Presupuesto:** necesidades, deseos y ahorro, con movimientos recurrentes y metas.
- **Divisas:** tasas en vivo por WebSocket y velas semanales USD/PEN.
- **Alertas** de presupuesto, saldo bajo, pagos próximos y tipo de cambio.
- **Datos:** importación CSV/NDJSON y exportación CSV.
- **Usuarios** con datos separados, en español o inglés y con tema claro u oscuro.

## Cómo está hecho

React y Vite en el cliente; Node.js, Express, Socket.io y SQLite en el servidor, en capas de controlador, servicio y repositorio. Autenticación con JWT.

## Pruébalo en local

Con Node.js 22.12 o superior. Las tasas de cambio ([currency-api](https://github.com/fawazahmed0/exchange-api)) y la página de países (`countries.dev`) necesitan internet.

```bash
git clone https://github.com/p-poblete/TCS.git
cd TCS
npm ci --prefix tcs_budget_app/server
npm ci --prefix tcs_budget_app/client
npm run dev --prefix tcs_budget_app/server
```

En otra terminal, desde `TCS`:

```bash
npm run dev --prefix tcs_budget_app/client
```

Abre http://localhost:5173 y elige «Crear una cuenta».

## Estado y limitaciones

- Proyecto académico para ejecución local; no hay despliegue ni demo en línea.
- No hay renovación de sesión ni límite de intentos de inicio de sesión.
- La API acepta peticiones desde cualquier origen (CORS abierto).

## Más detalle

[Variables de entorno, tests y estructura](docs/OPERACION.md) · [Especificación](docs/spec.md) · [Matriz de requisitos](docs/matriz-requisitos.md)

## Autoría y licencia

Piero Poblete. Licencia [MIT](LICENSE).
