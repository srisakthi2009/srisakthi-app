import test from 'node:test';
import assert from 'node:assert/strict';
import {PRODUCT_GROUPS,validateRecoveryPart,resolvePurchaseLine,createInwardBatch,planFifoIssue,planTechnicianDisposition,ageBucket,summarizeAging} from '../src/services/recovery-stock-model.mjs';
const master=validateRecoveryPart({sku:'000/abc',name:'Back Cover',brand:'Haier',category:'TV',minStock:1,maxStock:20,reorderLevel:5,fixedRatePaise:12345});
const batch=(batchId,inwardDate,quantity,sequence=1,part=master)=>createInwardBatch(part,{sku:master.sku,batchId,inwardDate,quantity,sequence});
const issue=(batches,quantity=4,issueDate='2026-12-23')=>planFifoIssue({batches,sku:master.sku,quantity,issueDate});
test('exact 13 approved product groups, including original spelling',()=>{
  assert.deepEqual(PRODUCT_GROUPS,['Commercial AC','Drum Washing Machine','Freezer','Home Air Conditioner','Intelligent Robot','Micro-wave Oven','Refrigerator','Small Appliances','Washing Machine','Water Heater',"Other's",'TV','Chimney']);
  assert.throws(()=>validateRecoveryPart({...master,category:'Others'}));
});
test('master retains leading zeros/slash and validates integer rate and levels',()=>{
  assert.equal(master.sku,'000/ABC');
  for(const changes of [{fixedRatePaise:-1},{fixedRatePaise:1.1},{fixedRatePaise:'12345'},{maxStock:0},{reorderLevel:21},{reorderLevel:0}]) assert.throws(()=>validateRecoveryPart({...master,...changes}));
});
test('lookup auto-populates accurate master values and ignores line overrides',()=>{
  assert.deepEqual(resolvePurchaseLine(master,{sku:'000/abc',quantity:3,brand:'wrong',fixedRatePaise:0}),{sku:'000/ABC',brand:'Haier',category:'TV',name:'Back Cover',quantity:3,fixedRatePaise:12345,lineValuePaise:'37035'});
  assert.throws(()=>resolvePurchaseLine({...master,active:false},{sku:master.sku,quantity:1}));
  assert.throws(()=>resolvePurchaseLine(master,{sku:'001',quantity:1}));
});
test('immutable inward snapshots retain earlier rate and exact paise',()=>{
  const first=batch('A','2026-10-01',2);
  const second=batch('B','2026-11-02',2,2,{...master,fixedRatePaise:500});
  assert.equal(first.fixedRatePaise,12345); assert.equal(second.fixedRatePaise,500);
  assert.equal(issue([first,second]).knownValuePaise,'25690');
  assert(Object.isFrozen(first));
});
test('FIFO allocates oldest inward date then posting order, independent of array order',()=>{
  const rows=[batch('C','2026-11-02',3),batch('B','2026-10-01',2,2),batch('A','2026-10-01',1,1)];
  const result=issue(rows,4);
  assert.deepEqual(result.allocations.map(b=>[b.batchId,b.quantity]),[['A',1],['B',2],['C',1]]);
  assert.deepEqual(result.remainingBatches.map(b=>b.quantity),[2,0,0]);
  assert.deepEqual(rows.map(b=>b.quantity),[3,2,1]);
});
test('FIFO rejects insufficient, mixed, duplicate, invalid or future-only stock',()=>{
  const a=batch('A','2026-11-02',1);
  assert.throws(()=>issue([a],2));
  assert.throws(()=>issue([a,a],1));
  assert.throws(()=>issue([{...a,sku:'OTHER'}],1));
  assert.throws(()=>issue([a],1,'2026-11-01'));
  assert.throws(()=>issue([a],0));
  assert.throws(()=>batch('B','2026-02-30',1));
});
test('unknown inward date blocks FIFO; unknown cost is carried and separately counted',()=>{
  const a=batch('A','2026-11-02',2);
  assert.throws(()=>issue([{...a,inwardDate:null}],1),/unknown inward dates/i);
  const result=issue([{...a,fixedRatePaise:null}],2);
  assert.equal(result.unknownRateQty,2); assert.equal(result.knownValuePaise,'0');
  assert.equal(result.allocations[0].fixedRatePaise,null);
});
test('unused return restores original FIFO sources and cannot exceed outstanding',()=>{
  const allocation=issue([batch('A','2026-10-01',2),batch('B','2026-11-01',2)]).allocations;
  const r=planTechnicianDisposition({allocations:allocation,quantity:3,type:'Good / Unused'});
  assert.deepEqual(r.restoreToStore.map(b=>[b.batchId,b.inwardDate,b.quantity,b.fixedRatePaise]),[['A','2026-10-01',2,12345],['B','2026-11-01',1,12345]]);
  assert.equal(r.consumedQuantity,0);
  assert.throws(()=>planTechnicianDisposition({allocations:r.remaining,quantity:2,type:'Good / Unused'}));
});
test('used and defective dispositions do not restore or decrement store twice',()=>{
  const allocation=issue([batch('A','2026-10-01',4)]).allocations;
  const used=planTechnicianDisposition({allocations:allocation,quantity:1,type:'Used / Consumed'});
  const faulty=planTechnicianDisposition({allocations:used.remaining,quantity:1,type:'Defective'});
  assert.equal(used.consumedQuantity,1); assert.equal(used.restoreToStore.length,0);
  assert.equal(faulty.consumedQuantity,1); assert.equal(faulty.restoreToStore.length,0);
  assert.equal(faulty.customerDefectiveIntakeRequired,true); assert.equal(faulty.remaining[0].quantity,2);
});
test('inclusive 45 day aging and all boundary buckets',()=>{
  const d=n=>new Date(Date.parse('2026-12-23T00:00:00Z')-n*86400000).toISOString().slice(0,10);
  for(const [days,label] of [[0,'0–30'],[30,'0–30'],[31,'31–44'],[44,'31–44'],[45,'45–60'],[60,'45–60'],[61,'61–90'],[90,'61–90'],[91,'91+']]) assert.equal(ageBucket(d(days),'2026-12-23'),label);
  assert.equal(ageBucket(null,'2026-12-23'),'Unknown');
  assert.throws(()=>ageBucket('2026-12-24','2026-12-23'));
});
test('aging separates three date bases, value and unknowns correctly',()=>{
  const r=summarizeAging([
    {kind:'store',inwardDate:'2026-11-08',quantity:2,fixedRatePaise:100},
    {kind:'store',inwardDate:null,quantity:3,fixedRatePaise:null},
    {kind:'technician',inwardDate:'2026-01-01',issueDate:'2026-12-22',quantity:1,fixedRatePaise:100},
    {kind:'defective',arrivalDate:'2026-11-01',quantity:2,fixedRatePaise:null},
  ],'2026-12-23');
  assert.equal(r.store.age45PlusQty,2); assert.equal(r.store.knownValuePaise,'200');
  assert.equal(r.store.unknownAgeQty,3); assert.equal(r.store.unknownRateQty,3);
  assert.equal(r.technician.age45PlusQty,0);
  assert.equal(r.defective.age45PlusQty,2); assert.equal(r.defective.age45PlusUnknownRateQty,2);
  assert.throws(()=>summarizeAging([{kind:'tool',quantity:2}], '2026-12-23'));
});
