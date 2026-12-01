import { Browser } from '/home/scoria/.codex/skills/design-taste-frontend/scripts/lib/cdp.mjs';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';

const root = process.cwd();
const dir = join(root, 'tcs_budget_app/client/public/visor-csv');
const origin = process.env.TCS_EVIDENCE_URL;
if (!origin) throw Error('Define TCS_EVIDENCE_URL con la URL del cliente de prueba.');

async function waitFor(check) {
 for (let attempt = 0; attempt < 100; attempt++) {
  if (await check()) return;
  await new Promise(resolve => setTimeout(resolve, 100));
 }
 throw Error('La interfaz no llegó al estado esperado.');
}

let browser;
try{
 browser=await Browser.launch({extraArgs:['--no-sandbox']});
 const page=await browser.newPage({width:1440,height:1000});
 await page.goto(new URL('/visor-csv/index.html', origin).href);
 const {root: dom}=await page.send('DOM.getDocument');
 const {nodeId}=await page.send('DOM.querySelector',{nodeId:dom.nodeId,selector:'#file'});
 await page.send('DOM.setFileInputFiles',{nodeId,files:[join(dir,'ejemplo.csv')]});
 await waitFor(() => page.eval(() => !document.getElementById('import').disabled));
 browser.listeners.delete(page.sessionId + '|Page.javascriptDialogOpening');
 browser.on(page.sessionId, 'Page.javascriptDialogOpening', () => {
  void page.send('Page.handleJavaScriptDialog', {accept: true});
 });
 await page.eval(() => { setTimeout(() => document.getElementById('import').click(), 0); });
 await waitFor(() => page.eval(() => document.getElementById('import-status').textContent.includes('24 movimientos añadidos')));
 mkdirSync(join(root,'entregables/capturas'),{recursive:true});
 for(const [name,width,height] of [['escritorio',1440,1000],['tablet',768,1000],['movil',390,1000]]){await page.setViewport({width,height});await page.screenshot({path:join(root,`entregables/capturas/${name}.png`),format:'png',fullPage:true});const overflow=await page.eval(()=>document.documentElement.scrollWidth>innerWidth);if(overflow)throw Error('Desbordamiento horizontal '+name);}
 await page.setViewport({width:1440,height:1000});
 await page.goto(new URL(await page.eval(() => document.getElementById('return').href)).href);
 await waitFor(() => page.eval(() => document.body.innerText.includes('Movimiento ficticio')));
 await page.screenshot({path:join(root,'entregables/capturas/presupuesto-importado.png'),format:'png',fullPage:true});
} finally {
 await browser?.close();
}
