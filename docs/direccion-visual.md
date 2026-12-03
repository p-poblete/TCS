# Dirección visual — rediseño de tcs_budget_app

Estado: aprobada por Piero el 2026-11-30 (entrevista de dirección). Se aplica desde el corte 1 de `docs/spec.md`.
Prototipo de referencia: `docs/prototipo/resumen.html` (estático, datos ficticios, sin API).

## 1. Idea

**Un panel de terminal hecho con cariño.** Las finanzas se leen como un FastFetch: bloques con borde redondeado, el título del bloque en mayúsculas cortando la línea superior (`╭─ PATRIMONIO ──── 1M 3M [6M] 1A ─╮`), etiqueta a la izquierda y cifra a la derecha. El fondo es casi negro y la interfaz, casi monocroma. El ámbar dibuja la estructura: los bordes de los bloques, atenuados, y sus títulos, a tono pleno, igual que las cajas de color del FastFetch. También marca lo seleccionado y «hoy», con líneas de 2 px. Los colores de datos dicen qué es cada cifra (ingreso, gasto, efecto cambiario…).

Frase de diseño: *en esta app, **el bloque titulado de la terminal de Piero** se convierte en **la unidad de cada widget**, y **las divisas del ticker** en **la exposición por divisa de sus posiciones**.*

Elemento propio del producto: la **cascada del mes multidivisa** (apertura → ingresos → gastos → efecto cambiario → ajuste → cierre), dibujada con columnas de bloques. Ninguna app de presupuesto genérica separa el efecto cambiario del flujo.

### Capa moderna (ronda 2, decidida con Piero)

Se mantiene la base (cajas ámbar con título en el borde, mono en cifras, oscuro primero). Encima se añade una capa moderna:
- **Bloques más presentes:** borde de 1,5 px y radio de 14 px. El interior lleva un tinte mínimo (`--surface`), un paso por encima del fondo. El título sigue cortando el borde.
- **Mono con un solo trabajo:** cifras y títulos de bloque. Etiquetas, ejes, tooltips, leyendas, celdas de texto y navegación pasan a Plex Sans.
- **Controles suaves:** pista segmentada con radio de 8 px. La opción activa lleva relleno `--active`, texto en tinta y un subrayado ámbar de 2 px dentro de la píldora. Los botones tienen radio de 8 px.
- **Datos con acabado:** barras de presupuesto, metas y exposición de 8 px con extremos redondeados (radio de 4). Las columnas de la cascada conservan los bloques (es el elemento propio), pero con celdas de esquina redondeada de 1 px. Bajo la línea del patrimonio, el relleno es un desvanecido vertical del 14 % al 0 %, la única excepción de gradiente que admite la guía.
- **Superficies flotantes:** tooltip con radio de 10; hoja «Más» y panel de alta con radio de 20 arriba y sombra suave.
- **Estados:** al pasar el ratón por un bloque, su borde sube del ámbar atenuado al 70 % (180 ms). Las filas de lista tienen hover `--active` con radio de 6.
- **Navegación:** el ítem activo de la barra lateral es una píldora `--active` con radio de 8, más la barra ámbar de 2 px. Abajo hay una ficha de cuenta con iniciales en un círculo neutro.

### Referentes (apps reales) y qué se toma de cada una

| Referente | Qué se toma | Qué no |
|---|---|---|
| FastFetch de Piero (`~/.config/niri-session/fastfetch/config.jsonc`) | Bloque con título incrustado en el borde, columna etiqueta/valor, línea de firma | Bordes con caracteres de caja (se hacen en CSS) |
| btop / htop | Gráficos de bloques (▁▂▃▅▇) en la cascada, los sparklines y el calendario; densidad | Paletas arcoíris |
| Bloomberg Terminal / TradingView | Cifras monoespaciadas que se apilan; velas; signos en el texto (`+S/ 142.80`) | Ruido de color y de paneles |
| Copilot Money | Patrimonio como pieza principal con selector de rango; trato cuidado del dato | Gradientes y superficies de vidrio |
| Monarch / YNAB | Presupuesto como barras contra un límite; «sin asignar» | Tarjetas aireadas y tono infantil |
| Linear | Barra lateral que se pliega; un único acento; atajos visibles | — |

