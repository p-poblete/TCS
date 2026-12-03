# Propuesta de rediseño — tcs_budget_app

Estado: encuadre previo a `docs/spec.md`, en su ronda 6. Fecha: 2026-11-30.

## Objetivo

Convertir la app de presupuesto del curso TCS en una herramienta con la que una persona lleve su dinero personal «como un profesional»: saber cuánto tiene, dónde está, en qué divisa, cuánto gasta frente a lo planificado y qué pagos vienen. Además, los saldos de la app deben poder cuadrarse con los del banco. La página principal pasa a ser un dashboard con información útil.

**Usuario:** una persona en Perú que cobra y gasta en PEN y USD (a veces EUR), usa la app en escritorio y móvil, y registra sus movimientos a mano o por importación CSV.

**Plazo:** sin fecha límite. La entrega académica ya está cubierta por la versión actual.

## Estado actual (último commit 81eb095)

- **Stack:** React + Vite + Tailwind (cliente); Node + Express + SQLite con better-sqlite3 (servidor), arquitectura n-capas controller → service → repository. Autenticación JWT, con los datos separados por usuario.
- **Tabla `transactions`:** `id, description, amount (normalizado a PEN con la tasa del momento del registro), original_amount, currency, type (income|expense), category (needs|wants|savings), date (ISO 8601 con hora), user_id`.
- **Endpoints:**
  - `POST /api/auth/register|login`, `GET /api/auth/me`
  - `GET /api/budget?currency=X`: resumen histórico completo, con totales, regla 50/30/20 fija (sobre el ingreso), porcentajes, alertas y lista de movimientos
  - `POST /api/transactions`, `PUT|DELETE /api/transactions/:id`
  - `POST /api/transactions/import`: hasta 10 000 filas, atómico; exige fechas ISO
  - `GET /api/rates/:base`, `GET /api/convert`
- **WebSocket (socket.io):**
  - Ticker de divisas público (8 divisas, refresco periódico desde la API de fawazahmed0). Esa API admite fechas históricas por URL y una petición por fecha devuelve todas las divisas.
  - Alertas por usuario en la sala `user:<id>`.
- **Cliente:** una sola pantalla (`App.jsx`) con ticker, 3 tarjetas, barras 50/30/20, formulario en línea, buscador, filtro por tipo y tabla. Menú Opciones con exportar CSV, importar, divisa de visualización, idioma es/en y tema. Páginas estáticas aparte: visor/importador CSV con Web Worker (`/visor-csv/`) y países con llamadas asíncronas (`/paises/`).
- **Pruebas:** 18 con `node --test tests/*.cjs`.
- **Fallos conocidos:**
  - `formatCurrency` elige PEN o USD según el idioma, no según la divisa, y la vista antepone el código: se ve «USD S/ 50.00».
  - La alerta de nuevo movimiento tiene «S/» fijo y el texto está en español aunque el idioma sea inglés.
  - Las barras 50/30/20 muestran números sin formatear.
  - El formulario no permite elegir la fecha.
  - Borrar no pide confirmación.

## Restricciones

- **Debe seguir funcionando todo lo exigido por el curso:** n-capas, REST, Web Workers, llamadas asíncronas (incluida la página de países), JWT con datos por usuario, WebSocket (ticker y alertas por usuario), i18n es/en, validadores en frontend y backend, tema claro/oscuro.
- **No romper los contratos actuales de la API ni las 18 pruebas.** Los campos nuevos son opcionales y tienen valores por defecto. Los valores de `type` y `category` existentes no cambian. `amount` sigue guardándose en PEN.
- **El ticker de divisas se queda como está:** mismo componente y comportamiento.
- **Pruebas con una copia de la base de datos** (`TCS_DB_PATH`), nunca con la real. La API de tasas se simula en las pruebas.
- **Sin librerías de gráficos pesadas:** gráficos en SVG propio.

## Modelo de dinero (reglas que fijan el resto)

### R0. Tasas

#### Caché de tasas
- La tabla `fx_rates (date YYYY-MM-DD, base, quote, rate)` guarda las tasas diarias.
- Se descargan bajo demanda: una petición por fecha que falte, y se guardan para siempre.

#### Elección de la tasa
- **Tasa de una fecha:** la de ese día. Si no la hay (la API está caída, o es hoy y aún no se ha publicado), se usa **la más cercana anterior** disponible y la fila queda marcada `rate_estimated=1`.
- **Sin ninguna tasa anterior:** la escritura se rechaza con 503 y el mensaje «No hay tipo de cambio disponible».
- **En lectura:** se usa la más cercana anterior o, si no hay, la más cercana posterior. La respuesta lleva `estimated: true`. Una lectura nunca falla por falta de tasas: si no hay ninguna tasa, se muestran solo las cifras en PEN, con aviso.
- **Volumen:** al cambiar de divisa principal o al importar, las fechas que faltan se rellenan en lote y en segundo plano, con un máximo de 4 peticiones simultáneas. Mientras tanto, las lecturas usan las estimaciones.
- **Corrección de estimaciones:** cuando llega la tasa real de una fecha, se recalculan `amount` y `fx_rate` de las filas estimadas de esa fecha y se pone `rate_estimated=0`.
  - `account_amount` se recalcula solo si la cuenta no está conciliada a esa fecha.
  - Si lo está, se conserva el valor y la diferencia queda en el efecto cambiario de R9. El saldo conciliado nunca cambia.
- **Tasa de hoy:** todas las cifras (saldos, patrimonio, M1–M12, R9) usan `fx_rates`, también para hoy. Cada vez que el ticker se refresca, la tasa del día se guarda en `fx_rates`. El ticker es solo informativo.

### R1. Divisa principal
- Es una preferencia guardada por usuario (`users.base_currency`, por defecto PEN).
- La elige el selector de Opciones, que ahora se persiste. El ticker sigue mostrando las tasas respecto a ella.

