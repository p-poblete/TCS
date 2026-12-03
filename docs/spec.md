# Especificación — Rediseño de tcs_budget_app: finanzas personales multidivisa

> Fase 1 (Elefante) del Método de trabajo con IA. Debe permitir construir **sin preguntar**: lo que no esté aquí no existe para el pez dorado. Origen: `docs/propuesta-rediseno.md` (ronda 5 aplicada). Si ambos documentos discrepan, manda este.

Versión: 0.2 · Fecha: 2026-11-30 · Estado: aprobada

## 1. Encuadre

- **Objetivo:** convertir la app de presupuesto del curso TCS en una herramienta para llevar el dinero personal «como un profesional»: saber cuánto se tiene, dónde está, en qué divisa, cuánto se gasta frente a lo planificado y qué pagos vienen, y poder cuadrar los saldos con los del banco. La página principal pasa a ser un dashboard (Resumen).
- **Usuario:** una persona en Perú que cobra y gasta en PEN y USD (a veces EUR), usa la app en escritorio y móvil, y registra sus movimientos a mano o por importación CSV.
- **Métrica de éxito:**
  - Los saldos de cada cuenta cuadran con el extracto del banco tras conciliar (R5) y siguen cuadrando al llegar tasas nuevas.
  - Todas las cifras del Resumen coinciden entre widgets (misma definición, S1) y con Informes.
  - Todo lo exigido por el curso sigue funcionando y las 18 pruebas actuales siguen en verde.
- **Fecha límite y horas disponibles:** no hay fecha límite, porque la entrega académica ya la cubre la versión actual (commit 81eb095). Tampoco hay horas fijas. El primer hito son los cortes 0–3c.

## 2. Problema

La app actual es una sola pantalla con un resumen histórico en PEN, la regla 50/30/20 fija sobre el ingreso y una tabla de movimientos. No hay cuentas, saldos, transferencias, conciliación ni períodos, así que no se puede saber dónde está el dinero ni cuadrar con el banco; las cifras en otras divisas usan la tasa actual en vez de la de cada fecha. Además hay fallos visibles:

- `formatCurrency` elige PEN o USD según el idioma, no según la divisa, y la vista antepone el código: se ve «USD S/ 50.00».
- La alerta de nuevo movimiento tiene «S/» fijo y el texto está en español aunque el idioma sea inglés.
- Las barras 50/30/20 muestran números sin formatear.
- El formulario no permite elegir la fecha.
- Borrar no pide confirmación.

## 3. Alcance

### Estado de partida (commit 81eb095)

- **Stack:** React + Vite + Tailwind (cliente); Node + Express 5 + SQLite con better-sqlite3 (servidor), n-capas controller → service → repository. JWT con datos separados por usuario.
- **Tabla `transactions`:** `id, description, amount (normalizado a PEN con la tasa del momento del registro), original_amount, currency, type (income|expense), category (needs|wants|savings), date (ISO 8601 con hora), user_id`.
- **Endpoints actuales:**
  - `POST /api/auth/register|login`, `GET /api/auth/me`
  - `GET /api/budget?currency=X`: resumen histórico completo con totales, 50/30/20 sobre el ingreso, porcentajes, alertas y lista de movimientos.
  - `POST /api/transactions`, `PUT|DELETE /api/transactions/:id`
  - `POST /api/transactions/import`: hasta 10 000 filas, atómico; exige fechas ISO.
  - `GET /api/rates/:base`, `GET /api/convert`
- **WebSocket (socket.io):** ticker público de 8 divisas con refresco periódico desde la API de fawazahmed0 (admite fechas históricas por URL; una petición por fecha devuelve todas las divisas) y alertas por usuario en la sala `user:<id>`.
- **Cliente:** `App.jsx` con ticker, 3 tarjetas, barras 50/30/20, formulario en línea, buscador, filtro por tipo y tabla. Menú Opciones (exportar CSV, importar, divisa de visualización, idioma es/en, tema). Páginas estáticas: visor/importador CSV con Web Worker (`/visor-csv/`) y países con llamadas asíncronas (`/paises/`).
- **Pruebas:** 18 con `node --test tests/*.cjs` (`auth`, `csv-worker`, `import-budget`).

### Incluye

- **Correcciones:** formato monetario según la divisa del importe; alertas con la divisa correcta e i18n; confirmación y deshacer al borrar; selector de fecha.
- **Modelo de dinero** R0–R12 (§6.1): caché de tasas, divisa principal por usuario, cuentas, movimientos con cuenta, transferencias, conciliación, fechas locales, presupuesto por categorías agrupadas, metas como dinero apartado, descomposición de la variación del patrimonio, recurrentes, importación CSV con cuenta y categoría, deshacer.
- **Sistema integrado** S1–S9 (§6.2): glosario de métricas, motor de cálculo en el backend, contexto compartido en la URL, mapa de exploración, kit visual SVG, centro de alertas, composición sin duplicados, puesta en marcha y estados vacíos.
- **Navegación:** Resumen · Movimientos · Cuentas · Presupuesto · Calendario · Metas · Informes · Herramientas (visor CSV, países y la vista opcional de divisas).
  - Lateral en escritorio e inferior en móvil; las secciones que no caben pasan a «Más».
  - Alta rápida en un panel lateral.
  - Cada sección aparece solo cuando su corte está implementado.
- **Resumen, de arriba abajo:**

  | Orden | Escritorio a 1440 px | Móvil a 390 px |
  |---|---|---|
  | 1 | Franja de indicadores | Franja de indicadores (deslizable) |
  | 2 | Patrimonio \| Liquidez (selector, con rangos) a 2/3, cascada del mes a 1/3 | Patrimonio |
  | 3 | Presupuesto con barras a 1/2, mini calendario (próximos pagos y proyección) a 1/2 | Cascada |
  | 4 | Mapa de categorías a 1/2, posiciones con exposición a 1/2 | Presupuesto |
  | 5 | Metas | Próximos pagos |
  | 6 | — | Mapa de categorías |
  | 7 | — | Posiciones |
  | 8 | — | Metas |

- **Demás secciones:**
  - **Movimientos:** tabla con filtros desde la URL (S3), alta, edición, borrar con deshacer, transferencias y ajustes.
  - **Cuentas:** posiciones, detalle de cada cuenta (serie, conciliar con R5, sus metas), crear, editar, archivar; umbral de saldo bajo.
  - **Presupuesto:** ingreso planificado, categorías y límites, «sin asignar», alertas.
  - **Calendario:** pasado y futuro (S7), plantillas recurrentes.
  - **Metas:** apartar, liberar, progreso y ritmo.
  - **Informes:** estado de resultados (mes o año, por grupo y categoría, frente al mes anterior y a la media de 3 meses), balance (activos por cuenta y tipo, pasivos y patrimonio a fin de período), evolución de 12 meses; todos exportables a CSV.
- **PWA:** instalable, armazón en caché; sin escritura sin conexión.
- **Opcional (corte 12):** vista de divisas con velas semanales USD/PEN construidas con los cierres diarios de `fx_rates`, y alertas de tipo de cambio («USD ≥ X») en el centro de alertas. El ticker conserva datos y comportamiento.

### Restricciones (obligatorias en todos los cortes)

- Sigue funcionando todo lo exigido por el curso: n-capas, REST, Web Workers, llamadas asíncronas (incluida la página de países), JWT con datos por usuario, WebSocket (ticker y alertas por usuario), i18n es/en, validadores en frontend y backend, tema claro/oscuro.
- No se rompen los contratos actuales de la API ni las 18 pruebas. Los campos nuevos son opcionales y tienen valores por defecto. Los valores existentes de `type` y `category` no cambian. `amount` sigue guardándose en PEN. Únicos cambios de contrato aceptados: los dos de R1 («Compatibilidad de `GET /api/budget`»).
- El ticker de divisas conserva sus datos y su comportamiento (WebSocket, 8 divisas, cinta continua). Su aspecto se rediseña según `docs/direccion-visual.md` §5.1 (cambio decidido el 2026-12-01).
- Pruebas siempre con una copia de la base de datos (`TCS_DB_PATH`), nunca con la real. La API de tasas se simula en las pruebas.
- Sin librerías de gráficos: gráficos en SVG propio.
- Ninguna cifra del glosario se calcula en el cliente.

