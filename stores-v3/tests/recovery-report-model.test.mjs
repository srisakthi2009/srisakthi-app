import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRecoveryReport,selectRecoveryReport,recoveryReportCSV,REPORTS} from '../src/services/recovery-report-model.mjs';
import {DEMO_SNAPSHOT} from '../src/services/recovery-report-demo.mjs';
const demo=()=>structuredClone(DEMO_SNAPSHOT);
test('total good stock excludes defective, and 45 days exactly included',()=>{
 const r=buildRecoveryReport(demo());
 assert.deepEqual(r.good,{quantity:14,knownValuePaise:'231000',unknownRateQty:3});
 assert.equal(r.aging.store.age45PlusQty,7);assert.equal(r.aging.technician.age45PlusQty,2);
 assert.equal(r.aging.defective.age45PlusQty,2);assert.equal(r.aging.store.unknownAgeQty,3);
 assert.equal(r.store.find(x=>x.id==='B1').days,45);
});
test('defective physical stock differs from pending CN pipeline and received credit',()=>{
 const r=buildRecoveryReport(demo());
 assert.equal(r.aging.defective.quantity,2);
 assert.deepEqual(r.cn,{quantity:3,expectedPaise:'24000',unknownExpectedQty:1,receivedCreditPaise:'8000'});
 assert.equal(selectRecoveryReport(r,'pendingCN').length,2);
});
test('ten reports, filtered aging drill-down, and good-only group totals',()=>{
 const r=buildRecoveryReport(demo());
 assert.equal(REPORTS.length,10);
 for(const [id] of REPORTS)assert(Array.isArray(selectRecoveryReport(r,id)));
 assert.equal(selectRecoveryReport(r,'available45',{search:'0001'}).length,1);
 assert.equal(selectRecoveryReport(r,'technician45',{technicianId:'DEMO-TECH-1'})[0].quantity,2);
 assert.equal(selectRecoveryReport(r,'defective45')[0].id,'D1');
 assert.equal(selectRecoveryReport(r,'group').length,13);
 assert.equal(selectRecoveryReport(r,'brand').find(x=>x.label==='Haier').quantity,9);
});
test('unreconciled is not zero; alerts use zero, low and reorder levels',()=>{
 const d=demo();let r=buildRecoveryReport(d);
 assert.equal(r.alerts.find(x=>x.sku==='0005').stockAlert,'Unreconciled');
 assert.equal(r.alerts.find(x=>x.sku==='0005').quantity,null);
 assert.equal(r.alerts.find(x=>x.sku==='0003').stockAlert,'Zero');
 assert.equal(r.alerts.find(x=>x.sku==='0002').stockAlert,'Low');
 d.masters[3].reorderLevel=3;r=buildRecoveryReport(d);
 assert.equal(r.alerts.find(x=>x.sku==='0004').stockAlert,'Reorder');
});
test('missing, inconsistent or duplicate snapshot data rejected',()=>{
 let d=demo();d.complete=false;assert.throws(()=>buildRecoveryReport(d),/Complete/);
 d=demo();d.balances[0].quantity++;assert.throws(()=>buildRecoveryReport(d),/disagree/);
 d=demo();d.batches.push(d.batches[0]);assert.throws(()=>buildRecoveryReport(d),/Duplicate/);
 d=demo();d.balances.shift();assert.throws(()=>buildRecoveryReport(d),/Missing reconciled/);
 d=demo();d.receipts=[];assert.throws(()=>buildRecoveryReport(d),/Missing receipt/);
});
test('wrong technician batch rate or count and future date blocked',()=>{
 let d=demo();d.technicianOutstanding[0].allocations[0].fixedRatePaise++;assert.throws(()=>buildRecoveryReport(d),/provenance/);
 d=demo();d.technicianOutstanding[0].quantity++;assert.throws(()=>buildRecoveryReport(d),/disagree/);
 d=demo();d.batches[0].inwardDate='2026-12-28';assert.throws(()=>buildRecoveryReport(d),/Future/);
});
test('closed returned-to-store defective still physical, rejected CN not pending',()=>{
 const d=demo();d.defectiveClaims[0].status='Closed';d.defectiveClaims[0].outcome='rejected';
 const r=buildRecoveryReport(d);assert.equal(r.aging.defective.quantity,2);assert.equal(r.cn.quantity,1);
});
test('CSV escapes formulas, preserves code bytes and unknown data',()=>{
 const csv=recoveryReportCSV([{sku:'0001',name:'=1+1',quantity:2,value:null,note:'A,"B"'}]);
 assert(csv.includes('"0001"'));assert(csv.includes('"\'=1+1"'));assert(csv.includes('"A,""B"""'));assert(csv.includes(',"",'));
});
