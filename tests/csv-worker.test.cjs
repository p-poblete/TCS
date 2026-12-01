const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(__dirname+'/../tcs_budget_app/client/public/visor-csv/csv-worker.js','utf8');
async function parse(text,name='datos.csv',index=0){
 const messages=[];const ctx=vm.createContext({TextDecoder,postMessage:m=>messages.push(m),self:{}});vm.runInContext(source,ctx);
 await ctx.self.onmessage({data:{type:'load',file:new File([text],name)}});
 if(index)await ctx.self.onmessage({data:{type:'page',index}});
 return JSON.parse(JSON.stringify(messages));
}
test('CSV: BOM, comillas escapadas, coma y salto dentro de una celda',async()=>{
 const result=await parse('\uFEFFid,description\r\n1,"Café, \"\"especial\"\"\npara llevar"\r\n');
 assert.deepEqual(result.at(-1).rows,[['1','Café, "especial"\npara llevar']]);
});
test('Punto y coma y celdas vacías',async()=>assert.deepEqual((await parse('a;b;c\n1;;3\n')).at(-1).rows,[['1','','3']]));
test('Rechaza columnas inconsistentes, UTF-8 inválido y comillas sin cerrar',async()=>{
 for(const input of ['a,b\n1,2,3','a,b\n1,"ab',new Uint8Array([0xff])])assert.equal((await parse(input)).at(-1).type,'error');
});
test('Archivo vacío y solo encabezados',async()=>{
 assert.equal((await parse('')).at(-1).type,'error');assert.equal((await parse('a,b\n')).at(-1).total,0);
});
test('NDJSON anterior y paginación de 50 filas',async()=>{
 const text=Array.from({length:123},(_,i)=>JSON.stringify({id:i,description:'Prueba'})).join('\n');
 const page=(await parse(text,'gastos.ndjson',2)).at(-1);assert.equal(page.total,123);assert.equal(page.rows.length,23);assert.equal(page.rows[0][0],'100');
});
test('CSV generado por stream compatible',async()=>{
 const text=fs.readFileSync(__dirname+'/../tcs_budget_app/client/public/visor-csv/ejemplo.csv');
 const page=(await parse(text)).at(-1);assert.equal(page.total,24);assert.equal(page.headers.length,8);assert.ok(page.rows.every(r=>r[5]==='expense'));
});
