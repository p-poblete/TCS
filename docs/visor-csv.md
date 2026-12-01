# Importación CSV al presupuesto con Web Workers

## Ejecución del proyecto

Desde `tcs_budget_app/server`: `npm install` y `npm run dev` (API en 4000).
Desde `tcs_budget_app/client`: `npm install` y `npm run dev` (cliente Vite en 5173).

En Presupuestos, abrir Opciones → Importar archivo. La ruta es `/visor-csv/index.html`; Vite redirige la ruta corta `/visor-csv/`.

1. Seleccionar un archivo CSV o NDJSON local.
2. Revisar el contenido en la tabla HTML, paginada de 50 en 50 filas.
3. Pulsar «Importar al presupuesto» y confirmar la incorporación.
4. Pulsar «Ver presupuesto actualizado». El historial, ingresos, gastos, saldo y distribución 50/30/20 se recalculan con los nuevos movimientos.

La importación añade movimientos y conserva los existentes. No sustituye el presupuesto. Una nueva importación del mismo archivo duplica los movimientos; el botón queda deshabilitado después de completar una importación para evitar dobles clics.

## Formato

Columnas requeridas: `description`, `amount`, `currency`, `type`; para gastos, `category` es obligatoria.

- `type`: `income` o `expense`.
- `category`: `needs`, `wants` o `savings`.
- `amount`: número positivo finito, punto decimal.
- `currency`: código admitido por el servicio de divisas.
- `date`: opcional, fecha ISO 8601 con hora; si falta se usa la fecha de importación.
- Los archivos exportados por Opciones → Exportar CSV conservan `originalAmount` y `originalCurrency`. Al importarlos, se priorizan esos valores para evitar convertir dos veces el monto. Los IDs del archivo se ignoran y SQLite asigna nuevos IDs.

Máximo 200 MB y 100 columnas para visualizar. Máximo 10 000 movimientos y 5 MB JSON por petición para guardar en el presupuesto. El archivo completo debe pasar la validación del servidor: si falla una fila, conversión o escritura, no se guarda ningún movimiento del lote.

## Web Worker

`app.js` crea `new Worker('csv-worker.js')` y envía el archivo con `postMessage`. El Worker lee `File.stream()` por bloques, decodifica UTF-8 y analiza CSV con coma o punto y coma, BOM, comillas escapadas y saltos de línea dentro de comillas. También acepta el NDJSON del generador anterior.

El Worker conserva las filas y devuelve solo la página visible. Al confirmar, prepara los objetos de importación y los envía al hilo principal. El hilo principal dibuja la tabla usando `textContent` y envía un único POST a `/api/transactions/import`. El backend valida todos los objetos y usa una transacción SQLite para incorporar el lote de forma atómica. No se puede acceder al DOM desde el Worker.

El análisis es local hasta la confirmación. Las filas se conservan en memoria del Worker; el tamaño en memoria puede superar el archivo. Se soportan saltos LF y CRLF, no Excel binario ni CSV antiguo con solo CR. Cancelar o limpiar termina el Worker. No hay botón de carga de ejemplo.

## Compatibilidad con streams

El generador anterior sigue exportando NDJSON por defecto y CSV cuando el destino acaba en `.csv`:

```sh
node tcs_budget_app/server/examples/massive-object-stream.js 1000 /tmp/gastos.csv
node tcs_budget_app/server/examples/massive-object-stream.js 1000 /tmp/gastos.ndjson
```

Ambos formatos pueden incorporarse al presupuesto. El generador conserva el filtro de gastos y la protección contra sobrescritura.

## Verificaciones y entrega

- `node --test tests/csv-worker.test.cjs tests/import-budget.test.cjs`: 10 pruebas correctas. Incluyen parser, NDJSON, paginación, monedas originales, fechas, recálculo, conservación de datos y rollback ante filas o conversiones inválidas.
- `npm run build --prefix tcs_budget_app/client`: correcto.
- Navegador real: selección CSV, confirmación, guardado mediante API en base aislada y regreso al presupuesto. La muestra incluida contiene 24 gastos ficticios por S/ 27.60. El resumen comprobado muestra ingresos S/ 0.00, gastos S/ 27.60 y saldo −S/ 27.60. Se verificó el hash de la base local antes y después.
- PDF actualizado con importación completada en escritorio, tablet y móvil, más presupuesto con historial y totales. ZIP incluye fuentes, pruebas, instrucciones y PDF; excluye SQLite local, secretos y node_modules.
- Los scripts de capturas en `entregables/` usan Chromium, Node 22+, Pillow y el helper CDP de la habilidad de diseño instalado en este equipo. Para regenerar las cuatro páginas, inicia la API en 4000 con `TCS_DB_PATH` apuntando a una base temporal vacía, inicia Vite y ejecuta `TCS_EVIDENCE_URL=http://127.0.0.1:5173 python3 entregables/generar-evidencias.py` desde la raíz del proyecto.
- Se conserva la tipografía de sistema del proyecto; no se incorporan fuentes externas. Dirección de la vista de carga: Achromatic ledger, semilla 787078151, excepción tipográfica documentada.