Hoja de estilo base: `design-taste-frontend`, estilo `data-terminal` (semilla 31285996, `.taste-skill/direction.json`), con paleta y tipografía propias (`--keep palette,type`).

### Excepciones deliberadas a la guía de estilo (decididas por Piero)

1. **Brillo CRT sutil:** solo en el tema oscuro y solo en la cifra principal (patrimonio) y en la marca ámbar de «hoy» (`text-shadow` de 6 px al 35 %). Ningún borde ni tarjeta brilla. Se quita con `prefers-contrast: more`.
2. **Títulos de bloque en mayúsculas espaciadas** (11 px, +0,06 em, Plex Mono). Es la firma del estilo FastFetch, así que no se usan mayúsculas en ningún otro sitio.
3. **Cifras que se escriben** al cargar y al cambiar de período. Es la única animación de entrada; con `prefers-reduced-motion` se omite.
4. **Monoespaciada en todas las cifras**, como decisión del estilo.

## 2. Tipografía

- **IBM Plex Mono** (400, 500, 600): todas las cifras y los títulos de bloque. Desde la ronda 2, las etiquetas, los ejes y los textos de tooltip van en Plex Sans; las cifras de ejes y tooltips siguen en mono. Al ser monoespaciada, sus dígitos ya son tabulares; se añade igualmente `font-variant-numeric: tabular-nums slashed-zero`, y el cero barrado evita confundir 0 con O.
- **IBM Plex Sans** (400, 500, 600): textos, navegación, formularios, estados vacíos y mensajes. Funciona bien con es/en: el inglés es más corto y el español no desborda en los anchos fijados.
- **Carga:** en la app, autoalojadas con `@fontsource/ibm-plex-mono` y `@fontsource/ibm-plex-sans` (subconjunto latin, `font-display: swap`) para la PWA sin conexión. El prototipo usa Google Fonts. Pila de reserva: `"IBM Plex Mono", ui-monospace, "JetBrains Mono", monospace` y `"IBM Plex Sans", system-ui, sans-serif`.

| Rol | Tamaño / interlineado | Peso | Fuente |
|---|---|---|---|
| Cifra principal (patrimonio) | 28/32 | 500 | Mono |
| Título de pantalla (h1) | 20/28 | 600 | Sans |
| Valor de indicador | 20/24 | 500 | Mono |
| Cifra de bloque / subtítulo | 16/22 | 500 | Mono |
| Texto, celdas, navegación | 13/20 | 400 | Sans (texto), Mono (cifras) |
| Etiquetas | 12/16 | 400 | Sans |
| Título de bloque | 11/16 | 500 | Mono, mayúsculas espaciadas |
| Ejes, meta | 11/16 | 400 | Sans (texto) y Mono (cifras) |

- Seis tamaños: 11, 12, 13, 16, 20 y 28. Nada por debajo de 11 px ni por encima de 28 px.
- **Cifras monetarias:** siempre `formatMoney(amount, currency, lang)`. El símbolo se muestra en el color «muted» y la cifra en tinta. El signo va en el texto: `+S/ 142.80`, `−S/ 18.50` (signo menos U+2212 en la presentación). Se alinean a la derecha en columnas y llevan decimales fijos por divisa.
- **Faltante** = «—» en gris a tamaño de etiqueta, nunca al tamaño del valor. **Cero real** = `S/ 0.00` en tinta.

## 3. Paleta (tokens)

Primero el tema oscuro. El claro es «papel cálido»: un listado impreso de terminal.
Contrastes calculados (WCAG 2) contra el fondo (`ground`) y la superficie elevada (`raised`) de cada tema. Script: `node docs/prototipo/contraste.mjs`.

### Neutros y acento

