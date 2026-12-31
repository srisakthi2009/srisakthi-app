import {filterOperationAudit} from '../services/recovery-audit-model.mjs';
import {DEFECTIVE_STATUSES} from '../services/recovery-workflow-contract.mjs';
// Browser-side development API adapter. No Firebase admin credentials, no
// global token storage. Host must supply a verified DEV Firebase login token.
// No default live connection: sample app uses createDemoClient.
import {filterRecoveryLedger,buildPurchaseHistory} from '../services/recovery-ledger-model.mjs';
import {buildRecoveryReport,selectRecoveryReport,recoveryReportCSV} from '../services/recovery-report-model.mjs';
import {buildRecoveryAssetReport,filterRecoveryAssetRows} from '../services/recovery-asset-report.mjs';
import {DEMO_SNAPSHOT} from '../services/recovery-report-demo.mjs';
import {normalizeSku} from '../services/part-model.mjs';
import {resolvePurchaseLine,validateRecoveryPart} from '../services/recovery-stock-model.mjs';
const fail=m=>{throw Error(m)};
export function createRecoveryClient({tokenProvider,projectId,emulatorOnly=false,hosted=false,onUnauthorized=()=>{},fetchImpl=globalThis.fetch}){
 if(projectId!==(emulatorOnly===true?'demo-stores-v3':'srisakthi-stores-dev')||(hosted&&emulatorOnly)||typeof tokenProvider!=='function'||typeof fetchImpl!=='function')fail('Development session required');
 return Object.freeze({mode:'development',emulatorOnly,async call(action,input={}){
  const token=await tokenProvider();if(typeof token!=='string'||!token||token.length>16384)fail('Sign in to the development app');
  const res=await fetchImpl('/api/stores-recovery',{method:'POST',credentials:hosted?'same-origin':'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json',[hosted?'X-Stores-Firebase-Authorization':'Authorization']:'Bearer '+token},body:JSON.stringify({action,input})});
  let body;try{body=await res.json()}catch{fail('Server response unavailable. Check the operation before trying again.');}
  if(res.status===401||res.status===403){await onUnauthorized();fail('Admin session ended. Sign in again.');}
  if(!res.ok||body?.ok!==true)fail(typeof body?.error==='string'?body.error:'Stores request failed');
  return body.result;
 }});
}
export function createDemoClient(){
 const r=buildRecoveryReport(DEMO_SNAPSHOT);
 const asset=buildRecoveryAssetReport({complete:true,assets:[{assetId:'DEMO-ASSET',code:'UN-01',name:'Demo uniform',category:'Uniform',serial:null,quantity:3,availableQty:2,assignedQty:1,damagedQty:0,lostQty:0,unitValuePaise:50000,depositPaise:null}],assetAssignments:[{assignmentId:'DEMO-ASSIGN',assetId:'DEMO-ASSET',code:'UN-01',serial:null,technicianId:'DEMO-TECH-1',issueDate:'2026-12-20',condition:'Good',quantity:1,outstandingQty:1,returnedQty:0,damagedQty:0,lostQty:0,unitValuePaise:50000,depositPaise:null}],assetEvents:[]});
 const demoRows={outstanding:DEMO_SNAPSHOT.technicianOutstanding,consumption:[{returnId:'DEMO-USED',technicianId:'DEMO-TECH-1',sku:'0001',quantity:1,returnDate:'2026-12-20',disposition:'Used / Consumed'}],claims:DEMO_SNAPSHOT.defectiveClaims.map(c=>({...c,revision:0,lastStatusDate:c.arrivalDate})),batches:DEMO_SNAPSHOT.batches.filter(b=>b.quantity>0),adjustments:[],technicians:[{id:'DEMO-TECH-1',name:'Demo technician',active:true}]};
 return Object.freeze({mode:'demo',async call(action,input={}){
  if(action==='dashboard')return structuredClone(r);
  if(action==='stockReport'){const rows=selectRecoveryReport(r,input.id,input.filters);return input.csv?{csv:recoveryReportCSV(rows)}:{rows:structuredClone(rows)};}
  if(action==='workflowRows'&&Object.hasOwn(demoRows,input.kind))return {rows:structuredClone(demoRows[input.kind])};
  if(action==='assetReport'){const pending=filterRecoveryAssetRows(asset.pending,input.filters);return input.csv?{csv:recoveryReportCSV(pending)}:structuredClone({...asset,pending});}
  if(action==='backupStatus')return {paused:false,owned:false,pauseId:null};
  if(action==='backupDailyStatus')return {due:true,snapshotAt:null,verifiedAt:null,currentPauseVerified:false};
  if(action==='masterDirectory'){
   const groups={masters:DEMO_SNAPSHOT.masters.map(m=>({...validateRecoveryPart({...m,maxStock:30,location:'Demo rack A1',fixedRatePaise:DEMO_SNAPSHOT.batches.find(x=>x.sku===m.sku&&x.fixedRatePaise!==null)?.fixedRatePaise??10000}),revision:0})),suppliers:[{id:'DEMO-S1',name:'Demo supplier',phone:'',address:'',active:true,revision:0}],technicians:[{...demoRows.technicians[0],phone:'',revision:0}]};
   if(!Object.hasOwn(groups,input.kind))fail('Unknown master kind');const q=(input.search??'').toLowerCase();return {rows:structuredClone(groups[input.kind].filter(r=>!q||[r.sku,r.id,r.name,r.brand,r.category].some(v=>String(v??'').toLowerCase().includes(q))))};
  }
  if(action==='oldPartLookup'){
   const sku=normalizeSku(input.sku);if(sku==='OLD/0001')return {part:{sku,name:'Demo old cover',brand:'Haier',category:'Washing Machine',active:false,fixedRatePaise:15000}};
   const m=DEMO_SNAPSHOT.masters.find(x=>x.sku===sku);if(!m)fail('Matching old-part master required');
   return {part:{sku,name:m.name,brand:m.brand,category:m.category,active:m.active,fixedRatePaise:DEMO_SNAPSHOT.batches.find(b=>b.sku===sku&&b.fixedRatePaise!==null)?.fixedRatePaise??null}};
  }
  if(action==='sessionAudit')return {rows:[]};
  if(action==='operationAudit')return {rows:filterOperationAudit([{operationId:'DEMO-OP1',type:'purchase',actor:'demo',postedAt:'2026-12-20T08:00:00.000000000Z',result:JSON.stringify({receiptId:'DEMO-RECEIPT',lineCount:1})}],input.filters)};
  if(action==='claimTimeline'){
   const claim=demoRows.claims.find(r=>r.claimId===input.claimId);if(!claim)fail('Claim not found');
   const statuses=DEFECTIVE_STATUSES.slice(0,DEFECTIVE_STATUSES.indexOf(claim.status)+1).filter(s=>s!=='Warranty Rejected');
   return {rows:statuses.map((to,revision)=>({claimId:claim.claimId,oldSku:claim.oldSku,revision,eventDate:claim.arrivalDate,postedAt:null,from:statuses[revision-1]??null,to,actor:'demo',operationId:'DEMO-E'+revision,remarks:'Synthetic sample event',expectedClaimPaise:revision===0?claim.expectedClaimPaise:null}))};
  }
  if(action==='masterAudit')return {rows:[]};
  if(action==='purchaseHistory')return buildPurchaseHistory([{receiptId:'DEMO-RECEIPT',supplierId:'DEMO-S1',invoiceNo:'DEMO-INVOICE',invoiceDate:'2026-12-20',inwardDate:'2026-12-20',orderType:'Normal',taxPaise:null,remarks:'Synthetic sample',operationId:'DEMO-OP1',actor:'demo',totalFixedValuePaise:'48000',lines:[{sku:'0001',name:'Demo drain pump',brand:'Haier',category:'Washing Machine',quantity:2,fixedRatePaise:24000,lineValuePaise:'48000'}]}],input.filters);
  if(action==='ledgerReport'){
   const rows=filterRecoveryLedger([{ledgerId:'DEMO-L1',businessDate:'2026-12-20',postedAt:null,type:'purchase',sku:'0001',currentDescription:'Demo drain pump',currentBrand:'Haier',currentGroup:'Washing Machine',quantity:2,storeIn:2,storeOut:0,beforeQty:6,afterQty:8,knownValuePaise:'52000',unknownRateQty:0,reference:'DEMO-INVOICE',invoiceDate:'2026-12-20',supplierId:'DEMO-S1',technicianId:'',disposition:'',reason:'',remarks:'',operationId:'DEMO-OP1',actor:'demo'}],input.filters);
   return input.csv?{csv:recoveryReportCSV(rows)}:{rows:structuredClone(rows)};
  }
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
