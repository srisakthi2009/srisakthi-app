import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackupEnvelope} from '../src/services/backup-model.mjs';
import {verifyRecoveryAudit} from '../src/services/recovery-check.mjs';
const id=n=>'M_'+String(n).padStart(32,'0');
const part='P_0001%2FABC',sku='0001/ABC',rid='R_S_SUP~INV%2F1',slip='I_TEST';
const row=(path,data)=>({path,data});
const movement=(n,type,qty,before,link={})=>row('stockMovements/'+id(n),{partId:part,sku,type,qty,reference:link.issueSlipId?'JOB':'INV/1',beforeQty:before,afterQty:before+(type==='receipt'?qty:-qty),...link});
const data=()=>[
 row('parts/'+part,{sku,active:true,minStock:2}),
 row('suppliers/S_SUP',{code:'SUP'}),row('technicians/T_TECH',{code:'TECH'}),
 row('receipts/'+rid,{supplierId:'S_SUP',invoiceNo:'INV/1',status:'cancelled',lineCount:1,postedCount:1,reversedCount:1}),
 row('receipts/'+rid+'/lines/'+part,{partId:part,sku,qty:5,unitCostPaise:100,lineTotalPaise:500}),
 row('receipts/'+rid+'/lines/'+part+'/posting/result',{movementId:id(2)}),
 row('receipts/'+rid+'/lines/'+part+'/reversal/result',{movementId:id(3),originalMovementId:id(2)}),
 row('issueSlips/'+slip,{technicianId:'T_TECH',partId:part,sku,jobRef:'JOB',qty:3,returnedQty:2,issueMovementId:id(4),lastReturnMovementId:id(6)}),
 movement(1,'receipt',10,0),movement(2,'receipt',5,10,{purchaseReceiptId:rid}),movement(3,'issue',5,15,{purchaseReversalReceiptId:rid}),movement(4,'issue',3,10,{issueSlipId:slip}),movement(5,'receipt',1,7,{issueSlipId:slip}),movement(6,'receipt',1,8,{issueSlipId:slip}),
 row('stockBalances/'+part,{partId:part,availableQty:9,lastMovementId:id(6)})
];
const env=records=>createBackupEnvelope('demo-stores-v3',records,'2026-12-22T00:00:00.000Z');
const verify=async records=>verifyRecoveryAudit(await env(records));
const mutate=(path,fn)=>{const records=data();fn(records.find(r=>r.path===path).data);return records};
test('valid complete mixed inventory and reversed input order',async()=>{const r=await verify(data().reverse());assert.equal(r.stockUnits,'9');assert.equal(r.stockMovements,6);assert.equal(r.receipts,1);assert.equal(r.issueSlips,1)});
test('empty and never-moved parts valid',async()=>{assert.equal((await verify([])).stockUnits,'0');assert.equal((await verify([data()[0]])).stockUnits,'0')});
test('checksum tampering',async()=>{const b=await env(data());b.records[0].data.minStock=99;await assert.rejects(verifyRecoveryAudit(b),/checksum/)});
test('recomputed checksum cannot hide balance mismatch',async()=>await assert.rejects(verify(mutate('stockBalances/'+part,b=>b.availableQty=8)),/Ledger\/balance/));
test('recomputed checksum cannot hide missing movement',async()=>await assert.rejects(verify(data().filter(r=>r.path!=='stockMovements/'+id(1))),/discontinuity/));
test('disconnected zero-net movement cycle rejected',async()=>await assert.rejects(verify([...data(),movement(8,'receipt',1,100),movement(9,'issue',1,101)]),/Disconnected/));
test('missing balance and unknown part rejected',async()=>{await assert.rejects(verify(data().filter(r=>r.path!=='stockBalances/'+part)),/without balance/);await assert.rejects(verify(data().filter(r=>r.path!=='parts/'+part)),/part mismatch/)});
test('invalid negative stock and arithmetic rejected',async()=>await assert.rejects(verify(mutate('stockMovements/'+id(1),m=>m.afterQty=-1)),/transition/));
test('receipt mismatched amount or count rejected',async()=>{await assert.rejects(verify(mutate('receipts/'+rid+'/lines/'+part,l=>l.lineTotalPaise=501)),/receipt line/);await assert.rejects(verify(mutate('receipts/'+rid,r=>r.postedCount=0)),/counters/)});
test('reversal wrong original rejected',async()=>await assert.rejects(verify(mutate('receipts/'+rid+'/lines/'+part+'/reversal/result',v=>v.originalMovementId=id(1))),/original/));
test('return mismatch or missing technician rejected',async()=>{await assert.rejects(verify(mutate('issueSlips/'+slip,s=>s.returnedQty=1)),/return mismatch/);await assert.rejects(verify(data().filter(r=>r.path!=='technicians/T_TECH')),/Invalid issue slip/)});
test('unlinked purchase movement rejected',async()=>{const r=data().filter(x=>!x.path.startsWith('receipts/'));await assert.rejects(verify(r),/Orphan/)});
test('duplicate or ambiguous linked movement rejected',async()=>await assert.rejects(verify(mutate('stockMovements/'+id(2),m=>m.issueSlipId=slip)),/Ambiguous/));
test('wrong canonical part or invalid last marker rejected',async()=>{await assert.rejects(verify(mutate('parts/'+part,p=>p.sku='abc')),/part identity/);await assert.rejects(verify(mutate('stockBalances/'+part,b=>b.lastMovementId=id(1))),/Ledger\/balance/)});
test('offline command validates private local file and exits nonzero on failure',async()=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {spawnSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const dir=await mkdtemp(join(tmpdir(),'stores-audit-'));
 try{
  const f=join(dir,'synthetic.json'),cli=fileURLToPath(new URL('../verify-recovery-audit.mjs',import.meta.url));
  await writeFile(f,JSON.stringify(await env(data())));
  const run=()=>spawnSync(process.execPath,[cli,f],{encoding:'utf8'});
  const good=run();assert.equal(good.status,0,good.stderr);assert.match(good.stdout,/PASS: offline reconciliation/);
  await writeFile(f,'{"bad":true}');
  const bad=run();assert.equal(bad.status,1);assert.match(bad.stderr,/FAIL:/);
 }finally{await rm(dir,{recursive:true,force:true})}
});
