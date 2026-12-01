const $ = id => document.getElementById(id);
let worker, index=0, pages=1, filename='', imported=false;
const API_URL = 'http://localhost:4000/api';
// Reutiliza el token JWT guardado por la app de presupuesto (mismo origen)
const authHeader=()=>{try{const s=JSON.parse(localStorage.getItem('tcs-session'));return s?.token?{Authorization:`Bearer ${s.token}`}:{};}catch{return {};}};
function status(text,error=false){$('status').textContent=text;$('status').classList.toggle('error',error);}
function busy(value){$('progress').hidden=!value;$('cancel').hidden=!value;$('file').disabled=value;}
function reset(clearFile=true){imported=false;$('import').disabled=true;$('import-status').textContent='';$('return').hidden=true;worker?.terminate();worker=null;busy(false);$('head').replaceChildren();$('body').replaceChildren();const row=$('body').insertRow();row.insertCell().textContent='Selecciona un archivo para comenzar.';$('meta').textContent='Los datos aparecerán aquí después de la carga.';$('range').textContent='0 filas';$('caption').textContent='Vista previa';$('prev').disabled=$('next').disabled=$('clear').disabled=true;if(clearFile)$('file').value='';}
function load(file){
  reset(false);filename=file.name;
  if(!/\.(csv|ndjson)$/i.test(file.name)){status('Selecciona un archivo .csv o .ndjson.',true);return;}
  busy(true);$('clear').disabled=false;$('progress').value=0;status('Leyendo y procesando el archivo…');
  try{worker=new Worker('csv-worker.js');}catch{busy(false);status('No se pudo iniciar el Worker. Abre la página mediante un servidor HTTP.',true);return;}
  worker.onerror=()=>{worker?.terminate();busy(false);status('No se pudo procesar el archivo. Intenta con uno más pequeño.',true);};
  worker.onmessage=({data})=>{
    if(data.type==='import-error'){$('import-status').textContent=data.message;$('import').disabled=false;return;}
    if(data.type==='import-data'){saveImport(data.transactions);return;}
    if(data.type==='progress'){$('progress').value=data.percent;return;}
    if(data.type==='error'){busy(false);status(data.message,true);worker.terminate();return;}
    if(data.type==='ready'){busy(false);status('Archivo cargado. Procesamiento completado en un Web Worker.');return;}
    if(data.type==='page'){
      $('import').disabled=imported || data.total===0 || data.total>10000;
      index=data.index;pages=data.pages;$('head').replaceChildren();$('body').replaceChildren();
      const h=$('head').insertRow();data.headers.forEach(label=>{const th=document.createElement('th');th.scope='col';th.textContent=label;h.append(th);});
      data.rows.forEach(values=>{const tr=$('body').insertRow();values.forEach(value=>{const td=tr.insertCell();td.textContent=value;td.title=value;if(/^-?\d+(\.\d+)?$/.test(value))td.className='number';});});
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
  if (!worker || imported) return;
  if (!window.confirm('¿Añadir los movimientos de este archivo al presupuesto? Se conservarán los existentes.')) return;
  $('import').disabled=true;
  $('import-status').textContent='Validando movimientos…';
  worker.postMessage({type:'prepare-import'});
};
async function saveImport(transactions) {
  // Evita cambiar el archivo mientras el servidor procesa la transacción.
  $('file').disabled=$('clear').disabled=$('prev').disabled=$('next').disabled=true;
  try {
    const response=await fetch(`${API_URL}/transactions/import`, {method:'POST',headers:{'Content-Type':'application/json',...authHeader()},body:JSON.stringify({transactions})});
    if(response.status===401)throw Error('Sesión no válida o expirada: inicia sesión de nuevo en el presupuesto.');
    const result=await response.json();
    if(!response.ok)throw Error(result.error || 'No se pudo importar el archivo.');
    imported=true;
    $('import-status').textContent=`${result.imported} movimientos añadidos al presupuesto.`;
    $('return').hidden=false;
  } catch(error) {
    $('import-status').textContent=error.message+' Revisa el presupuesto antes de reintentar si hubo un problema de conexión.';
  } finally {
    $('import').disabled=imported;
    $('file').disabled=$('clear').disabled=false;
    $('prev').disabled=index===0;$('next').disabled=index+1>=pages;
  }
}
