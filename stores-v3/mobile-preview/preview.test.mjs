import test from 'node:test';import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';import {resolve} from 'node:path';
import {prepareWeb,browserFiles,localDir} from './prepare-web.mjs';
import {hardenManifest} from './harden-android.mjs';
async function files(dir,prefix=''){let result=[];for(const e of await readdir(dir,{withFileTypes:true})){const path=prefix+e.name;if(e.isDirectory())result.push(...await files(resolve(dir,e.name),path+'/'));else result.push(path);}return result.sort();}
test('portable preview bundles only offline demo browser files, and no live auth/server/config',async()=>{
 const www=await prepareWeb(),all=await files(www);
 assert.deepEqual(all,[...browserFiles,'index.html','preview-entry.mjs'].sort());
 const entry=await readFile(resolve(www,'preview-entry.mjs'),'utf8');assert.match(entry,/createDemoClient\(\)/);
 const html=await readFile(resolve(www,'index.html'),'utf8');assert.match(html,/connect-src 'none'/);assert.match(html,/src="\.\/preview-entry.mjs"/);
 for(const f of all.filter(x=>x.endsWith('.mjs'))){
  const source=await readFile(resolve(www,f),'utf8');
  for(const m of source.matchAll(/from\s+['"]([^'"]+)['"]/g)){assert(m[1].startsWith('.'));assert(all.includes(resolve(www,f,'..',m[1]).slice(www.length+1)),f+' missing dependency '+m[1]);}
 }
 const config=JSON.parse(await readFile(resolve(localDir,'capacitor.config.json'),'utf8'));assert.equal(config.appId,'com.srisakthi.stores.recovery.preview');assert.equal(config.server.cleartext,false);assert(!config.server.url);assert(!config.server.allowNavigation);assert.equal(config.android.allowMixedContent,false);
});
test('native manifest hardening removes Internet permission, disables backup and cleartext',()=>{
 const initial='<manifest><uses-permission android:name="android.permission.INTERNET" /><application android:allowBackup="true" android:usesCleartextTraffic="true"><activity /></application></manifest>';
 const result=hardenManifest(initial);assert(!result.includes('android.permission.INTERNET'));assert.match(result,/android:allowBackup="false"/);assert.match(result,/android:usesCleartextTraffic="false"/);assert.throws(()=>hardenManifest('<invalid/>'));assert.equal(hardenManifest(result),result);
});