| Token | Oscuro | Contraste | Claro | Contraste | Uso |
|---|---|---|---|---|---|
| `--ground` | `#0f0f0e` | — | `#f3eee3` | — | Fondo de la app y de los bloques (el bloque es su borde) |
| `--raised` | `#171615` | — | `#faf7f0` | — | Tooltip, menú, hoja «Más», panel de alta, hover de fila |
| `--active` | `#1f1e1c` | — | `#e9e2d3` | — | Fila o ítem activo |
| `--box-border` | `#805c24` | — | `#c1a071` | — | Borde de bloque: ámbar al 50 % sobre el fondo, como las cajas del FastFetch |
| `--border` | `#2c2a27` | 1,34 | `#d8cfbd` | 1,34 | Borde de superficies flotantes (tooltip, menú, hoja) |
| `--rule` | `#211f1d` | — | `#e6dfcf` | — | Separadores de fila |
| `--grid` | `#242321` | 1,22 | `#e3dccd` | 1,18 | Rejilla de gráficos (punteada) |
| `--control` | `#6e6a62` | 3,56 / 3,36 | `#8a8273` | 3,29 / 3,55 | Borde de controles interactivos (≥ 3:1) |
| `--text` | `#ebe8e1` | 15,67 / 14,77 | `#1d1b17` | 14,86 / 16,07 | Tinta |
| `--muted` | `#b3aea4` | 8,68 / 8,18 | `#57524a` | 6,69 / 7,24 | Etiquetas, símbolos de divisa |
| `--faint` | `#8f8a80` | 5,58 / 5,26 | `#6b665c` | 4,93 / 5,33 | Meta, ejes, marcadores de posición |
| `--accent` | `#f2a93b` | 9,60 / 9,05 | `#8f5300` | 5,33 / 5,76 | Selección (línea de 2 px), «hoy», foco, enlace activo |
| `--primary` | `#ebe8e1` (fondo) / `#0f0f0e` (texto) | 15,67 | `#1d1b17` / `#faf7f0` | 16,07 | Único botón relleno: «+ Movimiento» |
| `--warn` | `#e6d35a` | 12,63 | `#7a6500` | 4,92 | Avisos (pago próximo, tasa estimada), siempre con icono |

### Colores con significado (iguales en todos los gráficos)

| Token | Oscuro | Contraste | Claro | Contraste | Marca |
|---|---|---|---|---|---|
| `--c-ingreso` | `#3fc4ad` | 8,87 | `#0b7566` | 4,84 | Sólido; ▲ y `+` en el texto |
| `--c-gasto` | `#ff8a7a` | 8,37 | `#b4413c` | 4,82 | Sólido; ▼ y `−` en el texto. También «excedido» y las alertas críticas |
| `--c-neto` | `#7aa7f5` | 7,92 | `#2f5fb3` | 5,32 | Sólido (línea de flujo neto) |
| `--c-cambiario` | `#e48ad6` | 8,13 | `#9a3a8f` | 5,38 | Sólido; columna de la cascada y segmento de la exposición |
| `--c-ajuste` | `#a9a39a` | 7,66 | `#6e685e` | 4,77 | Sólido con contorno de 1 px en `--text` |
| `--c-apertura` | `#d9d4c9` | 12,98 | `#3d3a34` | 9,79 | Columnas de total (apertura y cierre) |
| Proyección | color de la serie | — | color de la serie | — | **Patrón:** trazo punteado `4 3`, valor final rotulado; sin serie propia usa `--muted` |
| Estimado | color de la serie | — | color de la serie | — | **Patrón:** rayado a 45° (2 px cada 5 px) y la marca «≈» delante de la cifra |

Reglas:
- **Proyección y estimado son patrones, no tonos.** Así funcionan sobre cualquier serie y no gastan colores. La leyenda los muestra con su propia marca en miniatura.
- Ningún gráfico usa más de cuatro tonos. Un mismo concepto tiene siempre el mismo color.
- **El color nunca va solo:** signo, ▲▼, «≈», patrón o texto lo acompañan siempre (daltonismo).
- **Diferencias (Δ):** el color indica si el cambio es bueno o malo, no si sube o baja. Más gasto es `--c-gasto`; más ahorro, `--c-ingreso`. Un cambio nulo, o sin referencia, va en `--faint`.
- **Excedido:** la parte de la barra que pasa del límite va en `--c-gasto` con rayado; no se crea un rojo aparte. Coral y ámbar se distinguen por el tono (distancia RGB 71) y porque el ámbar nunca rellena datos.
- **Alertas:** las críticas (límite superado, saldo bajo) usan `--c-gasto` con icono «!»; los avisos usan `--warn` con icono «i». El ámbar no se usa nunca en alertas.
- **Presupuesto de color:** el acento es siempre una línea, nunca un relleno. Por decisión de Piero, los bordes de los bloques van en ámbar atenuado (`--box-border`, 1,5 px) y sus títulos en ámbar pleno. La selección y el foco se distinguen por el grosor (2 px) y el tono pleno.