#### Cómo se expresan las cifras en la divisa principal
- **Flujos** (ingresos, gastos, presupuesto, evolución, indicadores): cada movimiento aporta `amount` (PEN) convertido a la divisa principal con la tasa PEN→principal de **su fecha**. Si la principal es PEN, la conversión es la identidad.
- **Saldos y patrimonio a fecha D:** se convierten con la tasa de D. Hoy también, con la tasa del día guardada en `fx_rates` (R0). La línea de 12 meses usa la tasa de cada fin de mes, de modo que la variación mensual incluye el efecto cambiario.

#### Al cambiar de divisa principal
Todo se recalcula al vuelo. No hay totales guardados en ninguna divisa.

#### Compatibilidad de `GET /api/budget`
- **Precedencia:** si llega el parámetro `currency`, manda sobre `base_currency`.
- **En PEN:** los campos y los totales no cambian.
- **En otras divisas:** las cifras cambian a partir del corte 3a, porque pasan de la tasa actual a la tasa de cada fecha. Es un cambio aceptado y queda documentado.
- **Transferencias y ajustes:** a partir del corte 3b, `GET /api/budget` excluye las filas con `kind≠normal` de los totales y del 50/30/20. Es un cambio aceptado, cubierto por una prueba de contrato. Sin transferencias ni ajustes, la respuesta es idéntica.

### R2. Cuentas
- Tabla `accounts` con `id, user_id, name, kind (cash|bank|credit|savings), currency, opening_balance, opening_date (YYYY-MM-DD), reconciled_at (YYYY-MM-DD|null), archived`.

#### Saldo
- Se lleva **siempre en la divisa de la cuenta**:
  > saldo a fecha D = `opening_balance` + Σ `account_amount` de sus movimientos con día local entre `opening_date` y D
- **Antes de `opening_date`** el saldo es 0: la cuenta aún no existía.
- La parte de fecha del ISO guardado es el día local (ver R6).

#### Movimientos anteriores a la apertura
- **Cuentas «Principal» creadas automáticamente** (migración o POST sin cuenta): su `opening_date` se **retrasa** hasta la fecha del movimiento. Nunca se rechaza.
- **Cuentas creadas por el usuario:** un movimiento con fecha anterior a `opening_date` se rechaza con 400. En la importación se rechaza el lote, indicando la fila. El mensaje sugiere adelantar `opening_date`.

#### Edición de la apertura
- Una `opening_date` posterior al movimiento más antiguo de la cuenta se rechaza.
- Editar `opening_balance` u `opening_date` pone `reconciled_at = null`.

#### Tarjetas de crédito
- **Tarjeta de crédito** (`kind=credit`): es un pasivo y su saldo es normalmente negativo. Una compra resta de ella. Pagar la tarjeta es una transferencia banco → tarjeta, no un gasto.
- **Tarjeta bimoneda** (lo habitual en Perú): se registra como **dos cuentas `credit`**, una en PEN y otra en USD. Cada compra va a la de su divisa, así que no hay conversión que desajuste la conciliación.

#### Patrimonio neto
Σ saldos con su signo, convertidos a la divisa principal (R1). Las cuentas archivadas siguen contando, y solo se puede archivar una cuenta con saldo 0.

### R3. Movimientos
- Se añaden a `transactions` las columnas:
  - `account_id`
  - `account_amount`: importe en la divisa de la cuenta, con signo
  - `fx_rate`: divisa del movimiento → divisa de la cuenta
  - `rate_estimated`
  - `kind`: `normal|transfer|adjustment`; por defecto `normal`
  - `transfer_id`
  - `category_id`: la categoría de R7
- **Sin `account_id`** (clientes con el contrato actual, pruebas antiguas): el movimiento va a la cuenta «Principal <divisa del movimiento>». Si esa cuenta no existe, se crea con `kind=bank`, que se puede cambiar después.
- **Divisa distinta de la cuenta** (por ejemplo, un gasto de USD 50 en una cuenta en PEN): `account_amount` = importe convertido con la tasa de su fecha (R0). `original_amount` y `currency` siguen siendo lo que el usuario escribió.
- **`amount` (PEN):** se calcula como `original_amount` × la tasa PEN de **la fecha del movimiento** (R0), no la del momento del registro. Se recalcula, junto con `account_amount`, al editar la fecha, el importe o la divisa.
- **Migración:**
  - Se crea una cuenta «Principal <DIVISA>» por cada divisa que aparece en los movimientos de cada usuario. Su saldo inicial es 0 y su `opening_date` es el día del movimiento más antiguo de esa divisa.
  - Cada fila se asigna a la cuenta de su divisa, con `account_amount = ±original_amount` (+ ingreso, − gasto) y `fx_rate = 1`.
  - Las filas migradas **conservan su `amount`**, que se calculó con la tasa del momento del registro, y no se recalcula.
  - **Normalización de fechas** (se ejecuta ya en el corte 2): cada `date` existente se reescribe como el día local de America/Lima a las 12:00 locales, según R6. Por ejemplo, un registro a las 21:00 en Perú del día 31 se queda en el día 31.

### R4. Transferencias
- `POST /api/transfers` crea dos filas con el mismo `transfer_id` y `kind=transfer`:
  - origen: `type=expense`
  - destino: `type=income`
  - `category` fija `savings`, que no se usa en los cálculos
- Admite **importes distintos en cada lado** (cambio de PEN a USD).
  - `fx_rate` de la fila destino = importe destino / importe origen.
  - `amount` (PEN) de **ambas** filas = valor en PEN del lado de origen en su fecha. Así, el costo en PEN de lo que entra es lo que realmente se pagó.
- Las filas `transfer` y `adjustment` **se excluyen** de ingresos, gastos, presupuesto, alertas, evolución, mapa de calor e indicadores. Sí cuentan en saldos y patrimonio. **Excepción:** el consumo del grupo savings (R7) cuenta las transferencias netas hacia cuentas de ahorro.
- **Margen del cambio:** el margen del banco en un cambio PEN→USD no es flujo; aparece en el efecto cambiario de R9. Queda documentado así.
- En cada lado, `original_amount` y `currency` son el importe y la divisa de **su** cuenta.
- **Edición:** se hace con `PUT|DELETE /api/transfers/:transfer_id`, que actúa sobre el par entero en una transacción SQL. Deshacer restaura el par.
- **Protección:** `PUT /api/transactions/:id` sobre una fila `transfer` o `adjustment` responde 409. `DELETE /api/transactions/:id` sobre una de esas filas borra el par o el ajuste completos.