### Fuera de alcance

- Sincronización bancaria.
- Presupuestos compartidos.
- Escritura sin conexión.
- App nativa.
- Traspaso del sobrante al mes siguiente (rollover).
- Sobres de base cero.
- Ganancia cambiaria realizada y base de costo.
- Velas diarias o intradía.
- Libro de órdenes y números parpadeantes.
- Partida doble.

## 4. Criterios de aceptación

### Comunes a todos los cortes

- [ ] CC.1 Dado cualquier corte terminado, cuando se ejecuta `node --test tests/*.cjs`, entonces las 18 pruebas originales y las nuevas del corte pasan.
- [ ] CC.2 Cada corte añade pruebas de su lógica de servidor con `TCS_DB_PATH` temporal y la API de tasas simulada.
- [ ] CC.3 Cada pantalla nueva se verifica en navegador real a 1440 y 390 px, en tema claro y oscuro y en es/en, sin desbordamiento horizontal.
- [ ] CC.4 Cada widget nuevo usa el kit S5 y las métricas S1; cada gráfico tiene su vista en tabla.
- [ ] CC.5 Siguen funcionando el ticker, las alertas por usuario, Opciones, el visor CSV y la página de países.

### Corte 0 — Correcciones

- [ ] C0.1 Dado un movimiento de USD 50, cuando se muestra, entonces lleva el símbolo de USD según la configuración regional, nunca «USD S/».
- [ ] C0.2 Dado el idioma inglés, cuando llega la alerta de nuevo movimiento, entonces el texto está en inglés y con la divisa correcta.
- [ ] C0.3 Cuando se borra un movimiento, se pide confirmación y se puede deshacer durante 5 s (R12). Si se pulsa «Deshacer», el servidor no recibe ningún `DELETE` y el movimiento conserva su `id`.
- [ ] C0.4 Las barras 50/30/20 muestran importes formateados con `formatMoney`.
- [ ] C0.5 `budget.db` deja de estar versionada y figura en `.gitignore`. Con `TCS_DB_PATH` apuntando a un archivo inexistente, el servidor arranca y crea la base con su esquema. El archivo local se conserva.

### Corte 1 — Armazón, kit visual base y dashboard inicial

- [ ] C1.1 La navegación funciona con teclado y en móvil (inferior con «Más»).
- [ ] C1.2 No aparecen secciones vacías: solo las de cortes implementados.
- [ ] C1.3 Cada gráfico ofrece «ver como tabla».
- [ ] C1.4 La franja de indicadores muestra lo que ya existe (ingresos, gastos, saldo) con `formatMoney`.

### Corte 2 — Fecha, período global y motor de cálculo (R6, S3; M1, M6, M12)

- [ ] C2.1 Dado un gasto creado el día 31 a las 21:00 locales, entonces aparece en ese mes.
- [ ] C2.2 `GET /api/budget` sin `from`/`to` devuelve lo mismo que antes (prueba de contrato).
- [ ] C2.3 Con un rango que no es un mes natural, el bloque de presupuesto se oculta con «El presupuesto es mensual».
- [ ] C2.4 Tras la normalización, un movimiento antiguo registrado a las 21:00 en Perú queda en su día local.
- [ ] C2.5 El período se conserva en la URL al navegar y al volver atrás.
- [ ] C2.6 `GET /api/dashboard` (básico) devuelve M1, M13 y la proyección del gasto a fin de mes (R10), y la franja los muestra. En un mes pasado, la proyección es `null` y se ve «—».
- [ ] C2.7 Una fecha posterior a hoy da 400, tanto en el alta como en la importación.
- [ ] C2.8 Un usuario con un solo mes de datos ve «—» y «Sin historial suficiente» en las diferencias frente a M6, y la API no devuelve ningún `NaN` ni `Infinity`.

### Corte 3a — Tasas y divisa principal (R0, R1)

- [ ] C3a.1 Una escritura usa la tasa del día del movimiento.
- [ ] C3a.2 Con la API simulada caída, una escritura en USD usa la tasa anterior más cercana y la marca `rate_estimated=1`. Sin ninguna tasa, responde 503 «No hay tipo de cambio disponible». En cambio, un gasto en PEN en una cuenta en PEN se guarda sin tasa.
- [ ] C3a.3 Una lectura con la API caída responde con `estimated: true` y no falla.
- [ ] C3a.4 Cambiar la divisa principal a USD recalcula los totales con la tasa de cada fecha; la preferencia persiste tras cerrar sesión.
- [ ] C3a.5 Los totales en PEN de `GET /api/budget` no cambian.
- [ ] C3a.6 Si la API cae el día 10 y vuelve el 12, al iniciar sesión el día 12 se piden las tasas del 10 y se corrigen sus filas estimadas, que quedan con `rate_estimated=0`.

### Corte 3b — Cuentas, migración y motor de series (R2, R3; M2–M5)

- [ ] C3b.1 Migrar una copia de la base crea las cuentas «Principal <DIVISA>», rellena `account_amount` y no cambia los totales del resumen.
- [ ] C3b.2 Un POST sin `account_id` cae en la Principal de su divisa (`is_default=1`), que se crea con `kind=bank` si no existe. Si la Principal se renombra, el POST sigue cayendo en ella. Una cuenta creada por el usuario con el nombre «Principal USD» no recibe ese tratamiento.
- [ ] C3b.3 Un movimiento atrasado en una cuenta Principal retrasa su `opening_date`.
- [ ] C3b.4 En una cuenta creada por el usuario, un movimiento anterior a la apertura da 400.
- [ ] C3b.5 Una prueba fija con tasas conocidas da el patrimonio esperado en PEN y en USD.
- [ ] C3b.6 Patrimonio (área con rangos) y posiciones (mini gráficos y exposición) usan la misma serie M2 y sus cifras coinciden.

### Corte 3c — Conciliación (R5)

- [ ] C3c.1 Ajustar a X al día D, con movimientos posteriores a D, deja el saldo a D = X sin tocar los posteriores.
- [ ] C3c.2 Editar un movimiento con fecha ≤ D muestra un aviso y quita la marca.
- [ ] C3c.3 El ajuste no altera el presupuesto ni M1.
- [ ] C3c.4 Si la tasa real de una fecha llega después de conciliar, el saldo conciliado no cambia.
- [ ] C3c.5 Mover un movimiento de una cuenta conciliada a otra recalcula `account_amount` en la divisa de la cuenta nueva y quita la marca de las cuentas afectadas.
- [ ] C3c.6 Conciliar con diferencia 0 no crea ninguna fila. Conciliar a una D anterior a la conciliación vigente da 400.

### Corte 4 — Transferencias (R4)

- [ ] C4.1 Una transferencia en la misma divisa no altera el patrimonio.
- [ ] C4.2 Los ingresos y gastos del período no cambian al crear transferencias.
- [ ] C4.3 Borrar un lado elimina los dos; `PUT /api/transactions/:id` sobre una fila `transfer` responde 409.
- [ ] C4.4 Pagar la tarjeta reduce la deuda y no cuenta como gasto.
- [ ] C4.5 Una tarjeta bimoneda registrada como dos cuentas concilia sin ajustes espurios.
- [ ] C4.6 Una transferencia PEN→USD guarda importes distintos en cada lado y el `amount` de ambas filas es el valor en PEN del origen.
- [ ] C4.7 Una transferencia con origen = destino, con un importe ≤ 0 o hacia una cuenta archivada da 400.

### Corte 5 — Categorías agrupadas, límites y centro de alertas (R7, S6)

