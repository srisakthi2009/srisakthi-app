import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {recoveryHostConfig} from '../src/server/recovery-host-config.mjs';
import {createRecoveryLocalHttp} from '../src/server/recovery-local-http.mjs';
import {createRecoveryClient} from '../src/ui/recovery-client.mjs';
const env={FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:9099',FIRESTORE_EMULATOR_HOST:'127.0.0.1:8080'};
test('explicit demo emulator refuses external hosts, live credentials and conflicting project',()=>{
 assert.equal(recoveryHostConfig(env,'emulator').projectId,'demo-stores-v3');
 assert.equal(recoveryHostConfig({...env,FIREBASE_CONFIG:JSON.stringify({projectId:'demo-stores-v3',storageBucket:'ignored'})},'emulator').projectId,'demo-stores-v3');
 assert.throws(()=>recoveryHostConfig({...env,FIREBASE_CONFIG:JSON.stringify({projectId:'srisakthi-stores-prod'})},'emulator'));
 for(const e of [{}, {...env,FIRESTORE_EMULATOR_HOST:'external:8080'}, {...env,GOOGLE_APPLICATION_CREDENTIALS:'secret.json'}, {...env,GCLOUD_PROJECT:'srisakthi-stores-prod'}, {...env,FIREBASE_CONFIG:'{}'}])assert.throws(()=>recoveryHostConfig(e,'emulator'));
 assert.throws(()=>recoveryHostConfig(env));assert.throws(()=>recoveryHostConfig(env,'production'));
});
test('live development config accepts only pinned development identity',()=>{
 const web={projectId:'srisakthi-stores-dev',authDomain:'srisakthi-stores-dev.firebaseapp.com',apiKey:'AIza'+'A'.repeat(35),appId:'1:972537613112:web:0af19630ff5fbd12d2cfcd'};
 const local={STORES_DEV_WEB_CONFIG_JSON:JSON.stringify(web)};
 assert.equal(recoveryHostConfig(local,'live-dev').projectId,web.projectId);
 for(const bad of [{...web,projectId:'srisakthi-stores-prod'},{...web,authDomain:'foreign.firebaseapp.com'},{...web,appId:'other'},{...web,privateKey:'secret'}])assert.throws(()=>recoveryHostConfig({STORES_DEV_WEB_CONFIG_JSON:JSON.stringify(bad)},'live-dev'));
 assert.throws(()=>recoveryHostConfig({...local,...env},'live-dev'));
});
test('localhost boundary permits browser files and same-origin authenticated API only',async()=>{
 const port=18787,origin='http://127.0.0.1:'+port,config=recoveryHostConfig(env,'emulator');
 const server=createRecoveryLocalHttp({config,port,server:{async dispatch({authorization,action}){if(authorization!=='Bearer demo-token')throw Error('Authentication failed');if(action==='denied')throw Error('Active admin required');return {role:'admin'};}}});
 server.listen(port,'127.0.0.1');await once(server,'listening');
 try{
  const r=await fetch(origin+'/');assert.equal(r.status,200);assert.match(await r.text(),/Stores V3 Admin/);assert.equal(r.headers.get('cache-control'),'no-store');assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal((await (await fetch(origin+'/api/stores-recovery/config')).json()).projectId,'demo-stores-v3');
  for(const path of ['/src/services/recovery-server.mjs','/package.json','/firebase/firestore.recovery-candidate.rules','/src/server/recovery-local-start.mjs'])assert.equal((await fetch(origin+path)).status,404);
  const post=(action,headers={})=>fetch(origin+'/api/stores-recovery',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({action,input:{}})});
  assert.equal((await post('sessionCheck')).status,403);
  assert.equal((await post('sessionCheck',{Origin:'https://evil.example',Authorization:'Bearer demo-token'})).status,403);
  assert.equal((await post('sessionCheck',{Origin:origin})).status,401);
  assert.equal((await post('denied',{Origin:origin,Authorization:'Bearer demo-token'})).status,403);
  const ok=await post('sessionCheck',{Origin:origin,Authorization:'Bearer demo-token'});assert.equal(ok.status,200);assert.deepEqual(await ok.json(),{ok:true,result:{role:'admin'}});
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
test('emulator client refuses production and clears unauthorized session',async()=>{
 let cleared=0;
 assert.throws(()=>createRecoveryClient({projectId:'srisakthi-stores-prod',tokenProvider:()=> 'x'}));
 assert.throws(()=>createRecoveryClient({projectId:'demo-stores-v3',tokenProvider:()=> 'x'}));
 const c=createRecoveryClient({projectId:'demo-stores-v3',emulatorOnly:true,tokenProvider:()=> 'x',onUnauthorized:()=>{cleared++;},fetchImpl:async()=>new Response(JSON.stringify({ok:false}),{status:403})});
 await assert.rejects(c.call('sessionCheck'),/Session ended|session ended/);assert.equal(cleared,1);
});

const cloudOrigin='https://sse-stores-recovery-dev-972537613112.asia-south1.run.app';
const cloudEnv={STORES_DEV_WEB_CONFIG_JSON:JSON.stringify({projectId:'srisakthi-stores-dev',authDomain:'srisakthi-stores-dev.firebaseapp.com',apiKey:'AIza'+'A'.repeat(35),appId:'1:972537613112:web:0af19630ff5fbd12d2cfcd'}),STORES_CLOUD_DEV_ENABLED:'YES',K_SERVICE:'sse-stores-recovery-dev',K_REVISION:'sse-stores-recovery-dev-00001-test',STORES_CLOUD_REGION:'asia-south1',STORES_CLOUD_ORIGIN:cloudOrigin,PORT:'18788'};
test('managed hosted mode requires exact DEV identity, HTTPS origin, explicit enabling and keyless runtime',()=>{
 const cfg=recoveryHostConfig(cloudEnv,'cloud-dev');
 assert.equal(cfg.origin,cloudOrigin);assert.equal(cfg.web.hostedOrigin,cloudOrigin);assert.equal(cfg.cloud,true);
 for(const bad of [{STORES_CLOUD_DEV_ENABLED:'NO'},{K_SERVICE:'production'},{K_REVISION:'unknown'},{GOOGLE_APPLICATION_CREDENTIALS:'credentials.json'},{STORES_CLOUD_ORIGIN:'https://evil.run.app'},{STORES_CLOUD_REGION:'evil.example'},{PORT:'0'},{GOOGLE_CLOUD_PROJECT:'srisakthi-stores-prod'},{FIRESTORE_EMULATOR_HOST:'127.0.0.1:8080'}])assert.throws(()=>recoveryHostConfig({...cloudEnv,...bad},'cloud-dev'));
 assert.equal(recoveryHostConfig(cloudEnv,'live-dev').cloud,undefined);
});
test('hosted boundary rejects wrong host, TLS proxy, origin, cross-site, anonymous and non-admin calls',async()=>{
 const config=recoveryHostConfig(cloudEnv,'cloud-dev'),port=config.port;
 const server=createRecoveryLocalHttp({config,port,server:{async dispatch({authorization}){if(authorization==='Bearer nonadmin')throw Error('Active admin required');if(authorization!=='Bearer admin-test')throw Error('Authentication failed');return {role:'admin'};}}});
 server.listen(port,'127.0.0.1');await once(server,'listening');
 const endpoint='http://127.0.0.1:'+port,host=new URL(cloudOrigin).host;
 const {request}=await import('node:http');
 const send=(path,headers={},method='GET')=>new Promise((resolve,reject)=>{
  const body=method==='POST'?JSON.stringify({action:'sessionCheck',input:{}}):null;
  const req=request(endpoint+path,{method,headers:{Host:host,'X-Forwarded-Proto':'https',...(body?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}:{}),...headers}},res=>{let data='';res.on('data',c=>data+=c);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,data}));});
  req.on('error',reject);req.end(body);
 });
 try{
  const page=await send('/');assert.equal(page.status,200);assert.match(page.headers['strict-transport-security'],/max-age=/);
  assert.equal(JSON.parse((await send('/api/stores-recovery/config')).data).hostedOrigin,cloudOrigin);
  for(const headers of [{Host:'localhost'},{'X-Forwarded-Proto':'http'},{Origin:'https://evil.example'},{'Sec-Fetch-Site':'cross-site'}])assert.equal((await send('/',headers)).status,403);
  const navigation={'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document'};
  assert.equal((await send('/',navigation)).status,200);
  assert.equal((await send('/?bad=1',navigation)).status,403);
  assert.equal((await send('/api/stores-recovery/config',navigation)).status,403);
  assert.equal((await send('/api/stores-recovery',{...navigation,Origin:cloudOrigin,'X-Stores-Firebase-Authorization':'Bearer admin-test'},'POST')).status,403);
  assert.equal((await send('/src/server/recovery-local-start.mjs')).status,404);
  assert.equal((await send('/api/stores-recovery',{},'POST')).status,403);
  assert.equal((await send('/api/stores-recovery',{Origin:cloudOrigin},'POST')).status,401);
  assert.equal((await send('/api/stores-recovery',{Origin:cloudOrigin,Authorization:'Bearer nonadmin'},'POST')).status,403);
  const ok=await send('/api/stores-recovery',{Origin:cloudOrigin,Authorization:'Bearer admin-test'},'POST');assert.equal(ok.status,200);assert.equal(JSON.parse(ok.data).result.role,'admin');
  const hosted=token=>send('/api/stores-recovery',{Origin:cloudOrigin,Authorization:'Bearer iap-token','X-Stores-Firebase-Authorization':'Bearer '+token},'POST');
  assert.equal((await hosted('admin-test')).status,200);
  assert.equal((await hosted('nonadmin')).status,403);
  assert.equal((await hosted('invalid')).status,401);
  assert.equal((await send('/api/stores-recovery',{Origin:cloudOrigin,Cookie:'iap-session=example'},'POST')).status,401);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('hosted browser client preserves the IAP session while separating Firebase authorization',async()=>{
 const calls=[];
 const c=createRecoveryClient({projectId:'srisakthi-stores-dev',hosted:true,tokenProvider:()=> 'firebase-token',fetchImpl:async(...args)=>{calls.push(args);return new Response(JSON.stringify({ok:true,result:{role:'admin'}}));}});
 assert.deepEqual(await c.call('sessionCheck'),{role:'admin'});
 const [path,opts]=calls[0];
 assert.equal(path,'/api/stores-recovery');
 assert.equal(opts.credentials,'same-origin');assert.equal(opts.redirect,'error');
 assert.equal(opts.headers['X-Stores-Firebase-Authorization'],'Bearer firebase-token');
 assert.equal(opts.headers.Authorization,undefined);
 assert.throws(()=>createRecoveryClient({projectId:'demo-stores-v3',emulatorOnly:true,hosted:true,tokenProvider:()=> 'x'}));
});
