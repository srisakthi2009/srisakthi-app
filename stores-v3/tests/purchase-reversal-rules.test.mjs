import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,updateDoc,deleteDoc,serverTimestamp,writeBatch} from 'firebase/firestore';
import {createCountedReceipt,addCountedLine,postCountedPurchaseLine,finalizeCountedReceipt} from '../src/services/purchase-finalization.mjs';
import {partDocumentId,validatePart} from '../src/services/part-model.mjs';
import {validateSupplier,validateReceiptLine,validateReceipt,receiptDocumentId} from '../src/services/purchase-model.mjs';
import {postTechnicianIssue,postTechnicianReturn} from '../src/services/technician-transactions.mjs';
import {validateTechnician} from '../src/services/technician-model.mjs';
const PROJECT='demo-stores-v3',ORG='sri-sakthi-electronics',UID='final-admin';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8089')throw Error('Emulator only');
const rules=readFileSync(new URL('../firebase/firestore.stage4.9.draft.rules',import.meta.url),'utf8');
let env,seq=0,rid,empty;
const db=(uid=UID,provider='password')=>env.authenticatedContext(uid,{firebase:{sign_in_provider:provider}}).firestore();
const ref=(d,c,id)=>doc(d,'organizations',ORG,c,id);
const rec=(d,id=rid)=>ref(d,'receipts',id);
const line=(d,sku,id=rid)=>doc(rec(d,id),'lines',partDocumentId(sku));
const marker=(d,sku,id=rid)=>doc(line(d,sku,id),'posting','result');
const id=()=> 'M_'+(++seq).toString(16).padStart(32,'0');
const audit=(uid=UID)=>({createdBy:uid,createdAt:serverTimestamp()});
const stamp=()=>({finalizedBy:UID,finalizedAt:serverTimestamp()});
const data=async(d,id=rid)=>(await getDoc(rec(d,id))).data();
const qty=async(d,sku)=>(await getDoc(ref(d,'stockBalances',partDocumentId(sku)))).data()?.availableQty??0;
const item=(sku,qty=5)=>({sku,qty,unitCostPaise:1000});
const create=(invoiceNo,d=db(),uid=UID)=>createCountedReceipt(d,uid,{supplierCode:'DEMO',invoiceNo,invoiceDate:'2024-01-01'});
const add=(sku,receiptId=rid,d=db(),uid=UID)=>addCountedLine(d,uid,receiptId,item(sku));
const post=(sku,receiptId=rid,d=db(),uid=UID)=>postCountedPurchaseLine(d,uid,{receiptId,sku,operationId:id()});
const final=(receiptId=rid,d=db(),uid=UID)=>finalizeCountedReceipt(d,uid,receiptId);
before(async()=>{
 env=await initializeTestEnvironment({projectId:PROJECT,firestore:{host:'127.0.0.1',port:8089,rules}});await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const d=ctx.firestore();await setDoc(doc(d,'organizations',ORG),{name:'Synthetic'});
  for(const [u,role,active] of [[UID,'admin',true],['other','admin',true],['inactive','admin',false],['viewer','viewer',true]])await setDoc(ref(d,'members',u),{role,active});
 });
 const d=db();
 for(const sku of ['A/0001','B','C','RACE','EXTRA','BAD'])await assertSucceeds(setDoc(ref(d,'parts',partDocumentId(sku)),{...validatePart({sku,name:'Test',brand:'Demo',category:'Test',minStock:2}),...audit(),updatedBy:UID,updatedAt:serverTimestamp()}));
 await assertSucceeds(setDoc(ref(d,'suppliers','S_DEMO'),{...validateSupplier({code:'DEMO',name:'Demo supplier'}),...audit()}));
 await assertSucceeds(setDoc(ref(d,'technicians','T_TECH'),{...validateTechnician({code:'TECH',name:'Demo technician'}),...audit()}));
 rid=await create('INV/123');empty=await create('EMPTY');
});after(async()=>{if(env)await env.cleanup()});