### R5. Conciliación
- **Acción «Ajustar saldo a X al día D»** (por defecto, D = hoy):
  - Calcula la diferencia contra el saldo a D (R2), no contra el saldo actual.
  - Crea una fila `kind=adjustment` con fecha D: `type` income si la diferencia es positiva y expense si es negativa, `category` savings (ignorada), `account_amount` = diferencia y `amount` convertido a PEN.
  - Fija `reconciled_at = D`.
- **Pérdida de la conciliación:** crear, editar o borrar un movimiento de esa cuenta con fecha ≤ `reconciled_at` muestra un aviso y pone `reconciled_at = null`. La cuenta deja de mostrar «Conciliada el …».

### R6. Fechas y zona horaria
- La fecha la elige el usuario como día local. Se guarda en ISO a las 12:00 locales (en Perú, 17:00 UTC). Así, la parte de fecha del ISO coincide con el día local para cualquier zona de UTC−11 a UTC+11.
- Los períodos se calculan en la zona del navegador. El cliente envía a `GET /api/budget` `from` y `to` como días locales inclusivos (YYYY-MM-DD), que se comparan con la parte de fecha. Sin ellos, la respuesta sigue siendo la histórica de hoy.

### R7. Presupuesto por categorías agrupadas (E + H)
Paradigma elegido: límites por categoría agrupados, como Monarch o Firefly III. No se usan sobres de base cero ni porcentajes de ingreso.

#### Categorías
- Tabla `categories (id, user_id, name, group needs|wants|savings, monthly_limit|null, currency, archived)`.
- **Semilla:** Alquiler, Comida, Transporte, Servicios y Salud (needs); Ocio, Restaurantes y Suscripciones (wants); Ahorro e Inversión (savings). Todas empiezan sin límite.
- **Movimientos:** `transactions.category` sigue siendo el grupo y se conserva en el contrato. Se añade `category_id`, opcional.
  - Sin `category_id`: el movimiento va a «Sin categoría» del grupo, que se crea si no existe.
  - Si llegan `category_id` y `category` y el grupo no coincide: 400.
- **Nombres únicos por usuario,** sea cual sea el grupo.
- **Endpoint:** R7 vive en `GET /api/budget/categories?month=YYYY-MM` y `PUT /api/categories/:id`. `GET /api/budget` mantiene su 50/30/20 sobre el ingreso, sin cambios.

#### Referencia y límites
- **Ingreso planificado:** `users.planned_income` + `planned_income_currency`. Se edita en la sección Presupuesto y se reexpresa junto con los límites al cambiar la divisa principal.
- **Referencia del grupo:** el 50/30/20 del ingreso planificado. Si no hay ingreso planificado, se usa el ingreso del mes.
- **Límite del grupo:** Σ de los límites de sus categorías.
  - La alerta del grupo compara **solo el consumo de las categorías que tienen límite**.
  - El grupo muestra además su consumo total frente a la referencia, como información y sin alerta.
  - Si ninguna categoría tiene límite, la alerta del grupo usa la referencia y el consumo total.
- **Sin asignar:** ingreso planificado − Σ de todos los límites. Si es negativo, se muestra como «sobreasignado». Si no hay ingreso planificado, no se muestra y aparece una invitación a fijarlo.
- **Divisa:** los límites guardan su `currency`.
  - **La comparación entre consumo y límite se hace siempre en la divisa del límite**, con el consumo convertido desde `amount` a la tasa de cada fecha. La barra y la alerta usan el mismo cálculo del servicio.
  - Para mostrarlos, los dos se convierten a la divisa principal con la tasa de hoy (`fx_rates`).
  - Al cambiar la divisa principal se ofrece reexpresarlos.

#### Consumo
- **Consumo de una categoría:** sus gastos `normal` del mes.
- **Consumo del grupo `savings`:** sus gastos `normal` + las transferencias **netas** del mes desde cuentas que no son `savings` hacia cuentas `savings`. Los movimientos entre dos cuentas de ahorro no cuentan. En el desglose, esas transferencias se muestran como la fila «Transferencias a ahorro».
- **En savings, el límite es un objetivo mínimo.** No hay alerta por superarlo. Al cierre del mes, y en la vista del mes en curso, se avisa si va por debajo del objetivo.

#### Ámbito y alertas
- **Ámbito:** el presupuesto y las alertas solo se calculan para **meses naturales**. Con un rango arbitrario, el bloque se oculta con el texto «El presupuesto es mensual».
- **Alertas en tiempo real:** al superar el límite de una categoría o de un grupo needs/wants, evaluadas contra el mes natural de la fecha del movimiento. Saltan **una vez por cruce y mes**: se guarda en `alerts_sent (user_id, scope, period)`.
- **Fuera de alcance:** traspaso del sobrante al mes siguiente (rollover) y sobres de base cero.

### R8. Metas como dinero apartado (F)
Paradigma elegido: dinero apartado, como las «huchas» (piggy banks) de Firefly III.

#### Modelo
- Tabla `goals (id, user_id, name, target, deadline|null, account_id, allocated, archived)`. La divisa de la meta es la de su cuenta.
- **Cuentas no válidas:** no se pueden poner metas en cuentas `credit` ni archivadas.
- **Varias metas por cuenta.**
- **Apartar y liberar:** cambian `allocated` y no crean movimientos. No afectan al patrimonio ni al presupuesto.
- **Regla al escribir:** Σ `allocated` de la cuenta ≤ saldo actual de la cuenta. Si se supera: 400.

#### Saldo y progreso
- **Disponible de la cuenta** = saldo − Σ apartado. Se muestra en «Cuentas como posiciones».
- **Retiros:** si el saldo cae por debajo de Σ apartado, el progreso efectivo de cada meta se prorratea: `allocated × saldo / Σ allocated`. La cuenta muestra el aviso «Faltan X para cubrir tus metas».
- **Progreso** = efectivo / `target`, con el efectivo limitado a [0, `allocated`].
- **Saldo ≤ 0:** el efectivo es 0.
- **Ritmo mensual necesario** = max(0, `target` − efectivo) / meses que faltan hasta la fecha límite, contando como mínimo 1.
  - Sin fecha límite, no se muestra.
  - Con la fecha límite vencida y la meta sin cumplir, se muestra «Vencida».

