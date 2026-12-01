# Streams de objetos en Node.js

Un stream permite procesar datos por partes. Con `objectMode: true`, cada parte
puede ser un objeto JavaScript, en vez de una cadena o un Buffer. `null` se reserva
para indicar el final de un Readable.

Las etapas habituales son `Readable` (origen), `Transform` (filtrado o transformación)
y `Writable` (destino). `pipeline()` conecta las etapas, propaga errores y coordina
la contrapresión: si el destino tarda, se frena la producción según los búferes.
En modo objeto, `highWaterMark` cuenta objetos, no bytes; es un umbral de búfer,
no un límite estricto de memoria.

## Alternativas para la aplicación de presupuestos

| Ejemplo | Flujo | Dificultad |
| --- | --- | --- |
| Reporte de gastos | Transacciones → filtrar gastos → sumar e imprimir | Baja; recomendado para la actividad |
| Exportar movimientos | Filas SQLite → objetos → serializar NDJSON → archivo | Media; útil para descargar el historial |
| Importar movimientos | Leer NDJSON por líneas → parsear y validar objetos → guardar | Media; requiere decidir qué hacer con registros inválidos y duplicados |
| Alertas por categoría | Transacciones → acumular por categoría → avisar al superar objetivos 50/30/20 | Media; necesita ingresos y un período definido |

En la app, `transactionRepository.getAll()` usa `stmt.all()` y carga todos los
registros. Envolver ese array en `Readable.from()` sirve para aprender, pero no
evita esa carga inicial. Una exportación grande debería obtener las filas mediante
un iterador o paginación. Un stream tampoco vuelve asíncronas las consultas de
`better-sqlite3`.

La aplicación usa Socket.IO para actualizaciones en tiempo real. Emitir objetos
por Socket.IO no demuestra por sí solo los streams de `node:stream`.

## Demo incluida

Desde la raíz del proyecto:

```bash
node tcs_budget_app/server/examples/object-stream.js
```

No requiere instalar dependencias, arrancar Express ni acceder a la base de datos.
Usa objetos ficticios compatibles con los campos de las transacciones y montos
ya expresados en PEN. Su fuente es un array pequeño en memoria, apropiado para
mostrar la API; no demuestra una reducción de memoria de extremo a extremo.

```text
Alimentos: S/ 120.00
Cine: S/ 35.00
Ahorro mensual: S/ 200.00
Total de gastos: S/ 355.00
```

`Readable.from()` entrega los objetos, `Transform` omite ingresos y `Writable`
consume los gastos. Los callbacks indican cuándo terminó de procesarse cada
objeto; `pipeline()` devuelve una promesa que permite detectar la finalización
o capturar un error. La suma usa céntimos enteros para estos datos de dos decimales.

Para exportar por HTTP o a un archivo, primero hay que serializar los objetos:
por ejemplo, `JSON.stringify(objeto) + '\n'` produce NDJSON. En ese paso se puede
usar un Transform con `writableObjectMode: true` y salida de texto. Los bloques
de red no equivalen necesariamente a líneas completas: el receptor debe
recomponerlas antes de parsear JSON.

## Demo con datos masivos

```bash
# Desde la raíz de TCS; por defecto genera un millón de transacciones.
node tcs_budget_app/server/examples/massive-object-stream.js

# Cantidad y archivo de destino opcionales:
node tcs_budget_app/server/examples/massive-object-stream.js 1000000 /tmp/gastos-demo.ndjson
```

La salida predeterminada se guarda en `server/examples/output/` dentro de
`tcs_budget_app`, con nombre fechado y excluida de Git. Un destino existente
produce un error en vez de sobrescribirse. Un fallo puede dejar un archivo parcial;
el resumen final solo aparece si el pipeline termina correctamente.

### Flujo para explicar en clase

1. `function* generateTransactions()` crea una transacción ficticia por petición.
2. `Readable.from()` convierte el generador en un stream de objetos.
3. Un `Transform` con `objectMode: true` filtra ingresos y conserva gastos.
4. Otro `Transform` recibe objetos y entrega una línea JSON por movimiento.
5. `createWriteStream()` escribe el archivo NDJSON por partes.

Cada quinto movimiento es un ingreso: de un millón de transacciones se exportan
800 000 gastos. Se mantienen los campos de la app, con montos normalizados en PEN
y categorías `needs`, `wants` y `savings`. No se consulta SQLite ni el proveedor
de tasas: la carga es totalmente ficticia y reproducible.

La contrapresión de `pipeline()` hace que el generador avance al ritmo del destino.
Los umbrales son 16 objetos en las etapas de objetos y 64 KiB en la salida de
texto/archivo. Son umbrales por búfer; no son el consumo total ni un límite estricto
de memoria. No se acumulan todas las transacciones ni todo el JSON en memoria.

### Resultado observado

Ejecución local con Node.js v24.18.0, un millón de movimientos:

| Métrica | Resultado |
| --- | --- |
| Movimientos procesados | 1 000 000 |
| Gastos exportados y líneas NDJSON | 800 000 |
| Ingresos omitidos | 200 000 |
| Total de gastos | S/ 200 800 000.00 |
| Tamaño del archivo | 140.39 MiB |
| Tiempo del pipeline | 3.01 segundos |
| Máximo heap muestreado | 31.18 MiB |
| Máximo RSS del proceso | 124.89 MiB |

Los resultados varían según máquina y carga. El heap se muestrea al inicio,
cada 10 000 objetos y al final, por lo que puede omitir picos intermedios. El RSS
máximo se obtiene de `process.resourceUsage().maxRSS` (KiB en Node.js) e incluye
memoria del proceso más allá del heap JavaScript. El tiempo no incluye una
garantía de persistencia física mediante fsync. No se realizó una comparación
contra una implementación que acumule todo en un array.

Verificación independiente: lectura del archivo línea por línea, parseo de los
800 000 objetos, comprobación de identificadores crecientes, tipos, categorías,
moneda, montos y suma. También se comprobó el rechazo de una cantidad cero y
de un destino existente.

Para la exposición: «Procesamos un millón de objetos sin construir un array
completo. Los streams filtran y serializan cada movimiento, mientras la
contrapresión adapta la producción a la escritura del archivo».

## Fuentes oficiales

- [Node.js: modo objeto](https://nodejs.org/api/stream.html#object-mode)
- [Node.js: Readable.from](https://nodejs.org/api/stream.html#streamreadablefromiterable-options)
- [Node.js: pipeline con promesas](https://nodejs.org/api/stream.html#streampipelinesource-transforms-destination-options)
- [Node.js: buffering y highWaterMark](https://nodejs.org/api/stream.html#buffering)
- [Node.js: medición de memoria](https://nodejs.org/docs/latest-v24.x/api/process.html#processmemoryusage)
- [Node.js: resourceUsage](https://nodejs.org/docs/latest-v24.x/api/process.html#processresourceusage)
