const $ = id => document.getElementById(id);
let worker, index=0, pages=1, filename='', imported=false;
// R11: filas preparadas, duplicados marcados por el servidor y filas incluidas pese a ser duplicadas
let prepared=[], dupRows=new Set(), included=new Set(), previewOk=false;
let lang='es';try{lang=localStorage.getItem('app-lang')==='en'?'en':'es';}catch{}
const I18N={es:{account:'Cuenta destino (filas sin cuenta)',auto:'Automática (Principal de cada divisa)',include:'Incluir',dup:'Posible duplicado',fresh:'Nueva',incAll:'Incluir duplicados',excAll:'Excluir duplicados',checking:'Revisando duplicados…',summary:(n,d,x)=>`${n.toLocaleString('es-PE')} filas · ${d} posibles duplicados · ${x} se importarán`,rowErr:'No se puede importar: ',status:'Estado',noAccounts:'No se pudieron cargar las cuentas.',none:'No hay filas para importar.',done:n=>`${n} movimientos añadidos al presupuesto.`,confirm:n=>`¿Añadir ${n} movimientos de este archivo al presupuesto? Se conservarán los existentes.`},en:{account:'Target account (rows without account)',auto:'Automatic (Main account of each currency)',include:'Include',dup:'Possible duplicate',fresh:'New',incAll:'Include duplicates',excAll:'Exclude duplicates',checking:'Checking duplicates…',summary:(n,d,x)=>`${n.toLocaleString('en-US')} rows · ${d} possible duplicates · ${x} will be imported`,rowErr:'Cannot import: ',status:'Status',noAccounts:'Could not load accounts.',none:'There are no rows to import.',done:n=>`${n} transactions added to the budget.`,confirm:n=>`Add ${n} transactions from this file to the budget? Existing ones are kept.`}};
const L=()=>I18N[lang];
const applyLabels=()=>{$('account-label').textContent=L().account;$('account').options[0].textContent=L().auto;$('dup-include').textContent=L().incAll;$('dup-exclude').textContent=L().excAll;};
const API_URL = 'http://localhost:4000/api';
// Reutiliza el token JWT guardado por la app de presupuesto (mismo origen)
const authHeader=()=>{try{const s=JSON.parse(localStorage.getItem('tcs-session'));return s?.token?{Authorization:`Bearer ${s.token}`}:{};}catch{return {};}};
function status(text,error=false){$('status').textContent=text;$('status').classList.toggle('error',error);}
function busy(value){$('progress').hidden=!value;$('cancel').hidden=!value;$('file').disabled=value;}
function reset(clearFile=true){imported=false;prepared=[];dupRows=new Set();included=new Set();previewOk=false;$('dup-summary').textContent='';$('dup-summary').classList.remove('error');$('dup-actions').hidden=true;$('import').disabled=true;$('import-status').textContent='';$('return').hidden=true;worker?.terminate();worker=null;busy(false);$('head').replaceChildren();$('body').replaceChildren();const row=$('body').insertRow();row.insertCell().textContent='Selecciona un archivo para comenzar.';$('meta').textContent='Los datos aparecerán aquí después de la carga.';$('range').textContent='0 filas';$('caption').textContent='Vista previa';$('prev').disabled=$('next').disabled=$('clear').disabled=true;if(clearFile)$('file').value='';}
function load(file){
  reset(false);filename=file.name;
  if(!/\.(csv|ndjson)$/i.test(file.name)){status('Selecciona un archivo .csv o .ndjson.',true);return;}
  busy(true);$('clear').disabled=false;$('progress').value=0;status('Leyendo y procesando el archivo…');
  try{worker=new Worker('csv-worker.js');}catch{busy(false);status('No se pudo iniciar el Worker. Abre la página mediante un servidor HTTP.',true);return;}
  worker.onerror=()=>{worker?.terminate();busy(false);status('No se pudo procesar el archivo. Intenta con uno más pequeño.',true);};
  worker.onmessage=({data})=>{
    if(data.type==='import-error'){$('dup-summary').textContent=data.message;$('dup-summary').classList.add('error');return;}
    if(data.type==='import-data'){prepared=data.transactions;runPreview();return;}
    if(data.type==='progress'){$('progress').value=data.percent;return;}
    if(data.type==='error'){busy(false);status(data.message,true);worker.terminate();return;}
    if(data.type==='ready'){busy(false);status('Archivo cargado. Procesamiento completado en un Web Worker.');worker.postMessage({type:'prepare-import'});return;}
    if(data.type==='page'){
      index=data.index;pages=data.pages;$('head').replaceChildren();$('body').replaceChildren();
      const h=$('head').insertRow();if(previewOk){const th0=document.createElement('th');th0.scope='col';th0.textContent=L().status;h.append(th0);}data.headers.forEach(label=>{const th=document.createElement('th');th.scope='col';th.textContent=label;h.append(th);});
      data.rows.forEach((values,i)=>{const tr=$('body').insertRow();if(previewOk)statusCell(tr,index*50+i+1);values.forEach(value=>{const td=tr.insertCell();td.textContent=value;td.title=value;if(/^-?\d+(\.\d+)?$/.test(value))td.className='number';});});
      $('caption').textContent=filename;$('meta').textContent=`${data.total.toLocaleString('es-PE')} filas · ${data.headers.length} columnas · 50 filas por página`;
      $('range').textContent=data.total?`${index*50+1}–${Math.min((index+1)*50,data.total)} de ${data.total.toLocaleString('es-PE')} filas`:'0 filas de datos';
      $('prev').disabled=index===0;$('next').disabled=index+1>=pages;
    }
  };
  worker.postMessage({type:'load',file});
}
$('file').onchange=e=>{if(e.target.files[0])load(e.target.files[0]);};
$('prev').onclick=()=>worker?.postMessage({type:'page',index:index-1});$('next').onclick=()=>worker?.postMessage({type:'page',index:index+1});
$('clear').onclick=()=>{reset();status('Sin archivo cargado.');};$('cancel').onclick=()=>{reset();status('Carga cancelada.');};
window.addEventListener('pagehide',()=>worker?.terminate());