### R9. Descomposición de la variación del patrimonio
Paradigma elegido: revaluación. No se calcula base de costo ni ganancia realizada.

#### Fórmula
Para un período [inicio, fin], en la divisa principal:
- **Variación** = PN(fin) − PN(día anterior al inicio). PN es el patrimonio a fecha D, según R1.
- **Flujo neto** = ingresos − gastos del período, solo de las filas `normal`, cada una a la tasa de su fecha.
- **Ajustes** = Σ de las filas `adjustment` del período, convertidas a la tasa de su fecha.
- **Aperturas** = Σ `opening_balance` de las cuentas con `opening_date` dentro del período, convertidas a la tasa de su `opening_date`.
- **Efecto cambiario** = Variación − Flujo neto − Ajustes − Aperturas. Es un residuo, así que la suma cuadra por construcción. Incluye el margen de los cambios de divisa y las diferencias de las tasas estimadas en cuentas conciliadas.

#### Widget
- **Barras de la cascada:** patrimonio inicial → + ingresos → − gasto de needs → − gasto de wants → − gasto de savings → ± ajustes → + aperturas → ± efecto cambiario → patrimonio final. El flujo neto es ingresos − gastos de los tres grupos.
- La exposición por divisa no forma parte de la cascada: está en Posiciones y se calcula sobre M3.

### R10. Recurrentes (G)
- Una plantilla tiene descripción, `type` (income|expense|transfer), monto, divisa, cuenta, `to_account_id` (solo en transferencias: pago de tarjeta o a la cuenta de ahorro), `category_id` y día del mes.
- Confirmar una plantilla de tipo transfer genera una transferencia según R4.
- Un día mayor que la duración del mes se ajusta al último día.
- La tabla `recurring_runs (template_id, period YYYY-MM, status confirmed|skipped, transaction_id)` es única por (plantilla, mes). «Omitir» también guarda su fila.
- **Borrado:** borrar el movimiento ligado borra su fila en `recurring_runs`, y la plantilla vuelve a estar pendiente. Deshacer restaura las dos cosas.
- **Proyección del gasto a fin de mes** (D): gasto realizado + M12 × días restantes + recurrentes de gasto pendientes. Antes del corte 9, todos los gastos cuentan como no recurrentes.

### R11. Importación CSV
- **Columnas nuevas opcionales:**
  - `account`: nombre exacto de la cuenta.
  - `category_name`: si la categoría no existe, se crea en el grupo de la fila. Si existe en otro grupo, se rechaza el lote indicando la fila.
- **Cuenta destino:** el importador tiene un selector de «cuenta destino» que se aplica a las filas sin cuenta.
- **Cuenta inexistente:** si una fila nombra una cuenta que no existe, se rechaza el lote indicando la fila y el motivo.
- **Duplicados:** la vista previa marca como posibles duplicados las filas idénticas en día, importe, descripción y cuenta a un movimiento ya existente. Por defecto se excluyen, y el usuario puede incluirlas.

## Sistema integrado

Los componentes no son widgets sueltos. Comparten **una sola definición de cada cifra**, un único motor de cálculo, un contexto común (período y divisa), una navegación que lleva del dato a su detalle, un kit visual común y un centro de alertas único.

### S1. Glosario de métricas

Cada cifra se calcula en un solo sitio y significa lo mismo en todas las pantallas. Todas se expresan en la divisa principal (R1).

| Id | Métrica | Definición | La usan |
|---|---|---|---|
| M1 | **Flujo** | Ingresos y gastos `kind=normal` del período, cada uno a la tasa de su fecha | Franja de indicadores, cascada, estado de resultados, evolución, mapa de categorías, calendario (pasado), tasa de ahorro |
| M2 | **Serie de saldos** | Saldo diario de cada cuenta según R2, en la divisa de la cuenta | Patrimonio, velas, mini gráficos, balance, R9, proyección, colchón |
| M3 | **Patrimonio** | Σ M2 convertida a la tasa de cada día | Gráfico de patrimonio, cascada, balance, exposición por divisa |
| M4 | **Liquidez operativa** | Σ M2 de las cuentas `cash` y `bank` | Velas, proyección de saldo, aviso de saldo bajo |
| M5 | **Reserva** | Σ M2 de las cuentas `savings`. Lo apartado para metas sigue siendo reserva | Colchón |
| M6 | **Media de 3 meses** | Media de M1 en los 3 últimos meses completos anteriores al período (o los que haya), **por dimensión**: gasto total, ingreso, grupo, categoría. Cada indicador de la franja se compara con su propia media de esos 3 meses | Colchón (gasto total), M9 (ingreso), barras de presupuesto y color del mapa (categoría), estado de resultados, diferencias de la franja |
| M7 | **Tasa de ahorro** | (ingresos − gastos de needs y wants) / ingresos del período | Franja de indicadores, informes |
| M8 | **Meses de colchón** | (M4 + M5) / M6 del gasto total | Franja de indicadores |
| M9 | **Deuda sobre ingreso** | Σ de la deuda de las cuentas `credit` / ingreso planificado (o, si no lo hay, M6 del ingreso) | Franja de indicadores, balance |
| M10 | **Gasto fijo** | Gastos generados por plantillas recurrentes, confirmados más pendientes del mes; % = sobre los ingresos | Franja de indicadores, calendario |
| M11 | **Proyección de saldo** | M4 de hoy, avanzando día a día hasta 60 días: **+** recurrentes de ingreso pendientes **cuya cuenta es operativa**, **−** recurrentes de gasto pendientes cuya cuenta es operativa, **±** transferencias recurrentes según salgan de una cuenta operativa o entren en ella, **−** M12b cada día. Siempre parte de hoy y no depende del período global | Calendario (futuro), aviso de saldo bajo |
| M12 | **Ritmo no recurrente** | Media diaria de los gastos M1 no generados por recurrentes, en los últimos 90 días (o los que haya) | Proyección del gasto a fin de mes (R10) |
| M12b | **Ritmo no recurrente operativo** | Como M12, pero solo con los gastos de cuentas `cash` y `bank`. Las compras con tarjeta llegan a la liquidez cuando se paga la tarjeta | M11 |

