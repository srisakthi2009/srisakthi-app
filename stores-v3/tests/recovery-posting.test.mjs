import test from 'node:test';
import assert from 'node:assert/strict';
import {ROOT,postRecoveryPurchase,postRecoveryStockOut,postRecoveryOpening,postRecoveryTechnicianIssue,postRecoveryTechnicianReturn,createRecoveryAdminStore,MAX_FIFO_BATCHES} from '../src/services/recovery-posting.mjs';
import {partDocumentId} from '../src/services/part-model.mjs';
const org='organizations/sri-sakthi-electronics', p=(c,id)=>ROOT+'/'+c+'/'+id;
const actor={uid:'admin',provider:'password'};
const sku='0001/A',sku2='0002',partId=partDocumentId(sku),partId2=partDocumentId(sku2);
const master=s=>({sku:s,name:'Cover',brand:'Haier',category:'TV',minStock:0,maxStock:20,reorderLevel:5,fixedRatePaise:2500,active:true});
const purchase=(op='P1',invoice='INV-1',lines=[{sku,quantity:3}])=>({operationId:op,supplierId:'S1',invoiceNo:invoice,invoiceDate:'2026-10-01',inwardDate:'2026-10-01',orderType:'Normal',taxPaise:null,remarks:'',lines});
const out=(op='O1',quantity=2)=>({operationId:op,sku,quantity,issueDate:'2026-12-27',reference:'Approved issue'});
// Serial atomic fake: tests business contract, not Firestore SDK or rule enforcement.
function fake(){
 let state=new Map([[org+'/members/admin',{active:true,role:'admin'}],[org+'/members/viewer',{active:true,role:'viewer'}],
 [p('suppliers','S1'),{active:true}],[p('technicians','TECH1'),{active:true}],[p('masters',partId),master(sku)],[p('masters',partId2),master(sku2)],
 [p('balances',partId),{sku,quantity:0,nextSequence:1,reconciled:true}],
 [p('balances',partId2),{sku:sku2,quantity:0,nextSequence:1,reconciled:true}]]);
 let queue=Promise.resolve(),failOnWrite=false;
 const store={projectId:'demo-stores-v3',timestamp:()=>1234,
   runTransaction(fn){const job=queue.then(async()=>{
     const copy=structuredClone(state);let wrote=false;
     const write=()=>{wrote=true;if(failOnWrite)throw Error('Simulated commit error')};
     const read=()=>{if(wrote)throw Error('Read after write')};
     const result=await fn({
       async get(k){read();return copy.get(k)??null},
       async activeBatches(id,limit){read();return [...copy].filter(([k,v])=>k.startsWith(ROOT+'/batches/')&&v.partId===id&&v.quantity>0).map(([,v])=>v).slice(0,limit)},
       async allBatches(id,limit){read();return [...copy].filter(([k,v])=>k.startsWith(ROOT+'/batches/')&&v.partId===id).map(([,v])=>v).slice(0,limit)},
       create(k,v){write();if(copy.has(k))throw Error('Duplicate document');copy.set(k,v)},
       set(k,v){write();copy.set(k,v)},
       update(k,v){write();if(!copy.has(k))throw Error('Missing document');copy.set(k,{...copy.get(k),...v})}
     });
     state=copy;return result;
   });queue=job.catch(()=>{});return job;}
 };
 return {store,read:k=>state.get(k),set:(k,v)=>state.set(k,v),delete:k=>state.delete(k),entries:()=>[...state],fail:()=>{failOnWrite=true}};
}
test('multi-line invoice atomically records fixed-rate history, ledger and all balances',async()=>{
 const f=fake(), r=await postRecoveryPurchase(f.store,actor,purchase('P1','INV-1',[{sku,quantity:3},{sku:sku2,quantity:2}]));
 assert.equal(r.totalFixedValuePaise,'12500');assert.equal(r.lineCount,2);
 assert.equal(f.read(p('balances',partId)).quantity,3);assert.equal(f.read(p('balances',partId2)).quantity,2);
 const receipt=f.read(p('receipts',r.receiptId));assert.equal(receipt.taxPaise,null);
 assert.equal(f.entries().filter(([k])=>k.startsWith(ROOT+'/ledger/')).length,2);
 assert.equal(f.entries().filter(([k])=>k.startsWith(ROOT+'/batches/')).length,2);
});
test('identical retry is a no-op, conflicting operation and normalized invoice duplicate denied',async()=>{
 const f=fake(),r=await postRecoveryPurchase(f.store,actor,purchase());
 assert.deepEqual(await postRecoveryPurchase(f.store,actor,purchase()),{...r,replayed:true});
 await assert.rejects(postRecoveryPurchase(f.store,actor,purchase('P1','other')),/Operation ID/);
 await assert.rejects(postRecoveryPurchase(f.store,actor,purchase('P2',' inv-1 ')),/already posted/);
 assert.equal(f.read(p('balances',partId)).quantity,3);
});
test('reject duplicate lines, invalid tax, inactive supplier and missing reconciliation with no writes',async()=>{
 const f=fake(),before=f.entries();
 await assert.rejects(postRecoveryPurchase(f.store,actor,purchase('P1','X',[{sku,quantity:1},{sku:sku.toLowerCase(),quantity:1}])),/Duplicate part/);
 await assert.rejects(postRecoveryPurchase(f.store,actor,{...purchase(),taxPaise:-1}));
 f.delete(p('balances',partId2));
 await assert.rejects(postRecoveryPurchase(f.store,actor,purchase('P1','X',[{sku,quantity:1},{sku:sku2,quantity:1}])),/reconciliation/);
 assert.equal(f.read(p('balances',partId)).quantity,0);
 assert.equal(f.entries().length,before.length-1);
 f.set(p('suppliers','S1'),{active:false});
 await assert.rejects(postRecoveryPurchase(f.store,actor,purchase()),/supplier/);
});
test('authorization checked before both new posting and replay; dev only',async()=>{
 const f=fake();
 await assert.rejects(postRecoveryPurchase(f.store,{uid:'viewer',provider:'password'},purchase()),/admin/);
 await assert.rejects(postRecoveryPurchase(f.store,{uid:'admin',provider:'google.com'},purchase()),/Password/);
 await assert.rejects(postRecoveryPurchase({...f.store,projectId:'srisakthi-stores-prod'},actor,purchase()),/Non-development/);
 await postRecoveryPurchase(f.store,actor,purchase());
 f.set(org+'/members/admin',{active:false,role:'admin'});
 await assert.rejects(postRecoveryPurchase(f.store,actor,purchase()),/admin/);
});
test('stock out uses FIFO historical rates even after master price update',async()=>{
 const f=fake();
 await postRecoveryPurchase(f.store,actor,purchase());
 f.set(p('masters',partId),{...master(sku),fixedRatePaise:4000});
 await postRecoveryPurchase(f.store,actor,{...purchase('P2','INV-2'),inwardDate:'2026-11-01'});
 const r=await postRecoveryStockOut(f.store,actor,out('O1',4));
 assert.equal(r.afterQty,2);assert.equal(r.knownValuePaise,'11500');
 assert.deepEqual(await postRecoveryStockOut(f.store,actor,out('O1',4)),{...r,replayed:true});
 const batches=f.entries().filter(([k])=>k.startsWith(ROOT+'/batches/')).map(([,v])=>v);
 assert.deepEqual(batches.map(b=>b.quantity),[0,2]);
});
test('concurrent operations serialize in fake: insufficient stock cannot overdraw',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 const results=await Promise.allSettled([postRecoveryStockOut(f.store,actor,out('O1',2)),postRecoveryStockOut(f.store,actor,out('O2',2))]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(f.read(p('balances',partId)).quantity,1);
});
test('mismatched stock totals and unknown inward dates reject without posting',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 f.set(p('balances',partId),{sku,quantity:4,nextSequence:2,reconciled:true});
 await assert.rejects(postRecoveryStockOut(f.store,actor,out()),/disagrees/);
 f.set(p('balances',partId),{sku,quantity:3,nextSequence:2,reconciled:true});
 const [k,b]=f.entries().find(([k])=>k.startsWith(ROOT+'/batches/'));
 f.set(k,{...b,inwardDate:null});
 await assert.rejects(postRecoveryStockOut(f.store,actor,out()),/unknown inward/);
 assert.equal(f.read(p('balances',partId)).quantity,3);
});
test('batch safety cap fails closed rather than allocating incomplete FIFO set',async()=>{
 const f=fake();
 for(let i=0;i<=MAX_FIFO_BATCHES;i++)f.set(p('batches','B'+i),{batchId:'B'+i,partId,sku,quantity:1,sequence:i,inwardDate:'2026-10-01',fixedRatePaise:1});
 f.set(p('balances',partId),{sku,quantity:MAX_FIFO_BATCHES+1,nextSequence:MAX_FIFO_BATCHES+2,reconciled:true});
 await assert.rejects(postRecoveryStockOut(f.store,actor,out()),/safety limit/);
});
test('simulated write failure leaves no partial operation or stock',async()=>{
 const f=fake(),before=f.entries();f.fail();
 await assert.rejects(postRecoveryPurchase(f.store,actor,purchase()),/Simulated commit/);
 assert.deepEqual(f.entries(),before);
});
test('trusted adapter refuses missing or mismatched Firebase project identity',()=>{
 const db={runTransaction(){}};
 assert.throws(()=>createRecoveryAdminStore({db,projectId:'demo-stores-v3',serverTimestamp:()=>0}));
 assert.throws(()=>createRecoveryAdminStore({db:{...db,projectId:'srisakthi-stores-prod'},projectId:'srisakthi-stores-dev',serverTimestamp:()=>0}));
});
const opening=(op='OPEN1',quantity=3,batches=[{quantity:3,inwardDate:'2026-09-01',fixedRatePaise:1200,sourceReference:'COUNT-SHEET-1'}])=>({
 operationId:op,sku,quantity,batches,source:'physical-count',verified:true,countDate:'2026-12-27',reference:'COUNT-SHEET-1'});