## 4. Espaciado, radios y densidad (compacta)

- Base de 4 px. Separación entre bloques: **12 px**, la misma en horizontal y en vertical. Relleno de bloque: **12 px** (16 px arriba para despejar el título).
- Filas de lista: **28 px**. Filas de tabla: **32 px**. Controles: **28 px** de alto (44 px de área táctil en móvil).
- **Radios:** bloque 14 px, tooltip 10 px, control y botón 8 px, fila 6 px, etiqueta (chip) 6 px, barra de datos 4 px, hoja inferior 20 px arriba.
- **Bordes:** el bloque tiene un borde de 1,5 px `--box-border` (ámbar atenuado), un fondo `--surface` y ninguna sombra. El título del bloque va en `--accent` y su fondo es `--surface`.
- **`--surface`:** oscuro `#131211`, claro `#f8f4eb`. Si se compara contra `--surface` en lugar de `--ground`, todos los textos siguen por encima de 4,5:1. Solo flota lo que flota (tooltip, menú, hoja, panel de alta), con `--raised`, borde y una sombra `0 8px 24px rgb(0 0 0 / .35)` (`.12` en claro).
- **Lienzo a 1440 px:** barra lateral de 56 px; lienzo fluido con 24 px a cada lado. Ancho útil = 1440 − 56 − 48 = 1336 px.
  - Rejilla de 12 columnas con 12 px de separación: 12 × 100,33 + 11 × 12 = 1336.
  - Los anchos 2/3 y 1/3 son 8 y 4 columnas; 1/2 son 6 + 6.
- **Lienzo a 390 px:** márgenes de 16 px (ancho útil 358 px) y una columna.

## 5. Anatomía

### 5.1 Navegación

**Escritorio (≥ 1024 px): barra lateral plegable.**
- Plegada: 56 px, solo iconos (16 px, trazo de 1,5 px, `--muted`), en pasos de 40 px. Arriba va la marca «tcs▍» en Plex Mono (el cursor es ámbar); abajo, Herramientas, tema, idioma y cuenta.
- Desplegada: 216 px, icono + etiqueta en Plex Sans de 13 px. El botón «⇤/⇥» la alterna (`aria-expanded`) y la preferencia se guarda en `localStorage`.
- **Activo:** píldora `--active` de radio 8, con la etiqueta y el icono en `--text` y una barra ámbar de 2 px en el borde izquierdo, a la altura de la fila (el gesto del estilo). El hover usa `--active`.
- Cada icono tiene `aria-label` y tooltip cuando está plegada. Es una lista `<nav><ul>` de enlaces reales; se recorre con Tab y Enter, sin trampas de foco.
- Las secciones aparecen según su corte (C1.2). En el corte 1, solo Resumen y Movimientos.

**Móvil (< 1024 px): barra inferior.**
- 56 px más el área segura, con cinco destinos: **Resumen · Movimientos · Presupuesto · Calendario · Más**. Cada uno lleva icono y etiqueta de 11 px; el activo, una línea ámbar de 2 px arriba, del ancho del icono.
- **«Más»** abre un `<dialog>` como hoja inferior (`showModal()`) con Cuentas, Metas, Informes, Herramientas, tema, idioma y cerrar sesión. Se cierra con Esc, con el fondo o con «Cerrar», y el foco vuelve a «Más».
- Si hay menos de cinco secciones construidas, no aparece «Más».
- Arriba hay una barra de 48 px con el título de la pantalla, la campana de alertas y «+», el alta rápida y única acción.