- [ ] C5.1 La migración y los POST sin `category_id` caen en «Sin categoría» del grupo; los totales por grupo no cambian.
- [ ] C5.2 Un `category` que no coincide con el grupo de `category_id` da 400.
- [ ] C5.3 Superar el límite de una categoría crea una sola alerta en el mes, que aparece como aviso emergente y en la campana y enlaza a la categoría.
- [ ] C5.4 Con límite solo en Comida, pagar el alquiler (sin límite) no dispara la alerta del grupo needs.
- [ ] C5.5 Ahorrar por encima del objetivo no genera alerta; ir por debajo en el mes en curso o al cierre sí.
- [ ] C5.6 El ingreso planificado se edita en Presupuesto.
- [ ] C5.7 «Sin asignar» = ingreso planificado − Σ límites; si es negativo se muestra «sobreasignado».
- [ ] C5.8 El consumo de savings incluye las transferencias netas a cuentas de ahorro (fila «Transferencias a ahorro»).
- [ ] C5.9 Al cambiar la divisa principal se ofrece reexpresar los límites.
- [ ] C5.10 Las alertas antiguas siguen llegando por la sala del usuario y en el idioma activo.
- [ ] C5.11 Aparecen las alertas de cuenta sin conciliar (>30 días) y de tasa estimada sin corregir.
- [ ] C5.12 Las barras de presupuesto muestran límite, media de 3 meses y referencia 50/30/20.

### Corte 6 — Análisis del flujo (M1)

- [ ] C6.1 Mapa de categorías y estado de resultados dan el mismo total de gastos del período, y M13 × días transcurridos (definición de M13) = ese total.
- [ ] C6.2 Se excluyen transferencias y ajustes.
- [ ] C6.3 Un clic en una celda abre Movimientos filtrado por categoría y período.
- [ ] C6.4 Hay prueba de la agregación mensual y por categoría.
- [ ] C6.5 Informes muestra evolución de 12 meses y estado de resultados, exportables a CSV.

### Corte 7 — CSV con cuenta y categoría (R11)

- [ ] C7.1 Importar un CSV de una tarjeta en USD con una cuenta destino deja el saldo correcto en esa cuenta.
- [ ] C7.2 Una cuenta inexistente rechaza el lote indicando la fila.
- [ ] C7.3 Reimportar el mismo extracto marca todas sus filas como posibles duplicados, excluidas por defecto.
- [ ] C7.4 Tras importar, todos los widgets reflejan los datos sin recargar a mano.
- [ ] C7.5 Una `category_name` existente en otro grupo rechaza el lote indicando la fila.

### Corte 8 — Variación, balance, velas y salud (R9; M7–M9)

- [ ] C8.1 Con tasas constantes en `fx_rates` (incluida la de hoy) y sin ajustes, el efecto cambiario es 0.
- [ ] C8.2 Con USD 100 sin movimientos y la tasa pasando de 3.70 a 3.80, el efecto es PEN 10.
- [ ] C8.3 Abrir una cuenta con saldo dentro del período no altera el efecto cambiario: el saldo aparece en Aperturas.
- [ ] C8.4 En el primer mes de uso, el efecto cambiario es 0 con tasas constantes.
- [ ] C8.5 El patrimonio final de la cascada es igual al del balance y al último punto del gráfico.
- [ ] C8.6 El mínimo de una vela es igual al menor saldo diario de M4 en el mes.
- [ ] C8.7 Prueba de M7–M9 con datos fijos; los tres aparecen en la franja con su diferencia frente a la media de 3 meses.

### Corte 9 — Calendario: recurrentes, proyección y saldo bajo (R10; M10, M11)

- [ ] C9.1 Confirmar dos veces la misma plantilla en el mismo mes es imposible.
- [ ] C9.2 Una plantilla del día 31 vence el 28 o 29 de febrero.
- [ ] C9.3 «Omitir» no vuelve a mostrarla ese mes.
- [ ] C9.4 Borrar el movimiento confirmado la deja pendiente de nuevo; deshacer restaura ambas cosas.
- [ ] C9.5 Con datos fijos, las compras con tarjeta no reducen M11 hasta el pago recurrente de la tarjeta, y ese pago la reduce una sola vez.
- [ ] C9.6 Un recurrente de gasto cargado a la tarjeta no reduce M11.
- [ ] C9.7 La proyección del gasto a fin de mes (R10) y M11 usan la misma lista de recurrentes pendientes.
- [ ] C9.8 Un recurrente que deja M11 por debajo del umbral en los próximos 14 días crea la alerta de saldo bajo. Dos evaluaciones seguidas en las que el primer día bajo se desplaza dentro del mismo mes no crean una segunda alerta.
- [ ] C9.9 Aparece la alerta de pago en los próximos 3 días.
- [ ] C9.10 El % de fijos deja de mostrar «—».

### Corte 10 — Metas (R8)

- [ ] C10.1 Apartar más que el disponible da 400.
- [ ] C10.2 No se pueden poner metas en una cuenta de crédito ni archivada.
- [ ] C10.3 Una meta sin fecha límite no muestra ritmo; una vencida sin cumplir muestra «Vencida» y genera su alerta.
- [ ] C10.4 Dos metas en una cuenta comparten el saldo.
- [ ] C10.5 Un retiro que deja el saldo por debajo de lo apartado prorratea el progreso y muestra «Faltan X para cubrir tus metas».
- [ ] C10.6 Apartar no cambia ni el patrimonio, ni el presupuesto, ni el colchón.
- [ ] C10.7 El ritmo mensual necesario es correcto (prueba con datos fijos).

### Corte 11 — Puesta en marcha, PWA y pulido (S8)

- [ ] C11.1 Un usuario nuevo completa la lista «Configura tu panel» y cada widget deja su estado vacío.
- [ ] C11.2 Se puede instalar y, sin conexión, el armazón carga y avisa de que no hay conexión.
- [ ] C11.3 `GET /api/dashboard` responde en menos de 300 ms con 10 000 movimientos (prueba de rendimiento con datos sintéticos).

### Corte 12 — Opcional

- [ ] C12.1 La vista de divisas muestra velas semanales USD/PEN a partir de `fx_rates`.
- [ ] C12.2 Una alerta «USD ≥ X» aparece en el centro de alertas al cruzarse el umbral.

## 5. Cortes verticales

| Corte | Qué se puede usar o enseñar al terminarlo | Criterios que cubre |
|---|---|---|
| 0 | App actual sin fallos de formato, alertas traducidas, borrar con deshacer, base fuera de Git | C0.1–C0.5 |
| 1 | Nueva navegación con Resumen inicial, kit visual y franja con lo existente | C1.1–C1.4 |
| 2 | Fecha elegible, período global en la URL, `analyticsService` y `GET /api/dashboard` básico | C2.1–C2.8 |
| 3a | Divisa principal persistida; cifras con la tasa de cada fecha; caché de tasas | C3a.1–C3a.6 |
| 3b | Cuentas, migración, patrimonio en área y posiciones | C3b.1–C3b.6 |
| 3c | Conciliar una cuenta contra el banco | C3c.1–C3c.6 |
| 4 | Transferencias, cambio de divisa y pago de tarjeta | C4.1–C4.7 |
| 5 | Presupuesto por categorías con límites; centro de alertas con campana | C5.1–C5.12 |
| 6 | Mapa de categorías, estado de resultados y evolución de 12 meses | C6.1–C6.5 |
| 7 | Importar CSV a una cuenta y categoría, con duplicados | C7.1–C7.5 |
| 8 | Cascada de variación, balance, velas de liquidez e indicadores de salud | C8.1–C8.7 |
| 9 | Calendario con recurrentes, proyección y saldo bajo | C9.1–C9.10 |
| 10 | Metas con dinero apartado | C10.1–C10.7 |
| 11 | Puesta en marcha guiada, PWA, rendimiento | C11.1–C11.3 |
| 12 (opcional) | Velas semanales USD/PEN y alertas de tipo de cambio | C12.1–C12.2 |

