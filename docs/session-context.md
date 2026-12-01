# Estado de sesión

- Actividad actual: investigar streams de objetos en Node.js y proponer ejemplos alineados con la app de presupuestos.
- Se añadió `server/examples/object-stream.js` dentro de `tcs_budget_app`: demo independiente con datos ficticios, filtro de gastos y total en PEN mediante Readable → Transform → Writable.
- Investigación y alternativas en `docs/streams-de-objetos.md`, con fuentes oficiales de Node.js.
- Verificación: ejecutar la demo y comprobar tres gastos y total S/ 355.00.
- Se conserva el cambio local previo en `tcs_budget_app/server/src/database/budget.db`; la demo no accede a SQLite.
- Alternativa elegida: exportación masiva de gastos a NDJSON. Implementada en `tcs_budget_app/server/examples/massive-object-stream.js`, sin dependencias; generador bajo demanda, filtro en modo objeto y serializador a archivo. Cantidad/destino configurables; no sobrescribe archivos existentes.
- Ejecución real: 1 000 000 objetos → 800 000 gastos, 140.39 MiB en 3.01 s; heap máximo muestreado 31.18 MiB, RSS máximo 124.89 MiB. Archivo de prueba en `/tmp/tcs-gastos-1000000.ndjson`; salida predeterminada excluida de Git.
- Verificaciones: NDJSON completo leído por líneas, campos y suma comprobados; rechazo de cantidad cero y destino existente. Explicación, comando, métricas y límites documentados.
- Siguiente paso: usar `docs/streams-de-objetos.md` para la entrega o exposición; la integración con la API no forma parte de esta demo.
- Conocimiento guardado en Obsidian: `Cursos/TCS/TCS - Streams de objetos.md`, enlazado desde `Estudios.md`; incluye conceptos, ejecución desde cualquier carpeta, resultados, verificaciones y siguiente paso. Se mantiene separado del curso Construcción de Software, cuyas notas tratan otro proyecto.

## 2026-11-09 — Visor CSV integrado

- Añadido visor HTML/CSS/JS en `client/public/visor-csv/`, accesible desde el encabezado de Presupuestos. Worker con lectura por bloques, UTF-8, CSV y NDJSON, tabla paginada de 50 filas y cancelación; consulta local sin escrituras a SQLite.
- El generador masivo anterior admite destino `.csv` conservando NDJSON por defecto, campos y filtro de gastos. Muestra: 30 movimientos → 24 gastos CSV, PEN 27.60. Regresión NDJSON: 100 → 80 gastos, PEN 120.
- Verificados compilación Vite, pruebas automatizadas de parser/compatibilidad y lint visual de fuentes. Se conserva el cambio previo de budget.db.
- Entrega ZIP en `entregables/`; instrucciones en `docs/visor-csv.md`. Capturas y PDF pendientes: el sandbox bloquea sockets y arranque de Chromium. `python3 entregables/generar-evidencias.py` los genera en la sesión local con Chromium/Pillow.
- Siguiente paso: ejecutar ese comando, revisar capturas y adjuntar el PDF resultante junto con el ZIP. El grafo existente precede esta integración; consultar estas fuentes directamente.

### Entrega completada con permisos ampliados

- Chromium Headless Shell ejecutado mediante CDP y servidor HTTP local. Selección real de `ejemplo.csv` en input: carga completada por Worker, 24 filas y 8 columnas. Capturas revisadas de escritorio/móvil y captura tablet; sin desbordamiento horizontal de página en 1440/768/390 px.
- PDF generado con tres páginas de capturas reales y ZIP actualizado. La restricción anterior está resuelta. Se mantiene fuente system-ui del proyecto (excepción visual documentada).
- Siguiente paso: adjuntar `entregables/TCS-visor-csv.zip` y `entregables/TCS-interfaz-en-funcionamiento.pdf` a la entrega académica.

### Corrección de navegación Vite

- Vite devolvía la SPA principal en `/visor-csv/`. Enlace cambiado a `/visor-csv/index.html`; middleware redirige la ruta corta en desarrollo y preview.
- Build correcto. Navegador real: clic desde Presupuestos abre visor, ejemplo procesa 24 filas mediante Worker; ruta corta redirige correctamente. Servidor y cliente siguen activos en 4000/5173. ZIP actualizado.