**Regla común:** las filas `transfer` y `adjustment` nunca entran en M1 y **siempre** entran en M2. La única excepción es de flujo, no de saldo: el consumo del grupo savings (R7) suma las transferencias netas hacia cuentas de ahorro.

### S2. Motor de cálculo en el backend (n-capas)

- **Capas:** `analyticsController` → `analyticsService` → repositorios. Toda métrica del glosario se calcula en `analyticsService`, nunca en el cliente.
- **Una sola reconstrucción por petición:** M2 se reconstruye una vez por petición y se reutiliza para M3, M4, M5, M8, M11 y R9.
- **Endpoints:**
  - `GET /api/analytics/balances?from&to&account`: M2 y M3.
  - `GET /api/analytics/flow?from&to&by=day|month|category`: M1.
  - `GET /api/analytics/variation?from&to`: R9.
  - `GET /api/analytics/health?from&to`: M7–M10.
  - `GET /api/analytics/forecast?days=60`: M11.
  - `GET /api/dashboard?from&to`: agrega lo anterior en **una sola respuesta** para el Resumen.
- **Contratos actuales:** `GET /api/budget` y los demás no cambian.

### S3. Contexto compartido en el cliente

- **Período global:** mes por defecto, o un rango. El Calendario futuro, M11 y los próximos pagos siempre parten de hoy, sea cual sea el período. Vive en la URL (`?p=2026-11` o `?from&to`), así que el botón «atrás» y los enlaces lo conservan. Todas las secciones lo respetan.
- **Divisa principal:** la guarda el usuario (R1). Al cambiarla se recargan todos los datos.
- **Filtros que se propagan:** `account`, `category` y `group` también viajan en la URL. Así, un clic en un gráfico abre Movimientos ya filtrado.

### S4. Mapa de exploración (del dato a su detalle)

| Origen | Clic en | Lleva a |
|---|---|---|
| Patrimonio (línea) o Liquidez (velas) | Un punto o una vela | Ese mes, en el período global |
| Cascada | Barra de un grupo, del efecto cambiario o de los ajustes | Movimientos filtrados por grupo, Cuentas (exposición) o la lista de ajustes |
| Mapa de categorías | Una celda | Movimientos de esa categoría y período |
| Presupuesto | Barra de una categoría | Movimientos de esa categoría. Desde ahí se puede editar el límite |
| Franja de indicadores | Colchón, deuda o % de fijos | Cuentas, Balance o Calendario |
| Calendario | Día pasado / pago futuro | Movimientos de ese día / Confirmar u Omitir la plantilla |
| Posiciones | Una cuenta | Detalle de la cuenta (serie, conciliar, metas) |
| Centro de alertas | Una alerta | El dato que la provocó |

### S5. Kit visual común (SVG propio)

- **Componentes:** `AreaChart` (con rangos 1M · 3M · 6M · 1A · Todo y línea de lectura), `CandleChart`, `Waterfall`, `Treemap`, `BulletBar`, `Sparkline`, `CalendarHeat`.
- **Comparten:** escalas, tooltip, foco con teclado, la opción «ver como tabla» (accesibilidad e i18n) y un formateador único `formatMoney(amount, currency, lang)`.
- **Colores con significado, iguales en todos los gráficos:** ingreso, gasto, flujo neto, efecto cambiario, ajuste, apertura, proyección (punteado) y estimado (patrón rayado y la marca «≈»). Sirven en tema claro y oscuro.
- **Velas:** son **mensuales sobre M4**. Una vela muestra la apertura, el cierre, el máximo y el mínimo de la liquidez operativa del mes. La mecha inferior es el punto más ajustado. El gráfico principal tiene un selector **Patrimonio (línea) | Liquidez (velas)**. Al cambiar, cambian el título, el eje y la métrica: la liquidez nunca se presenta como patrimonio.

### S6. Centro de alertas único

- **Tabla:** `alerts (id, user_id, type, scope, period, params, created_at, read_at)`, única por (user_id, type, scope, period). Sustituye a `alerts_sent` y elimina los duplicados.
- **Qué es `period` en cada tipo:**
  - límite y ahorro bajo: `YYYY-MM`;
  - saldo bajo: la fecha del primer día con saldo bajo previsto;
  - pago próximo: la plantilla + `YYYY-MM`;
  - meta vencida: su `deadline`;
  - sin conciliar: el día en que se cumplen 30 días desde `reconciled_at` (o desde `opening_date` si la cuenta nunca se concilió);
  - tasa estimada: la fecha de la tasa.
- **Tipos:**
  - límite superado (R7);
  - ahorro por debajo del objetivo (R7);
  - saldo bajo previsto (M11 por debajo de `users.low_balance_threshold` en los próximos 14 días; el umbral es 0 por defecto y se edita en Cuentas);
  - pago en los próximos 3 días (R10);
  - meta vencida (R8);
  - cuenta sin conciliar desde hace más de 30 días (R5);
  - tasa estimada sin corregir (R0).
- **Cuándo se evalúan:** al escribir, al iniciar sesión, al cargar el Resumen y al reconectar el WebSocket. No hay tareas programadas.
- **«Hoy» para el servidor:** el día en `users.timezone`, que por defecto es America/Lima y que el cliente envía al iniciar sesión.
- **Entrega:**
  - por la sala WebSocket del usuario, como aviso emergente;
  - y en una campana con historial y marca de leída.
- **i18n:** el servidor envía `type` y `params`; el cliente traduce.
- **Enlace:** cada alerta lleva al dato que la provocó (S4).

### S7. Composición sin duplicados