**Ticker (rediseñado el 2026-12-01 por decisión de Piero):** mantiene los datos y el comportamiento: WebSocket, 8 divisas y cinta continua. Cambia el aspecto:
- Franja de 32 px a todo el ancho sobre `--ground` del tema (también en claro) con una línea inferior de 1,5 px `--box-border`. Sigue el tema; ya no es `gray-900` fijo.
- Cada par es una píldora de radio 6: código en Sans 12 `--muted` («USD/PEN»), valor en mono 12 `--text` y cambio en mono 11 con ▲▼ (`--c-ingreso` si sube, `--c-gasto` si baja y `--faint` si no cambia). Cada píldora tiene fondo `--surface` y un contorno interior de 1 px `--rule`, con 4 px entre píldoras. Los bordes de la cinta se desvanecen en 16 px (máscara) para que los pares no aparezcan cortados en seco. Por debajo de 600 px, «en vivo» queda solo como punto; el texto se mantiene para los lectores de pantalla.
- A la izquierda, fija, la marca «● en vivo»: punto `--c-ingreso` con un pulso suave de 2 s. Al desconectarse pasa a «○ sin conexión», en `--faint`.
- **Pausa (WCAG 2.2.2):** la cinta se detiene al pasar el ratón o con el foco. Además, a la derecha hay un botón ⏸/▶ de 24 px con `aria-pressed`.
- **Al llegar un precio:** el valor hace un fundido cruzado de 240 ms y su píldora se tiñe un instante (600 ms) del color del cambio al 12 %.
- **`prefers-reduced-motion`:** sin desplazamiento. La fila es estática y se puede desplazar en horizontal, sin pulso ni destellos.

### 5.2 Fila del título

`h1` «Resumen» (20/600) · subtítulo gris con el hallazgo del día («Proyectas S/ 267.40 sobre tu gasto medio a fin de mes · Ocio superó su límite por S/ 86.00»). Una proyección se presenta siempre como tal y nunca como gasto ocurrido. · a la derecha: selector de período, sello de actualización, campana y «+ Movimiento».

### 5.3 Bloque (tarjeta de widget)

```
╭─ TÍTULO ───────────────────── [control] [⊞ tabla] ─╮
│ cifra principal del bloque          subtítulo gris │
│ gráfico / lista                                    │
╰────────────────────────────────────────────────────╯
```
- `<section aria-labelledby>`: el título es un `<h2>` dentro de `<header>`. El header se monta sobre el borde superior (`margin-top: -0.5lh`, relleno lateral de 6 px) y lleva delante un trazo de 8 px de borde («╭─»). Su fondo va partido: la mitad superior en `--ground` y la inferior en `--surface`, para que el corte se vea limpio.
- A la derecha del título, en la misma línea: rangos (1M 3M 6M 1A Todo), un selector segmentado y el botón «ver como tabla». La opción seleccionada es una píldora `--active` con texto en tinta y un subrayado ámbar de 2 px del ancho de su etiqueta.
- La cifra del bloque va primero (16 px mono; 28 px si es el patrimonio) y la sigue el gráfico. Lo que no forma parte del gráfico va en una línea gris de 12 px.
- Los bloques de una fila terminan a la misma altura (`align-items: stretch` solo si el contenido la llena; si no, el enlace «Ver todo» se fija al pie).

### 5.4 Franja de indicadores

- Un único bloque titulado `INDICADORES · NOV 2026`, dividido en seis celdas iguales por reglas verticales de 1 px (`--rule`). No son seis tarjetas.
- Cada celda tiene tres líneas: etiqueta (12 px Sans, `--muted`, en minúsculas) · valor (20 px mono) · Δ frente a la media de 3 meses (12 px, con ▲▼ y el color bueno/malo de §3; «—» si no hay referencia). Debajo, «vs media 3 m» va en `--faint` una sola vez, en el header.
- Sin iconos ni sparklines. Cada celda es un `<li>` con un enlace a su origen (S4), sin `role` que anule el enlace.
- La definición del glosario (S1) se abre con un botón «?» de 24 px junto a la etiqueta: un toggletip que se abre con clic, toque o Enter y se cierra con Esc. El enlace la referencia con `aria-describedby`. No basta con `title`.
- En el corte 1: ingresos, gastos y saldo (C1.4). La franja completa de S7 llega con los cortes 2, 5 y 8.
- **Móvil:** la franja se desliza en horizontal (`overflow-x: auto`, `scroll-snap-type: x mandatory`), con celdas de 148 px y la siguiente asomando. La página no se desplaza de lado.

### 5.5 Tooltip

