import test from 'node:test';
import assert from 'node:assert/strict';
import {ROOT,postRecoveryPurchase,postRecoveryStockOut,createRecoveryAdminStore,MAX_FIFO_BATCHES} from '../src/services/recovery-posting.mjs';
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
 [p('suppliers','S1'),{active:true}],[p('masters',partId),master(sku)],[p('masters',partId2),master(sku2)],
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