Todos los cortes cubren además CC.1–CC.5. Orden obligatorio: cada corte depende de los anteriores (en particular 3a → 3b → 3c → 4 → 5).

## 6. Decisiones técnicas

- **Stack:** el existente, no el por defecto del método: React + Vite + Tailwind en el cliente; Node + Express 5 + SQLite (better-sqlite3) con n-capas en el servidor; socket.io; JWT. Gráficos en SVG propio.
- **Objetivo Baseline:** Widely available.
- **Datos y dónde viven:** SQLite local (`tcs_budget_app/server/src/database/budget.db`, o `TCS_DB_PATH`). Tablas nuevas y columnas en §6.3. Migraciones idempotentes al arrancar.
- **Dependencias externas y su coste:** API de divisas de fawazahmed0 (gratuita, sin clave; una petición por fecha devuelve todas las divisas). Se descarga bajo demanda y se cachea para siempre en `fx_rates`; máximo 4 peticiones simultáneas. Sin dependencias nuevas de pago.

**Decisiones de paradigma** (2026-11-30, tras comparar con YNAB, Actual, Monarch, Lunch Money, Firefly III, Wallet, MoneyWiz, GnuCash y Banktivity):

- Divisa principal por usuario, cambiable, con la tasa de la fecha del movimiento (patrón Lunch Money / MoneyWiz).
- Presupuesto por categorías agrupadas con «sin asignar» (patrón Monarch / Firefly III). Sin sobres: no son compatibles con varias divisas.
- Cambio de divisa como descomposición de la variación (revaluación), no ganancia realizada.
- Metas como dinero apartado, varias por cuenta (patrón Firefly III).
- Tarjetas: compra = gasto, pago = transferencia, bimoneda = dos cuentas (patrón Monarch / Wallet).
- Partida simple con transferencias que llevan ambos importes.

### 6.1 Modelo de dinero (reglas que fijan el resto)

#### R0. Tasas

- **Caché:** tabla `fx_rates (date YYYY-MM-DD, base, quote, rate)`. Se descarga bajo demanda, una petición por fecha que falte, y se guarda para siempre.
- **Cuándo hace falta tasa:** solo si la divisa del movimiento ≠ PEN o ≠ la divisa de su cuenta. Un movimiento en PEN sobre una cuenta en PEN no necesita tasa: `fx_rate=1` y `rate_estimated=0`. Nunca da 503.
- **Tasa de una fecha (escritura):** la de ese día. Si no la hay (API caída, o es hoy y aún no se publicó), se usa la más cercana anterior y la fila queda `rate_estimated=1`. Si hace falta tasa y no hay ninguna anterior: 503 con «No hay tipo de cambio disponible».
- **Lectura:** la más cercana anterior o, si no hay, la más cercana posterior; la respuesta lleva `estimated: true`. Una lectura nunca falla por falta de tasas: sin ninguna tasa, se muestran solo las cifras en PEN, con aviso.
- **Volumen:** al cambiar de divisa principal o al importar, las fechas que faltan se rellenan en lote y en segundo plano, con un máximo de 4 peticiones simultáneas. Mientras, las lecturas usan estimaciones.
- **Corrección de estimaciones:** cuando llega la tasa real de una fecha, se recalculan `amount` y `fx_rate` de las filas estimadas de esa fecha y se pone `rate_estimated=0`. `account_amount` se recalcula solo si la cuenta no está conciliada a esa fecha; si lo está, se conserva y la diferencia queda en el efecto cambiario (R9). El saldo conciliado nunca cambia.
- **Reintento de fechas estimadas:** en `fx_rates` solo se guardan tasas reales publicadas. Las estimaciones no se guardan: viven en las filas con `rate_estimated=1`. Las fechas que tienen filas estimadas se vuelven a pedir:
  - en cada evaluación de S6 (al escribir, al iniciar sesión, al cargar el Resumen y al reconectar);
  - en cada refresco del ticker.
  Se respeta el máximo de 4 peticiones simultáneas y cada fecha se pide como mucho una vez por hora.
- **Tasa de hoy:** todas las cifras (saldos, patrimonio, M1–M12, R9) usan `fx_rates`, también hoy. Cada refresco del ticker guarda la tasa del día en `fx_rates`. El ticker es solo informativo.

#### R1. Divisa principal

- Preferencia por usuario `users.base_currency` (por defecto PEN). La elige el selector de Opciones, que ahora se persiste. El ticker muestra las tasas respecto a ella.
- **Flujos** (ingresos, gastos, presupuesto, evolución, indicadores): cada movimiento aporta `amount` (PEN) convertido a la principal con la tasa PEN→principal de su fecha. Si la principal es PEN, la conversión es la identidad.
- **Saldos y patrimonio a fecha D:** se convierten con la tasa de D (hoy también, desde `fx_rates`). La línea de 12 meses usa la tasa de cada fin de mes, así que la variación mensual incluye el efecto cambiario.
- **Al cambiar de divisa principal** todo se recalcula al vuelo. No hay totales guardados en ninguna divisa.
- **Compatibilidad de `GET /api/budget`:**
  - Si llega `currency`, manda sobre `base_currency`.
  - En PEN, campos y totales no cambian.
  - En otras divisas, las cifras cambian desde el corte 3a (de la tasa actual a la de cada fecha). Cambio aceptado y documentado.
  - Desde el corte 3b, excluye las filas `kind≠normal` de los totales y del 50/30/20. Cambio aceptado, cubierto por prueba de contrato. Sin transferencias ni ajustes, la respuesta es idéntica.

#### R2. Cuentas

- Tabla `accounts (id, user_id, name, kind cash|bank|credit|savings, currency, opening_balance, opening_date YYYY-MM-DD, reconciled_at YYYY-MM-DD|null, archived, is_default)`.
- **Cuenta Principal:**
  - Es la que tiene `is_default=1`; hay como mucho una por (`user_id`, `currency`).
  - Se busca por esa marca, nunca por el nombre, así que renombrarla no cambia nada.
  - Las cuentas que crea el usuario tienen `is_default=0`.
  - Si la Principal de una divisa está archivada y llega un movimiento sin cuenta en esa divisa, se desarchiva.
- **Escrituras en cuentas archivadas:** se rechazan con 400, salvo la reactivación de la Principal descrita arriba.
- **Saldo**, siempre en la divisa de la cuenta: saldo a D = `opening_balance` + Σ `account_amount` de sus movimientos con día local entre `opening_date` y D. Antes de `opening_date` el saldo es 0. La parte de fecha del ISO guardado es el día local (R6).
- **Movimientos anteriores a la apertura:**
  - Cuentas Principal (`is_default=1`): `opening_date` se retrasa hasta la fecha del movimiento. Nunca se rechaza.
  - Cuentas creadas por el usuario: 400. En importación se rechaza el lote indicando la fila. El mensaje sugiere adelantar `opening_date`.
- **Edición de la apertura:** una `opening_date` posterior al movimiento más antiguo se rechaza. Editar `opening_balance` u `opening_date` pone `reconciled_at = null`.
- **Tarjeta de crédito** (`kind=credit`): pasivo, saldo normalmente negativo. Una compra resta de ella; pagarla es una transferencia banco → tarjeta, no un gasto. **Bimoneda:** dos cuentas `credit`, una en PEN y otra en USD; cada compra va a la de su divisa.
- **Patrimonio neto:** Σ saldos con signo, convertidos a la principal (R1). Las archivadas siguen contando; solo se archiva una cuenta con saldo 0.

#### R3. Movimientos