- **Indicadores D y de salud** → una sola **franja de indicadores**: gasto medio diario, gasto proyectado a fin de mes, tasa de ahorro, meses de colchón, deuda sobre ingreso y % de fijos. Cada uno lleva la diferencia frente a la media de 3 meses.
- **«Comparación con tu referencia»** → integrada en las **barras de presupuesto**, con tres marcas: límite, media de 3 meses y referencia 50/30/20.
- **«Categorías que suben y bajan»** → es el color del **mapa de categorías**. La lista queda como su vista en tabla.
- **Mapa de calor diario, recurrentes y proyección** → un solo **Calendario**: el pasado muestra la intensidad del gasto, el futuro los pagos programados y el saldo previsto.
- **Evolución de 12 meses (C)** → en Informes. El dashboard muestra la cascada del mes.
- **Exposición por divisa** → una barra apilada dentro de Posiciones, junto al disponible tras lo apartado.

### S8. Puesta en marcha y estados vacíos

- **Lista «Configura tu panel»**, que desaparece al completarse:
  1. Cuentas con saldo inicial.
  2. Ingreso planificado.
  3. Límites, sugeridos repartiendo el 50/30/20 entre las categorías semilla.
  4. Recurrentes.
  5. Metas.
- **Estados vacíos:** cada widget vacío explica qué dato le falta y enlaza al paso que lo activa. Por ejemplo, sin recurrentes, el % de fijos muestra «—» y «Añade tus pagos fijos».

## Alcance

### Correcciones
- Formato monetario según la divisa del importe.
- Alertas con la divisa correcta e i18n.
- Confirmación y deshacer al borrar.

### Navegación
**Resumen** · **Movimientos** · **Cuentas** · **Presupuesto** · **Calendario** · **Metas** · **Informes** · **Herramientas** (visor CSV, países y la vista opcional de divisas).
- Lateral en escritorio e inferior en móvil, donde las secciones que no caben pasan a «Más».
- Alta rápida en un panel lateral.
- Cada sección aparece solo cuando su corte está implementado.

### Resumen, de arriba abajo

| Orden | Escritorio a 1440 px | Móvil a 390 px |
|---|---|---|
| 1 | Franja de indicadores | Franja de indicadores (deslizable) |
| 2 | Patrimonio \| Liquidez (selector, con rangos) a 2/3 del ancho, más la cascada del mes a 1/3 | Patrimonio |
| 3 | Presupuesto con barras a 1/2, más el mini calendario (próximos pagos y proyección) a 1/2 | Presupuesto |
| 4 | Mapa de categorías a 1/2, más posiciones con exposición a 1/2 | Próximos pagos |
| 5 | Metas | Cascada |
| 6 | — | Mapa de categorías |
| 7 | — | Posiciones |
| 8 | — | Metas |

### Las demás secciones
- **Movimientos:** tabla con filtros desde la URL (S3), alta, edición, borrar con deshacer, transferencias y ajustes.
- **Cuentas:** posiciones, detalle de cada cuenta (serie, conciliar con R5, sus metas), crear, editar y archivar.
- **Presupuesto:** ingreso planificado, categorías y límites, «sin asignar», alertas.
- **Calendario:** pasado y futuro (S7), plantillas recurrentes.
- **Metas:** apartar, liberar, progreso y ritmo.
- **Informes:**
  - **Estado de resultados:** mes o año, por grupo y categoría, frente al mes anterior y a la media de 3 meses.
  - **Balance:** activos por cuenta y tipo, pasivos y patrimonio a fin de período.
  - **Evolución de 12 meses.**
  - Se exportan a CSV.
- **PWA:** se puede instalar y el armazón queda en caché. No hay escritura sin conexión.

### Opcional (corte 12)
- Vista de divisas con **velas semanales USD/PEN**, construidas con los cierres diarios de `fx_rates`.
- **Alertas de tipo de cambio** («USD ≥ X») en el centro de alertas.
- El ticker no cambia.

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

## Plan por cortes

Reglas comunes a todos los cortes:
- Cada corte se puede usar por sí solo.
- Las 18 pruebas siguen en verde y se añaden **pruebas nuevas de la lógica de servidor del corte** (con `TCS_DB_PATH` temporal y la API de tasas simulada).
- Se verifica en el navegador real a 1440 y 390 px, en tema claro y oscuro y en es/en.
- Cada widget nuevo usa el kit (S5) y las métricas del glosario (S1). No se calculan cifras en el cliente.

0. **Correcciones.**
   - **Criterios:** un movimiento de USD 50 se muestra con el símbolo de USD según la configuración regional, nunca «USD S/». La alerta en inglés muestra el texto en inglés con la divisa correcta. Borrar pide confirmación y permite deshacer durante 5 s.
1. **Armazón, kit visual base y dashboard inicial.**
   - Incluye la navegación, los tokens, `formatMoney`, el marco de gráfico con tooltip y «ver como tabla», y la franja de indicadores con lo que ya existe. Siguen funcionando el ticker, las alertas, Opciones, el visor y los países.
   - **Criterios:** la navegación funciona con teclado y en móvil; no hay secciones vacías; cada gráfico tiene su vista en tabla.
2. **Fecha, período global y motor de cálculo** (A, R6, S3).
   - Nace `analyticsService`, con M1, M6 y M12, y `GET /api/dashboard` en versión básica.
   - Los indicadores D entran en la franja.
   - **Criterios:**
     - Un gasto creado el día 31 a las 21:00 locales aparece en ese mes.
     - `GET /api/budget` sin `from`/`to` devuelve lo mismo que antes (prueba de contrato).
     - Con un rango que no es un mes, el presupuesto se oculta.
     - La normalización de fechas está aplicada: un movimiento antiguo de las 21:00 en Perú queda en su día local.
     - El período se conserva en la URL al navegar y al volver atrás.
3a. **Tasas y divisa principal** (R0, R1).
   - **Criterios:**
     - Se usa la tasa del día.
     - Con la API simulada caída, una escritura usa la tasa anterior y la marca como estimada. Sin ninguna tasa, devuelve 503.
     - Una lectura con la API caída responde con `estimated: true` y no falla.
     - Cambiar la divisa principal a USD recalcula los totales con las tasas de cada fecha.
     - Los totales en PEN de `GET /api/budget` no cambian.
     - Cuando llega la tasa real de una fecha, sus filas estimadas se corrigen.
