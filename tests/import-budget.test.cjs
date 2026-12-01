const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const os=require('node:os');const path=require('node:path');
const temp=mkdtempSync(path.join(os.tmpdir(),'tcs-import-'));
process.env.TCS_DB_PATH=path.join(temp,'test.db');
const rates=require('../tcs_budget_app/server/src/services/ratesService');
const db0=require('../tcs_budget_app/server/src/database/db');
for(const[q,r]of Object.entries({USD:1,PEN:3.5}))db0.prepare("INSERT INTO fx_rates VALUES('2025-12-01','USD',?,?)").run(q,r); // tasa simulada (sin EUR)
const service=require('../tcs_budget_app/server/src/services/budgetService');
const repo=require('../tcs_budget_app/server/src/repositories/transactionRepository');
const db=require('../tcs_budget_app/server/src/database/db');
const users=require('../tcs_budget_app/server/src/repositories/userRepository');
const U=users.create('importador','hash-ficticio').id;
test('Importa, conserva datos y fechas y recalcula usando moneda original',()=>{
 service.addTransaction(U,{description:'Existente',amount:100,currency:'PEN',type:'income'});
 service.importTransactions(U,[{description:'Comida',amount:'999',originalAmount:'10',originalCurrency:'USD',currency:'PEN',type:'expense',category:'needs',date:'2026-01-02T00:00:00.000Z'}]);
 const result=service.getBudgetSummary(U,'PEN');assert.equal(result.transactions.length,2);assert.equal(result.totalExpenses,35);assert.equal(result.balance,65);
 const imported=result.transactions.find(x=>x.description==='Comida');assert.equal(imported.originalAmount,10);assert.equal(imported.originalCurrency,'USD');assert.equal(imported.date,'2026-01-02T00:00:00.000Z');
});
test('Una fila inválida impide importar todo el lote',()=>{
 const count=repo.getAll(U).length;
 assert.throws(()=>service.importTransactions(U,[{description:'Valido',amount:2,currency:'PEN',type:'income'},{description:'Invalido',amount:'Infinity',currency:'PEN',type:'expense'}]),/Movimiento 2/);
 assert.equal(repo.getAll(U).length,count);
});
test('Fallo de conversión revierte las escrituras anteriores del lote',()=>{
 const count=repo.getAll(U).length;
 assert.throws(()=>service.importTransactions(U,[{description:'Valido',amount:2,currency:'PEN',type:'income'},{description:'Sin tasa',amount:2,currency:'EUR',type:'income'}]));
 assert.equal(repo.getAll(U).length,count);
});
test('Rechaza archivos vacíos y fechas inválidas',()=>{
 assert.throws(()=>service.importTransactions(U,[]));
 assert.throws(()=>service.importTransactions(U,[{description:'A',amount:2,currency:'PEN',type:'income',date:'ayer'}]),/fecha/);
});
test('Los movimientos de un usuario no son visibles ni editables por otro',()=>{
 const otro=users.create('otro','hash-ficticio').id;
 const propio=service.addTransaction(U,{description:'Privado',amount:5,currency:'PEN',type:'income'});
 assert.equal(service.getBudgetSummary(otro,'PEN').transactions.length,0);
 assert.throws(()=>service.updateTransaction(otro,propio.id,{description:'X',amount:1,currency:'PEN',type:'income'}),/no encontrada/);
 assert.throws(()=>service.deleteTransaction(otro,propio.id),/no encontrada/);
 assert.ok(repo.getAll(U).some(t=>t.description==='Privado'));
});
process.on('exit',()=>{db.close();rmSync(temp,{recursive:true,force:true});});