- Columnas nuevas en `transactions`: `account_id`; `account_amount` (en la divisa de la cuenta, con signo); `fx_rate` (divisa del movimiento → divisa de la cuenta); `rate_estimated`; `kind normal|transfer|adjustment` (por defecto `normal`); `transfer_id`; `category_id` (R7).
- **Sin `account_id`:** va a la cuenta Principal de su divisa. Si no existe, se crea con nombre «Principal <DIVISA>», `kind=bank` (editable) e `is_default=1`.
- **Fechas futuras:** se rechazan con 400 las fechas posteriores a hoy en `users.timezone`, también en la importación (se rechaza el lote indicando la fila). Los pagos futuros se registran como recurrentes (R10). Así, el «saldo actual» es siempre el saldo a hoy.
- **Divisa distinta de la cuenta:** `account_amount` = importe convertido con la tasa de su fecha (R0). `original_amount` y `currency` siguen siendo lo que escribió el usuario.
- **`amount` (PEN)** = `original_amount` × tasa PEN de la fecha del movimiento (R0). Se recalcula, junto con `account_amount` y `fx_rate`, al editar la fecha, el importe, la divisa o la cuenta.
- **Migración:**
  - Una cuenta «Principal <DIVISA>» por cada divisa de los movimientos de cada usuario, con saldo inicial 0 y `opening_date` = día del movimiento más antiguo de esa divisa.
  - Cada fila a la cuenta de su divisa con `account_amount = ±original_amount` (+ ingreso, − gasto) y `fx_rate = 1`.
  - Las filas migradas conservan su `amount` (no se recalcula).
  - **Normalización de fechas** (en el corte 2): cada `date` existente se reescribe como el día local de America/Lima a las 12:00 locales (R6). Un registro de las 21:00 del día 31 en Perú queda en el 31.
  - Antes de migrar se hace copia de seguridad de la base (§8).

#### R4. Transferencias

- `POST /api/transfers` crea dos filas con el mismo `transfer_id` y `kind=transfer`: origen `type=expense`, destino `type=income`, `category=savings` (no se usa en cálculos).
- **Importes distintos en cada lado** (PEN → USD): `fx_rate` destino = importe destino / importe origen; `amount` (PEN) de ambas filas = valor en PEN del origen en su fecha. En cada lado, `original_amount` y `currency` son los de su cuenta.
- Las filas `transfer` y `adjustment` se excluyen de ingresos, gastos, presupuesto, alertas, evolución, mapa de calor e indicadores; cuentan en saldos y patrimonio. Excepción de flujo: el consumo de savings (R7).
- **Margen del cambio:** no es flujo; aparece en el efecto cambiario (R9).
- **Validación:** se rechazan con 400 una transferencia con origen = destino, importes ≤ 0 y cuentas archivadas.
- **Edición:** `PUT|DELETE /api/transfers/:transfer_id` actúa sobre el par en una transacción SQL. Deshacer sigue la regla común (R12).
- **Protección:** `PUT /api/transactions/:id` sobre una fila `transfer` o `adjustment` → 409. `DELETE /api/transactions/:id` sobre una de esas filas borra el par o el ajuste completos.

#### R5. Conciliación

- **«Ajustar saldo a X al día D»** (D = hoy por defecto): calcula la diferencia contra el saldo a D (R2); crea una fila `kind=adjustment` con fecha D, `type` income si la diferencia es positiva y expense si es negativa, `category=savings` (ignorada), `account_amount` = diferencia y `amount` convertido a PEN; fija `reconciled_at = D`.
- **Pérdida de la conciliación:** cuando se crea, edita o borra un movimiento, se comprueba cada cuenta afectada (la anterior y la nueva, si cambió). Si la fecha anterior o la nueva es ≤ `reconciled_at` de esa cuenta:
  - se muestra un aviso;
  - se pone `reconciled_at = null` en esa cuenta;
  - la cuenta deja de mostrar «Conciliada el …».
- **Casos borde:**
  - Con diferencia 0 no se crea ninguna fila de ajuste; solo se fija `reconciled_at = D`.
  - Una D anterior al `reconciled_at` vigente se rechaza con 400.
  - Una D anterior a `opening_date` o posterior a hoy se rechaza con 400.

#### R6. Fechas y zona horaria

- El usuario elige un día local; se guarda en ISO a las 12:00 locales (en Perú, 17:00 UTC). La parte de fecha del ISO coincide con el día local en UTC−11…UTC+11.
- Los períodos se calculan en la zona del navegador. El cliente envía `from` y `to` como días locales inclusivos (YYYY-MM-DD), comparados con la parte de fecha. Sin ellos, `GET /api/budget` sigue siendo histórico.

#### R7. Presupuesto por categorías agrupadas

- **Categorías:** tabla `categories (id, user_id, name, group needs|wants|savings, monthly_limit|null, currency, archived)`. Nombres únicos por usuario, sea cual sea el grupo.
- **Semilla:** Alquiler, Comida, Transporte, Servicios, Salud (needs); Ocio, Restaurantes, Suscripciones (wants); Ahorro, Inversión (savings). Sin límite.
- **Movimientos:** `transactions.category` sigue siendo el grupo. `category_id` opcional; sin él, el movimiento va a «Sin categoría» del grupo (se crea si no existe). Grupo y categoría no coinciden → 400.
- **Endpoints:** `GET /api/budget/categories?month=YYYY-MM` y `PUT /api/categories/:id`. `GET /api/budget` mantiene su 50/30/20 sobre el ingreso.
- **Ingreso planificado:** `users.planned_income` + `users.planned_income_currency`; se edita en Presupuesto y se reexpresa con los límites al cambiar de divisa principal.
- **Referencia del grupo:** 50/30/20 del ingreso planificado; sin él, del ingreso del mes.
- **Límite del grupo:** Σ límites de sus categorías. La alerta del grupo compara solo el consumo de las categorías con límite. El grupo muestra además su consumo total frente a la referencia, sin alerta. Si ninguna categoría tiene límite, la alerta usa la referencia y el consumo total.
- **Sin asignar:** ingreso planificado − Σ límites; negativo → «sobreasignado». Sin ingreso planificado no se muestra y aparece una invitación a fijarlo.
- **Divisa de los límites:** cada límite guarda su `currency`. La comparación consumo/límite se hace siempre en la divisa del límite, con el consumo convertido desde `amount` a la tasa de cada fecha; barra y alerta usan el mismo cálculo del servicio. Para mostrarlos, ambos se convierten a la principal con la tasa de hoy. Al cambiar de principal se ofrece reexpresarlos.
- **Consumo:** de una categoría, sus gastos `normal` del mes. Del grupo savings, sus gastos `normal` + transferencias netas del mes desde cuentas no `savings` hacia cuentas `savings` (las internas entre ahorro no cuentan), mostradas como fila «Transferencias a ahorro».
- **Savings:** el límite es un objetivo mínimo. Sin alerta por superarlo; aviso al cierre y en el mes en curso si va por debajo.
- **Ámbito:** solo meses naturales. Con un rango arbitrario, el bloque se oculta con «El presupuesto es mensual».
- **Alertas en tiempo real:** al superar el límite de una categoría o de un grupo needs/wants, evaluadas contra el mes natural de la fecha del movimiento; una vez por cruce y mes (tabla `alerts`, S6).

#### R8. Metas como dinero apartado

- Tabla `goals (id, user_id, name, target, deadline|null, account_id, allocated, archived)`. Divisa = la de su cuenta. No se permiten en cuentas `credit` ni archivadas. Varias metas por cuenta.
- **Apartar y liberar** cambian `allocated`, no crean movimientos y no afectan a patrimonio ni presupuesto. Al escribir: Σ `allocated` de la cuenta ≤ saldo actual; si no, 400.
- **Disponible de la cuenta** = saldo − Σ apartado; se muestra en Posiciones.
- **Retiros:** si el saldo cae bajo Σ apartado, efectivo de cada meta = `allocated × saldo / Σ allocated`, y la cuenta avisa «Faltan X para cubrir tus metas». Saldo ≤ 0 → efectivo 0.
- **Progreso** = efectivo / `target`, con efectivo limitado a [0, `allocated`].
- **Ritmo mensual necesario** = max(0, `target` − efectivo) / meses que faltan hasta la fecha límite (mínimo 1). Sin fecha límite no se muestra; vencida sin cumplir → «Vencida».