3b. **Cuentas, migración y motor de series** (R2, R3, S2: M2–M5).
   - Widgets: patrimonio en área con rangos, y posiciones con mini gráficos y exposición.
   - **Criterios:**
     - Migrar una copia de la base de datos crea las cuentas «Principal <DIVISA>», rellena `account_amount` y no cambia los totales del resumen.
     - Un POST sin `account_id` cae en «Principal <divisa>».
     - Un movimiento atrasado en una cuenta Principal retrasa su apertura.
     - En una cuenta del usuario, un movimiento anterior a la apertura da 400.
     - Una prueba fija con tasas conocidas da el patrimonio esperado en PEN y en USD.
     - Patrimonio y posiciones usan la misma serie M2 y sus cifras coinciden.
3c. **Conciliación** (R5).
   - **Criterios:**
     - Ajustar a X al día D, con movimientos posteriores a D, deja el saldo a D = X sin tocar los posteriores.
     - Editar un movimiento con fecha ≤ D quita la marca.
     - El ajuste no altera el presupuesto.
     - Si la tasa real de una fecha llega después de conciliar, el saldo conciliado no cambia.
4. **Transferencias** (R4), incluido el cambio de divisa.
   - **Criterios:** una transferencia en la misma divisa no altera el patrimonio. Los ingresos y gastos del período no cambian. Borrar un lado elimina los dos. Pagar la tarjeta reduce la deuda y no cuenta como gasto. Una tarjeta bimoneda como dos cuentas concilia sin ajustes espurios.
5. **Categorías agrupadas, límites y centro de alertas** (R7, S6).
   - Incluye también las alertas de cuenta sin conciliar (R5) y de tasa estimada (R0).
   - Incluye las barras de presupuesto con límite, media de 3 meses y referencia.
   - **Criterios:**
     - La migración y los POST sin `category_id` caen en «Sin categoría» del grupo, y los totales por grupo no cambian.
     - Un grupo que no coincide con su categoría da 400.
     - Superar el límite de una categoría crea una sola alerta en el mes, que aparece como aviso emergente y en la campana y enlaza a la categoría.
     - Con límite solo en Comida, pagar el alquiler (sin límite) no dispara la alerta del grupo.
     - Ahorrar por encima del objetivo no genera alerta.
     - El ingreso planificado se edita en Presupuesto.
     - «Sin asignar» = ingreso planificado − Σ límites.
     - El consumo de savings incluye las transferencias netas a cuentas de ahorro.
     - Al cambiar la divisa principal se ofrece reexpresar los límites.
     - Las alertas antiguas siguen llegando por la sala del usuario y en el idioma activo.
6. **Análisis del flujo** (M1): mapa de categorías, evolución de 12 meses y estado de resultados en Informes.
   - **Criterios:**
     - Mapa y estado de resultados dan el mismo total de gastos del período, y el gasto medio diario de la franja × los días transcurridos es igual a ese total.
     - Se excluyen las transferencias y los ajustes.
     - Un clic en una celda abre Movimientos filtrado.
     - Hay prueba de la agregación mensual y por categoría.
7. **CSV con cuenta y categoría** (R11).
   - **Criterios:**
     - Importar un CSV de una tarjeta en USD con una cuenta destino deja el saldo correcto en esa cuenta.
     - Una cuenta inexistente rechaza el lote indicando la fila.
     - Reimportar el mismo extracto marca todas sus filas como duplicadas.
     - Tras importar, todos los widgets reflejan los datos sin recargar a mano.
8. **Variación, balance, velas y salud** (R9, M7–M9).
   - Incluye la cascada del mes, el balance en Informes, las velas de liquidez y los indicadores de salud en la franja.
   - **Criterios:**
     - Con tasas constantes en `fx_rates` (incluida la de hoy) y sin ajustes, el efecto cambiario es 0.
     - Con USD 100 sin movimientos y la tasa pasando de 3.70 a 3.80, el efecto es PEN 10.
     - Abrir una cuenta con saldo dentro del período no altera el efecto cambiario: el saldo aparece en Aperturas.
     - En el primer mes de uso, el efecto cambiario es 0 con tasas constantes.
     - El patrimonio final de la cascada es igual al del balance y al último punto del gráfico.
     - El mínimo de una vela es igual al menor saldo diario de M4 en el mes.
     - Prueba de M7–M9 con datos fijos.
9. **Calendario: recurrentes, proyección y saldo bajo** (R10, M10, M11).
   - **Criterios:**
     - Confirmar dos veces la misma plantilla en el mismo mes es imposible.
     - Una plantilla del día 31 vence el 28 o 29 de febrero.
     - «Omitir» no vuelve a mostrarla.
     - Borrar el movimiento confirmado la deja pendiente de nuevo.
     - Con datos fijos, las compras con tarjeta no reducen M11 hasta el pago recurrente de la tarjeta, y ese pago la reduce una sola vez.
     - Un recurrente de gasto cargado a la tarjeta no reduce M11.
     - La proyección del gasto a fin de mes (R10) y M11 usan la misma lista de recurrentes pendientes.
     - Un recurrente que deja M11 por debajo del umbral en los próximos 14 días crea la alerta de saldo bajo.
     - Aparece la alerta de pago en los próximos 3 días.
     - El % de fijos deja de mostrar «—».
10. **Metas** (R8), con la alerta de meta vencida.
    - **Criterios:**
      - Apartar más que el disponible da 400.
      - No se pueden poner metas en una cuenta de crédito.
      - Una meta sin fecha límite no muestra ritmo.
      - Dos metas en una cuenta comparten el saldo.
      - Un retiro que deja el saldo por debajo de lo apartado prorratea el progreso y muestra el aviso.
      - Apartar no cambia ni el patrimonio, ni el presupuesto, ni el colchón.
      - El ritmo mensual necesario es correcto.
11. **Puesta en marcha (S8), PWA y pulido.**
    - **Criterios:**
      - Un usuario nuevo completa la lista de configuración y cada widget deja su estado vacío.
      - Se puede instalar y, sin conexión, el armazón carga y avisa de que no hay conexión.
      - `GET /api/dashboard` responde en menos de 300 ms con 10 000 movimientos (prueba de rendimiento con datos sintéticos).
12. **Opcional:** velas semanales USD/PEN y alertas de tipo de cambio.

## Revisiones