- Caja `--raised`, borde de 1 px `--border`, radio 10 y relleno 8/10, sin flecha. Se coloca junto al punto, sin tapar la línea de lectura ni el rótulo de la proyección. Si no cabe, cambia de lado.
- Contenido a 12 px, con el texto en Sans y las cifras en mono: fecha (`--muted`) en la primera línea; después, una fila por serie con la marca en miniatura (punto, punteado o rayado), el nombre y el valor alineado a la derecha. La última línea, opcional, muestra Δ o «≈ tasa estimada del 23 nov».
- **Teclado:** el gráfico es un `role="group"` con `tabindex="0"` y `aria-label` resumen. ← → mueven la línea de lectura, Inicio y Fin van a los extremos y Esc sale. Una región `aria-live="polite"` anuncia el mismo texto del tooltip. El puntero y el foco muestran el mismo tooltip.
- **Táctil:** un toque fija la línea de lectura y el tooltip en ese punto, y arrastrar la mueve. El tooltip no se cierra con `pointerleave`, sino con un toque fuera del gráfico. «Ver como tabla» sigue siendo la vía completa.

### 5.6 «Ver como tabla»

- Botón `⊞` de 28 px en el header del bloque, con `aria-pressed` y la etiqueta «Ver como tabla» / «Ver como gráfico».
- Sustituye el gráfico por una `<table>` en el mismo marco y con la misma altura mínima: `<caption>` oculto visualmente; encabezados de 12 px en minúsculas y `--muted`; cifras mono a la derecha; filas de 28 px con `--rule`. Las marcas de proyección y estimado aparecen como texto («≈», «proyectado»).
- La elección se recuerda por bloque durante la sesión.

### 5.7 Estados vacíos y de carga

- **El bloque vacío conserva su marco y su título.** Dentro, una línea de prompt en mono: `$ sin cuentas con saldo inicial` (en `--muted`) y debajo un enlace al paso que lo activa: «→ Añade tu primera cuenta». Sin ilustraciones ni emoji.
- Un **gráfico vacío** se dibuja: línea de cero, ejes y la frase en el centro.
- **Indicador sin dato:** «—» en `--faint` y el enlace corto («Añade tus pagos fijos»), como pide S8.
- **Un texto por acción,** el mismo en «Configura tu panel», en los bloques y en la franja: «Añade una cuenta», «Define tu ingreso planificado», «Fija tus límites», «Añade tus pagos fijos» y «Crea una meta». Si varias celdas de la franja dependen del mismo paso, solo la primera lleva el enlace y las demás muestran «—».
- **Estado vacío de un bloque con pestañas:** si el bloque no tiene datos, las pestañas desaparecen y queda un `<h2>` simple.
- **«Configura tu panel»** (S8): un bloque `CONFIGURA TU PANEL · 2/5` al principio del Resumen, con una lista de casillas `[x]` / `[ ]` en mono y una barra de progreso de bloques (`▰▰▱▱▱`) que muestra el porcentaje real. Desaparece al completarse.
- **Carga:** el diseño final con barras planas `--active` del tamaño real de cada valor, sin brillo animado ni saltos de maquetación.
- **Error:** dentro del bloque, en una línea: `! No se pudo cargar. Último dato: 09:14 · Reintentar`.

### 5.8 Gráficos (S5)

- **Mixto.** En el patrimonio y las velas de liquidez, línea fina de 1,5 px en `--text`. El tramo proyectado va punteado. Bajo la línea hay un desvanecido vertical del color de la línea, del 14 % al 0 %.
- En la cascada, los sparklines y el calendario se usan bloques: columnas de celdas de 4 px con 1 px de separación.
- Entre 3 y 5 líneas de rejilla horizontales, punteadas (`1 3`) en `--grid`. Sin eje Y dibujado. Marcas redondas por encima del máximo, en mono de 11 px `--faint`. Las etiquetas X no se giran.
- **«Hoy»** es una línea vertical ámbar de 1 px con la fecha arriba; es el único dato que toca el acento.
- Velas: la que sube es hueca con contorno `--c-ingreso`; la que baja, rellena de `--c-gasto`.
- Presupuesto (`BulletBar`): una pista de 8 px y radio 4, tan larga como el límite, con contorno de 1 px `--control` (≥ 3:1) para que se vea dónde acaba; con lo gastado en `--text` (`--c-gasto` rayado si excede). La media de 3 meses es una marca vertical de 1 px y la referencia 50/30/20 va en la cabecera de cada grupo.
- Mapa de categorías (`Treemap`): el área es el gasto. El tono indica el cambio frente a la media de 3 meses: sube un 10 % o más → tinte `--c-gasto` al 22 %; baja un 10 % o más → `--c-ingreso` al 22 %; si no, `--active`. El texto va en tinta y se separa con costuras de 2 px. Cada recuadro lleva ▲/▼ junto al nombre o al índice, aunque no quepa la línea de Δ, porque el tinte nunca va solo.

