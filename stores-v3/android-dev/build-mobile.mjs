import fs from 'node:fs';
import {build} from 'esbuild';
const source=fs.readFileSync('../stores-v3-dev.html','utf8');
const parts=source.match(/<script type="module">([\s\S]*?)<\/script>/g);
if(parts?.length!==1)throw Error('Unexpected web bundle shape');
const before=parts[0], changes=[["$('csv').addEventListener('click',()=>{if(!loaded||busy||!ready||!filtered.length)return;const u=URL.createObjectURL(new Blob([exportStockCsv(filtered)],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=u;a.download='stores-v3-dev-stock.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000)});","$('csv').addEventListener('click',async()=>{if(!loaded||busy||!ready||!filtered.length)return;setBusy(true);try{await saveNative('stores-v3-dev-stock.csv',exportStockCsv(filtered));status('report-status','CSV saved to selected location.',true)}catch(e){status('report-status',e.message,false)}finally{setBusy(false)}});"],["$('template').addEventListener('click',()=>{const url=URL.createObjectURL(new Blob([importTemplateCsv()],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='stores-part-master-template.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)});","$('template').addEventListener('click',async()=>{if(busy||!ready)return;setBusy(true);try{await saveNative('stores-part-master-template.csv',importTemplateCsv());alert('Template saved.')}catch(e){alert(e.message)}finally{setBusy(false)}});"],["const url=URL.createObjectURL(new Blob([content],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='stores-v3-dev-backup-'+envelope.generatedAt.replace(/[:.]/g,'-')+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);","await saveNative('stores-v3-dev-backup-'+envelope.generatedAt.replace(/[:.]/g,'-')+'.json',content);"]];
let script=before.slice('<script type="module">'.length,-'</script>'.length);
for(const [from,to] of changes){if(!from||script.split(from).length!==2)throw Error('Unexpected web export adapter');script=script.replace(from,()=>to);}
script=script.replaceAll('https://www.gstatic.com/firebasejs/12.17.1/firebase-app.js','firebase/app').replaceAll('https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js','firebase/auth').replaceAll('https://www.gstatic.com/firebasejs/12.17.1/firebase-firestore-lite.js','firebase/firestore/lite');
if(!script.includes("projectId!==")||!script.includes("srisakthi-stores-dev")||script.includes('www.gstatic.com'))throw Error('Development config or imports invalid');
script="import {registerPlugin} from '@capacitor/core';\nconst nativeFile=registerPlugin('StoresFile');\nasync function saveNative(name,text){await nativeFile.save({name,text})}\n"+script;
fs.mkdirSync('www',{recursive:true});
fs.writeFileSync('mobile-entry.mjs',script);
await build({entryPoints:['mobile-entry.mjs'],bundle:true,platform:'browser',format:'esm',target:'chrome100',outfile:'www/app.js',legalComments:'eof'});
let html=source.replace(before,'<script type="module" src="app.js"></script>').replace("script-src 'unsafe-inline' https://www.gstatic.com","script-src 'self' 'unsafe-inline'");
html=html.replace('Stores V3 Development</title>','Stores V3 Android Development</title>');
fs.writeFileSync('www/index.html',html);
