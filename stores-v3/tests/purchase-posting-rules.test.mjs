import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {doc,collection,setDoc,getDoc,getDocs,query,limit,updateDoc,deleteDoc,serverTimestamp,writeBatch} from 'firebase/firestore';
import {postPurchaseLineTransaction} from '../src/services/purchase-posting.mjs';
import {postStockTransaction} from '../src/services/stock-transaction.mjs';
import {partDocumentId} from '../src/services/part-model.mjs';
import {validateReceipt,validateReceiptLine,receiptDocumentId} from '../src/services/purchase-model.mjs';
const PROJECT='demo-stores-v3',ORG='sri-sakthi-electronics',UID='posting-admin',RID=receiptDocumentId('DEMO','INV/0001');
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8089')throw Error('Only local emulator');
const rules=readFileSync(new URL('../firebase/firestore.stage4.4.draft.rules',import.meta.url),'utf8');
let env,seq=0;
const user=(uid=UID,provider='password')=>env.authenticatedContext(uid,{firebase:{sign_in_provider:provider}}).firestore();
const ref=(db,c,id,org=ORG)=>doc(db,'organizations',org,c,id);
const line=(db,sku,rid=RID,org=ORG)=>doc(ref(db,'receipts',rid,org),'lines',partDocumentId(sku));
const marker=(db,sku,rid=RID,org=ORG)=>doc(line(db,sku,rid,org),'posting','result');
const balance=(db,sku,org=ORG)=>ref(db,'stockBalances',partDocumentId(sku),org);
const movement=(db,id,org=ORG)=>ref(db,'stockMovements',id,org);
const id=()=> 'M_'+(++seq).toString(16).padStart(32,'0');
const request=(sku,receiptId=RID,operationId=id())=>({sku,receiptId,operationId});
const post=(db,event,uid=UID)=>postPurchaseLineTransaction(db,uid,event);
const qty=async(db,sku)=>{const snap=await getDoc(balance(db,sku));return snap.exists()?snap.data().availableQty:0;};
const audit=()=>({createdBy:UID,createdAt:serverTimestamp()});
const batch=(db,ev,{beforeQty=0,qty=3,mo={},bo={},po={},omit='',org=ORG}={})=>{
 const {sku,receiptId,operationId}=ev,partId=partDocumentId(sku),afterQty=beforeQty+qty,b=writeBatch(db);
 if(omit!=='movement')b.set(movement(db,operationId,org),{partId,sku,type:'receipt',qty,reference:'INV/0001',beforeQty,afterQty,purchaseReceiptId:receiptId,...audit(),...mo});
 if(omit!=='balance')b.set(balance(db,sku,org),{partId,availableQty:afterQty,lastMovementId:operationId,updatedBy:UID,updatedAt:serverTimestamp(),...bo});
 if(omit!=='marker')b.set(marker(db,sku,receiptId,org),{movementId:operationId,...audit(),...po});
 return b.commit();
};
before(async()=>{
 env=await initializeTestEnvironment({projectId:PROJECT,firestore:{host:'127.0.0.1',port:8089,rules}});await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
 const db=ctx.firestore();await setDoc(doc(db,'organizations',ORG),{name:'Synthetic'});
 for(const [u,role,active] of [[UID,'admin',true],['second-admin','admin',true],['inactive','admin',false],['viewer','viewer',true],['keeper','storekeeper',true]])await setDoc(ref(db,'members',u),{role,active});
 await setDoc(ref(db,'suppliers','S_DEMO'),{code:'DEMO',active:true});
 await setDoc(ref(db,'receipts',RID),{...validateReceipt({supplierCode:'DEMO',invoiceNo:'INV/0001',invoiceDate:'2024-01-01'}),...audit()});
 for(const sku of ['MAIN/0001','SECOND','RACE','ATTACK','DIRECT','MISSING-LINE','INACTIVE','MANUAL']){
   await setDoc(ref(db,'parts',partDocumentId(sku)),{sku,active:sku!=='INACTIVE'});
   if(!['MISSING-LINE','MANUAL'].includes(sku))await setDoc(line(db,sku),{...validateReceiptLine({sku,qty:3,unitCostPaise:1234}),...audit()});
 }
 });
});after(async()=>{if(env)await env.cleanup()});
test('actual purchase transaction posts stock, marker and ledger atomically',async()=>{
 const db=user(),r=request('MAIN/0001');const res=await assertSucceeds(post(db,r));assert.equal(res.afterQty,3);assert.equal(await qty(db,r.sku),3);
 const m=(await getDoc(movement(db,res.movementId))).data();assert.equal(m.purchaseReceiptId,RID);assert.equal(m.qty,3);assert.equal(m.reference,'INV/0001');assert.equal((await getDoc(marker(db,r.sku))).data().movementId,res.movementId);
});
test('same line with different operation ID and another admin replays without duplicate',async()=>{
 const db=user('second-admin'),res=await assertSucceeds(post(db,request('MAIN/0001'),'second-admin'));assert.equal(res.replayed,true);assert.equal(await qty(db,'MAIN/0001'),3);
});
test('one receipt can post different part lines separately',async()=>{const db=user();await assertSucceeds(post(db,request('SECOND')));assert.equal(await qty(db,'SECOND'),3)});
test('concurrent posts of identical purchase line with distinct IDs exactly once',async()=>{
 const a=request('RACE'),b=request('RACE'),res=await Promise.all([post(user(),a),post(user('second-admin'),b,'second-admin')]);assert.equal(res.filter(x=>!x.replayed).length,1);assert.equal(res[0].movementId,res[1].movementId);assert.equal(await qty(user(),'RACE'),3);
});
test('missing receipt or line and inactive part denied',async()=>{const db=user();await assert.rejects(post(db,request('MISSING-LINE')),/Draft line/);await assert.rejects(post(db,request('MAIN/0001','R_UNKNOWN')),/Draft line/);await assert.rejects(post(db,request('INACTIVE')),/Active part/);});
test('manual stock still works alongside purchase posting',async()=>{const db=user();await assertSucceeds(postStockTransaction(db,UID,{sku:'MANUAL',type:'receipt',qty:5,operationId:id(),reference:'manual'}));assert.equal(await qty(db,'MANUAL'),5)});
for(const omit of ['movement','balance','marker'])test('partial write without '+omit+' denied',async()=>{await assertFails(batch(user(),request('ATTACK'),{omit}));assert.equal(await qty(user(),'ATTACK'),0)});
for(const [label,opt] of [
 ['wrong quantity',{qty:4}],['forged reference',{mo:{reference:'other'}}],['wrong receipt link',{mo:{purchaseReceiptId:'R_OTHER'}}],
 ['forged marker movement',{po:{movementId:'M_'+'f'.repeat(32)}}],['extra marker field',{po:{extra:true}}],
 ['forged actor',{po:{createdBy:'x'}}],['unmatched balance',{bo:{availableQty:999}}],['wrong movement type',{mo:{type:'issue'}}]
])test(label+' denied',async()=>{await assertFails(batch(user(),request('ATTACK'),opt));assert.equal(await qty(user(),'ATTACK'),0)});
test('valid direct batch creates all three records (security boundary)',async()=>{await assertSucceeds(batch(user(),request('DIRECT')));assert.equal(await qty(user(),'DIRECT'),3)});
test('a valid second purchase movement cannot overwrite posting marker',async()=>{const db=user();await assertFails(batch(db,request('DIRECT'),{beforeQty:3}));assert.equal(await qty(db,'DIRECT'),3);await assertFails(updateDoc(marker(db,'DIRECT'),{movementId:id()}));await assertFails(deleteDoc(marker(db,'DIRECT')));});
test('marker cannot acknowledge manual stock movement',async()=>{const db=user(),op=id();await assertSucceeds(postStockTransaction(db,UID,{sku:'ATTACK',type:'receipt',qty:3,operationId:op,reference:'INV/0001'}));await assertFails(setDoc(marker(db,'ATTACK'),{movementId:op,...audit()}));});
test('purchase marker and line remain immutable',async()=>{const db=user();await assertFails(updateDoc(line(db,'DIRECT'),{qty:4}));await assertFails(deleteDoc(line(db,'DIRECT')));});
for(const [uid,provider] of [['unknown','password'],['inactive','password'],['viewer','password'],['keeper','password'],[UID,'google.com']])test(uid+' '+provider+' denied',async()=>{const db=user(uid,provider);await assertFails(getDoc(marker(db,'MAIN/0001')));await assertFails(batch(db,request('ATTACK'),{beforeQty:3,po:{createdBy:uid},mo:{createdBy:uid},bo:{updatedBy:uid}}))});
test('anonymous, other organization and other business collections locked',async()=>{const anon=env.unauthenticatedContext().firestore();await assertFails(getDoc(marker(anon,'MAIN/0001')));await assertFails(batch(anon,request('ATTACK'),{beforeQty:3}));await assertFails(batch(user(),request('ATTACK'),{org:'other-org'}));await assertFails(setDoc(ref(user(),'invoices','x'),{total:1}));await assertFails(setDoc(ref(user(),'customers','x'),{name:'test'}))});