## 6. Movimiento

- **Duraciones:** 120 ms (hover, pulsado), 180 ms (tooltip, menú, subrayado de selección), 240 ms (hoja «Más», panel de alta, plegado de la barra lateral).
- **Curvas:** `cubic-bezier(.2,.8,.2,1)` al entrar y `ease-in` al salir. Solo se animan `transform` y `opacity`; el ancho de la barra lateral se anima con `grid-template-columns`.
- **Cifras que se escriben:** al cargar y al cambiar de período, la cifra principal y las de la franja se escriben de izquierda a derecha en unos 400 ms. Los caracteres ya escritos quedan fijos y los pendientes se muestran como `░`. El ancho no cambia porque los dígitos son tabulares. Ritmo escalonado de 40 ms entre celdas. Para lectores de pantalla, el valor final está en el DOM y la animación va en una capa `aria-hidden`.
- **Cambio de rango en un gráfico:** fundido cruzado de 180 ms; la línea no se interpola.
- **Cursor ▍** de la marca: parpadea a 1,06 s (`steps(1)`) y se detiene tras 3 ciclos.
- **`prefers-reduced-motion: reduce`:** sin escritura de cifras, sin parpadeo y sin desplazamientos; solo cambios de opacidad de 120 ms o instantáneos.
- **Ticker:** ver §5.1.

### 6.1 Movimiento moderno (ronda 3, 2026-12-01)

- **Navegación lateral:** al plegarse o desplegarse, el ancho cambia en 240 ms y las etiquetas aparecen con un fundido y 4 px de desplazamiento, escalonadas 20 ms. La píldora activa es un único elemento que se desliza (`transform: translateY`, 240 ms) a la sección nueva.
- **Barra inferior:** el indicador ámbar se desliza entre destinos (`translateX`, 240 ms) y el icono activo hace un leve rebote de escala (1 → 1,08 → 1, 180 ms). La hoja «Más» sube con `translateY` desde abajo (240 ms) y el fondo aparece en 180 ms. Se puede cerrar arrastrándola hacia abajo.
- **Cambio de sección:** View Transitions entre secciones cuando el navegador las admite (mejora progresiva). El contenido sale con un fundido de 120 ms y entra con un fundido más un ascenso de 8 px en 200 ms. El título de la sección se morfea con `view-transition-name`.
- **Gráficos al entrar:** la línea del patrimonio se dibuja con `stroke-dashoffset` en 600 ms. Las columnas de bloques de la cascada se llenan de abajo arriba, escalonadas 30 ms. Las barras de presupuesto y metas crecen desde 0 con `scaleX` en 400 ms. Solo ocurre la primera vez que el bloque entra en pantalla (`IntersectionObserver`).
- **Cifras:** sustituye a la escritura con `░`. Las cifras hacen un conteo suave hasta su valor (500 ms, `ease-out`), sin cambiar de ancho gracias a los dígitos tabulares. El valor final está siempre en el DOM.
- **Microinteracciones:** los botones se comprimen a escala .97 en 120 ms al pulsarlos. La píldora de rangos se desliza entre opciones. El toggletip y el tooltip aparecen con fundido y escala .96 → 1 desde su origen (160 ms). El borde del bloque se ilumina al pasar el ratón (180 ms).
- **`prefers-reduced-motion`:** todo lo anterior se reduce a fundidos de 120 ms o a cambios instantáneos. Sin trazado, crecimiento, conteo ni rebote.

## 7. Accesibilidad con teclado (resumen)

