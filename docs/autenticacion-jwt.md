# Autenticación JWT — Proyecto final

La API de la app de presupuestos (`tcs_budget_app`) exige ahora un **JSON Web Token** para leer y modificar los datos. El cliente obtiene el token con el servicio de login y lo envía en cada petición con la cabecera `Authorization: Bearer <token>`.

## Flujo

```
Cliente (React)                       API Express                       SQLite
 │ POST /api/auth/login {user, pass}   │                                  │
 │────────────────────────────────────▶│ busca usuario ──────────────────▶│ users
 │                                     │ bcrypt.compare(pass, hash)       │
 │◀──────── 200 { token, expiresAt } ──│ jwt.sign({sub, username}, HS256, 1 h)
 │ guarda token (localStorage)         │                                  │
 │ GET /api/budget                     │                                  │
 │   Authorization: Bearer <token>  ──▶│ middleware authenticate:         │
 │                                     │  jwt.verify (firma, exp, iss)    │
 │                                     │  req.user = usuario ────────────▶│
 │◀──────────────── 200 resumen ───────│ controlador                      │
 │ (sin token o token inválido) ◀ 401 ─│                                  │
```

## Endpoints

| Método | Ruta | Acceso | Respuesta |
|---|---|---|---|
| POST | `/api/auth/register` | público | 201 `{user}` · 400 datos inválidos · 409 usuario existente |
| POST | `/api/auth/login` | público | 200 `{token, tokenType, expiresAt, user}` · 401 credenciales incorrectas |
| GET | `/api/auth/me` | Bearer | 200 `{user}` |
| GET | `/api/budget` | Bearer | resumen del presupuesto |
| POST/PUT/DELETE | `/api/transactions[/:id]` | Bearer | CRUD de movimientos |
| POST | `/api/transactions/import` | Bearer | importación CSV/NDJSON |
| GET | `/api/health`, `/api/rates/:base`, `/api/convert` | público | datos públicos del ticker |

## Implementación (arquitectura por capas)

| Capa | Archivo | Responsabilidad |
|---|---|---|
| Base de datos | `server/src/database/db.js` | tabla `users` (username único sin distinguir mayúsculas, `password_hash`) |
| Repositorio | `server/src/repositories/userRepository.js` | consultas SQL de usuarios |
| Servicio | `server/src/services/authService.js` | validación, hash bcrypt (coste 10), firma y verificación JWT |
| Controlador | `server/src/controllers/authController.js` | traduce el servicio a respuestas HTTP |
| Middleware | `server/src/middlewares/authenticate.js` | exige `Bearer`, verifica el token y deja `req.user` |
| Cliente | `client/src/services/authService.js`, `components/Login.jsx` | login/registro, sesión en `localStorage`, `authFetch` añade la cabecera y un 401 cierra la sesión |

Decisiones de seguridad:

- Contraseñas guardadas solo como hash bcrypt; nunca se devuelven.
- Token HS256 con `sub` (id), `username`, `iss = tcs-budget-app` y caducidad de 1 h. La verificación fija el algoritmo (rechaza `alg: none`) y el emisor, y comprueba que el usuario siga existiendo.
- Login con mensaje genérico y comparación contra un hash ficticio si el usuario no existe (no revela qué usuarios existen).
- El secreto se lee de `JWT_SECRET`. Si falta, se genera uno aleatorio al arrancar (solo desarrollo: los tokens dejan de valer al reiniciar). Nunca se guarda en el repositorio.

## Cómo ejecutarlo

```bash
cd tcs_budget_app/server && npm install
JWT_SECRET=$(openssl rand -hex 32) npm run dev     # API en :4000
cd ../client && npm run dev                        # interfaz en :5173
```

En la interfaz: «Crear una cuenta» → iniciar sesión → tablero. «Opciones → Cerrar sesión» elimina el token.

Prueba con curl:

```bash
curl -X POST localhost:4000/api/auth/register -H 'Content-Type: application/json' -d '{"username":"piero","password":"clave-segura-1"}'
TOKEN=$(curl -s -X POST localhost:4000/api/auth/login -H 'Content-Type: application/json' \
  -d '{"username":"piero","password":"clave-segura-1"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')
curl -i localhost:4000/api/budget                                   # 401
curl -H "Authorization: Bearer $TOKEN" localhost:4000/api/budget    # 200
```

## Verificación (2026-11-30)

- `node --test tests/*.test.cjs`: 15/15 (5 nuevas de autenticación contra el servidor real con base temporal: registro, duplicados, login, 401 genérico, rutas protegidas, token alterado, otro secreto, `alg: none` y expirado).
- curl real: salida en `entregables/jwt/curl-evidencia.txt`.
- Navegador real: login fallido → mensaje; login correcto → tablero con `/api/budget` 200; cerrar sesión; un token falsificado en `localStorage` provoca 401 y vuelve al login.
- Build de Vite correcto.

## Datos por usuario y WebSocket autenticado (2026-11-30)

- `transactions.user_id` (migración automática en `db.js`, con índice `user_id, date`). El repositorio filtra todas las consultas por el `sub` del JWT (`req.user.id`). Editar o borrar un movimiento de otra cuenta responde 404, sin revelar que existe.
- Las filas creadas antes de la autenticación (`user_id` NULL) se asignan al **primer usuario registrado**.
- Socket.io: el cliente envía el token en `handshake.auth.token`. Si es válido, el socket entra en la sala `user:<id>` y las alertas `budget_alert`/`budget_imported` se emiten solo a esa sala. Sin token, la conexión solo recibe el ticker público. Un token inválido se rechaza. Al iniciar o cerrar sesión, el cliente se reconecta.
- Corrección: el resumen usado para las alertas se calcula en PEN, porque sin tasas de cambio la creación devolvía 400 aunque el movimiento ya se había guardado.
- Verificado: 18/18 pruebas (aislamiento REST y WebSocket, migración de una base antigua), build de Vite y navegador real con dos cuentas sobre una copia de la BD.

## Pendiente

- Refresh tokens o renovación de sesión, y límite de intentos de login.