#### R9. Descomposición de la variación del patrimonio

Para [inicio, fin], en la divisa principal:

- **Variación** = PN(fin) − PN(día anterior al inicio).
- **Flujo neto** = ingresos − gastos `normal` del período, cada uno a la tasa de su fecha.
- **Ajustes** = Σ filas `adjustment` del período a la tasa de su fecha.
- **Aperturas** = Σ `opening_balance` de las cuentas con `opening_date` en el período, a la tasa de su `opening_date`.
- **Efecto cambiario** = Variación − Flujo neto − Ajustes − Aperturas (residuo: cuadra por construcción). Incluye el margen de los cambios y las diferencias de tasas estimadas en cuentas conciliadas.
- **Cascada:** patrimonio inicial → + ingresos → − needs → − wants → − savings → ± ajustes → + aperturas → ± efecto cambiario → patrimonio final. La exposición por divisa no está en la cascada (va en Posiciones, sobre M3).

#### R10. Recurrentes

- Plantilla: descripción, `type income|expense|transfer`, monto, divisa, cuenta, `to_account_id` (solo transferencias), `category_id`, día del mes. Un día mayor que la duración del mes se ajusta al último día.
- Confirmar una plantilla transfer genera una transferencia R4.
- `recurring_runs (template_id, period YYYY-MM, status confirmed|skipped, transaction_id)`, única por (plantilla, mes). «Omitir» también guarda su fila.
- **Borrado:** borrar el movimiento ligado borra su fila en `recurring_runs` y la plantilla vuelve a pendiente. Deshacer sigue la regla común (R12).
- **Proyección del gasto a fin de mes:** gasto realizado + M12 × días restantes + recurrentes de gasto pendientes.
  - Solo se calcula cuando el período global es el mes en curso. En cualquier otro período vale `null` y se muestra «—».
  - Antes del corte 9, todos los gastos cuentan como no recurrentes.

#### R11. Importación CSV

- Columnas nuevas opcionales: `account` (nombre exacto) y `category_name` (si no existe, se crea en el grupo de la fila; si existe en otro grupo, se rechaza el lote indicando la fila).
- Selector de «cuenta destino» para las filas sin cuenta.
- Cuenta inexistente → se rechaza el lote indicando fila y motivo.
- **Duplicados:** la vista previa marca las filas idénticas en día, importe, descripción y cuenta a un movimiento existente; se excluyen por defecto y el usuario puede incluirlas.
- Sigue el límite de 10 000 filas y la atomicidad actuales.

#### R12. Deshacer

Deshacer es un **borrado aplazado en el cliente**:
- Al borrar, la fila se oculta en la interfaz y aparece «Deshacer» durante 5 s.
- Si el usuario pulsa «Deshacer», el servidor no recibe nada.
- Si no lo pulsa, el `DELETE` se envía al terminar los 5 s, o antes si la página se cierra (`fetch` con `keepalive` en `pagehide`).

Así el servidor nunca restaura nada: se conservan `id`, `reconciled_at`, `recurring_runs`, los pares de transferencia y los enlaces de las alertas. Las consecuencias del borrado (pérdida de la conciliación, plantilla de nuevo pendiente) ocurren cuando llega el `DELETE`.

### 6.2 Sistema integrado

Una sola definición de cada cifra, un único motor de cálculo, un contexto común (período y divisa), navegación del dato a su detalle, un kit visual común y un centro de alertas único.

#### S1. Glosario de métricas (todas en la divisa principal)

| Id | Métrica | Definición | La usan |
|---|---|---|---|
| M1 | Flujo | Ingresos y gastos `kind=normal` del período, cada uno a la tasa de su fecha | Franja, cascada, estado de resultados, evolución, mapa de categorías, calendario (pasado), tasa de ahorro |
| M2 | Serie de saldos | Saldo diario de cada cuenta según R2, en la divisa de la cuenta | Patrimonio, velas, mini gráficos, balance, R9, proyección, colchón |
| M3 | Patrimonio | Σ M2 convertida a la tasa de cada día | Gráfico de patrimonio, cascada, balance, exposición por divisa |
| M4 | Liquidez operativa | Σ M2 de las cuentas `cash` y `bank` | Velas, proyección de saldo, aviso de saldo bajo |
| M5 | Reserva | Σ M2 de las cuentas `savings` (lo apartado sigue siendo reserva) | Colchón |
| M6 | Media de 3 meses | Media de M1 en los 3 últimos meses completos anteriores al período (o los que haya), por dimensión: gasto total, ingreso, grupo, categoría | Colchón, M9, barras de presupuesto, color del mapa, estado de resultados, diferencias de la franja |
| M7 | Tasa de ahorro | (ingresos − gastos needs y wants) / ingresos del período | Franja, informes |
| M8 | Meses de colchón | (M4 + M5) / M6 del gasto total | Franja |
| M9 | Deuda sobre ingreso | Σ deuda de cuentas `credit` / ingreso planificado (o M6 del ingreso) | Franja, balance |
| M10 | Gasto fijo | Gastos de plantillas recurrentes, confirmados + pendientes del mes; % sobre ingresos | Franja, calendario |
| M11 | Proyección de saldo | M4 de hoy, día a día hasta 60 días: + recurrentes de ingreso pendientes con cuenta operativa, − recurrentes de gasto pendientes con cuenta operativa, ± transferencias recurrentes según salgan o entren en una cuenta operativa, − M12b cada día. Siempre parte de hoy | Calendario (futuro), aviso de saldo bajo |
| M12 | Ritmo no recurrente | Media diaria de los gastos M1 no generados por recurrentes en los últimos 90 días (o los que haya) | Proyección del gasto a fin de mes |
| M12b | Ritmo no recurrente operativo | Como M12, solo con gastos de cuentas `cash` y `bank` | M11 |
| M13 | Gasto medio diario | Gasto M1 del período / días transcurridos. Si el período ya terminó, son todos sus días; si está en curso, los días desde su inicio hasta hoy, ambos incluidos | Franja, C6.1 |

**Reglas comunes:**
- `transfer` y `adjustment` nunca entran en M1 y siempre entran en M2. Única excepción (de flujo): el consumo de savings (R7).
- **Sin denominador o sin historial:** si el denominador de una métrica es 0 o no existe (por ejemplo, M6 sin ningún mes completo o M7 sin ingresos), la API devuelve `{ "value": null, "reason": "no_history" | "zero_income" | "no_data" }` y nunca `NaN` ni `Infinity`. La interfaz muestra «—» con el texto traducido del motivo y omite la diferencia frente a M6.

#### S2. Motor de cálculo en el backend

- Capas `analyticsController` → `analyticsService` → repositorios. Toda métrica se calcula en `analyticsService`.
- M2 se reconstruye una vez por petición y se reutiliza para M3, M4, M5, M8, M11 y R9.
- Endpoints (todos autenticados con JWT y filtrados por usuario):
  - `GET /api/analytics/balances?from&to&account` → M2 y M3.
  - `GET /api/analytics/flow?from&to&by=day|month|category` → M1.
  - `GET /api/analytics/variation?from&to` → R9.
  - `GET /api/analytics/health?from&to` → M7–M10.
  - `GET /api/analytics/forecast?days=60` → M11.
  - `GET /api/dashboard?from&to` → agrega lo anterior en una sola respuesta para el Resumen.
- `GET /api/budget` y demás contratos actuales no cambian (salvo R1).

#### S9. Contratos de la API nueva

Todas las rutas requieren JWT y filtran por `user_id`. Errores comunes:
- `400 { error, field?, row? }` para la validación;
- `404` para lo inexistente o ajeno;
- `409` para el conflicto de R4;
- `503` para R0.

Las respuestas de éxito devuelven el recurso creado o actualizado.