$('import').onclick=()=>{
  if (!worker || imported || !previewOk) return;
  const chosen=prepared.filter(t=>!dupRows.has(t.row)||included.has(t.row));
  if (!chosen.length) {$('import-status').textContent=L().none;return;}
  if (!window.confirm(L().confirm(chosen.length))) return;
  $('import').disabled=true;
  $('import-status').classList.remove('error','ok');
  $('import-status').textContent='Validando movimientos…';
  saveImport(chosen);
};
const defaultAccount=()=>{const v=$('account').value;return v?Number(v):undefined;};
function statusCell(tr,row){
  const td=tr.insertCell();
  if(!dupRows.has(row)){td.className='tag';td.textContent=L().fresh;return;}
  tr.className='dup';
  const label=document.createElement('label');const box=document.createElement('input');box.type='checkbox';box.checked=included.has(row);
  box.onchange=()=>{box.checked?included.add(row):included.delete(row);summary();};
  label.append(box,' '+L().dup+' · '+L().include);td.append(label);
}
function summary(){
  const x=prepared.length-[...dupRows].filter(r=>!included.has(r)).length;
  $('dup-summary').classList.remove('error');$('dup-summary').textContent=L().summary(prepared.length,dupRows.size,x);
  $('dup-actions').hidden=dupRows.size===0;
  $('import').disabled=imported||x===0;
}
// R11: el servidor valida el lote (cuenta, categoría) y marca los duplicados; no escribe nada
let previewSeq=0; // solo la revisión más reciente actualiza la vista
async function runPreview(){
  const seq=++previewSeq;
  previewOk=false;$('import').disabled=true;$('dup-summary').classList.remove('error');$('dup-summary').textContent=L().checking;
  try{
    const response=await fetch(`${API_URL}/transactions/import/preview`,{method:'POST',headers:{'Content-Type':'application/json',...authHeader()},body:JSON.stringify({transactions:prepared,default_account_id:defaultAccount()})});
    if(response.status===401)throw Error('Sesión no válida o expirada: inicia sesión de nuevo en el presupuesto.');
    const result=await response.json();
    if(seq!==previewSeq)return;
    if(!response.ok)throw Error(result.error||'No se pudo revisar el archivo.');
    previewOk=true;
    dupRows=new Set(result.rows.filter(r=>r.duplicate).map(r=>r.row));
    included=new Set();
    summary();
  }catch(error){if(seq!==previewSeq)return;dupRows=new Set();included=new Set();$('dup-summary').classList.add('error');$('dup-summary').textContent=L().rowErr+error.message;$('dup-actions').hidden=true;}
  worker?.postMessage({type:'page',index});
}
async function loadAccounts(){
  try{
    const response=await fetch(`${API_URL}/accounts`,{headers:authHeader()});
    if(!response.ok)throw Error();
    (await response.json()).filter(a=>!a.archived).forEach(a=>{const o=document.createElement('option');o.value=a.id;o.textContent=`${a.name} (${a.currency})`;$('account').append(o);});
  }catch{$('import-status').textContent=L().noAccounts;}
}
$('account').onchange=()=>{if(prepared.length)runPreview();};
$('dup-include').onclick=()=>{included=new Set(dupRows);summary();worker?.postMessage({type:'page',index});};
$('dup-exclude').onclick=()=>{included=new Set();summary();worker?.postMessage({type:'page',index});};
applyLabels();loadAccounts();
async function saveImport(transactions) {
  // Evita cambiar el archivo mientras el servidor procesa la transacción.
  $('file').disabled=$('clear').disabled=$('prev').disabled=$('next').disabled=true;
  try {
    const response=await fetch(`${API_URL}/transactions/import`, {method:'POST',headers:{'Content-Type':'application/json',...authHeader()},body:JSON.stringify({transactions,default_account_id:defaultAccount()})});
    if(response.status===401)throw Error('Sesión no válida o expirada: inicia sesión de nuevo en el presupuesto.');
    const result=await response.json();
    if(!response.ok)throw Error(result.error || 'No se pudo importar el archivo.');
    imported=true;
    $('import-status').classList.add('ok');$('import-status').textContent=L().done(result.imported);
    $('return').hidden=false;
  } catch(error) {
    $('import-status').classList.add('error');$('import-status').textContent=error.message+' Revisa el presupuesto antes de reintentar si hubo un problema de conexión.';
  } finally {
    $('import').disabled=imported||!previewOk;
    $('file').disabled=$('clear').disabled=false;
    $('prev').disabled=index===0;$('next').disabled=index+1>=pages;
  }
}
