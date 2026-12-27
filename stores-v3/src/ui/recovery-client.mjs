// Browser-side development API adapter. No Firebase admin credentials, no
// global token storage. Host must supply a verified DEV Firebase login token.
// No default live connection: sample app uses createDemoClient.
import {buildRecoveryReport,selectRecoveryReport,recoveryReportCSV} from '../services/recovery-report-model.mjs';
import {DEMO_SNAPSHOT} from '../services/recovery-report-demo.mjs';
import {normalizeSku} from '../services/part-model.mjs';
import {resolvePurchaseLine,validateRecoveryPart} from '../services/recovery-stock-model.mjs';
const fail=m=>{throw Error(m)};
export function createRecoveryClient({tokenProvider,projectId,fetchImpl=globalThis.fetch}){
 if(projectId!=='srisakthi-stores-dev'||typeof tokenProvider!=='function'||typeof fetchImpl!=='function')fail('Development session required');
 return Object.freeze({mode:'development',async call(action,input={}){
  const token=await tokenProvider();if(typeof token!=='string'||!token||token.length>16384)fail('Sign in to the development app');
  const res=await fetchImpl('/api/stores-recovery',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({action,input})});
  let body;try{body=await res.json()}catch{fail('Server response unavailable. Check the operation before trying again.');}
  if(!res.ok||body?.ok!==true)fail(typeof body?.error==='string'?body.error:'Stores request failed');
  return body.result;
 }});
}
export function createDemoClient(){
 const r=buildRecoveryReport(DEMO_SNAPSHOT);
 return Object.freeze({mode:'demo',async call(action,input={}){
  if(action==='dashboard')return structuredClone(r);
  if(action==='stockReport'){const rows=selectRecoveryReport(r,input.id,input.filters);return input.csv?{csv:recoveryReportCSV(rows)}:{rows:structuredClone(rows)};}
  if(action==='masterLookup'){
   const sku=normalizeSku(input.sku),m=DEMO_SNAPSHOT.masters.find(x=>x.sku===sku);
   if(!m)fail('Demo part not found. Try 0001 or 0002.');
   const b=DEMO_SNAPSHOT.batches.find(x=>x.sku===sku&&x.fixedRatePaise!==null);
   const master=validateRecoveryPart({...m,maxStock:30,location:'Demo rack A1',fixedRatePaise:b?.fixedRatePaise??10000});
   return {part:master,line:resolvePurchaseLine(master,{sku,quantity:1}),available:DEMO_SNAPSHOT.balances.find(x=>x.sku===sku)?.quantity??null};
  }
  fail('Demo is read-only. No records were saved.');
 }});
}
export const newOperationId=()=> 'UI_'+globalThis.crypto.randomUUID().replaceAll('-','');
// Convert rupee text precisely; avoid floating-point multiplication.
export function rupeesToPaise(value,{optional=false}={}){
 if(value===''&&optional)return null;
 if(typeof value!=='string'||!/^\d{1,13}(\.\d{1,2})?$/.test(value))fail('Enter a valid rupee amount with up to 2 decimal places');
 const [rupees,fraction='']=value.split('.'),n=BigInt(rupees)*100n+BigInt(fraction.padEnd(2,'0'));
 if(n>BigInt(Number.MAX_SAFE_INTEGER))fail('Amount exceeds limit');
 return Number(n);
}
export function amountText(value){
 if(value===null||value===undefined)return 'Unknown';
 const n=BigInt(value);return '₹'+(n/100n).toLocaleString('en-IN')+'.'+String(n%100n).padStart(2,'0');
}
