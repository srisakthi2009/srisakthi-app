import test from 'node:test';
import assert from 'node:assert/strict';
import {ROOT,postRecoveryPurchase,postRecoveryStockOut,postRecoveryOpening,postRecoveryTechnicianIssue,postRecoveryTechnicianReturn,postRecoveryDefectiveIntake,advanceRecoveryDefectiveClaim,summarizeRecoveryClaims,postRecoveryAdjustment,DEFECTIVE_STATUSES,registerRecoveryAsset,receiveRecoveryAssetUnits,issueRecoveryAsset,returnRecoveryAsset,createRecoveryAdminStore,MAX_FIFO_BATCHES} from '../src/services/recovery-posting.mjs';
import {buildRecoveryAssetReport,filterRecoveryAssetRows} from '../src/services/recovery-asset-report.mjs';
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
       async scan(kind,limit){read();return [...copy].filter(([k])=>k.startsWith(ROOT+'/'+kind+'/')).map(([k,data])=>({id:k.split('/').at(-1),data})).slice(0,limit)},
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
async function consumed(f,qty=2){
 await postRecoveryPurchase(f.store,actor,purchase());
 const i=await postRecoveryTechnicianIssue(f.store,actor,techIssue('TI',qty));
 return postRecoveryTechnicianReturn(f.store,actor,techReturn(i.slipId,'USED','Used / Consumed',qty));
}
const intake=(consumptionId,op='D1',qty=1)=>({operationId:op,consumptionId,technicianId:'TECH1',
 source:'customer-replaced-old-part',oldSku:sku2,quantity:qty,arrivalDate:'2026-12-27',warrantyType:'Warranty',
 condition:'Old defective',reference:'RETURN-1',expectedClaimPaise:1200});
const advance=(claimId,revision,to,details={},op='S'+revision)=>({claimId,expectedRevision:revision,to,details,operationId:op,eventDate:'2026-12-27'});
const detailsByStatus={
 'Verified / Approved':{verificationReference:'V1'},'SR Number Updated':{srNumber:'SR1'},
 'DPR Created':{dprNumber:'DPR1',dprDate:'2026-12-27'},'Ready for Dispatch':{boxNumber:'BOX1'},
 'Sent to Company':{courier:'Courier',awb:'AWB1'},'Company Received':{companyReceiptReference:'REC1'},
 'Warranty Approved':{warrantyDecisionReference:'WA1'},'Warranty Rejected':{warrantyDecisionReference:'WR1',rejectionReason:'Not eligible'},
 'Credit Note Received':{cnNumber:'CN1',cnDate:'2026-12-27',receivedCreditPaise:1000},
 'Credit Note Verified':{cnVerificationReference:'CHECK1'},'Credit Note Adjusted':{cnAdjustmentReference:'ADJ1'},
 'Closed':{disposition:'company retained',dispositionReference:'DOC1'}
};
async function progress(f,claimId,statuses,start=0){
 let rev=start;
 for(const status of statuses){
  const r=await advanceRecoveryDefectiveClaim(f.store,actor,advance(claimId,rev,status,detailsByStatus[status]??{}));
  assert.equal(r.status,status);rev=r.revision;
 }
 return rev;
}
test('old defective intake uses consumed link, different SKU, does not change good stock or technician outstanding',async()=>{
 const f=fake(),u=await consumed(f);
 const r=await postRecoveryDefectiveIntake(f.store,actor,intake(u.returnId));
 assert.equal(stockQty(f),1);assert.equal(outstanding(f)[0].quantity,0);
 assert.equal(f.read(p('balances',partId2)).quantity,0);
 const c=f.read(p('defectiveClaims',r.claimId));assert.equal(c.oldSku,sku2);assert.equal(c.issuedSku,sku);assert.equal(c.fixedRatePaise,2500);
 assert.equal(c.receivedCreditPaise,null);assert.equal(c.physicalLocation,'store');
 assert.deepEqual(await postRecoveryDefectiveIntake(f.store,actor,intake(u.returnId)),{...r,replayed:true});
 await postRecoveryDefectiveIntake(f.store,actor,intake(u.returnId,'D2'));
 await assert.rejects(postRecoveryDefectiveIntake(f.store,actor,intake(u.returnId,'D3')),/exceeds linked/);
 assert.equal(stockQty(f),1);
});
test('defective intake rejects new damaged part, missing consumption, and wrong technician',async()=>{
 const f=fake(),u=await consumed(f);
 await assert.rejects(postRecoveryDefectiveIntake(f.store,actor,{...intake(u.returnId),source:'new-store-damaged'}),/Only customer/);
 await assert.rejects(postRecoveryDefectiveIntake(f.store,actor,intake('fake')),/Matching consumed/);
 await assert.rejects(postRecoveryDefectiveIntake(f.store,actor,{...intake(u.returnId),technicianId:'OTHER'}),/Matching consumed/);
});
test('concurrent defective intakes cannot exceed consumed quantity',async()=>{
 const f=fake(),u=await consumed(f,1);
 const result=await Promise.allSettled([postRecoveryDefectiveIntake(f.store,actor,intake(u.returnId,'D1')),postRecoveryDefectiveIntake(f.store,actor,intake(u.returnId,'D2'))]);
 assert.equal(result.filter(x=>x.status==='fulfilled').length,1);assert.equal(stockQty(f),2);
});
test('17 exact statuses and approved CN branch records evidence and actual credit without stock movements',async()=>{
 const f=fake(),u=await consumed(f),r=await postRecoveryDefectiveIntake(f.store,actor,intake(u.returnId));
 assert.equal(DEFECTIVE_STATUSES.length,17);
 const list=DEFECTIVE_STATUSES.slice(1).filter(s=>s!=='Warranty Rejected');
 await progress(f,r.claimId,list);
 const c=f.read(p('defectiveClaims',r.claimId));
 assert.equal(c.status,'Closed');assert.equal(c.outcome,'approved');assert.equal(c.receivedCreditPaise,1000);assert.equal(c.cnNumber,'CN1');assert.equal(stockQty(f),1);
 assert.deepEqual(summarizeRecoveryClaims([c]),{pendingQty:0,pendingExpectedPaise:'0',unknownExpectedQty:0,receivedCreditPaise:'1000',physicalStoreQty:0,rejectedQty:0});
});
test('rejected branch closes with evidence and never fabricates CN received',async()=>{
 const f=fake(),u=await consumed(f),r=await postRecoveryDefectiveIntake(f.store,actor,intake(u.returnId));
 const rev=await progress(f,r.claimId,[...DEFECTIVE_STATUSES.slice(1,10),'Warranty Rejected']);
 await assert.rejects(advanceRecoveryDefectiveClaim(f.store,actor,advance(r.claimId,rev,'Credit Note Pending')),/Invalid claim status/);
 await progress(f,r.claimId,['Closed'],rev);
 const c=f.read(p('defectiveClaims',r.claimId));assert.equal(c.outcome,'rejected');assert.equal(c.receivedCreditPaise,null);
 assert.equal(summarizeRecoveryClaims([c]).receivedCreditPaise,'0');
});
test('claim transitions require evidence, sequence, current revision and idempotent retry',async()=>{
 const f=fake(),u=await consumed(f),r=await postRecoveryDefectiveIntake(f.store,actor,intake(u.returnId));
 await assert.rejects(advanceRecoveryDefectiveClaim(f.store,actor,advance(r.claimId,0,'Credit Note Received',detailsByStatus['Credit Note Received'])),/Invalid claim status/);
 const first=advance(r.claimId,0,'Pending Verification');
 const res=await advanceRecoveryDefectiveClaim(f.store,actor,first);
 assert.deepEqual(await advanceRecoveryDefectiveClaim(f.store,actor,first),{...res,replayed:true});
 await assert.rejects(advanceRecoveryDefectiveClaim(f.store,actor,advance(r.claimId,1,'Verified / Approved')),/verificationReference/);
 await assert.rejects(advanceRecoveryDefectiveClaim(f.store,actor,advance(r.claimId,0,'Verified / Approved',detailsByStatus['Verified / Approved'],'NEW')),/Stale claim revision/);
 const rows=summarizeRecoveryClaims([f.read(p('defectiveClaims',r.claimId))]);assert.equal(rows.pendingExpectedPaise,'1200');assert.equal(rows.receivedCreditPaise,'0');assert.equal(rows.physicalStoreQty,1);
});
const adjust=(op='AD1',expectedQuantity=3,physicalQuantity=2,reason='Physical Stock Correction')=>({operationId:op,sku,expectedQuantity,physicalQuantity,reason,countDate:'2026-12-27',evidence:'COUNT-1',remarks:'Verified difference'});
test('stock correction records before/after and FIFO history exactly once',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 const r=await postRecoveryAdjustment(f.store,actor,adjust());assert.equal(r.delta,-1);assert.equal(stockQty(f),2);
 const h=f.read(p('adjustments',r.adjustmentId));assert.equal(h.before,3);assert.equal(h.afterQty,2);assert.equal(h.allocations[0].fixedRatePaise,2500);
 assert.deepEqual(await postRecoveryAdjustment(f.store,actor,adjust()),{...r,replayed:true});
 await assert.rejects(postRecoveryAdjustment(f.store,actor,adjust('AD2')),/Stale physical count/);
});
test('positive correction explicitly retains unknown rate and date; no invented master valuation',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 await postRecoveryAdjustment(f.store,actor,{...adjust('AD1',3,4),inwardDate:null,fixedRatePaise:null});
 assert.equal(stockQty(f),4);assert(f.entries().some(([k,b])=>k.startsWith(ROOT+'/batches/')&&b.fixedRatePaise===null&&b.inwardDate===null));
 await assert.rejects(postRecoveryStockOut(f.store,actor,out()),/unknown inward dates/);
});
test('damaged new stock removes identified batch only, no defective claim',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 await postRecoveryPurchase(f.store,actor,{...purchase('P2','INV-2'),inwardDate:'2026-11-01'});
 const batches=f.entries().filter(([k])=>k.startsWith(ROOT+'/batches/')).map(([,v])=>v);
 await postRecoveryAdjustment(f.store,actor,{...adjust('AD1',6,5,'Damaged Store Stock'),affectedBatchId:batches[1].batchId});
 assert.equal(f.read(p('batches',batches[0].batchId)).quantity,3);
 assert.equal(f.read(p('batches',batches[1].batchId)).quantity,2);
 assert.equal(f.entries().filter(([k])=>k.startsWith(ROOT+'/defectiveClaims/')).length,0);
});
test('adjustment rejects nonadmin, missing reason/evidence, negative count, and loss increase',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 await assert.rejects(postRecoveryAdjustment(f.store,{uid:'viewer',provider:'password'},adjust()),/admin/);
 await assert.rejects(postRecoveryAdjustment(f.store,actor,{...adjust(),evidence:''}),/evidence/);
 await assert.rejects(postRecoveryAdjustment(f.store,actor,adjust('AD1',3,-1)),/Invalid counted/);
 await assert.rejects(postRecoveryAdjustment(f.store,actor,adjust('AD1',3,4,'Missing Stock')),/cannot increase/);
 assert.equal(stockQty(f),3);
});
const asset=(op='AS1',code='0001',overrides={})=>({operationId:op,code,name:'Demo uniform',category:'Uniform',serial:null,
 quantity:5,unitValuePaise:20000,depositPaise:5000,registeredDate:'2026-12-01',condition:'Good',reference:'OPEN-ASSET',...overrides});
