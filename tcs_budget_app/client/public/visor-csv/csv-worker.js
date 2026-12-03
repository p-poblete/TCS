// El Worker conserva los datos y entrega únicamente la página visible al DOM.
let rows = [], headers = [];
const PAGE = 50;
function page(index) {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  index = Math.max(0, Math.min(index, pages - 1));
  postMessage({type:'page', headers, rows:rows.slice(index*PAGE,(index+1)*PAGE), total:rows.length, index, pages});
}
self.onmessage = async ({data}) => {
  if(data.type === 'page') return page(data.index);
  if(data.type === 'prepare-import') {
    if (!rows.length || rows.length > 10000) return postMessage({type:'import-error', message:'Importa entre 1 y 10 000 movimientos por archivo.'});
    const required = ['description', 'type', 'currency'];
    if (required.some(key => !headers.includes(key)) || (!headers.includes('amount') && !headers.includes('originalAmount'))) {
      return postMessage({type:'import-error', message:'Faltan columnas: description, amount (u originalAmount), currency y type. Los gastos necesitan category.'});
    }
    const fields = ['description', 'amount', 'originalAmount', 'originalCurrency', 'currency', 'type', 'category', 'date', 'account', 'category_name'];
    // `row` = número de fila de datos del archivo (1 = primera fila tras el encabezado); el servidor lo usa al indicar errores.
    return postMessage({type:'import-data', transactions: rows.map((values, i) => ({row: i + 1, ...Object.fromEntries(fields.filter(key => headers.includes(key)).map(key => [key, values[headers.indexOf(key)]]))}))});
  }
  try {
    rows = []; headers = [];
    const file = data.file;
    if (!file.size) throw Error('El archivo está vacío.');
    if (file.size > 200*1024*1024) throw Error('El archivo supera los 200 MB.');
    const ndjson = /\.ndjson$/i.test(file.name);
    const reader = file.stream().getReader();
    const decoder = new TextDecoder('utf-8', {fatal:true});
    let bytes=0, record=[], cell='', quoted=false, pendingQuote=false, afterQuote=false, line='', delimiter=null, first=true;
    let probe='';
    function finishRow() {
      record.push(cell); cell=''; afterQuote=false;
      if (record.some(v=>v.trim()!=='')) {
        if (!headers.length) {
          headers=record.map((v,i)=>v.trim() || `Columna ${i+1}`);
          if(headers.length>100) throw Error('Máximo 100 columnas.');
        } else {
          if(record.length!==headers.length) throw Error(`La fila ${rows.length+2} tiene ${record.length} columnas; se esperaban ${headers.length}.`);
          rows.push(record);
        }
      }
      record=[];
    }
    function csv(text) {
      for (const char of text) {
        if(quoted) {
          if(pendingQuote) {
            if(char==='"') {cell+='"';pendingQuote=false;continue;}
            quoted=false;pendingQuote=false;afterQuote=true;
          } else {if(char==='"') pendingQuote=true;else cell+=char;continue;}
        }
        if(char===delimiter){record.push(cell);cell='';afterQuote=false;}
        else if(char==='\n'){finishRow();}
        else if(char==='\r'){}
        else if(char==='"' && cell==='' && !afterQuote){quoted=true;}
        else {if(afterQuote || char==='"') throw Error('Comillas no válidas en el CSV.');cell+=char;}
      }
    }
    function jsonLine(text) {
      if(!text.trim()) return;
      const obj=JSON.parse(text);
      if(!obj || Array.isArray(obj) || typeof obj!=='object') throw Error('Cada línea NDJSON debe contener un objeto.');
      if(!headers.length) headers=Object.keys(obj);
      if(!headers.length || headers.length>100 || Object.keys(obj).some(k=>!headers.includes(k))) throw Error('Las columnas NDJSON deben ser consistentes (máximo 100).');
      rows.push(headers.map(k=>obj[k]==null?'':typeof obj[k]==='object'?JSON.stringify(obj[k]):String(obj[k])));
    }
    function consume(text, final=false) {
      if(first && text.length){text=text.replace(/^\uFEFF/,'');first=false;}
      if(ndjson){line+=text;let i;while((i=line.indexOf('\n'))>=0){jsonLine(line.slice(0,i));line=line.slice(i+1);}if(final)jsonLine(line);return;}
      if(delimiter===null){
        probe+=text;
        // Busca el primer registro completo, respetando comillas en encabezados.
        let q=false,end=-1;
        for(let i=0;i<probe.length;i++){if(probe[i]==='"'){if(q && probe[i+1]==='"'){i++;continue;}q=!q;}if(probe[i]==='\n'&&!q){end=i;break;}}
        if(end<0&&!final)return;
        const header=probe.slice(0,end<0?undefined:end);let comma=0,semi=0;q=false;
        for(let i=0;i<header.length;i++){if(header[i]==='"'){if(q&&header[i+1]==='"'){i++;continue;}q=!q;}else if(!q){if(header[i]===',')comma++;if(header[i]===';')semi++;}}
        delimiter=semi>comma?';':',';text=probe;probe='';
      }
      csv(text);
      if(final){if(quoted&&!pendingQuote)throw Error('El CSV contiene comillas sin cerrar.');if(cell!==''||record.length||pendingQuote)finishRow();}
    }
    while(true){const {value,done}=await reader.read();if(done)break;bytes+=value.length;consume(decoder.decode(value,{stream:true}));postMessage({type:'progress',percent:Math.round(bytes/file.size*100)});}
    consume(decoder.decode(),true);
    if(!headers.length)throw Error('El archivo no contiene encabezados ni datos.');
    postMessage({type:'ready',name:file.name});page(0);
  } catch(error) {rows=[];headers=[];postMessage({type:'error',message:error.message});}
};
