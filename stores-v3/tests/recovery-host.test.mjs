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
