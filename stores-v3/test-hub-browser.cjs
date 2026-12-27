const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const fs=require('node:fs/promises');
const {tmpdir}=require('node:os');
(async()=>{
 const b=await chromium.launch({headless:true,args:['--no-sandbox']});
 let fixtureDir;
 try{
 const p=await b.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));const calls=[];
 await p.route('**/*',async route=>{
   const u=route.request().url();if(u.startsWith('file:'))return route.continue();
   if(!u.startsWith('https://www.gstatic.com/firebasejs/12.17.1/')){calls.push(u);return route.abort();}
   let body;
   if(u.endsWith('firebase-app.js'))body="export function initializeApp(options,name){return {options,name}}";
   else if(u.endsWith('firebase-auth.js'))body=`export const inMemoryPersistence={};export function initializeAuth(){return {currentUser:null}};export async function signInWithEmailAndPassword(auth,email,pw){globalThis.loginCount=(globalThis.loginCount||0)+1;if(pw!=='mock-only')throw Error('Mock wrong password');auth.currentUser={uid:email.startsWith('bad')?'unauthorized':'admin'};globalThis.mockUid=auth.currentUser.uid;return {user:auth.currentUser}};export async function signOut(auth){auth.currentUser=null;globalThis.mockUid=null}`;
   else body=`export const getFirestore=()=>({});export const collection=(r,...p)=>({path:[...(r.path||[]),...p]});export const doc=(r,...p)=>({path:[...(r.path||[]),...p]});export async function getDoc(ref){const key=ref.path.at(-1);let d=key==='sri-sakthi-electronics'?{name:'Mock organization'}:key==='admin'?{role:'admin',active:true}:null;return {exists:()=>!!d,data:()=>d,id:key}};export async function getDocs(q){const total=q[0].path.at(-1)==='parts'?(globalThis.mockPartCount||0):0;if(!total){await new Promise(r=>setTimeout(r,120));return {docs:[],size:0,empty:true}}const start=q[3]?Number(q[3].id)+1:0;const docs=Array.from({length:Math.max(0,Math.min(q[2],total-start))},(_,i)=>{const id=String(start+i).padStart(6,'0');return {id,data:()=>({sku:id,name:'Mock part',brand:'Mock',category:'Test',active:true,minStock:1})}});return {docs,size:docs.length,empty:!docs.length}};export const query=(...a)=>a;export const orderBy=(...a)=>a;export const limit=x=>x;export const startAfter=x=>x;export const documentId=()=> '__name__';export const serverTimestamp=()=>null;export function runTransaction(){throw Error('Browser smoke test does not allow writes')}`;
   await route.fulfill({status:200,contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},body});
 });
 let pageFile=path.join(__dirname,'stores-v3-dev.html');
 if(process.argv.includes('--candidate-mock')){
  const {makeWebCandidate}=await import('./src/services/release-candidate.mjs');
  const id='srisakthi-stores-prod-fixture';
  const html=makeWebCandidate(await fs.readFile(pageFile,'utf8'),{projectId:id,firebaseWebConfig:{projectId:id,authDomain:id+'.firebaseapp.com',storageBucket:id+'.firebasestorage.app',apiKey:'AIza'+'X'.repeat(35),messagingSenderId:'123456789012',appId:'1:123456789012:web:abcdef1234567890'}});
  fixtureDir=await fs.mkdtemp(path.join(tmpdir(),'stores-mock-'));
  pageFile=path.join(fixtureDir,'mock-candidate.html');await fs.writeFile(pageFile,html);
 }
 await p.goto(pathToFileURL(pageFile).href);
 const login=p.locator('#login-panel');
 await login.locator('#login-btn').waitFor();
 await p.waitForFunction(()=>!document.querySelector('#login-btn').disabled);
 await login.locator('#email').fill('bad@example.test');await login.locator('#password').fill('mock-only');await login.locator('#login-btn').click();
 await p.waitForFunction(()=>document.querySelector('#login-status').textContent.includes('administrator required'));
 assert.equal(await p.locator('#nav').isVisible(),false);console.log('PASS unauthorized admin denied');
 await login.locator('#email').fill('admin@example.test');await login.locator('#password').fill('mock-only');await login.locator('#login-btn').click();
 await p.locator('.panel-host:visible').getByRole('heading',{name:'Stock Dashboard & Reports'}).waitFor();
 assert.equal(await p.locator('#nav').isVisible(),true);console.log('PASS single admin login');
 const nav=p.locator('#nav');
 const report=p.locator('.panel-host:visible');await report.locator('#load').click();assert.equal(await nav.locator('[data-module="stock"]').isDisabled(),true);await p.waitForFunction(()=>!document.querySelector('[data-module="stock"]').disabled);console.log('PASS navigation locked during read');
 await p.evaluate(()=>globalThis.mockPartCount=1001);
 await report.locator('#load').click();
 await p.waitForFunction(()=>!document.querySelector('[data-module="stock"]').disabled);
 assert.equal(await report.locator('#active').textContent(),'1001');
 assert.equal(await report.locator('#csv').isEnabled(),true);console.log('PASS report beyond old 1000 limit');
 await p.evaluate(()=>globalThis.mockPartCount=10001);
 await report.locator('#load').click();
 await p.waitForFunction(()=>!document.querySelector('[data-module="stock"]').disabled);
 assert.match(await report.locator('#report-status').textContent(),/exceeds 10000/);
 assert.equal(await report.locator('#active').textContent(),'—');assert.equal(await report.locator('#csv').isDisabled(),true);assert.equal(await report.locator('#rows tr').count(),0);console.log('PASS overflow blocks totals and export');
 await p.evaluate(()=>globalThis.mockPartCount=0);
 
 for(const id of ['part-master','stock','purchase-reversal','technician','part-import','backup','reports']){
  await nav.locator('[data-module="'+id+'"]').click();
  await p.waitForFunction(id=>document.querySelector('[data-module="'+id+'"]').getAttribute('aria-current')==='page'&&!document.querySelector('[data-module="'+id+'"]').disabled,id);
  const host=p.locator('.panel-host:visible');
  assert.equal(await host.count(),1,id+' visible panel');assert.equal(await host.locator('#workspace').isVisible(),true,id+' workspace visible');
  assert.equal(await host.locator('#login').isVisible(),false,id+' no extra login');assert.equal(await p.locator('#module-error').isVisible(),false,id+' no module error');
  console.log('PASS '+id);
 }
 assert.equal(await p.evaluate(()=>globalThis.loginCount),2,'one successful login, one denied login');
 await nav.locator('[data-module="part-master"]').click();await p.waitForFunction(()=>!document.querySelector('[data-module="part-master"]').disabled);
 await p.locator('.panel-host:visible').locator('#sku').fill('DRAFT/0001');p.once('dialog',d=>d.accept());await p.locator('#reload').click();await p.waitForFunction(()=>!document.querySelector('#reload').disabled);
 assert.equal(await p.locator('.panel-host:visible').locator('#sku').inputValue(),'');console.log('PASS module reload');
 await nav.locator('#logout').click();await login.waitFor();assert.equal(await p.locator('.panel-host').count(),0);assert.equal(await p.locator('#nav').isVisible(),false);console.log('PASS logout clears module views');
 assert.deepEqual(errors,[]);assert.deepEqual(calls,[]);console.log('PASS no external network; no browser errors');
 if(!process.argv.includes('--candidate-mock')){await require('./tests/recovery-dashboard-browser.cjs')(b);await require('./tests/recovery-app-browser.cjs')(b);}
 }finally{await b.close();if(fixtureDir)await fs.rm(fixtureDir,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
