// Explicit localhost or managed Cloud Run HTTPS static/API boundary. Explicit browser file allowlist.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {Readable} from 'node:stream';
import {recoveryCloudOrigin} from './recovery-host-config.mjs';
import {createRecoveryHttpHandler} from '../services/recovery-server.mjs';
const FILES=new Set([
 'recovery-local.html','src/ui/recovery-app.css','src/ui/recovery-app.mjs','src/ui/recovery-client.mjs','src/ui/recovery-auth-session.mjs','src/ui/recovery-auth-entry.mjs',
 'src/services/recovery-audit-model.mjs','src/services/recovery-workflow-contract.mjs','src/services/recovery-xlsx.mjs','src/services/part-import-model.mjs','src/services/part-model.mjs','src/services/recovery-stock-model.mjs','src/services/recovery-ledger-model.mjs','src/services/recovery-report-model.mjs','src/services/recovery-report-demo.mjs','src/services/recovery-asset-report.mjs'
]);
const root=new URL('../../',import.meta.url);
export function createRecoveryLocalHttp({config,server,port=8787}){
 if(!Number.isInteger(port)||port<1024||port>65535||!config?.web||config.projectId!==(config.emulator===true?'demo-stores-v3':'srisakthi-stores-dev')||config.web.projectId!==config.projectId)throw Error('Invalid local host configuration');
 const cloud=config.cloud===true;
 // The platform terminates HTTPS. Never enable this mode on a raw public listener.
 let origin='http://127.0.0.1:'+port;
 if(cloud){
  if(config.emulator||config.port!==port||config.origin!==config.web.hostedOrigin)throw Error('Invalid hosted DEV configuration');
  const parsed=new URL(config.origin),region=parsed.hostname.split('.')[1];
  if(config.origin!==recoveryCloudOrigin(region))throw Error('Unapproved hosted DEV origin');
  origin=config.origin;
 }
 const host=new URL(origin).host,api=createRecoveryHttpHandler(server);
 const headers={...(cloud?{'Strict-Transport-Security':'max-age=31536000'}:{}),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'none'; script-src 'self' https://www.gstatic.com; style-src 'self'; img-src 'self' data:; connect-src 'self' https://www.gstatic.com "+(config.emulator?'http://127.0.0.1:9099':'https://identitytoolkit.googleapis.com https://securetoken.googleapis.com')+"; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"};
 const send=(res,status,body,type='text/plain; charset=utf-8')=>{res.writeHead(status,{...headers,'Content-Type':type});res.end(body);};
 return createServer(async(req,res)=>{
  try{
   // Permit only a top-level return to the static sign-in page after IAP OAuth.
   // All API calls still require the exact origin and a Firebase admin token.
   const iapNavigation=cloud&&req.method==='GET'&&req.url==='/'&&req.headers['sec-fetch-mode']==='navigate'&&req.headers['sec-fetch-dest']==='document';
   if(req.headers.host!==host||(cloud&&req.headers['x-forwarded-proto']!=='https')||req.headers.origin&&req.headers.origin!==origin||(req.headers['sec-fetch-site']==='cross-site'&&!iapNavigation))return send(res,403,'Approved origin required');
   const url=new URL(req.url,origin);
   if(url.origin!==origin||url.search||url.hash)return send(res,404,'Not found');
   if(url.pathname==='/api/stores-recovery'){
    if(req.method!=='POST'||req.headers.origin!==origin)return send(res,403,'Same-origin POST required');
    // IAP authenticates the browser cookie; the app independently verifies its
    // Firebase token. Never substitute an IAP identity for the Firebase identity.
    const apiHeaders=new Headers(req.headers);
    if(cloud&&apiHeaders.has('x-stores-firebase-authorization')){
     apiHeaders.set('authorization',apiHeaders.get('x-stores-firebase-authorization'));
     apiHeaders.delete('x-stores-firebase-authorization');
    }
    apiHeaders.delete('cookie');
    const request=new Request(origin+url.pathname,{method:'POST',headers:apiHeaders,body:Readable.toWeb(req),duplex:'half'});
    const response=await api(request);
    res.writeHead(response.status,{...Object.fromEntries(response.headers),...headers});return res.end(Buffer.from(await response.arrayBuffer()));
   }
   if(req.method!=='GET')return send(res,405,'GET required');
   if(url.pathname==='/api/stores-recovery/config')return send(res,200,JSON.stringify(config.web),'application/json; charset=utf-8');
   const path=url.pathname==='/'?'recovery-local.html':url.pathname.slice(1);
   if(!FILES.has(path))return send(res,404,'Not found');
   const data=await readFile(fileURLToPath(new URL(path,root)));
   return send(res,200,data,path.endsWith('.html')?'text/html; charset=utf-8':path.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8');
  }catch{return send(res,500,'Stores request failed');}
 });
}