| Método y ruta | Cuerpo (campos opcionales con ?) | Notas | Corte |
|---|---|---|---|
| `GET /api/me/preferences` · `PUT /api/me/preferences` | `base_currency?, timezone?, planned_income?, planned_income_currency?, low_balance_threshold?` | Validan divisas soportadas y zona IANA | 2–3a (campos de 5 y 9 cuando nacen) |
| `GET /api/accounts` · `POST /api/accounts` | `name, kind, currency, opening_balance, opening_date` | Nombre único por usuario; `is_default=0` | 3b |
| `PUT /api/accounts/:id` | `name?, kind?, opening_balance?, opening_date?` | `currency` no se edita; reglas de apertura (R2) | 3b |
| `POST /api/accounts/:id/archive` · `/unarchive` | — | Archivar exige saldo 0 y no tener metas activas | 3b |
| `POST /api/accounts/:id/reconcile` | `balance, date?` | R5; devuelve la cuenta y el ajuste (o `null`) | 3c |
| `POST /api/transfers` · `PUT|DELETE /api/transfers/:transfer_id` | `from_account_id, to_account_id, from_amount, to_amount?, date, description?` | `to_amount` = `from_amount` si es la misma divisa; R4 | 4 |
| `GET /api/categories` · `POST /api/categories` | `name, group, monthly_limit?, currency?` | Nombre único por usuario | 5 |
| `PUT /api/categories/:id` | `name?, monthly_limit?, currency?, archived?` | El grupo no se edita. Archivar no borra movimientos | 5 |
| `POST /api/categories/reexpress` | `to_currency` | Reexpresa los límites y el ingreso planificado con la tasa de hoy | 5 |
| `GET /api/alerts?unread=1` · `POST /api/alerts/:id/read` · `POST /api/alerts/read-all` | — | Campana S6 | 5 |
| `GET /api/recurring` · `POST /api/recurring` · `PUT|DELETE /api/recurring/:id` | `description, type, amount, currency, account_id, to_account_id?, category_id?, day_of_month` | R10 | 9 |
| `POST /api/recurring/:id/confirm` · `/skip` | `period (YYYY-MM)`, `amount?` | Única por (plantilla, mes): un segundo intento da 409 | 9 |
| `GET /api/goals` · `POST /api/goals` · `PUT|DELETE /api/goals/:id` | `name, target, deadline?, account_id` | R8 | 10 |
| `POST /api/goals/:id/allocate` · `/release` | `amount` (> 0) | Allocate valida Σ ≤ saldo. Release no deja `allocated` < 0 | 10 |

#### S3. Contexto compartido en el cliente

- **Período global:** mes por defecto o rango; vive en la URL (`?p=2026-11` o `?from&to`), se conserva con «atrás» y enlaces, y lo respetan todas las secciones. Calendario futuro, M11 y próximos pagos parten siempre de hoy.
- **Divisa principal:** la del usuario (R1); al cambiarla se recargan todos los datos.
- **Filtros** `account`, `category` y `group` también viajan en la URL.

#### S4. Mapa de exploración

| Origen | Clic en | Lleva a |
|---|---|---|
| Patrimonio (línea) o Liquidez (velas) | Un punto o una vela | Ese mes, en el período global |
| Cascada | Barra de grupo, efecto cambiario o ajustes | Movimientos filtrados por grupo, Cuentas (exposición) o lista de ajustes |
| Mapa de categorías | Una celda | Movimientos de esa categoría y período |
| Presupuesto | Barra de categoría | Movimientos de esa categoría; desde ahí se edita el límite |
| Franja de indicadores | Colchón, deuda o % de fijos | Cuentas, Balance o Calendario |
| Calendario | Día pasado / pago futuro | Movimientos de ese día / Confirmar u Omitir la plantilla |
| Posiciones | Una cuenta | Detalle de la cuenta (serie, conciliar, metas) |
| Centro de alertas | Una alerta | El dato que la provocó |

#### S5. Kit visual común (SVG propio)

- Componentes: `AreaChart` (rangos 1M · 3M · 6M · 1A · Todo y línea de lectura), `CandleChart`, `Waterfall`, `Treemap`, `BulletBar`, `Sparkline`, `CalendarHeat`.
- Comparten escalas, tooltip, foco con teclado, «ver como tabla» y el formateador único `formatMoney(amount, currency, lang)` (basado en `Intl.NumberFormat`).
- Colores con significado, iguales en todos los gráficos y válidos en claro y oscuro: ingreso, gasto, flujo neto, efecto cambiario, ajuste, apertura, proyección (punteado) y estimado (rayado y marca «≈»).
- **Velas:** mensuales sobre M4 (apertura, cierre, máximo y mínimo de la liquidez del mes). El gráfico principal tiene selector Patrimonio (línea) | Liquidez (velas); al cambiar cambian título, eje y métrica. La liquidez nunca se presenta como patrimonio.

#### S6. Centro de alertas único

- Tabla `alerts (id, user_id, type, scope, period, params, created_at, read_at)`, única por (user_id, type, scope, period).
- **`period` por tipo:** límite y ahorro bajo → `YYYY-MM`; saldo bajo → `YYYY-MM` del primer día con saldo bajo previsto, con `scope=liquidez` (el día exacto va en `params`, así que desplazarlo dentro del mes no crea otra alerta); pago próximo → plantilla + `YYYY-MM`; meta vencida → su `deadline`; sin conciliar → día en que se cumplen 30 días desde `reconciled_at` (o `opening_date`); tasa estimada → fecha de la tasa.
- **Ahorro bajo y día 1 (E.5):** en el mes en curso el aviso `savings_low` solo se evalúa desde el día 8 (antes el consumo del mes es aún parcial); el mes anterior, ya completo, se evalúa siempre.
- **Tipos:** límite superado (R7); ahorro por debajo del objetivo (R7); saldo bajo previsto (M11 < `users.low_balance_threshold` en los próximos 14 días; umbral 0 por defecto, editable en Cuentas); pago en los próximos 3 días (R10); meta vencida (R8); cuenta sin conciliar > 30 días (R5); tasa estimada sin corregir (R0).
- **Evaluación:** al escribir, al iniciar sesión, al cargar el Resumen y al reconectar el WebSocket. Sin tareas programadas.
- **«Hoy» en el servidor:** el día en `users.timezone` (por defecto America/Lima; el cliente la envía al iniciar sesión).
- **Entrega:** sala WebSocket `user:<id>` como aviso emergente y campana con historial y marca de leída.
- **i18n:** el servidor envía `type` y `params`; el cliente traduce. Cada alerta enlaza al dato (S4).

#### S7. Composición sin duplicados

- Indicadores D y de salud → una sola franja: gasto medio diario, gasto proyectado a fin de mes, tasa de ahorro, meses de colchón, deuda sobre ingreso y % de fijos, cada uno con su diferencia frente a M6.
- Comparación con la referencia → integrada en las barras de presupuesto (límite, M6 y referencia 50/30/20).
- Categorías que suben y bajan → color del mapa de categorías; la lista es su vista en tabla.
- Mapa de calor diario, recurrentes y proyección → un solo Calendario (pasado: intensidad del gasto; futuro: pagos y saldo previsto).
- Evolución de 12 meses → Informes; el Resumen muestra la cascada del mes.
- Exposición por divisa → barra apilada dentro de Posiciones, junto al disponible tras lo apartado.

#### S8. Puesta en marcha y estados vacíos

- Lista «Configura tu panel», que desaparece al completarse: 1) cuentas con saldo inicial; 2) ingreso planificado; 3) límites, sugeridos repartiendo el 50/30/20 entre las categorías semilla; 4) recurrentes; 5) metas.
- Cada widget vacío explica qué dato le falta y enlaza al paso que lo activa (p. ej., sin recurrentes, % de fijos muestra «—» y «Añade tus pagos fijos»).

### 6.3 Resumen del esquema de datos