- **2026-11-30, ronda 1 (funcionalidad: utilidad financiera y viabilidad). Veredicto: NO LISTO.** Se aplicaron los 12 hallazgos:
  - Saldo por cuenta y divisa.
  - Transferencias.
  - Dependencias de tasas y divisa principal.
  - Conciliación.
  - Tarjeta como pasivo.
  - Metas, savings y transferencias.
  - Límites.
  - Criterios por corte.
  - CSV con cuenta.
  - Recurrentes.
  - Corte 0.
  - Zona horaria.
- **2026-11-30, ronda 2 (mismo enfoque, revisor nuevo). Veredicto: NO LISTO.** Se aplicaron los 12 hallazgos:
  - Cambio de divisa principal con datos en PEN → R1 y la `currency` de los límites en R7.
  - Movimientos sin cuenta y relleno de la migración → R3.
  - Movimientos anteriores a `opening_date` → R2.
  - Conciliación al día D y pérdida de la marca → R5.
  - Base de costo con `amount` en PEN y salidas proporcionales → R4/R9.
  - Falta de tasa → R0.
  - Metas con cuenta obligatoria y progreso igual al saldo → R8.
  - Corte 3 dividido en 3a, 3b y 3c.
  - Límites solo para meses naturales → R7.
  - Borrado de un recurrente → R10.
  - CSV con cuenta inexistente y duplicados → R11.
  - Tarjeta bimoneda → R2.

  Sin descartes.
- **2026-11-30, ronda 3 (mismo enfoque, revisor nuevo). Veredicto: LISTO CON CAMBIOS (1 bloqueante).** Se aplicaron los 12 hallazgos:
  - **Bloqueante:** las cuentas Principal retrasan su apertura en lugar de rechazar el movimiento → R2.
  - Tasa de `amount` y recálculo al editar → R3.
  - Normalización de las fechas migradas a America/Lima → R3.
  - Base de costo por divisa, con saldo inicial, transferencias neutras y saldo ≤ 0 → R9.
  - Proyección sin doble conteo → R10 y corte 2.
  - Compatibilidad y precedencia de `GET /api/budget` → R1.
  - Lecturas con tasas que faltan, en lote y con estimación → R0.
  - Tasa del patrimonio histórico → R1.
  - Edición de la apertura → R2.
  - Transferencias frente al CRUD antiguo → R4.
  - Recurrentes de ingreso y de transferencia → R10.
  - Consumo neto de `savings` y alertas por el mes del movimiento → R7.

  Sin descartes. Queda pendiente una ronda 4 breve tras la confirmación del usuario, porque hubo un bloqueante.

- **2026-11-30, ronda 4 (revisor nuevo, sobre los paradigmas nuevos). Veredicto: LISTO CON CAMBIOS (1 bloqueante).** Se aplicaron los 12 hallazgos:
  - **Bloqueante:** las aperturas de cuenta se contaban como efecto cambiario → saldo 0 antes de la apertura y término «Aperturas» en R9, con su criterio.
  - Límite parcial del grupo → R7.
  - Savings como objetivo mínimo → R7.
  - Contradicción entre R4 y R7 en las transferencias a ahorro → R4 y R7.
  - Ingreso planificado con divisa y pantalla → R7.
  - Corrección de las tasas estimadas → R0.
  - Normalización de fechas adelantada al corte 2.
  - `kind` de las cuentas Principal → R3.
  - Margen del cambio y tasa de hoy en R9 → R0 y R4.
  - Casos límite de las metas → R8.
  - Unicidad de los nombres de categoría → R7 y R11.
  - Indicador provisional y endpoint aparte para R7.

  También se resolvieron los huecos sobre cuentas archivadas y alertas de una vez por cruce. Sin descartes.

- **2026-11-30, ronda 5 (enfoque: integración). Veredicto: LISTO CON CAMBIOS (1 bloqueante).** Se aplicaron los 12 hallazgos:
  - **Bloqueante:** el patrimonio de hoy usaba dos tasas → todo usa `fx_rates`, también hoy, y el ticker es solo informativo (R0, R1).
  - `GET /api/budget` excluye `kind≠normal`, como cambio aceptado (R1).
  - M11 contaba dos veces el gasto con tarjeta → M12b y solo recurrentes operativos.
  - Dependencias entre cortes → `analyticsService` nace en el corte 2, y las alertas de conciliación y de tasa estimada pasan al corte 5.
  - M6 se generaliza por dimensión.
  - La excepción de savings se corrige como excepción de flujo, no de saldo.
  - El `period` de cada alerta, `users.low_balance_threshold`, `users.timezone` y cuándo se evalúan → S6.
  - El selector Patrimonio | Liquidez → S5.
  - La comparación del límite se hace en la divisa del límite → R7.
  - El rango se acepta en `dashboard` y `health` → S2 y S3.
  - Barras de la cascada y exposición sobre M3 → R9 y S1.
  - Franja y criterios alineados.

  Sin descartes.

**Decisiones de paradigma (2026-11-30)**, tras comparar con YNAB, Actual, Monarch, Lunch Money, Firefly III, Wallet, MoneyWiz, GnuCash y Banktivity:
- **Divisa principal por usuario,** que se puede cambiar, con la tasa de la fecha del movimiento → se mantiene R1. Es el patrón de Lunch Money y MoneyWiz.
- **Presupuesto:** de límites sobre solo 3 grupos se pasa a **categorías agrupadas con «sin asignar»** (R7). El patrón dominante es por categoría. Los sobres no son compatibles con varias divisas (YNAB no las soporta).
- **Cambio de divisa:** del costo medio ponderado se pasa a la **descomposición de la variación** (R9). Casi ninguna app calcula la ganancia cambiaria; lo dominante es revaluar.
- **Metas:** de una cuenta por meta se pasa a **dinero apartado** con varias metas por cuenta (R8). Es el patrón de Firefly III.
- **Tarjetas:** la compra es un gasto, el pago es una transferencia y la tarjeta bimoneda son dos cuentas → se mantiene R2. Es el patrón de Monarch y Wallet.
- **Modelo contable:** partida simple con transferencias que llevan ambos importes → se mantiene R4. No se usa partida doble.