- Foco visible en todo: contorno de 2 px `--accent` con 2 px de separación (≥ 3:1 en ambos temas).
- Primer elemento de la página: el enlace «Saltar al contenido».
- El orden de tabulación sigue el orden visual: ticker (sin foco), navegación, fila del título y bloques. **Un solo orden de DOM para todos los anchos, sin `order` de CSS:** franja, patrimonio, cascada, presupuesto, calendario, categorías, posiciones y metas. En móvil, la cascada sube al segundo puesto (spec §3 actualizada).
- En móvil, `scroll-padding-top` cubre el ticker y la barra superior, y `scroll-padding-bottom` la barra inferior, para que el foco nunca quede tapado.
- Cuando un control tiene un nombre accesible distinto de su texto visible, ese nombre contiene el texto visible (WCAG 2.5.3): «Tema: oscuro» y no «Cambiar a tema claro».
- Los selectores de rango son grupos de botones con `aria-pressed`. Las pestañas Patrimonio | Liquidez son un `role="tablist"` con flechas.
- Ningún dato se transmite solo con color ni solo al pasar el ratón.

## 8. Encaje en Tailwind (corte 1)

1. `index.css`: los tokens como canales RGB en `:root` (oscuro) y en `:root[data-theme="light"]`, más `@media (prefers-color-scheme: light)` para `:root:not([data-theme="dark"])`. El tema sigue al sistema hasta que el usuario elige.
2. `tailwind.config.js`:
   ```js
   darkMode: ['selector', '[data-theme="dark"]'],
   theme: { extend: {
     colors: { ground: 'rgb(var(--ground) / <alpha-value>)', surface: …, raised: …, active: …, 'box-border': …, border: …, rule: …, control: …, text: …, muted: …, faint: …, accent: …,
               ingreso: …, gasto: …, neto: …, cambiario: …, ajuste: …, apertura: …, warn: … },
     fontFamily: { sans: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'], mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'] },
     fontSize: { meta: ['11px','16px'], label: ['12px','16px'], body: ['13px','20px'], fig: ['16px','22px'], kpi: ['20px','24px'], lead: ['28px','32px'] },
     borderRadius: { box: '14px', tip: '10px', ctl: '8px', row: '6px', chip: '6px', bar: '4px', sheet: '20px' },
     borderWidth: { box: '1.5px' },
   } }
   ```
   Los colores se usan por rol (`bg-ground`, `text-muted`, `stroke-gasto`) y nunca con las clases de la paleta de Tailwind (`gray-900`, `rose-400`), salvo dentro del ticker, que no se toca.
3. Componentes base del corte 1: `Shell` (barra lateral y barra inferior con «Más»), `Box` (bloque titulado con acciones y «ver como tabla»), `KpiStrip` y `ChartFrame` (escalas, tooltip, foco y tabla). El kit S5 se monta sobre `ChartFrame`.

## 9. Decisiones de interacción (huecos de la revisión EG)

- **Corte 1:** el Resumen muestra la franja con 3 indicadores (ingresos, gastos y saldo) y solo los bloques cuyos datos ya existen. Los demás no aparecen (C1.2). La barra inferior muestra solo los destinos construidos, sin «Más» mientras sean menos de cinco.
- **Carga y error** (§5.7) no tienen prototipo. Se aceptan en el corte 1 revisando el componente `Box` con datos simulados.
- **«+» / «+ Movimiento»:** abre el panel lateral de alta rápida (spec §3). **Campana:** abre el centro de alertas (S6), con la lista y la marca de leída.
- **Aviso de pago:** lo emite el servidor (S6, «pago en los próximos 3 días»); la interfaz solo lo pinta.
- **Tema e idioma:** se guardan en `localStorage`. Sin preferencia guardada, el tema sigue a `prefers-color-scheme` y el idioma a `navigator.language`.

## 10. Revisiones

| Fecha | Enfoque | Veredicto | Aplicados | Descartados |
|---|---|---|---|---|
| 2026-11-30 | Interfaz (pez dorado con criterios de impeccable) | Listo con cambios | Contradicciones del documento unificadas a la ronda 2 (§2, §3, §5.3–5.8, §8); un solo orden de DOM; enlaces de la franja sin `role` que los anule; glosario en toggletip; tooltip táctil; subtítulo como proyección; ▲/▼ en el treemap; `scroll-padding`; pestañas fuera del estado vacío; un texto por acción; contorno en las pistas; nombres accesibles que contienen el texto visible; huecos respondidos en §9 | Ninguno |