| Tabla | Nueva o cambio | Corte |
|---|---|---|
| `fx_rates (date, base, quote, rate)` | Nueva | 3a |
| `users`: `base_currency` (PEN), `timezone` (America/Lima) | Columnas nuevas | 2–3a |
| `users`: `planned_income`, `planned_income_currency` | Columnas nuevas | 5 |
| `users`: `low_balance_threshold` (0) | Columna nueva | 9 |
| `transactions`: `rate_estimated`, `fx_rate` | Columnas nuevas | 3a |
| `transactions`: `account_id`, `account_amount`, `kind`, `transfer_id` | Columnas nuevas | 3b–4 |
| `transactions`: `category_id` | Columna nueva | 5 |
| `accounts` (con `is_default`) | Nueva | 3b |
| `categories` | Nueva | 5 |
| `alerts` | Nueva | 5 |
| `recurring_templates`, `recurring_runs` | Nuevas | 9 |
| `goals` | Nueva | 10 |

Todas las columnas nuevas admiten valor por defecto para no romper inserciones del contrato actual.

## 7. Datos, privacidad y seguridad

- **Datos personales:** movimientos, saldos, cuentas, metas e ingreso planificado de cada usuario. Solo los ve su dueño: toda consulta nueva filtra por `user_id` del JWT, y cada endpoint nuevo tiene prueba de aislamiento entre dos usuarios (incluido el acceso a un `id`, `transfer_id` o `account_id` ajeno → 404).
- **WebSocket:** las alertas solo se emiten a la sala `user:<id>` autenticada.
- **Secretos:** `JWT_SECRET` solo por variable de entorno (obligatorio en producción). La API de tasas no necesita clave. Nada de secretos en el repositorio.
- **Base de datos:** `budget.db` sale del repositorio en el corte 0 (C0.5), así que nunca se suben datos reales a Git. Las pruebas usan siempre `TCS_DB_PATH` temporal.
- **Peticiones externas:** a la API de tasas solo se envían fechas y códigos de divisa; nunca datos del usuario.
- **Validación:** frontend y backend validan importes, fechas YYYY-MM-DD, divisas soportadas, `kind`, grupos y rangos; consultas SQL siempre parametrizadas.

## 8. Riesgos y supuestos

| Riesgo o supuesto | Probabilidad | Plan si ocurre |
|---|---|---|
| La migración (corte 2 y 3b) corrompe o altera datos reales | Media | Copia de seguridad automática de la base antes de migrar; migraciones idempotentes; probar primero sobre una copia y comparar totales (C3b.1) |
| La API de fawazahmed0 cae o cambia de formato | Media | R0: estimación con la tasa anterior, `estimated: true`, 503 solo en escritura sin ninguna tasa; las pruebas la simulan |
| `GET /api/dashboard` no llega a 300 ms con 10 000 movimientos | Media | Reconstruir M2 una sola vez por petición (S2), índices por (`user_id`, `date`) y (`account_id`, `date`); medir en el corte 11 y optimizar antes de cerrar |
| Alcance grande (13 cortes) sin fecha límite: se queda a medias | Alta | Cada corte es usable por sí solo y se commitea; las secciones aparecen solo al implementarse |
| Cambios aceptados de `GET /api/budget` (R1) rompen pruebas o el cliente actual | Baja | Prueba de contrato en PEN sin transferencias ni ajustes; documentar el cambio |
| Errores de zona horaria en fechas límite de mes | Media | R6 (12:00 locales) y criterios C2.1 y C2.4 con casos a las 21:00 |
| El residuo del efecto cambiario oculta errores de cálculo | Media | Criterios C8.1–C8.4 con tasas constantes y casos conocidos |
| Supuesto: el usuario solo usa PEN, USD y EUR (u otras de las 8 del ticker) | — | Las divisas soportadas son las del ticker |

## 9. Preguntas abiertas

- [x] Horas e hitos · Piero · 2026-11-30 → sin horas fijas. Hito recomendado: cortes 0–3c, el núcleo que permite cuadrar con el banco. El resto se hace en orden y cada corte se commitea.
- [x] `budget.db` versionada · Piero · 2026-11-30 → se saca del repositorio en el corte 0: `git rm --cached`, entrada en `.gitignore` y `db.js` crea la base vacía con su esquema si no existe. Se conserva el archivo local.
- [x] Ronda 6 del pez dorado sobre esta especificación · 2026-11-30 → LISTO CON CAMBIOS, todos los hallazgos aplicados (§10).

## 10. Revisiones (pez dorado)

Rondas hechas sobre `docs/propuesta-rediseno.md`, origen de esta especificación.

| Fecha | Enfoque | Veredicto | Aplicados | Descartados (motivo) |
|---|---|---|---|---|
| 2026-11-30 | R1: utilidad financiera y viabilidad | NO LISTO | 12: saldo por cuenta y divisa, transferencias, tasas y divisa principal, conciliación, tarjeta como pasivo, metas/savings/transferencias, límites, criterios por corte, CSV con cuenta, recurrentes, corte 0, zona horaria | — |
| 2026-11-30 | R2: mismo enfoque, revisor nuevo | NO LISTO | 12: cambio de divisa principal (R1, R7), movimientos sin cuenta y migración (R3), movimientos antes de la apertura (R2), conciliación a D (R5), base de costo (R4/R9), falta de tasa (R0), metas (R8), corte 3 en 3a/3b/3c, límites mensuales (R7), borrado de recurrente (R10), CSV (R11), tarjeta bimoneda (R2) | — |
| 2026-11-30 | R3: mismo enfoque, revisor nuevo | LISTO CON CAMBIOS (1 bloqueante) | 12: Principal retrasa apertura (bloqueante, R2), tasa de `amount` (R3), normalización a America/Lima (R3), base de costo (R9), proyección sin doble conteo (R10), compatibilidad de `GET /api/budget` (R1), lecturas sin tasas (R0), tasa del patrimonio histórico (R1), edición de apertura (R2), transferencias frente al CRUD (R4), recurrentes de ingreso y transferencia (R10), consumo neto de savings (R7) | — |
| 2026-11-30 | R4: paradigmas nuevos | LISTO CON CAMBIOS (1 bloqueante) | 12: aperturas fuera del efecto cambiario (bloqueante, R9), límite parcial del grupo, savings como mínimo, R4 vs R7, ingreso planificado con divisa, corrección de estimadas (R0), normalización al corte 2, `kind` de Principal, margen del cambio, casos límite de metas, nombres únicos, endpoint aparte para R7; además cuentas archivadas y alertas una vez por cruce | — |
| 2026-11-30 | R5: integración | LISTO CON CAMBIOS (1 bloqueante) | 12: patrimonio de hoy con una sola tasa (bloqueante, R0/R1), `GET /api/budget` excluye `kind≠normal`, M12b, dependencias entre cortes, M6 por dimensión, excepción de savings, `period` de alertas y campos de usuario (S6), selector Patrimonio\|Liquidez, comparación en la divisa del límite, rango en `dashboard`/`health`, cascada y exposición, franja alineada | — |
| 2026-11-30 | R6: especificación completa, funcionalidad | LISTO CON CAMBIOS (sin bloqueantes) | 12: contratos de la API (S9), marca `is_default` de la cuenta Principal (R2, C3b.2), recálculo al cambiar de cuenta y pérdida de la conciliación en ambas cuentas y fechas (R3, R5, C3c.5), reintento de tasas estimadas (R0, C3a.6), tasa solo cuando hace falta (R0, C3a.2), métricas sin denominador → `null` + `reason` (S1, C2.8), M13 y proyección solo en el mes en curso (S1, R10, C2.6), `period` de saldo bajo por mes (S6, C9.8), deshacer como borrado aplazado en el cliente (R12, C0.3), fechas futuras rechazadas (R3, C2.7), validación de transferencias y cuentas archivadas (R2, R4, C4.7), casos borde de la conciliación (R5, C3c.6) | — |