### Menú Opciones

- Encabezado agrupado en `OptionsMenu.jsx`: exportar CSV de todos los movimientos del resumen, importar al visor, divisa, idioma y tema. Exportación conserva moneda de visualización y moneda/monto originales. Importar sigue siendo consulta sin escritura en BD.
- Cierre con Escape, clic exterior o foco fuera; controles nativos etiquetados, menú adaptado a móvil. Se conserva la divisa de una transacción en edición.
- Build y navegador real: exportación, idioma, tema, divisa, Escape, enlace importar y ancho móvil correctos. ZIP actualizado; servicios siguen en 4000/5173.

### Entrega sin botón de ejemplo

- Quitado botón «Cargar ejemplo CSV» junto con su controlador y estilo. Carga exclusivamente mediante selector de archivo; mantiene visible el nombre del archivo seleccionado.
- Seis pruebas del parser y compilación correctas. Capturas reales de selección de archivo regeneradas a tres anchos y PDF actualizado. Worker real mantiene lectura, análisis y paginación fuera del hilo principal; DOM se dibuja en hilo principal.

### Importación real al presupuesto

- Sustituida la función de consulta por flujo CSV/NDJSON → vista previa → confirmar «Importar al presupuesto» → SQLite → volver al presupuesto con historial/totales recalculados.
- Worker prepara objetos; API POST /api/transactions/import valida hasta 10 000 filas y repositorio ejecuta transacción atómica. Conserva fechas y monto/moneda originales; ignora IDs del archivo. Aviso explícito de duplicación si se importa otra vez.
- Nuevas variables opcionales TCS_DB_PATH/TCS_PORT permiten aislar pruebas sin alterar valores por defecto.
- 10 pruebas y build correctos. Navegador real contra puerto 4001/base temporal: 3 movimientos, ingreso PEN 1000/gastos 200/saldo 800. Verificados rollback y conservación de existentes con SQLite temporal. BD real sin datos de prueba. PDF y ZIP actualizados; documentos anteriores que indicaban solo consulta quedan superados por este flujo.
- Siguiente paso: usar Opciones → Importar archivo → seleccionar CSV → confirmar → Ver presupuesto actualizado.

## 2026-11-10 — Entregables actualizados

- ZIP reconstruido con fuentes y documentación actuales. PDF de cuatro páginas regenerado con Chromium, incluyendo confirmación y presupuesto.
- 10 pruebas y build correctos. Importación aislada de 24 gastos ficticios por S/ 27.60, con hash de la base local intacto.
- Siguiente paso: adjuntar el ZIP y el PDF en el aula.
- ZIP reducido a la app ejecutable, el CSV de muestra y un LEEME de ejecución. PDF de cuatro páginas separado. Integridad del ZIP y entradas de arranque comprobadas.

## 2026-11-16 — Actividad: llamadas asíncronas (países)

- restcountries v3.1 está retirada (redirige a error "migrate to v5"). Se usa la alternativa apicountries.com llamando directo a `https://countries.dev` (la redirección de www.apicountries.com no envía CORS).
- Página estática `tcs_budget_app/client/public/paises/` (index.html, styles.css, app.js), enlazada en Opciones → «Países por región»; Vite redirige `/paises` a `/paises/index.html`.
- Flujo: región estática → `GET /region/{r}` llena países → `GET /alpha/{código}` muestra bandera, nombre nativo y tabla de idiomas. async/await, estados de carga/error y AbortController para cancelar peticiones obsoletas.
- Verificado: build y Chromium headless a 1440 y 390 px (África→Gambia, cambio rápido América→Asia = 50 países, América→Perú = Spanish/Español, sin desbordamiento). Corregida bandera anterior visible durante la carga.
- Siguiente paso: preparar evidencia/entrega si la actividad la pide.

## 2026-11-23 — Ejecución paralela de pruebas

