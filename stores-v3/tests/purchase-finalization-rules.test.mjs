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
const rules=readFileSync(new URL('../firebase/firestore.stage4.7.draft.rules',import.meta.url),'utf8');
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
test('receipt starts with zero counts and cannot be finalized empty',async()=>{
 const d=db(),r=await data(d,empty);assert.equal(r.lineCount,0);assert.equal(r.postedCount,0);
 await assert.rejects(final(empty),/All non-empty/);await assertFails(updateDoc(rec(d,empty),{status:'finalized',...stamp()}));
});
test('forged receipt counters denied on creation',async()=>{
 const d=db(),v=validateReceipt({supplierCode:'DEMO',invoiceNo:'FORGED',invoiceDate:'2024-01-01'});
 await assertFails(setDoc(rec(d,receiptDocumentId('DEMO','FORGED')),{...v,...audit(),lineCount:1,postedCount:1,lastLineId:'P_A',lastPostedId:'P_A'}));
});
test('duplicate receipt rejected',async()=>{await assert.rejects(create('INV/123'),/Duplicate receipt/)});
test('line and count change atomically; duplicate line rejected',async()=>{
 const d=db();await assertSucceeds(add('A/0001'));await assertSucceeds(add('B'));assert.equal((await data(d)).lineCount,2);
 await assert.rejects(add('A/0001'),/Duplicate/);assert.equal((await data(d)).lineCount,2);
});
test('direct line without counter or forged counter denied',async()=>{
 const d=db();await assertFails(setDoc(line(d,'C'),{...validateReceiptLine(item('C')),...audit()}));
 await assertFails(updateDoc(rec(d),{lineCount:3,lastLineId:partDocumentId('C')}));
 await assertFails(updateDoc(rec(d),{lineCount:3,lastLineId:partDocumentId('B')}));
 assert.equal((await data(d)).lineCount,2);
});
test('attempt to count two new lines in one batch denied',async()=>{
 const d=db(),b=writeBatch(d);for(const sku of ['C','EXTRA'])b.set(line(d,sku),{...validateReceiptLine(item(sku)),...audit()});b.update(rec(d),{lineCount:3,lastLineId:partDocumentId('C')});await assertFails(b.commit());
 assert.equal((await data(d)).lineCount,2);
});
test('first posting increments counter and stock once',async()=>{
 const d=db();await assertSucceeds(post('A/0001'));assert.equal(await qty(d,'A/0001'),5);assert.equal((await data(d)).postedCount,1);
 assert.equal((await assertSucceeds(post('A/0001'))).replayed,true);assert.equal((await data(d)).postedCount,1);
});
test('partially posted receipt cannot close or forge remaining count',async()=>{
 const d=db();await assert.rejects(final(),/All non-empty/);await assertFails(updateDoc(rec(d),{status:'finalized',...stamp()}));await assertFails(updateDoc(rec(d),{postedCount:2,lastPostedId:partDocumentId('B')}));
});
test('direct old three-write posting without counter denied',async()=>{
 const d=db(),sku='B',partId=partDocumentId(sku),op=id(),b=writeBatch(d);
 b.set(ref(d,'stockMovements',op),{partId,sku,type:'receipt',qty:5,reference:'INV/123',beforeQty:0,afterQty:5,purchaseReceiptId:rid,...audit()});
 b.set(ref(d,'stockBalances',partId),{partId,availableQty:5,lastMovementId:op,updatedBy:UID,updatedAt:serverTimestamp()});
 b.set(marker(d,sku),{movementId:op,...audit()});
 await assertFails(b.commit());assert.equal(await qty(d,sku),0);
});
test('all lines posted enables finalization exactly once',async()=>{
 const d=db();await assertSucceeds(post('B'));assert.equal((await data(d)).postedCount,2);
 const result=await assertSucceeds(final());assert.equal(result.replayed,false);
 const r=await data(d);assert.equal(r.status,'finalized');assert.equal(r.finalizedBy,UID);assert.ok(r.finalizedAt);
 assert.equal((await final()).replayed,true);assert.equal(await qty(d,'A/0001'),5);assert.equal(await qty(d,'B'),5);
});
test('closed receipt cannot accept lines, change fields or reopen; replay is safe',async()=>{
 const d=db();await assert.rejects(add('C'),/Draft receipt/);await assertFails(setDoc(line(d,'C'),{...validateReceiptLine(item('C')),...audit()}));
 await assertFails(updateDoc(rec(d),{status:'draft'}));await assertFails(updateDoc(rec(d),{invoiceNo:'OTHER'}));await assertFails(deleteDoc(rec(d)));
 assert.equal((await post('B')).replayed,true);assert.equal(await qty(d,'B'),5);
});
test('new logic supports technician issue and return after purchase finalization',async()=>{
 const d=db();const r=await postTechnicianIssue(d,UID,{sku:'A/0001',qty:3,operationId:id(),technicianCode:'TECH',jobRef:'DEMO-JOB'});
 assert.equal(await qty(d,'A/0001'),2);await postTechnicianReturn(d,UID,{issueId:r.issueId,qty:1,operationId:id()});assert.equal(await qty(d,'A/0001'),3);
});
test('posting race by two admins counts a single line once',async()=>{
 const d=db(),r=await create('RACE');await add('RACE',r);
 const a=await Promise.all([post('RACE',r),post('RACE',r,db('other'),'other')]);assert.equal(a.filter(x=>!x.replayed).length,1);assert.equal((await data(d,r)).postedCount,1);assert.equal(await qty(d,'RACE'),5);await final(r);
});
test('line addition vs finalization cannot leave finalized receipt with unposted line',async()=>{
 const d=db(),r=await create('ADD-RACE');await add('C',r);await post('C',r);
 await Promise.allSettled([final(r),add('EXTRA',r,db('other'),'other')]);
 const s=await data(d,r);assert.ok((s.status==='finalized'&&s.lineCount===1&&s.postedCount===1)||(s.status==='draft'&&s.lineCount===2&&s.postedCount===1));
});
for(const who of ['unknown','inactive','viewer'])test(who+' cannot finalize or increment counters',async()=>{
 const d=db(who);await assertFails(updateDoc(rec(d,empty),{status:'finalized',finalizedBy:who,finalizedAt:serverTimestamp()}));await assertFails(updateDoc(rec(d,empty),{lineCount:1,lastLineId:'P_BAD'}));
});
test('unauthenticated and non-password denied',async()=>{
 for(const d of [env.unauthenticatedContext().firestore(),db(UID,'google.com')])await assertFails(getDoc(rec(d)));
});
test('non-development project is refused before write',async()=>{await assert.rejects(finalizeCountedReceipt({app:{options:{projectId:'production'}}},UID,rid),/Non-development/)});