const assetIssue=(op='AI1',quantity=2,code='0001')=>({operationId:op,code,technicianId:'TECH1',quantity,issueDate:'2026-12-02',condition:'Good',reference:'ASSET-ISSUE'});
const assetReturn=(assignmentId,op='AR1',disposition='returned',quantity=1)=>({operationId:op,assignmentId,technicianId:'TECH1',quantity,disposition,eventDate:'2026-12-03',condition:disposition==='returned'?'Good':disposition,reference:'ASSET-RETURN',remarks:'Verified'});
const assetsOf=f=>f.entries().filter(([k])=>k.startsWith(ROOT+'/assets/')).map(([,v])=>v);
function assetReport(f){
 const rows=c=>f.entries().filter(([k])=>k.startsWith(ROOT+'/'+c+'/')).map(([k,v])=>({...v,...(c==='assetEvents'?{eventId:k.split('/').at(-1)}:{})}));
 return buildRecoveryAssetReport({complete:true,assets:rows('assets'),assetAssignments:rows('assetAssignments'),assetEvents:rows('assetEvents')});
}
test('asset registration exact categories, leading-zero code, integer value and separate spare stock',async()=>{
 const f=fake();const r=await registerRecoveryAsset(f.store,actor,asset());
 assert.equal(r.availableQty,5);assert.equal(assetsOf(f)[0].code,'0001');assert.equal(stockQty(f),0);
 assert.deepEqual(await registerRecoveryAsset(f.store,actor,asset()),{...r,replayed:true});
 await assert.rejects(registerRecoveryAsset(f.store,actor,asset('AS2')),/code already/);
 await assert.rejects(registerRecoveryAsset(f.store,actor,asset('AS3','0002',{category:'Other'})),/category/);
 await assert.rejects(registerRecoveryAsset(f.store,actor,asset('AS3','0002',{unitValuePaise:0.5})),/unit value/);
 await assert.rejects(registerRecoveryAsset(f.store,actor,asset('AS3','0002',{condition:'Damaged'})),/Usable asset condition/);
});
test('serialized asset unique globally, quantity exactly one; duplicate assignment blocked',async()=>{
 const f=fake();await registerRecoveryAsset(f.store,actor,asset('AS1','M001',{category:'Machine & Meter',serial:'000/abc',quantity:1}));
 await assert.rejects(registerRecoveryAsset(f.store,actor,asset('AS2','M002',{serial:'000/ABC',quantity:1})),/serial already/);
 await assert.rejects(registerRecoveryAsset(f.store,actor,asset('AS3','M003',{serial:'000/DEF',quantity:2})),/quantity must be one/);
 const results=await Promise.allSettled([issueRecoveryAsset(f.store,actor,assetIssue('I1',1,'M001')),issueRecoveryAsset(f.store,actor,assetIssue('I2',1,'M001'))]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(assetsOf(f)[0].assignedQty,1);
});
test('bulk intake preserves unit valuation and refuses serial/restock or changed rate',async()=>{
 const f=fake();await registerRecoveryAsset(f.store,actor,asset());
 const input={operationId:'IN1',code:'0001',quantity:3,eventDate:'2026-12-02',unitValuePaise:20000,condition:'Good',reference:'RECEIPT'};
 const r=await receiveRecoveryAssetUnits(f.store,actor,input);assert.equal(r.availableQty,8);
 assert.deepEqual(await receiveRecoveryAssetUnits(f.store,actor,input),{...r,replayed:true});
 await assert.rejects(receiveRecoveryAssetUnits(f.store,actor,{...input,operationId:'IN2',unitValuePaise:22000}),/distinct asset code/);
});
test('asset issue and partial return maintain balances; retry and over-return denied',async()=>{
 const f=fake();await registerRecoveryAsset(f.store,actor,asset());
 const i=await issueRecoveryAsset(f.store,actor,assetIssue());
 assert.deepEqual(await issueRecoveryAsset(f.store,actor,assetIssue()),{...i,replayed:true});
 assert.equal(i.availableQty,3);assert.equal(i.assignedQty,2);
 const r=await returnRecoveryAsset(f.store,actor,assetReturn(i.assignmentId));
 assert.equal(r.availableQty,4);assert.equal(r.outstandingQty,1);
 assert.deepEqual(await returnRecoveryAsset(f.store,actor,assetReturn(i.assignmentId)),{...r,replayed:true});
 await assert.rejects(returnRecoveryAsset(f.store,actor,assetReturn(i.assignmentId,'AR2','returned',2)),/exceeds outstanding/);
 assert.equal(stockQty(f),0);
});
test('damage and lost assets never increase available or enter defective/CN stock',async()=>{
 const f=fake();await registerRecoveryAsset(f.store,actor,asset());
 const i=await issueRecoveryAsset(f.store,actor,assetIssue('I1',3));
 await returnRecoveryAsset(f.store,actor,assetReturn(i.assignmentId,'R1','damaged',1));
 await returnRecoveryAsset(f.store,actor,assetReturn(i.assignmentId,'R2','lost',2));
 const a=assetsOf(f)[0];assert.equal(a.availableQty,2);assert.equal(a.damagedQty,1);assert.equal(a.lostQty,2);assert.equal(a.assignedQty,0);
 assert.equal(f.entries().filter(([k])=>k.startsWith(ROOT+'/defectiveClaims/')).length,0);
 assert.equal(stockQty(f),0);
});
test('asset authorization, wrong technician, backdate, and missing damage remarks rejected',async()=>{
 const f=fake();
 await assert.rejects(registerRecoveryAsset(f.store,{uid:'viewer',provider:'password'},asset()),/admin/);
 await registerRecoveryAsset(f.store,actor,asset());
 await assert.rejects(issueRecoveryAsset(f.store,actor,{...assetIssue(),technicianId:'OTHER'}),/Active asset and technician/);
 const i=await issueRecoveryAsset(f.store,actor,assetIssue());
 await assert.rejects(returnRecoveryAsset(f.store,actor,{...assetReturn(i.assignmentId),technicianId:'OTHER'}),/Matching asset assignment/);
 await assert.rejects(returnRecoveryAsset(f.store,actor,{...assetReturn(i.assignmentId),eventDate:'2026-12-01'}),/Backdated/);
 await assert.rejects(returnRecoveryAsset(f.store,actor,{...assetReturn(i.assignmentId,'AR1','damaged'),remarks:''}),/Invalid remarks/);
 assert.equal(assetsOf(f)[0].assignedQty,2);
});
test('asset report reconciles custody, separate value and nominal deposit; history searchable',async()=>{
 const f=fake();await registerRecoveryAsset(f.store,actor,asset());
 const i=await issueRecoveryAsset(f.store,actor,assetIssue('I1',3));
 await returnRecoveryAsset(f.store,actor,assetReturn(i.assignmentId,'R1','returned',1));
 const r=assetReport(f);assert.equal(r.summary.registered.quantity,5);assert.equal(r.summary.available.quantity,3);
 assert.equal(r.summary.assigned.knownValuePaise,'40000');assert.equal(r.summary.outstandingNominalDeposit.knownValuePaise,'10000');
 assert.equal(r.pending[0].quantity,2);assert.equal(r.technicians[0].quantity,2);assert.equal(r.statement.length,3);
 assert.equal(filterRecoveryAssetRows(r.statement,{technicianId:'TECH1'}).length,2);
});
test('unknown valuation and deposit remain explicit, missing custody snapshot rejected',async()=>{
 const f=fake();await registerRecoveryAsset(f.store,actor,asset('AS1','0001',{unitValuePaise:null,depositPaise:null}));
 await issueRecoveryAsset(f.store,actor,assetIssue());
 const r=assetReport(f);assert.equal(r.summary.assigned.unknownRateQty,2);assert.equal(r.pending[0].valuePaise,null);
 assert.equal(r.pending[0].nominalDepositPaise,null);
 assert.throws(()=>buildRecoveryAssetReport({complete:true,assets:assetsOf(f),assetAssignments:[],assetEvents:[]}),/does not reconcile/);
});

import {previewRecoveryImport,executeRecoveryImport,recoveryImportTemplate,recoveryImportErrorCsv,IMPORT_HEADERS} from '../src/services/recovery-import-model.mjs';
const importSnapshot=()=>({complete:true,masters:[master(sku),master(sku2)],suppliers:[{id:'S1',active:true}],technicians:[],balances:[{sku,quantity:0,reconciled:true},{sku:sku2,quantity:0,reconciled:true}],openings:[],receipts:[],batches:[]});
const importRows=(kind,...rows)=>[IMPORT_HEADERS[kind],...rows];
const newPart=(code='00003/A',group='TV')=>[code,'Haier','Cover',group,'A1',0,20,5,2500];
const purchaseRow=(code=sku,qty=2,invoice='INV-X')=>['S1',invoice,'2026-12-01','2026-12-02','Normal','','',code,qty];
test('recovery import: exact templates, leading zeros, typed Excel cells and strict groups',()=>{
 for(const kind of Object.keys(IMPORT_HEADERS))assert.equal(recoveryImportTemplate(kind),'\uFEFF'+IMPORT_HEADERS[kind].join(',')+'\r\n');
 const p=previewRecoveryImport({kind:'masters',source:importRows('masters',newPart()),snapshot:importSnapshot()});
 assert.equal(p.ok,true);assert.equal(p.commands[0].command.record.sku,'00003/A');
 for(const row of [newPart(3),newPart('00003','Television'),newPart('=1+1'),newPart(sku)]){
  const p=previewRecoveryImport({kind:'masters',source:importRows('masters',row),snapshot:importSnapshot()});assert.equal(p.ok,false);assert.equal(p.commands.length,0);
 }
});
test('CSV import preserves textual code, invalid rows block entire file, duplicate normalized code',()=>{
 const csv=recoveryImportTemplate('masters')+'00003/A,Haier,Cover,TV,A1,0,20,5,2500\r\n00003/a,Haier,Cover,TV,A1,0,20,5,2500';
 const p=previewRecoveryImport({kind:'masters',source:csv,snapshot:importSnapshot()});assert.equal(p.ok,false);assert.equal(p.digest,null);assert.match(recoveryImportErrorCsv(p),/Duplicate/);
});
test('purchase import groups invoice lines, uses master rate, rejects repeated invoice and header mismatch',()=>{
 const source=importRows('purchase',purchaseRow(),purchaseRow(sku2,3));const snapshot=importSnapshot();
 const p=previewRecoveryImport({kind:'purchase',source,snapshot});assert.equal(p.ok,true);assert.equal(p.commands.length,1);assert.equal(p.commands[0].command.reviewedLines[0].fixedRatePaise,2500);
 snapshot.receipts=[{supplierId:'S1',invoiceNo:'inv-x'}];assert.equal(previewRecoveryImport({kind:'purchase',source,snapshot}).ok,false);
 const bad=purchaseRow(sku2,3);bad[3]='2026-12-03';
 assert.equal(previewRecoveryImport({kind:'purchase',source:importRows('purchase',purchaseRow(),bad),snapshot:importSnapshot()}).ok,false);
});
test('opening import groups verified count and actual batch evidence; rejects mismatch',()=>{
 const snapshot=importSnapshot();snapshot.balances=[];
 const line=[sku,'physical-count','2026-12-03',3,'Count-1',2,'2026-10-01',2500,'Evidence-1'];
 const line2=[sku,'physical-count','2026-12-03',3,'Count-1',1,'','','Evidence-2'];
 const good=previewRecoveryImport({kind:'opening',source:importRows('opening',line,line2),snapshot});assert.equal(good.ok,true);assert.equal(good.commands[0].command.batches[1].fixedRatePaise,null);
 assert.equal(previewRecoveryImport({kind:'opening',source:importRows('opening',line),snapshot}).ok,false);
});
test('master import requires admin, exact digest and explicit confirmation; audited no overwrite',async()=>{
 const f=fake(),kind='masters',snapshot=importSnapshot(),source=importRows(kind,newPart());
 const expectedDigest=previewRecoveryImport({kind,source,snapshot}).digest;
 const input={kind,source,snapshot,expectedDigest,confirmed:true};
 await assert.rejects(executeRecoveryImport(f.store,actor,{...input,confirmed:false}),/approval/);
 await assert.rejects(executeRecoveryImport(f.store,actor,{...input,expectedDigest:'wrong'}),/changed/);
 await assert.rejects(executeRecoveryImport(f.store,{uid:'viewer',provider:'password'},input),/admin/);
 const result=await executeRecoveryImport(f.store,actor,input);assert.equal(result.status,'completed');
 assert.equal(f.read(p('masters',partDocumentId('00003/A'))).sku,'00003/A');
 assert.equal(f.read(p('balances',partDocumentId('00003/A'))),undefined);
 assert.equal(f.entries().filter(([k])=>k.startsWith(ROOT+'/masterEvents/')).length,1);
 assert.equal((await executeRecoveryImport(f.store,actor,input)).completed[0].result.replayed,true);
});
test('purchase import posts atomic invoice; changed reviewed master rate fails without stock write',async()=>{
 const f=fake(),kind='purchase',snapshot=importSnapshot(),source=importRows(kind,purchaseRow());
 const expectedDigest=previewRecoveryImport({kind,source,snapshot}).digest,input={kind,source,snapshot,expectedDigest,confirmed:true};
 f.set(p('masters',partId),{...master(sku),fixedRatePaise:3000});
 const stopped=await executeRecoveryImport(f.store,actor,input);assert.equal(stopped.status,'stopped');assert.match(stopped.failed.error,/Reviewed purchase/);assert.equal(f.read(p('balances',partId)).quantity,0);
 f.set(p('masters',partId),master(sku));
 assert.equal((await executeRecoveryImport(f.store,actor,input)).status,'completed');assert.equal(f.read(p('balances',partId)).quantity,2);
});
test('import stop reports previously committed rows and never runs later commands',async()=>{
 const f=fake(),kind='suppliers',snapshot=importSnapshot(),source=importRows(kind,['S2','Supplier 2','',''],['S3','Supplier 3','',''],['S4','Supplier 4','','']);
 const expectedDigest=previewRecoveryImport({kind,source,snapshot}).digest;
 f.set(p('suppliers','S3'),{id:'S3',active:true});
 const r=await executeRecoveryImport(f.store,actor,{kind,source,snapshot,expectedDigest,confirmed:true});
 assert.equal(r.status,'stopped');assert.equal(r.completed.length,1);assert.deepEqual(r.failed.rows,[3]);assert.deepEqual(r.pending,[[4]]);assert.equal(f.read(p('suppliers','S4')),undefined);
});
test('technician master import and zero opening use existing guarded posting',async()=>{
 const f=fake();let kind='technicians',snapshot=importSnapshot(),source=importRows(kind,['TECH2','Technician 2','012345']);
 let expectedDigest=previewRecoveryImport({kind,source,snapshot}).digest;
 assert.equal((await executeRecoveryImport(f.store,actor,{kind,source,snapshot,expectedDigest,confirmed:true})).status,'completed');
 assert.equal(f.read(p('technicians','TECH2')).phone,'012345');
 kind='opening';snapshot.balances=[];f.delete(p('balances',partId));
 source=importRows(kind,[sku,'new-empty','2026-12-03',0,'New part','','','','']);
 expectedDigest=previewRecoveryImport({kind,source,snapshot}).digest;
 assert.equal((await executeRecoveryImport(f.store,actor,{kind,source,snapshot,expectedDigest,confirmed:true})).status,'completed');
 assert.equal(f.read(p('balances',partId)).quantity,0);
});

import {BACKUP_COLLECTIONS,createRecoveryBackup,verifyRecoveryBackup,createIsolatedRecoveryTarget,rehearseRecoveryRestore,readIsolatedRecoveryTarget,backupDueToday} from '../src/services/recovery-backup-model.mjs';
function backupSnapshot(f){
 const records=Object.fromEntries(BACKUP_COLLECTIONS.map(c=>[c,[]]));
 for(const [k,v] of f.entries()){if(!k.startsWith(ROOT+'/'))continue;const [c,id]=k.slice(ROOT.length+1).split('/');records[c].push({id,data:v});}
 return {complete:true,writesPaused:true,scope:ROOT,projectId:'demo-stores-v3',asOf:'2026-12-27',createdAt:'2026-12-27T12:00:00.000Z',records};
}
async function backupFixture(){
 const f=fake();f.delete(p('balances',partId));f.delete(p('balances',partId2));
 await postRecoveryOpening(f.store,actor,opening());await postRecoveryOpening(f.store,actor,{...opening('OPEN2',0,[]),sku:sku2,source:'new-empty'});
 await postRecoveryPurchase(f.store,actor,purchase());const i=await postRecoveryTechnicianIssue(f.store,actor,techIssue('TI',3));
 await postRecoveryTechnicianReturn(f.store,actor,techReturn(i.slipId,'GOOD','Good / Unused',1));
 const u=await postRecoveryTechnicianReturn(f.store,actor,techReturn(i.slipId,'USED','Used / Consumed',1));
 const c=await postRecoveryDefectiveIntake(f.store,actor,intake(u.returnId));await progress(f,c.claimId,['Pending Verification','Verified / Approved']);
 await postRecoveryStockOut(f.store,actor,out('OUT',1));
 await postRecoveryAdjustment(f.store,actor,{...adjust('AD1',3,4),inwardDate:null,fixedRatePaise:null});
 await registerRecoveryAsset(f.store,actor,asset());const a=await issueRecoveryAsset(f.store,actor,assetIssue());
 await returnRecoveryAsset(f.store,actor,assetReturn(a.assignmentId));
 return f;
}
test('backup: complete development fixture with stock, unknown cost, claim, custody and assets verifies',async()=>{
 const f=await backupFixture(),s=backupSnapshot(f),text=createRecoveryBackup(s),v=verifyRecoveryBackup(text);
 assert.equal(v.body.counts.balances,2);assert.equal(v.body.summary.good.quantity,5);assert.equal(v.body.summary.good.unknownRateQty,1);assert.equal(v.body.summary.cn.quantity,1);assert.equal(v.body.summary.assets.assigned.quantity,1);
 assert(!text.includes('/members/'));assert.equal(v.body.records.masters[0].data.sku,sku);
 const shuffled=structuredClone(s);for(const rows of Object.values(shuffled.records))rows.reverse();
 assert.equal(createRecoveryBackup(shuffled),text);
});
test('backup refuses incomplete, unpaused, production, extraneous and missing collections',async()=>{
 const s=backupSnapshot(await backupFixture());
 for(const patch of [{complete:false},{writesPaused:false},{projectId:'srisakthi-stores-prod'},{scope:'organizations/other'}])assert.throws(()=>createRecoveryBackup({...s,...patch}));
 const missing=structuredClone(s);delete missing.records.assetEvents;assert.throws(()=>createRecoveryBackup(missing),/collection/);
 const extra=structuredClone(s);extra.records.members=[];assert.throws(()=>createRecoveryBackup(extra),/collection/);
});
test('backup rejects credentials, duplicate documents and SDK object values',async()=>{
 const s=backupSnapshot(await backupFixture());const a=structuredClone(s);a.records.masters[0].data.password='not-real';assert.throws(()=>createRecoveryBackup(a),/Forbidden/);
 const b=structuredClone(s);b.records.masters.push(b.records.masters[0]);assert.throws(()=>createRecoveryBackup(b),/duplicate/);
 const c=structuredClone(s);c.records.masters[0].data.updatedAt=new Date();assert.throws(()=>createRecoveryBackup(c),/Unsupported/);
});
test('backup rejects tampering and checksum alone cannot repair bad stock or missing history',async()=>{
 const s=backupSnapshot(await backupFixture()),text=createRecoveryBackup(s),parsed=JSON.parse(text);
 parsed.records.balances[0].data.quantity+=1;assert.throws(()=>verifyRecoveryBackup(JSON.stringify(parsed)),/Checksum/);
 const bad=structuredClone(s);bad.records.balances[0].data.quantity+=1;assert.throws(()=>createRecoveryBackup(bad),/balance/i);
 const missing=structuredClone(s);missing.records.ledger=missing.records.ledger.filter(r=>r.data.type!=='stockOut');assert.throws(()=>createRecoveryBackup(missing),/history|ledger|operation/i);
 const wrong=structuredClone(s);wrong.records.defectiveLinks[0].data.quantity=2;assert.throws(()=>createRecoveryBackup(wrong),/link quantity/);
});
test('backup restore rehearses exact records without external writes and rejects target reuse',async()=>{
 const f=await backupFixture(),s=backupSnapshot(f),text=createRecoveryBackup(s),v=verifyRecoveryBackup(text),target=createIsolatedRecoveryTarget();
 assert.throws(()=>rehearseRecoveryRestore(text,{target,confirmed:false,expectedChecksum:v.checksum}),/approval/);
 assert.throws(()=>rehearseRecoveryRestore(text,{target:{kind:'isolated-memory-rehearsal'},confirmed:true,expectedChecksum:v.checksum}),/isolated/);
 const r=rehearseRecoveryRestore(text,{target,confirmed:true,expectedChecksum:v.checksum});
 assert.equal(r.status,'verified-isolated-memory');assert.deepEqual(readIsolatedRecoveryTarget(target),v.body.records);
 const copy=readIsolatedRecoveryTarget(target);copy.masters.length=0;assert.equal(readIsolatedRecoveryTarget(target).masters.length,2);
 assert.throws(()=>rehearseRecoveryRestore(text,{target,confirmed:true,expectedChecksum:v.checksum}),/Fresh/);
 // Rehydrate transaction fake with restored docs and test operation-id replay.
 const restored=fake();for(const [k] of restored.entries())if(k.startsWith(ROOT+'/'))restored.delete(k);
 for(const [c,entries] of Object.entries(readIsolatedRecoveryTarget(target)))for(const {id,data} of entries)restored.set(p(c,id),data);
 const qty=stockQty(restored);assert.equal((await postRecoveryPurchase(restored.store,actor,purchase())).replayed,true);assert.equal(stockQty(restored),qty);
});
test('daily backup reminder uses IST date rollover and refuses future time',()=>{
 assert.equal(backupDueToday(null,'2026-12-27T18:29:00Z'),true);
 assert.equal(backupDueToday('2026-12-27T17:00:00Z','2026-12-27T18:29:00Z'),false);
 assert.equal(backupDueToday('2026-12-27T17:00:00Z','2026-12-27T18:30:00Z'),true);
 assert.throws(()=>backupDueToday('2026-12-28T17:00:00Z','2026-12-27T18:30:00Z'),/future/);
});
test('backup refuses missing asset events even when current custody totals still balance',async()=>{
 const s=backupSnapshot(await backupFixture());s.records.assetEvents=s.records.assetEvents.filter(e=>e.data.type!=='assetReturn');
 assert.throws(()=>createRecoveryBackup(s),/Asset event history|Assignment event history|Orphan operation/);
});
test('backup verifies zero opening history and allows explicitly unreconciled masters',async()=>{
 const f=fake();f.delete(p('balances',partId));f.delete(p('balances',partId2));
 await postRecoveryOpening(f.store,actor,{...opening('ZERO',0,[]),source:'new-empty'});
 const s=backupSnapshot(f),v=verifyRecoveryBackup(createRecoveryBackup(s));assert.equal(v.body.summary.unreconciledCount,1);
 s.records.ledger=[];assert.throws(()=>createRecoveryBackup(s),/Missing reference: ledger/);
});

import {createRecoveryServer} from '../src/services/recovery-server.mjs';
import {BACKUP_PAUSE_PATH} from '../src/services/recovery-posting.mjs';
const DEV_PROJECT='srisakthi-stores-dev';
class FakeTimestamp{constructor(seconds,nanoseconds){this.seconds=seconds;this.nanoseconds=nanoseconds;}}
function serverFixture(){
 const f=fake(), calls=[];
 // SDK-shaped interface over the serialized fake. Queries happen inside same fake transaction.
 const db={projectId:DEV_PROJECT,doc:path=>({path}),collection:path=>{
  const clauses=[];const q={path,clauses,where(k,op,v){clauses.push([k,op,v]);return q},limit(n){q.n=n;return q}};return q;
 },runTransaction:fn=>f.store.runTransaction(async tx=>fn({
  async get(q){
   if(!q.clauses){const d=await tx.get(q.path);return {exists:d!==null,data:()=>d};}
   const docs=[];for(const [k,v] of f.entries()){
    if(!k.startsWith(q.path+'/')||k.slice(q.path.length+1).includes('/'))continue;
    if(!q.clauses.every(([field,op,value])=>op==='=='?v[field]===value:op==='>'&&v[field]>value))continue;
    const d=await tx.get(k);docs.push({id:k.split('/').at(-1),data:()=>d});if(docs.length>=q.n)break;
   }
   return {docs};
  },
  create:(r,d)=>tx.create(r.path,d),set:(r,d)=>tx.set(r.path,d),update:(r,d)=>tx.update(r.path,d)
 }))};
 const auth={app:{options:{projectId:DEV_PROJECT}},async verifyIdToken(token,revoked){
  calls.push({token,revoked});if(token==='revoked')throw Error('revoked');
  const uid=token==='viewer'?'viewer':token==='otheradmin'?'otheradmin':'admin';
  return {uid,auth_time:1798372800,sub:uid,aud:token==='wrongproject'?'other':DEV_PROJECT,iss:'https://securetoken.google.com/'+DEV_PROJECT,firebase:{sign_in_provider:token==='google'?'google.com':'password'}};
 }};
 const config={auth,db,serverTimestamp:()=>1234,Timestamp:FakeTimestamp,now:()=>new Date('2026-12-27T12:00:00Z')};
 const server=createRecoveryServer(config),run=(action,input={},token='admin')=>server.dispatch({authorization:'Bearer '+token,action,input});
 return {f,config,server,run,calls};
}
test('server refuses production/mismatched SDK and verifies revoked tokens, projects and membership',async()=>{
 const {run,config,calls}=serverFixture();
 assert.throws(()=>createRecoveryServer({...config,db:{...config.db,projectId:'srisakthi-stores-prod'}}),/Development/);
 assert.throws(()=>createRecoveryServer({...config,auth:{...config.auth,app:{options:{projectId:'srisakthi-stores-prod'}}}}),/Development/);
 for(const t of ['revoked','wrongproject','google','viewer'])await assert.rejects(run('dashboard',{},t));
 assert(calls.every(c=>c.revoked===true));
 await assert.rejects(run('dashboard',{projectId:DEV_PROJECT}),/Unexpected/);
});
test('server derives admin actor, no caller snapshot/project/role and no arbitrary writes or restore',async()=>{
 const {run,f}=serverFixture();
 await assert.rejects(run('purchase',{...purchase(),actor:{uid:'admin',provider:'password'}},'viewer'));
 await assert.rejects(run('purchase',{...purchase(),actor:{uid:'viewer'}}),/Unexpected/);
 await assert.rejects(run('importPreview',{kind:'masters',source:[],snapshot:{complete:true}}),/Unexpected/);
 await assert.rejects(run('restore',{confirmed:true}),/Unknown/);
 assert.equal(stockQty(f),0);
 const result=await run('purchase',purchase());assert.equal(result.lineCount,1);
 assert.equal(f.read(p('receipts',result.receiptId)).actor,'admin');
});
test('server dashboard, filtered reports and asset report use server snapshot with original part code',async()=>{
 const {run}=serverFixture();
 await run('purchase',purchase());await run('assetRegister',asset());await run('assetIssue',assetIssue());
 const r=await run('dashboard');assert.equal(r.good.quantity,3);assert.equal(r.asOf,'2026-12-27');
 const q=await run('stockReport',{id:'available',filters:{search:sku},csv:true});assert.match(q.csv,/0001\/A/);
 const a=await run('assetReport',{filters:{technicianId:'TECH1'}});assert.equal(a.summary.assigned.quantity,2);
 await assert.rejects(run('stockReport',{id:'available',filters:{unknown:'abc'}}),/Unexpected/);
});
test('server import preview reads actual master snapshot and commits only matching confirmed digest',async()=>{
 const {run,f}=serverFixture(),kind='suppliers',source=importRows(kind,['S8','Supplier 8','','']);
 const v=await run('importPreview',{kind,source});assert.equal(v.ok,true);
 await assert.rejects(run('importExecute',{kind,source,expectedDigest:'bad',confirmed:true}),/changed/);
 const r=await run('importExecute',{kind,source,expectedDigest:v.digest,confirmed:true});assert.equal(r.status,'completed');assert.equal(f.read(p('suppliers','S8')).name,'Supplier 8');
 assert.equal((await run('importPreview',{kind,source})).ok,false);
});
test('server backup pause blocks every posting and import execution, report remains available; owner resumes',async()=>{
 const {run,f}=serverFixture(),input={pauseId:'P_20261227',confirmed:true};
 f.set(org+'/members/otheradmin',{active:true,role:'admin'});
 await assert.rejects(run('backupExport',input),/pause/);
 assert.equal((await run('backupPause',input)).paused,true);
 assert.equal((await run('backupPause',input)).replayed,true);
 await assert.rejects(run('purchase',purchase()),/paused/);
 await assert.rejects(run('assetRegister',asset()),/paused/);
 await assert.rejects(run('masterCreate',{kind:'suppliers',operationId:'NEW',record:{id:'new',name:'New'}}),/paused/);
 const v=await run('importPreview',{kind:'suppliers',source:importRows('suppliers',['S8','Supplier 8','',''])});assert(v.ok);
 await assert.rejects(run('importExecute',{kind:'suppliers',source:importRows('suppliers',['S8','Supplier 8','','']),expectedDigest:v.digest,confirmed:true}),/paused/);
 assert.equal((await run('dashboard')).good.quantity,0);
 await assert.rejects(run('backupResume',input,'otheradmin'),/owner/);await assert.rejects(run('backupResume',{...input,pauseId:'wrong'}),/owner/);
 assert.equal((await run('backupResume',input)).paused,false);
 assert.equal(f.read(BACKUP_PAUSE_PATH).paused,false);
 assert.equal((await run('purchase',purchase())).lineCount,1);
});
test('server exports verified full backup only under matching pause, no control or member documents',async()=>{
 const {run,f}=serverFixture();f.delete(p('balances',partId));f.delete(p('balances',partId2));
 await run('opening',opening());await run('opening',{...opening('OPEN2',0,[]),sku:sku2,source:'new-empty'});
 await run('purchase',purchase());const input={pauseId:'BACKUP1',confirmed:true};
 await run('backupPause',input);
 const b=await run('backupExport',input);const v=await run('backupVerify',{content:b.content});
 assert.equal(v.checksum,b.checksum);assert.equal(v.summary.good.quantity,6);
 assert.equal(Object.keys(v.counts).length,21);assert(!b.content.includes('controls'));assert(!b.content.includes('/members/'));
 await assert.rejects(run('backupExport',{...input,pauseId:'OTHER'}),/Matching/);
 await run('backupResume',input);
 assert.equal((await run('backupDue',{lastVerifiedAt:b.createdAt})).due,false);
});
test('server rechecks membership, fails when deactivated, and bounds snapshot scans',async()=>{
 const {run,f}=serverFixture();await run('dashboard');f.set(org+'/members/admin',{active:false,role:'admin'});
 await assert.rejects(run('dashboard'),/admin/);await assert.rejects(run('purchase',purchase()),/admin/);
 f.set(org+'/members/admin',{active:true,role:'admin'});
 for(let i=0;i<10000;i++)f.set(p('masters','X'+i),{});
 await assert.rejects(run('dashboard'),/Snapshot too large/);
});

import {createRecoveryHttpHandler} from '../src/services/recovery-server.mjs';
test('HTTPS bridge accepts bearer JSON only, rejects spoofed identity and avoids leaking raw errors',async()=>{
 const {server}=serverFixture(),handler=createRecoveryHttpHandler(server);
 const req=(body,token='admin',method='POST',type='application/json')=>new Request('https://example.invalid/stores',{method,headers:{'Content-Type':type,...(token?{Authorization:'Bearer '+token}:{})},...(method==='POST'?{body:JSON.stringify(body)}:{})});
 assert.equal((await handler(req({},'admin','GET'))).status,405);
 assert.equal((await handler(req({},'admin','POST','text/plain'))).status,415);
 assert.equal((await handler(req({action:'dashboard'},''))).status,401);
 assert.equal((await handler(req({action:'dashboard'},'revoked'))).status,401);
 assert.equal((await handler(req({action:'dashboard'},'viewer'))).status,403);
 assert.equal((await handler(req({action:'dashboard',actor:{uid:'admin'}}))).status,400);
 const ok=await handler(req({action:'dashboard'}));assert.equal(ok.status,200);assert.equal(ok.headers.get('cache-control'),'no-store');assert.equal((await ok.json()).result.good.quantity,0);
 const failed=await createRecoveryHttpHandler({dispatch:async()=>{throw Error('private SDK detail')}})(req({action:'dashboard'}));assert(!(await failed.text()).includes('private SDK detail'));
});
test('SDK timestamp encoder retains seconds and nanoseconds without millisecond rounding',async()=>{
 const {config,f}=serverFixture();f.delete(p('balances',partId));f.delete(p('balances',partId2));
 const original=config.db.runTransaction;
 const db={...config.db,runTransaction:fn=>original(raw=>fn({...raw,async get(q){
   const snap=await raw.get(q);if(q.path===ROOT+'/masters'&&snap.docs)return {...snap,docs:snap.docs.map(d=>({...d,data:()=>({...d.data(),createdAt:new FakeTimestamp(1798358400,123456789)})}))};
   return snap;
 }}))};
 const server=createRecoveryServer({...config,db}),run=(action,input)=>server.dispatch({authorization:'Bearer admin',action,input});
 await run('backupPause',{pauseId:'TIME',confirmed:true});
 const b=await run('backupExport',{pauseId:'TIME',confirmed:true});
 assert.deepEqual(JSON.parse(b.content).records.masters[0].data.createdAt,{$sseTimestamp:[1798358400,123456789]});
});

import {createRecoveryClient,createDemoClient,rupeesToPaise} from '../src/ui/recovery-client.mjs';
test('admin part lookup retains code and fixed rate without writing or allowing spoofed input',async()=>{
 const {run,f}=serverFixture(),before=f.entries();
 const result=await run('masterLookup',{sku});
 assert.equal(result.part.sku,sku);assert.equal(result.line.fixedRatePaise,2500);assert.equal(result.available,0);
 assert.deepEqual(f.entries(),before);
 await assert.rejects(run('masterLookup',{sku,actor:'admin'}),/Unexpected/);
 await assert.rejects(run('masterLookup',{sku},'viewer'),/admin/);
 f.delete(p('balances',partId));assert.equal((await run('masterLookup',{sku})).available,null);
 f.set(p('masters',partId),{...master(sku),active:false});await assert.rejects(run('masterLookup',{sku}),/Active/);
});
test('UI endpoint is development-only and uses exact bearer request with no caller identity',async()=>{
 const calls=[],fetchImpl=async(...args)=>{calls.push(args);return {ok:true,json:async()=>({ok:true,result:{available:1}})}};
 assert.throws(()=>createRecoveryClient({projectId:'srisakthi-stores-prod',tokenProvider:()=> 'token',fetchImpl}),/Development/);
 const noToken=createRecoveryClient({projectId:DEV_PROJECT,tokenProvider:()=>null,fetchImpl});
 await assert.rejects(noToken.call('masterLookup',{sku}),/Sign in/);assert.equal(calls.length,0);
 const c=createRecoveryClient({projectId:DEV_PROJECT,tokenProvider:()=> 'token',fetchImpl});
 assert.deepEqual(await c.call('masterLookup',{sku}),{available:1});
 assert.equal(calls[0][0],'/api/stores-recovery');assert.equal(calls[0][1].headers.Authorization,'Bearer token');
 assert.equal(calls[0][1].redirect,'error');assert.deepEqual(JSON.parse(calls[0][1].body),{action:'masterLookup',input:{sku}});
});
test('sample UI cannot post and exact decimal fixed-rate conversion rejects malformed input',async()=>{
 const c=createDemoClient(),result=await c.call('masterLookup',{sku:'0001'});
 assert.equal(result.part.sku,'0001');assert.equal(result.line.fixedRatePaise,24000);
 await assert.rejects(c.call('stockOut',{}),/read-only/);
 assert.equal(rupeesToPaise('25.50'),2550);assert.equal(rupeesToPaise('0.01'),1);assert.equal(rupeesToPaise('',{optional:true}),null);
 for(const bad of ['1e3','25.123','-1','NaN',' 1'])assert.throws(()=>rupeesToPaise(bad));
});

test('workflow read views expose only approved fields and current linked records without writes',async()=>{
 const {run,f}=serverFixture();await run('purchase',purchase());const issue=await run('technicianIssue',techIssue('TECH-UI',2));
 const open=(await run('workflowRows',{kind:'outstanding'})).rows;assert.equal(open.length,1);assert.equal(open[0].slipId,issue.slipId);assert.equal(open[0].quantity,2);assert(!('allocations' in open[0]));
 const used=await run('technicianReturn',techReturn(issue.slipId,'USED-UI','Used / Consumed',1));const claim=await run('defectiveIntake',intake(used.returnId));
 const before=f.entries();const consumed=(await run('workflowRows',{kind:'consumption'})).rows;assert.equal(consumed[0].returnId,used.returnId);
 const claims=(await run('workflowRows',{kind:'claims'})).rows;assert.equal(claims[0].claimId,claim.claimId);assert.equal(claims[0].revision,0);
 assert.equal((await run('workflowRows',{kind:'batches'})).rows[0].quantity,1);
 assert.equal((await run('workflowRows',{kind:'technicians'})).rows[0].id,'TECH1');assert.deepEqual(f.entries(),before);
 await assert.rejects(run('workflowRows',{kind:'members'}),/Unknown/);await assert.rejects(run('workflowRows',{kind:'claims',collection:'members'}),/Unexpected/);await assert.rejects(run('workflowRows',{kind:'claims'},'viewer'),/admin/);
});
test('backup controls recover paused state after page reload without exposing another owner pause ID',async()=>{
 const {run,f}=serverFixture(),input={pauseId:'UI_BACKUP',confirmed:true};f.set(org+'/members/otheradmin',{active:true,role:'admin'});
 assert.deepEqual(await run('backupStatus'),{paused:false,owned:false,pauseId:null});await run('backupPause',input);
 assert.deepEqual(await run('backupStatus'),{paused:true,owned:true,pauseId:input.pauseId});assert.deepEqual(await run('backupStatus',{},'otheradmin'),{paused:true,owned:false,pauseId:null});
 await assert.rejects(run('backupStatus',{},'viewer'),/admin/);await assert.rejects(run('backupStatus',{owner:'admin'}),/Unexpected/);
 await run('backupResume',input);assert.deepEqual(await run('backupStatus'),{paused:false,owned:false,pauseId:null});
});
import {nextClaimStatuses} from '../src/services/recovery-workflow-contract.mjs';
test('shared claim transition choices match server rules and demo is read-only for new screens',async()=>{
 assert.deepEqual(nextClaimStatuses('Under Company Inspection'),['Warranty Approved','Warranty Rejected']);assert.deepEqual(nextClaimStatuses('Warranty Rejected'),['Closed']);assert.deepEqual(nextClaimStatuses('Closed'),[]);
 const demo=createDemoClient();assert.equal((await demo.call('workflowRows',{kind:'outstanding'})).rows[0].sku,'0003');assert.equal((await demo.call('assetReport',{})).summary.assigned.quantity,1);
 for(const action of ['technicianIssue','technicianReturn','defectiveIntake','defectiveStatus','adjustment','assetRegister','assetIssue','assetReturn','backupPause','backupResume'])await assert.rejects(demo.call(action,{}),/read-only/);
});

import {postRecoveryMasterUpdate} from '../src/services/recovery-posting.mjs';
import {buildRecoveryLedger,filterRecoveryLedger,buildPurchaseHistory} from '../src/services/recovery-ledger-model.mjs';
const editPart=(op='EDIT1',expectedRevision=0,active=true,overrides={})=>{
 const {active:ignored,...record}=master(sku);return {operationId:op,kind:'masters',key:sku,expectedRevision,active,reason:'Owner verified change',record:{...record,...overrides}};
};
test('master edit revision/audit preserves historical rate and affects future receipts only',async()=>{
 const {run,f}=serverFixture();await run('purchase',purchase());const change=editPart('EDIT1',0,true,{fixedRatePaise:4500});
 assert.equal((await run('masterDirectory',{kind:'masters',search:'0001/A'})).rows[0].revision,0);
 const r=await run('masterUpdate',change);assert.equal(r.revision,1);assert.deepEqual(await run('masterUpdate',change),{...r,replayed:true});
 await assert.rejects(run('masterUpdate',editPart('EDIT2',0,true,{fixedRatePaise:5000})),/Stale/);
 await assert.rejects(run('masterUpdate',editPart('EDIT3',1,true,{sku:'0009'})),/identity/);
 await assert.rejects(run('masterUpdate',editPart('EDIT4',1,true,{fixedRatePaise:5000}),'viewer'),/admin/);
 await run('purchase',purchase('P2','INV-2',[{sku,quantity:1}]));
 const rates=f.entries().filter(([k])=>k.startsWith(ROOT+'/batches/')).map(([,v])=>v.fixedRatePaise);assert.deepEqual(rates,[2500,4500]);
 const audit=(await run('masterAudit',{kind:'masters',key:sku})).rows;assert.equal(audit.length,1);assert.equal(audit[0].before.fixedRatePaise,2500);assert.equal(audit[0].after.fixedRatePaise,4500);assert.equal(audit[0].reason,change.reason);
 assert.equal((await run('masterDirectory',{kind:'masters',search:sku})).rows[0].fixedRatePaise,4500);
 await assert.rejects(run('masterDirectory',{kind:'members'}),/Unknown/);
});
test('deactivation blocks store and technician stock, permits empty part then reactivation',async()=>{
 const f=fake();await postRecoveryPurchase(f.store,actor,purchase());
 await assert.rejects(postRecoveryMasterUpdate(f.store,actor,editPart('DEACT',0,false)),/store stock/);
 const issue=await postRecoveryTechnicianIssue(f.store,actor,techIssue('TI',3));
 await assert.rejects(postRecoveryMasterUpdate(f.store,actor,editPart('DEACT',0,false)),/technician/);
 await postRecoveryTechnicianReturn(f.store,actor,techReturn(issue.slipId,'RET','Used / Consumed',3));
 const r=await postRecoveryMasterUpdate(f.store,actor,editPart('DEACT',0,false));assert.equal(r.active,false);
 await assert.rejects(postRecoveryPurchase(f.store,actor,purchase('NEXT','INV-2')),/Active master/);
 assert.equal((await postRecoveryMasterUpdate(f.store,actor,editPart('REACT',1,true))).active,true);
});
test('technician deactivation blocks assigned assets, edits supplier without deleting identity',async()=>{
 const f=fake();f.set(p('technicians','TECH1'),{id:'TECH1',name:'Tech',phone:'',active:true});f.set(p('suppliers','S1'),{id:'S1',name:'Supplier',phone:'',address:'',active:true});
 await registerRecoveryAsset(f.store,actor,asset());await issueRecoveryAsset(f.store,actor,assetIssue());
 const tech={operationId:'TECH-OFF',kind:'technicians',key:'TECH1',expectedRevision:0,active:false,reason:'Inactive',record:{id:'TECH1',name:'Tech',phone:''}};
 await assert.rejects(postRecoveryMasterUpdate(f.store,actor,tech),/outstanding assets/);
 const sup={operationId:'SUP-OFF',kind:'suppliers',key:'S1',expectedRevision:0,active:false,reason:'Inactive',record:{id:'S1',name:'Supplier',phone:'',address:''}};
 await postRecoveryMasterUpdate(f.store,actor,sup);assert.equal(f.read(p('suppliers','S1')).active,false);
 await assert.rejects(postRecoveryPurchase(f.store,actor,purchase()),/supplier/);
});
test('backup validates updated master revision history and rejects missing or tampered audit',async()=>{
 const f=await backupFixture();
 await postRecoveryMasterUpdate(f.store,actor,editPart('RATE',0,true,{fixedRatePaise:4000}));
 const s=backupSnapshot(f);assert.equal(verifyRecoveryBackup(createRecoveryBackup(s)).body.records.masterEvents.length,1);
 const tampered=structuredClone(s);tampered.records.masterEvents[0].data.after.fixedRatePaise=999;
 assert.throws(()=>createRecoveryBackup(tampered),/history|audit/);
 const missing=structuredClone(s);missing.records.masterEvents=[];assert.throws(()=>createRecoveryBackup(missing),/Missing master update history/);
});
test('ledger derives business dates and historical values for every movement including consumed custody',async()=>{
 const f=await backupFixture(),s=backupSnapshot(f);const identity={masters:'partId',ledger:'ledgerId',receipts:'receiptId',openings:'partId',technicianIssues:'slipId',technicianReturns:'returnId'};
 const snapshot={complete:true,...Object.fromEntries(Object.entries(identity).map(([kind,key])=>[kind,s.records[kind].map(({id,data})=>({...data,[key]:id}))]))};
 const rows=buildRecoveryLedger(snapshot);assert.equal(rows.length,s.records.ledger.length);assert.equal(new Set(rows.map(x=>x.type)).size,6);
 const used=rows.find(r=>r.disposition==='Used / Consumed');assert.equal(used.storeIn,0);assert.equal(used.storeOut,0);assert.equal(used.quantity,1);
 const pur=rows.find(r=>r.type==='purchase');assert.equal(pur.businessDate,'2026-10-01');assert.equal(pur.knownValuePaise,'7500');
 assert.equal(filterRecoveryLedger(rows,{type:'purchase',search:'0001/A',from:'2026-10-01',to:'2026-10-01'}).length,1);
 assert.throws(()=>filterRecoveryLedger(rows,{from:'2026-12-27',to:'2026-01-01'}),/date range/);
 const bad=structuredClone(snapshot);bad.receipts=[];assert.throws(()=>buildRecoveryLedger(bad),/source/);
});
test('ledger API admin-only filtered export, demo reads and no update write',async()=>{
 const {run}=serverFixture();await run('purchase',purchase());await run('stockOut',out());
 const {rows}=await run('ledgerReport',{filters:{type:'purchase'}});assert.equal(rows.length,1);assert.equal(rows[0].sku,sku);
 assert.match((await run('ledgerReport',{filters:{type:'purchase'},csv:true})).csv,/0001\/A/);
 await assert.rejects(run('ledgerReport',{},'viewer'),/admin/);await assert.rejects(run('ledgerReport',{filters:{collection:'members'}}),/Unexpected/);
 const demo=createDemoClient();assert.equal((await demo.call('masterDirectory',{kind:'masters',search:'0001'})).rows.length,1);assert.equal((await demo.call('ledgerReport',{filters:{type:'purchase'}})).rows.length,1);await assert.rejects(demo.call('masterUpdate',{}),/read-only/);
});

import {buildOperationAudit,filterOperationAudit,recoveryAuditTimestamp} from '../src/services/recovery-audit-model.mjs';
test('old inactive part lookup is separate, restricted to exact matching master, permits linked intake without good-stock changes',async()=>{
 const {run,f}=serverFixture(),before=f.entries();
 f.set(p('masters',partId2),{...master(sku2),active:false});
 const snapshot=f.entries(),r=await run('oldPartLookup',{sku:sku2});
 assert.equal(r.part.sku,sku2);assert.equal(r.part.active,false);assert.equal(r.part.fixedRatePaise,2500);assert(!('available' in r));assert(!('line' in r));assert.deepEqual(f.entries(),snapshot);
 await assert.rejects(run('masterLookup',{sku:sku2}),/Active/);
 await assert.rejects(run('oldPartLookup',{sku:sku2,includeInactive:true}),/Unexpected/);
 await assert.rejects(run('oldPartLookup',{sku:sku2},'viewer'),/admin/);
 await assert.rejects(run('oldPartLookup',{sku:'MISSING'}),/matching old-part master/i);
 const u=await consumed(f),storeBefore=f.read(p('balances',partId)),oldBefore=f.read(p('balances',partId2));
 const intakeResult=await run('defectiveIntake',intake(u.returnId));
 assert.equal(f.read(p('defectiveClaims',intakeResult.claimId)).oldSku,sku2);
 assert.deepEqual(f.read(p('balances',partId)),storeBefore);assert.deepEqual(f.read(p('balances',partId2)),oldBefore);
 assert(before.length>0);
});
test('claim timeline exposes verified revision order and actual CN evidence, read only',async()=>{
 const {run,f}=serverFixture(),u=await consumed(f),c=await run('defectiveIntake',intake(u.returnId));
 const statuses=['Pending Verification','Verified / Approved','SR Number Updated','DPR Created','Pending Packing','Ready for Dispatch','Sent to Company','Company Received','Under Company Inspection','Warranty Approved','Credit Note Pending','Credit Note Received','Credit Note Verified','Credit Note Adjusted','Closed'];
 await progress(f,c.claimId,statuses);
 const before=f.entries(),{rows}=await run('claimTimeline',{claimId:c.claimId});assert.equal(rows.length,16);assert.equal(rows[0].expectedClaimPaise,1200);assert.equal(rows[0].receiptReference,'RETURN-1');
 assert.equal(rows.find(r=>r.to==='Credit Note Received').receivedCreditPaise,1000);assert.equal(rows.find(r=>r.to==='Credit Note Received').cnNumber,'CN1');
 assert.equal(rows.at(-1).to,'Closed');assert.equal(rows.at(-1).disposition,'company retained');assert.deepEqual(f.entries(),before);
 await assert.rejects(run('claimTimeline',{claimId:c.claimId},'viewer'),/admin/);await assert.rejects(run('claimTimeline',{claimId:c.claimId,collection:'members'}),/Unexpected/);
 await assert.rejects(run('claimTimeline',{claimId:'MISSING'}),/not found/);
});
test('claim timeline refuses missing event, wrong evidence or operation provenance',async()=>{
 const {run,f}=serverFixture(),u=await consumed(f),c=await run('defectiveIntake',intake(u.returnId));await progress(f,c.claimId,['Pending Verification','Verified / Approved']);
 const [evPath,ev]=f.entries().find(([k,v])=>k.startsWith(ROOT+'/defectiveEvents/')&&v.to==='Verified / Approved');
 f.set(evPath,{...ev,details:{verificationReference:'FORGED'}});await assert.rejects(run('claimTimeline',{claimId:c.claimId}),/evidence/);
 f.set(evPath,{...ev,actor:'wrong'});await assert.rejects(run('claimTimeline',{claimId:c.claimId}),/provenance/);
 f.delete(evPath);await assert.rejects(run('claimTimeline',{claimId:c.claimId}),/incomplete/);
});
test('operation audit filters committed history and never exposes fingerprints or caller supplied fields',async()=>{
 const {run,f}=serverFixture();await run('purchase',purchase());await run('stockOut',out());const before=f.entries();
 const result=await run('operationAudit',{filters:{type:'purchase',search:'receiptId',actor:'admin'}});assert.equal(result.rows.length,1);assert.equal(result.rows[0].type,'purchase');assert(!('fingerprint' in result.rows[0]));assert.equal(result.rows[0].postedAt,null);
 assert.deepEqual(f.entries(),before);await assert.rejects(run('operationAudit',{filters:{type:'bad'}}),/Unknown operation/);
 await run('adjustment',{operationId:'AUDIT-ADJ',sku,reason:'Physical Stock Correction',expectedQuantity:1,physicalQuantity:0,countDate:'2026-12-27',evidence:'COUNT',remarks:'Audit test'});assert.equal((await run('operationAudit',{filters:{type:'stockAdjustment'}})).rows.length,1);
 await assert.rejects(run('operationAudit',{filters:{from:'2026-12-28',to:'2026-12-27'}}),/range/);
 await assert.rejects(run('operationAudit',{collection:'members'}),/Unexpected/);await assert.rejects(run('operationAudit',{},'viewer'),/admin/);
});
test('operation audit preserves nanosecond UTC posting timestamp and filters UTC dates',()=>{
 assert.equal(recoveryAuditTimestamp({$sseTimestamp:[1798358400,123456789]}),'2026-12-27T08:00:00.123456789Z');
 const rows=buildOperationAudit([{id:'OP1',data:{actor:'admin',type:'purchase',fingerprint:'a'.repeat(64),result:{receiptId:'R1'},createdAt:{$sseTimestamp:[1798358400,123456789]}}}]);
 assert.equal(filterOperationAudit(rows,{from:'2026-12-27',to:'2026-12-27'}).length,1);assert.equal(filterOperationAudit(rows,{from:'2026-12-28'}).length,0);
 assert.throws(()=>buildOperationAudit([{id:'OP1',data:{type:'purchase',result:{},fingerprint:'a'.repeat(64)}}]),/Invalid operation/);
});

test('daily backup receipt persists across server instances, is verified from issued file, and stays out of backup',async()=>{
 const {run,f,config}=serverFixture();
 f.delete(p('balances',partId));f.delete(p('balances',partId2));
 await run('opening',opening());await run('opening',{...opening('OPEN2',0,[]),sku:sku2,source:'new-empty'});
 assert.deepEqual(await run('backupDailyStatus'),{due:true,snapshotAt:null,verifiedAt:null,currentPauseVerified:false});
 const pause={pauseId:'DAILY1',confirmed:true};await run('backupPause',pause);
 const b=await run('backupExport',pause),afterExport=f.entries();
 await run('backupVerify',{content:b.content});assert.deepEqual(f.entries(),afterExport,'read-only verify remains read-only');
 await assert.rejects(run('backupRecordVerification',{content:b.content,confirmed:false}),/confirmation/);
 await assert.rejects(run('backupRecordVerification',{content:b.content.replace('SSE-Stores-Recovery','tampered'),confirmed:true}));
 f.set(org+'/members/otheradmin',{active:true,role:'admin'});
 await assert.rejects(run('backupRecordVerification',{content:b.content,confirmed:true},'otheradmin'),/latest server-issued/);
 const input={content:b.content,confirmed:true};
 const original=verifyRecoveryBackup(b.content).body;
 const forged=createRecoveryBackup({...original,createdAt:'2026-12-27T11:59:00.000Z',complete:true,writesPaused:true});
 await assert.rejects(run('backupRecordVerification',{content:forged,confirmed:true}),/latest server-issued/);
 assert.equal((await run('backupRecordVerification',input)).replayed,false);
 assert.equal((await run('backupRecordVerification',input)).replayed,true);
 assert.equal((await run('backupDailyStatus')).currentPauseVerified,true);
 const fresh=createRecoveryServer(config),again=(action,input={})=>fresh.dispatch({authorization:'Bearer admin',action,input});
 assert.equal((await again('backupDailyStatus')).due,false);
 const same=await again('backupExport',pause);assert.equal(same.checksum,b.checksum);
 assert(!same.content.includes('backupVerifiedReceipt'));assert(!same.content.includes('backupExportReceipt'));
 await again('backupResume',pause);assert.equal((await again('backupDailyStatus')).currentPauseVerified,false);
 const tomorrow=createRecoveryServer({...config,now:()=>new Date('2026-12-28T12:00:00Z')});
 assert.equal((await tomorrow.dispatch({authorization:'Bearer admin',action:'backupDailyStatus'})).due,true);
 await assert.rejects(run('backupDailyStatus',{},'viewer'),/admin/);
});

test('admin session audit is verified-token scoped, persistent, idempotent and excluded from inventory backups',async()=>{
 const {run,config,f}=serverFixture();
 await assert.rejects(run('sessionEnd'),/Recorded admin sign-in/);
 await assert.rejects(run('sessionStart',{uid:'otheradmin'}),/Unexpected/);
 for(const token of ['viewer','revoked','wrongproject','google'])await assert.rejects(run('sessionStart',{},token));
 const first=await run('sessionStart');assert.equal(first.replayed,false);
 const second=await run('sessionStart');assert.equal(second.auditId,first.auditId);assert.equal(second.replayed,true);
 const fresh=createRecoveryServer(config),again=(action,input={})=>fresh.dispatch({authorization:'Bearer admin',action,input});
 assert.equal((await again('sessionEnd')).replayed,false);assert.equal((await again('sessionEnd')).replayed,true);
 const rows=(await again('sessionAudit')).rows;assert.equal(rows.length,2);assert.deepEqual(new Set(rows.map(r=>r.event)),new Set(['ADMIN_SIGN_IN','SIGN_OUT_REQUEST']));
 assert(rows.every(r=>r.actor==='admin'&&r.authAt&&r.auditId.startsWith(first.auditId)));
 assert(!JSON.stringify(rows).includes('Bearer'));
 await assert.rejects(run('sessionAudit',{},'viewer'));
 assert.equal([...f.entries()].filter(([k])=>k.includes('/sessionAudit/')).length,2);
 f.delete(p('balances',partId));f.delete(p('balances',partId2));await run('opening',opening());await run('opening',{...opening('OPEN2',0,[]),sku:sku2,source:'new-empty'});
 const pause={pauseId:'AUDIT_BACKUP',confirmed:true};await run('backupPause',pause);
 const b=await run('backupExport',pause);assert(!b.content.includes('sessionAudit'));
});

test('purchase history preserves original lines, single invoice tax, exact fixed valuation and read-only filters',async()=>{
 const {run,f}=serverFixture();const input={...purchase('HIST','INV-0001',[{sku,quantity:2},{sku:sku2,quantity:1}]),taxPaise:150};
 const posted=await run('purchase',input);
 const before=f.entries(),r=await run('purchaseHistory',{filters:{search:sku}});
 assert.equal(r.headers.length,1);assert.equal(r.lines.length,2);assert.equal(r.headers[0].actualTaxPaise,150);assert.equal(r.headers[0].totalFixedValuePaise,posted.totalFixedValuePaise);
 assert(r.lines.every(l=>!('actualTaxPaise' in l)));assert.deepEqual(f.entries(),before);
 await run('masterUpdate',editPart('HIST_EDIT',0,true,{fixedRatePaise:7000,name:'Changed name'}));
 const after=await run('purchaseHistory',{filters:{supplierId:'S1',brand:r.lines[0].brand}});assert.deepEqual(after,r);
 assert.equal((await run('purchaseHistory',{filters:{search:'no match'}})).headers.length,0);
 await assert.rejects(run('purchaseHistory',{filters:{from:'2026-12-31',to:'2026-01-01'}}),/date range/);
 await assert.rejects(run('purchaseHistory',{},'viewer'),/admin/);
 await assert.rejects(run('purchaseHistory',{filters:{collection:'members'}}),/Unexpected/);
 const corrupt=structuredClone(f.read(p('receipts',posted.receiptId)));corrupt.totalFixedValuePaise='1';
 assert.throws(()=>buildPurchaseHistory([corrupt]),/total mismatch/);
});

test('usable asset conditions normalize casing; references and remarks retain entered case',async()=>{
 const f=fake();const a=await registerRecoveryAsset(f.store,actor,asset('AS1','0001',{condition:' good ',reference:'my-ref'}));
 assert.deepEqual(await registerRecoveryAsset(f.store,actor,asset('AS1','0001',{condition:'GOOD',reference:'my-ref'})),{...a,replayed:true});
 const receive={operationId:'IN1',code:'0001',quantity:1,eventDate:'2026-12-02',unitValuePaise:20000,condition:'new',reference:'my-intake'};
 await receiveRecoveryAssetUnits(f.store,actor,receive);
 const i=await issueRecoveryAsset(f.store,actor,{...assetIssue(),condition:'serviceable'});
 const r=await returnRecoveryAsset(f.store,actor,{...assetReturn(i.assignmentId),condition:'gOoD',reference:'my-return',remarks:'mixed Case'});
 assert.equal(r.outstandingQty,1);assert.equal(r.availableQty,5);
 assert.deepEqual(await returnRecoveryAsset(f.store,actor,{...assetReturn(i.assignmentId),condition:'Good',reference:'my-return',remarks:'mixed Case'}),{...r,replayed:true});
 const event=f.entries().map(([,v])=>v).find(v=>v.type==='assetReturn'&&v.reference==='my-return');
 assert.equal(event.condition,'Good');assert.equal(event.remarks,'mixed Case');
 await assert.rejects(returnRecoveryAsset(f.store,actor,{...assetReturn(i.assignmentId,'AR2'),condition:'unknown'}),/Usable asset condition/);
});
test('ledger uses date then actual nanosecond posting order and missing timestamps last',async()=>{
 const s=backupSnapshot(await backupFixture()),identity={masters:'partId',ledger:'ledgerId',receipts:'receiptId',openings:'partId',technicianIssues:'slipId',technicianReturns:'returnId'};
 const snapshot={complete:true,...Object.fromEntries(Object.entries(identity).map(([kind,key])=>[kind,s.records[kind].map(({id,data})=>({...data,[key]:id}))]))};
 const date='2026-12-20';
 for(const o of snapshot.openings)o.countDate=date;
 for(const r of snapshot.receipts)r.inwardDate=date;
 for(const r of snapshot.technicianIssues)r.issueDate=date;
 for(const r of snapshot.technicianReturns)r.returnDate=date;
 for(const r of snapshot.ledger){if(r.type==='stockOut')r.issueDate=date;if(r.type==='stockAdjustment')r.countDate=date;}
 const reversed=[...snapshot.ledger].reverse();
 reversed.forEach((r,i)=>{r.createdAt=i===reversed.length-1?null:{$sseTimestamp:[1797768000,i+1]};});
 assert.deepEqual(buildRecoveryLedger(snapshot).map(r=>r.ledgerId),reversed.map(r=>r.ledgerId));
 assert.equal(buildRecoveryLedger(snapshot).at(-1).postedAt,null);
});
test('HTTP maps known validation errors without exposing unrelated errors',async()=>{
 const req=()=>new Request('https://example.invalid/stores',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer admin'},body:JSON.stringify({action:'assetReturn',input:{}})});
 const handler=createRecoveryHttpHandler({dispatch:async()=>{throw Error('Usable asset condition required')}});
 const r=await handler(req());assert.equal(r.status,400);assert.equal((await r.json()).error,'Select a usable condition: New, Good or Serviceable.');
});