- Actividad simplificada a pedido: pytest 9.2.0 + pytest-xdist 3.8.0 en `ejecucion-paralela/` (venv propio excluido). Ejemplo: `presupuesto.py` + `tests/conftest.py`, `test_totales.py`, `test_categorias.py` (10 pruebas con consulta simulada de 1 s).
- Resultados reales: secuencial 10.04 s; `-n 4` 3.71 s. Salidas `.txt` y capturas reales de Alacritty (niri screenshot-window) `.png` en `evidencias/`; PDF (con scripts y capturas) de 4 páginas `evidencias/TCS-ejecucion-paralela.pdf` generado con `generar-pdf.py` y revisado.
- Siguiente paso: adjuntar el PDF a la entrega.

## 2026-11-30 — Actividad: Producer/Consumer con RabbitMQ

- Carpeta `rabbitmq-producer-consumer/`: `compose.yaml` (rabbitmq:4.1-management, puertos 5672/15672 en localhost), `send.py`, `receive.py` (tutorial oficial 1 con pika 1.3.2), `requirements.txt`, `README.md` con explicación, comandos y resultados.
- Verificado: producer→cola `hello` con 2 mensajes→consumer los recibe y la cola queda en 0; también consumer primero y entrega inmediata.
- Nota: `docker pull` falla con el credsStore `secretservice`; se usó `DOCKER_CONFIG=$(mktemp -d)`.
- Siguiente paso: capturas (terminales + panel http://localhost:15672) si la entrega las pide; `docker compose down` al terminar.
- Entrega: `rabbitmq-producer-consumer/evidencias/TCS-rabbitmq-producer-consumer.pdf` (4 págs.: para qué sirve, arquitectura, código, 6 capturas reales y conclusión). Capturas de Alacritty con `niri msg action screenshot-window` (recortadas con PIL), y del panel con Playwright (cola hello, Ready 2). Se regenera con `python3 generar-pdf.py`. Maquetación revisada: subtítulos junto a su figura.
- Simplificado a pedido (2026-11-30): el PDF ahora es solo título + 6 capturas con pie breve (2 págs.); el README conserva la explicación y el código.

## 2026-11-30 — Proyecto final: autenticación JWT (avance)

- Backend: tabla `users` (bcrypt), capas userRepository → authService (jsonwebtoken 9, HS256, 1 h, iss `tcs-budget-app`) → authController; middleware `middlewares/authenticate.js` (Bearer). Rutas: `POST /api/auth/register|login`, `GET /api/auth/me`; protegidas `/api/budget` y `/api/transactions*` (incl. import). Públicas: health, rates, convert. Secreto en `JWT_SECRET` (aleatorio por arranque si falta).
- Cliente: `services/authService.js` (sesión en localStorage `tcs-session`, `authFetch`, 401 → logout), `components/Login.jsx`, puerta en `App.jsx`, usuario y «Cerrar sesión» en Opciones; visor CSV envía el token.
- Verificado: 15/15 pruebas (`tests/auth.test.cjs` levanta el servidor real con BD temporal), build Vite, curl real y navegador (login fallido/correcto, logout, token falso → login). BD real intacta (pruebas sobre copia).
- Entrega: `docs/autenticacion-jwt.md` y `entregables/jwt/TCS-autenticacion-jwt.pdf` (3 págs.; regenerar con `python3 entregables/jwt/generar-pdf.py`).
- Siguiente paso: movimientos por usuario (`user_id`), Socket.io con token en handshake, refresh/rate limit.

## 2026-11-30 — Proyecto final: datos por usuario

- Requisitos del proyecto final cubiertos: n-capas, REST, Web Workers (visor/importador CSV), llamadas asíncronas y JWT; del parcial, WebSocket, i18n y validadores.
- `transactions.user_id` + filtro por usuario en repositorio/servicio/controlador; los movimientos previos pasan al primer usuario registrado. Socket.io autenticado por handshake, con sala `user:<id>` para las alertas; ticker público. Alertas calculadas en PEN (antes devolvían 400 sin tasas).
- Verificado: 18/18 pruebas, build y navegador con dos cuentas sobre una copia de la BD. La BD real aún no tiene usuarios: el primero que se registre hereda los movimientos actuales.
- Fallos de UI ya existentes, que se dejan para el rediseño: la tarjeta muestra «USD S/ 50.00» y la alerta dice «S/» aunque el monto esté en USD.
- Siguiente paso (decidido por Piero): rediseñar la interfaz por completo y añadir componentes útiles antes de la entrega.
