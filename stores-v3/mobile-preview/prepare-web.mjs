import {mkdir,readFile,writeFile,rm,copyFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
export const localDir=dirname(fileURLToPath(import.meta.url));
const root=resolve(localDir,'..');
export const browserFiles=Object.freeze([
 'src/ui/recovery-app.css','src/ui/recovery-app.mjs','src/ui/recovery-client.mjs',
 'src/services/recovery-audit-model.mjs','src/services/recovery-workflow-contract.mjs',
 'src/services/recovery-xlsx.mjs','src/services/part-import-model.mjs','src/services/part-model.mjs',
 'src/services/recovery-stock-model.mjs','src/services/recovery-ledger-model.mjs',
 'src/services/recovery-report-model.mjs','src/services/recovery-report-demo.mjs','src/services/recovery-asset-report.mjs'
]);
export async function prepareWeb(){
 const www=resolve(localDir,'www');
 await rm(www,{recursive:true,force:true});await mkdir(www,{recursive:true});
 for(const path of browserFiles){const dest=resolve(www,path);await mkdir(dirname(dest),{recursive:true});await copyFile(resolve(root,path),dest);}
 // Only the synthetic demo entry; no auth SDK, token provider, server or secret.
 const page=await readFile(resolve(root,'recovery-app-dev.html'),'utf8');
 const match=page.match(/<script type="module">([\s\S]+?)<\/script>/);
 if(!match||!match[1].includes('createDemoClient()'))throw Error('Expected read-only demo entry');
 const csp="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
 await writeFile(resolve(www,'index.html'),page.replace('</head>','<meta http-equiv="Content-Security-Policy" content="'+csp+'"></head>').replace(match[0],'<script type="module" src="./preview-entry.mjs"></script>'));
 await writeFile(resolve(www,'preview-entry.mjs'),match[1]);
 return www;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await prepareWeb();