const techIssue=(op='TECH-I1',qty=2)=>({operationId:op,technicianId:'TECH1',issueDate:'2026-12-27',lines:[{sku,quantity:qty}]});
const techReturn=(slipId,op='TECH-R1',disposition='Good / Unused',qty=1)=>({operationId:op,technicianId:'TECH1',slipId,sku,quantity:qty,disposition,returnDate:'2026-12-27'});
const stockQty=f=>f.read(p('balances',partId)).quantity;
const outstanding=f=>f.entries().filter(([k])=>k.startsWith(ROOT+'/technicianOutstanding/')).map(([,v])=>v);
test('opening reconciles verified batch count once and preserves historical cost',async()=>{
 const f=fake();f.delete(p('balances',partId));
 const r=await postRecoveryOpening(f.store,actor,opening());
 assert.equal(stockQty(f),3);assert.equal(r.unknownRateQty,0);
 assert.deepEqual(await postRecoveryOpening(f.store,actor,opening()),{...r,replayed:true});
 await assert.rejects(postRecoveryOpening(f.store,actor,opening('OPEN2')),/already initialized/);
 const result=await postRecoveryStockOut(f.store,actor,out('O1',2));
 assert.equal(result.knownValuePaise,'2400');assert.equal(stockQty(f),1);
});
test('opening preserves unknown date/cost and refuses invented FIFO allocation',async()=>{
 const f=fake();f.delete(p('balances',partId));
 const r=await postRecoveryOpening(f.store,actor,opening('OPEN1',3,[{quantity:3,inwardDate:null,fixedRatePaise:null,sourceReference:'LEGACY-CHECK'}]));
 assert.equal(r.unknownDateQty,3);assert.equal(r.unknownRateQty,3);
 await assert.rejects(postRecoveryStockOut(f.store,actor,out()),/unknown inward dates/);
 assert.equal(stockQty(f),3);
});
test('opening rejects mismatched counts, unverified review, existing history and future dates',async()=>{
 const f=fake();f.delete(p('balances',partId));
 await assert.rejects(postRecoveryOpening(f.store,actor,opening('OPEN1',4)),/match verified count/);
 await assert.rejects(postRecoveryOpening(f.store,actor,{...opening(),verified:false}),/review required/);
 await assert.rejects(postRecoveryOpening(f.store,actor,{...opening(),source:'new-empty'}),/must be zero/);
 await assert.rejects(postRecoveryOpening(f.store,actor,opening('OPEN1',3,[{quantity:3,inwardDate:'2026-12-28',fixedRatePaise:1,sourceReference:'COUNT'}])),/after count date/);
 f.set(p('batches','old'),{partId,quantity:0});
 await assert.rejects(postRecoveryOpening(f.store,actor,opening()),/Existing batch history/);
 assert.equal(f.read(p('balances',partId)),undefined);
});
test('zero opening requires explicit new-empty initialization',async()=>{
 const f=fake();f.delete(p('balances',partId));
 const result=await postRecoveryOpening(f.store,actor,{...opening('EMPTY',0,[]),source:'new-empty'});
 assert.equal(result.quantity,0);assert.equal(stockQty(f),0);
 await postRecoveryPurchase(f.store,actor,purchase());assert.equal(stockQty(f),3);
});
test('technician issue transfers store stock atomically, retains historical rate, replay safe',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 f.set(p('masters',partId),{...master(sku),fixedRatePaise:7000});
 const r=await postRecoveryTechnicianIssue(f.store,actor,techIssue());
 assert.equal(r.knownValuePaise,'5000');assert.equal(stockQty(f),1);
 assert.equal(outstanding(f)[0].quantity,2);assert.equal(outstanding(f)[0].allocations[0].fixedRatePaise,2500);
 assert.deepEqual(await postRecoveryTechnicianIssue(f.store,actor,techIssue()),{...r,replayed:true});
 await assert.rejects(postRecoveryTechnicianIssue(f.store,actor,techIssue('TECH-I1',1)),/Operation ID conflict/);
});
test('multi-line technician issue refuses whole transfer if second line lacks stock',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 await assert.rejects(postRecoveryTechnicianIssue(f.store,actor,{...techIssue(),lines:[{sku,quantity:2},{sku:sku2,quantity:1}]}),/Insufficient stock/);
 assert.equal(stockQty(f),3);assert.equal(outstanding(f).length,0);
 await assert.rejects(postRecoveryTechnicianIssue(f.store,actor,{...techIssue(),callId:'C1'}),/General stock only/);
 f.set(p('technicians','TECH1'),{active:false});
 await assert.rejects(postRecoveryTechnicianIssue(f.store,actor,techIssue()),/Active technician/);
});
test('partial good return restores original batch, consumed only reduces outstanding, no duplicate deduction',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 const issue=await postRecoveryTechnicianIssue(f.store,actor,techIssue('TECH-I1',3));
 const r=await postRecoveryTechnicianReturn(f.store,actor,techReturn(issue.slipId,'R1','Good / Unused',1));
 assert.equal(r.storeQty,1);assert.equal(r.outstandingQty,2);
 assert.deepEqual(await postRecoveryTechnicianReturn(f.store,actor,techReturn(issue.slipId,'R1','Good / Unused',1)),{...r,replayed:true});
 const used=await postRecoveryTechnicianReturn(f.store,actor,techReturn(issue.slipId,'R2','Used / Consumed',2));
 assert.equal(used.outstandingQty,0);assert.equal(used.storeQty,1);assert.equal(used.consumedQty,2);
 await assert.rejects(postRecoveryTechnicianReturn(f.store,actor,techReturn(issue.slipId,'R3')),/exceeds outstanding/);
 const batch=f.entries().find(([k])=>k.startsWith(ROOT+'/batches/'))[1];
 assert.equal(batch.inwardDate,'2026-10-01');assert.equal(batch.fixedRatePaise,2500);
});
test('return rejects mismatched technician, backdated return and unlinked defective intake',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 const issue=await postRecoveryTechnicianIssue(f.store,actor,techIssue());
 const r=techReturn(issue.slipId);
 await assert.rejects(postRecoveryTechnicianReturn(f.store,actor,{...r,technicianId:'OTHER'}),/Matching outstanding/);
 await assert.rejects(postRecoveryTechnicianReturn(f.store,actor,{...r,returnDate:'2026-12-26'}),/before issue/);
 await assert.rejects(postRecoveryTechnicianReturn(f.store,actor,{...r,disposition:'Defective'}),/separate linked workflow/);
 assert.equal(stockQty(f),1);assert.equal(outstanding(f)[0].quantity,2);
});
test('concurrent returns cannot restore or consume more than issue',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 const issue=await postRecoveryTechnicianIssue(f.store,actor,techIssue());
 const r=await Promise.allSettled([
 postRecoveryTechnicianReturn(f.store,actor,techReturn(issue.slipId,'R1','Good / Unused',2)),
 postRecoveryTechnicianReturn(f.store,actor,techReturn(issue.slipId,'R2','Used / Consumed',2))]);
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(outstanding(f)[0].quantity,0);
 assert.equal(stockQty(f),3);
});
test('return refuses changed historical batch snapshot without modifying either balance',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 const issue=await postRecoveryTechnicianIssue(f.store,actor,techIssue());
 const [k,b]=f.entries().find(([k])=>k.startsWith(ROOT+'/batches/'));
 f.set(k,{...b,fixedRatePaise:999});
 await assert.rejects(postRecoveryTechnicianReturn(f.store,actor,techReturn(issue.slipId)),/historical rate mismatch/);
 assert.equal(stockQty(f),1);assert.equal(outstanding(f)[0].quantity,2);
});