import {beginPurchaseCancellation,reversePurchaseLine,finishPurchaseCancellation} from '../src/services/purchase-reversal.mjs';
import {postStockTransaction} from '../src/services/stock-transaction.mjs';
const rever=(sku,receiptId=rid,d=db(),uid=UID)=>reversePurchaseLine(d,uid,{receiptId,sku,operationId:id()});
const begin=(receiptId=rid,reason='Supplier returned',d=db(),uid=UID)=>beginPurchaseCancellation(d,uid,{receiptId,reason});
const finish=(receiptId=rid,d=db(),uid=UID)=>finishPurchaseCancellation(d,uid,receiptId);
const revMarker=(d,sku,receiptId=rid)=>doc(line(d,sku,receiptId),'reversal','result');
test('empty draft cancellation creates audit trail, no quantity movement',async()=>{
 const d=db();await assert.rejects(begin(empty,'  '),/reason/);await begin(empty);assert.equal((await data(d,empty)).status,'reversing');await finish(empty);const r=await data(d,empty);assert.equal(r.status,'cancelled');assert.equal(r.cancelledBy,UID);assert.equal(r.reversedCount,0);assert.equal((await finish(empty)).replayed,true);
});
test('cancelled draft cannot reopen or add a line',async()=>{const d=db();await assert.rejects(add('BAD',empty),/Draft receipt/);await assertFails(updateDoc(rec(d,empty),{status:'draft'}));await assertFails(deleteDoc(rec(d,empty)))});
test('finalized purchase cannot reverse without cancellation start',async()=>{await add('A/0001');await add('B');await post('A/0001');await post('B');await final();await assert.rejects(rever('A/0001'),/not reversing/);assert.equal(await qty(db(),'A/0001'),5)});
test('start freezes new line / stock posting and stores immutable reason',async()=>{const d=db();await begin();assert.equal((await begin()).replayed,true);await assert.rejects(begin(rid,'Different reason'),/conflict/);await assert.rejects(add('C'),/Draft receipt/);await assertFails(updateDoc(rec(d),{cancelReason:'Changed reason'}));await assert.rejects(finish(),/Reverse every/);await assertFails(updateDoc(rec(d),{status:'cancelled',cancelledBy:UID,cancelledAt:serverTimestamp()}))});
test('reverse first line: compensating OUT, marker, original retained',async()=>{const d=db();const x=await rever('A/0001'),m=(await getDoc(ref(d,'stockMovements',x.movementId))).data(),rm=(await getDoc(revMarker(d,'A/0001'))).data();assert.equal(m.type,'issue');assert.equal(m.purchaseReversalReceiptId,rid);assert.equal(m.qty,5);assert.equal(await qty(d,'A/0001'),0);assert.equal((await data(d)).reversedCount,1);assert.equal(rm.originalMovementId,(await getDoc(marker(d,'A/0001'))).data().movementId);assert.ok((await getDoc(ref(d,'stockMovements',rm.originalMovementId))).exists());assert.equal((await rever('A/0001')).replayed,true);assert.equal((await data(d)).reversedCount,1)});
test('forged count and reversal marker edits denied',async()=>{const d=db();await assertFails(updateDoc(rec(d),{reversedCount:2,lastReversedId:partDocumentId('B')}));await assertFails(updateDoc(rec(d),{reversedCount:2,lastReversedId:partDocumentId('A/0001')}));await assertFails(updateDoc(revMarker(d,'A/0001'),{movementId:id()}));await assertFails(deleteDoc(revMarker(d,'A/0001')))});
function attack(d,{omit='',qtyOut=5,extra={},original='M_'+'a'.repeat(32)}={}){
 const sku='B',partId=partDocumentId(sku),op=id(),b=writeBatch(d);
 if(omit!=='m')b.set(ref(d,'stockMovements',op),{partId,sku,type:'issue',qty:qtyOut,reference:'Reversal: INV/123',beforeQty:5,afterQty:5-qtyOut,purchaseReversalReceiptId:rid,...audit(),...extra});
 if(omit!=='b')b.set(ref(d,'stockBalances',partId),{partId,availableQty:5-qtyOut,lastMovementId:op,updatedBy:UID,updatedAt:serverTimestamp()});
 if(omit!=='r')b.set(revMarker(d,sku),{movementId:op,originalMovementId:original,...audit()});
 if(omit!=='c')b.update(rec(d),{reversedCount:2,lastReversedId:partId});return b;
}
test('wrong original movement, partial quantities and dual link attacks rejected',async()=>{
 const d=db(),original=(await getDoc(marker(d,'B'))).data().movementId;for(const opts of [{},{original,qtyOut:3},{original,extra:{purchaseReceiptId:rid}},{original,extra:{issueSlipId:'I_'+'1'.repeat(32)}}])await assertFails(attack(d,opts).commit());assert.equal(await qty(d,'B'),5);
});
test('partial writes rejected even with real original posting ID',async()=>{const d=db(),sku='B',partId=partDocumentId(sku),original=(await getDoc(marker(d,sku))).data().movementId;for(const omission of ['m','b','r','c']){const op=id(),b=writeBatch(d);if(omission!=='m')b.set(ref(d,'stockMovements',op),{partId,sku,type:'issue',qty:5,reference:'Reversal: INV/123',beforeQty:5,afterQty:0,purchaseReversalReceiptId:rid,...audit()});if(omission!=='b')b.set(ref(d,'stockBalances',partId),{partId,availableQty:0,lastMovementId:op,updatedBy:UID,updatedAt:serverTimestamp()});if(omission!=='r')b.set(revMarker(d,sku),{movementId:op,originalMovementId:original,...audit()});if(omission!=='c')b.update(rec(d),{reversedCount:2,lastReversedId:partId});await assertFails(b.commit())}assert.equal(await qty(d,'B'),5)});
test('concurrent reversal once, then cancellation closes permanently',async()=>{const d=db();const x=await Promise.all([rever('B'),rever('B',rid,db('other'),'other')]);assert.equal(x.filter(v=>!v.replayed).length,1);assert.equal(await qty(d,'B'),0);assert.equal((await data(d)).reversedCount,2);await finish();assert.equal((await data(d)).status,'cancelled');assert.equal((await rever('B')).replayed,true);await assertFails(updateDoc(rec(d),{status:'reversing'}))});
test('partially posted draft cancels only posted lines; unposted lines cannot reverse',async()=>{const d=db(),r=await create('PARTIAL');await add('C',r);await add('EXTRA',r);await post('C',r);await begin(r);await assert.rejects(post('EXTRA',r),/Draft line/);await assert.rejects(rever('EXTRA',r),/Posted purchase/);await rever('C',r);await finish(r);assert.equal(await qty(d,'C'),0);assert.equal((await data(d,r)).status,'cancelled')});
test('stock already issued prevents reversal; verified return enables reversal',async()=>{
 const d=db(),r=await create('CONSUMED');await add('RACE',r);await post('RACE',r);await final(r);
 const issued=await postTechnicianIssue(d,UID,{sku:'RACE',qty:3,operationId:id(),technicianCode:'TECH',jobRef:'TEST'});await begin(r);
 await assert.rejects(rever('RACE',r),/Insufficient|negative/i);assert.equal(await qty(d,'RACE'),2);await assert.rejects(finish(r),/Reverse every/);
 await postTechnicianReturn(d,UID,{issueId:issued.issueId,qty:3,operationId:id()});await rever('RACE',r);await finish(r);assert.equal(await qty(d,'RACE'),0)
});
for(const who of ['unknown','inactive','viewer'])test(who+' cannot change cancellation',async()=>{const d=db(who);await assertFails(updateDoc(rec(d,empty),{status:'reversing'}));await assertFails(getDoc(revMarker(d,'B')))});
test('non-development project refused',async()=>await assert.rejects(beginPurchaseCancellation({app:{options:{projectId:'production'}}},UID,{receiptId:rid,reason:'test'}),/Non-development/));
