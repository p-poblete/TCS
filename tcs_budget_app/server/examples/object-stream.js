const { Readable, Transform, Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

// Datos ficticios con el formato del repositorio: amount ya está en PEN.
const transactions = [
  { id: 1, description: 'Sueldo', amount: 2500, type: 'income', category: 'savings' },
  { id: 2, description: 'Alimentos', amount: 120, type: 'expense', category: 'needs' },
  { id: 3, description: 'Cine', amount: 35, type: 'expense', category: 'wants' },
  { id: 4, description: 'Ahorro mensual', amount: 200, type: 'expense', category: 'savings' }
];

async function main() {
  const source = Readable.from(transactions, { objectMode: true });

  const onlyExpenses = new Transform({
    objectMode: true,
    transform(transaction, encoding, callback) {
      // callback(null, objeto) envía el objeto; callback() lo omite.
      if (transaction.type === 'expense') callback(null, transaction);
      else callback();
    }
  });

  let totalCents = 0;
  const report = new Writable({
    objectMode: true,
    write(transaction, encoding, callback) {
      totalCents += Math.round(transaction.amount * 100);
      console.log(`${transaction.description}: S/ ${transaction.amount.toFixed(2)}`);
      callback();
    },
    final(callback) {
      console.log(`Total de gastos: S/ ${(totalCents / 100).toFixed(2)}`);
      callback();
    }
  });

  await pipeline(source, onlyExpenses, report);
}

main().catch((error) => {
  console.error('Error al procesar las transacciones:', error.message);
  process.exitCode = 1;
});
