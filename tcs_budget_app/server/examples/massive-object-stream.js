const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createWriteStream } = require('node:fs');
const { mkdir, stat } = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

// Un generador entrega objetos bajo demanda: nunca construye el array completo.
function* generateTransactions(count) {
  const categories = ['needs', 'wants', 'savings'];
  for (let id = 1; id <= count; id++) {
    const income = id % 5 === 0;
    const amount = (100 + (id % 50000)) / 100;
    yield {
      id,
      description: `Movimiento ficticio ${id}`,
      amount, // Igual que en el repositorio: monto normalizado en PEN.
      originalAmount: amount,
      currency: 'PEN',
      type: income ? 'income' : 'expense',
      category: income ? 'savings' : categories[(id - 1) % categories.length],
      date: new Date(Date.UTC(2026, 0, 1) + (id % 365) * 86400000).toISOString()
    };
  }
}

async function main() {
  const count = Number(process.argv[2] ?? 1_000_000);
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error('La cantidad debe ser un entero positivo seguro.');
  }
  const outputPath = path.resolve(process.argv[3] ?? path.join(__dirname,
    'output', `gastos-${count}-${Date.now()}.ndjson`));
  await mkdir(path.dirname(outputPath), { recursive: true });

  const csv = path.extname(outputPath).toLowerCase() === '.csv';
  const fields = ['id', 'description', 'amount', 'originalAmount', 'currency', 'type', 'category', 'date'];
  const csvCell = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  let headerWritten = false;

  let processed = 0;
  let exported = 0;
  let totalCents = 0;
  let sampledHeapPeak = 0;
  const sampleMemory = () => {
    sampledHeapPeak = Math.max(sampledHeapPeak, process.memoryUsage().heapUsed);
  };
  const mib = (bytes) => (bytes / 1024 / 1024).toFixed(2);
  sampleMemory();
  const started = performance.now();

  const expenses = new Transform({
    objectMode: true,
    highWaterMark: 16,
    transform(transaction, encoding, callback) {
      processed++;
      if (processed % 10000 === 0) sampleMemory();
      if (processed % 100000 === 0) {
        console.log(`Procesadas: ${processed.toLocaleString('es-PE')}`);
      }
      if (transaction.type !== 'expense') return callback();
      exported++;
      totalCents += Math.round(transaction.amount * 100);
      callback(null, transaction);
    }
  });

  const serialize = new Transform({
    writableObjectMode: true, // Recibe objetos; entrega texto al archivo.
    writableHighWaterMark: 16,
    readableHighWaterMark: 64 * 1024,
    transform(transaction, encoding, callback) {
      if (!csv) return callback(null, JSON.stringify(transaction) + '\n');
      const header = headerWritten ? '' : fields.join(',') + '\n';
      headerWritten = true;
      callback(null, header + fields.map(key => csvCell(transaction[key])).join(',') + '\n');
    }
  });

  // wx evita sobrescribir un archivo existente. En caso de error puede quedar
  // un archivo parcial; solo el resumen final confirma que terminó la exportación.
  await pipeline(
    Readable.from(generateTransactions(count), { objectMode: true, highWaterMark: 16 }),
    expenses,
    serialize,
    createWriteStream(outputPath, { flags: 'wx', highWaterMark: 64 * 1024 })
  );

  sampleMemory();
  const elapsed = (performance.now() - started) / 1000;
  const file = await stat(outputPath);
  console.log(JSON.stringify({
    archivo: outputPath,
    procesadas: processed,
    gastosExportados: exported,
    ingresosOmitidos: processed - exported,
    totalGastosPEN: totalCents / 100,
    archivoMiB: Number(mib(file.size)),
    segundos: Number(elapsed.toFixed(2)),
    heapMaximoMuestreadoMiB: Number(mib(sampledHeapPeak)),
    rssMaximoProcesoMiB: Number((process.resourceUsage().maxRSS / 1024).toFixed(2))
  }, null, 2));
}

main().catch((error) => {
  console.error('Exportación fallida:', error.message);
  process.exitCode = 1;
});
