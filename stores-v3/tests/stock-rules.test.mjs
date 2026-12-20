import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {collection,doc,getDoc,getDocs,query,limit,setDoc,updateDoc,deleteDoc,serverTimestamp,Timestamp,writeBatch} from 'firebase/firestore';
import {postStockTransaction} from '../src/services/stock-transaction.mjs';
import {partDocumentId} from '../src/services/part-model.mjs';

const PROJECT='demo-stores-v3',ORG='sri-sakthi-electronics',UID='test-admin';
const host='127.0.0.1',port=8089;
if(process.env.FIRESTORE_EMULATOR_HOST!==host+':'+port)throw new Error('STOP: local emulator only');
const rules=readFileSync(new URL('../firebase/firestore.stage4.2.draft.rules',import.meta.url),'utf8');
let env,seq=0;
const user=(uid=UID,provider='password')=>env.authenticatedContext(uid,{firebase:{sign_in_provider:provider}}).firestore();
const ref=(db,coll,id,org=ORG)=>doc(db,'organizations',org,coll,id);
const bal=(db,sku,org=ORG)=>ref(db,'stockBalances',partDocumentId(sku),org);
const mov=(db,id,org=ORG)=>ref(db,'stockMovements',id,org);
const nextId=()=> 'M_'+(++seq).toString(16).padStart(32,'0');
const req=(sku,qty=10,type='receipt',operationId=nextId())=>({sku,qty,type,operationId,reference:'DEMO-REF'});
const post=(db,input,uid=UID)=>postStockTransaction(db,uid,input);
const balance=async(db,sku)=>{const s=await getDoc(bal(db,sku));return s.exists()?s.data().availableQty:0;};
const part=(sku,active=true)=>({sku,name:'Synthetic part',brand:'Haier',category:'Test',location:'A1',minStock:0,active,createdBy:UID,updatedBy:UID,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
const seed=async(sku,active=true)=>env.withSecurityRulesDisabled(async ctx=>setDoc(ref(ctx.firestore(),'parts',partDocumentId(sku)),part(sku,active)));
const pair=(db,input,oldQty=0,mo={},bo={},org=ORG)=>{
 const {sku,type,qty,operationId,reference}=input,partId=partDocumentId(sku),afterQty=oldQty+(type==='receipt'?qty:-qty);
 const b=writeBatch(db);
 b.set(mov(db,operationId,org),{partId,sku,type,qty,reference,beforeQty:oldQty,afterQty,createdBy:UID,createdAt:serverTimestamp(),...mo});
 b.set(bal(db,sku,org),{partId,availableQty:afterQty,lastMovementId:operationId,updatedBy:UID,updatedAt:serverTimestamp(),...bo});return b.commit();
};
before(async()=>{
 env=await initializeTestEnvironment({projectId:PROJECT,firestore:{host,port,rules}});
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  await setDoc(doc(db,'organizations',ORG),{name:'Synthetic test'});
  for(const [uid,role,active] of [[UID,'admin',true],['another-admin','admin',true],['inactive','admin',false],['viewer','viewer',true],['keeper','storekeeper',true]])
   await setDoc(ref(db,'members',uid),{role,active});
 });
 for(const sku of ['MAIN/0001','RACE/OUT','RACE/IN','RETRY','ATTACK','OTHER','CAP'])await seed(sku);
 await seed('INACTIVE',false);
});
after(async()=>{if(env)await env.cleanup()});
test('actual transaction receives and issues slash SKU; immutable ledger records before/after',async()=>{
 const db=user(),a=req('MAIN/0001',10),b=req('MAIN/0001',3,'issue');
 assert.equal((await assertSucceeds(post(db,a))).afterQty,10);
 assert.equal((await assertSucceeds(post(db,b))).afterQty,7);
 assert.equal(await balance(db,a.sku),7);
 const d=(await getDoc(mov(db,b.operationId))).data();
 assert.equal(d.beforeQty,10);assert.equal(d.afterQty,7);assert.equal(d.createdBy,UID);assert.ok(d.createdAt instanceof Timestamp);
});
test('issue entire balance to zero',async()=>{
 const db=user();await assertSucceeds(post(db,req('MAIN/0001',7,'issue')));assert.equal(await balance(db,'MAIN/0001'),0);
});
test('negative stock rejected by actual transaction, unchanged balance',async()=>{
 const db=user(),r=req('MAIN/0001',1,'issue');await assert.rejects(post(db,r),/Insufficient/);assert.equal(await balance(db,r.sku),0);assert.equal((await getDoc(mov(db,r.operationId))).exists(),false);
});
test('part must exist and be active',async()=>{
 const db=user();await assert.rejects(post(db,req('MISSING')),/Active part/);await assert.rejects(post(db,req('INACTIVE')),/Active part/);
});
test('same operation retries once; conflicting payload rejected; old receipt result not current balance',async()=>{
 const db=user(),r=req('RETRY',5);
 await assertSucceeds(post(db,r));await assertSucceeds(post(db,req('RETRY',2,'issue')));
 const out=await assertSucceeds(post(db,r));assert.equal(out.replayed,true);assert.equal(out.afterQty,5);assert.equal(await balance(db,r.sku),3);
 await assert.rejects(post(db,{...r,qty:6}),/conflict/);
 await assert.rejects(post(user('another-admin'),r,'another-admin'),/conflict/);
});
test('concurrent same-operation requests post exactly once',async()=>{
 const r=req('RACE/IN',4);const got=await Promise.all([post(user(),r),post(user(),r)]);
 assert.equal(got.filter(x=>!x.replayed).length,1);assert.equal(await balance(user(),r.sku),4);
});
test('concurrent receipts with distinct IDs retain both quantities',async()=>{
 await Promise.all([post(user(),req('RACE/IN',2)),post(user(),req('RACE/IN',3))]);
 assert.equal(await balance(user(),'RACE/IN'),9);
});
test('concurrent issues cannot oversell',async()=>{
 await post(user(),req('RACE/OUT',10));const list=await Promise.allSettled([post(user(),req('RACE/OUT',7,'issue')),post(user(),req('RACE/OUT',7,'issue'))]);
 assert.equal(list.filter(x=>x.status==='fulfilled').length,1);assert.equal(await balance(user(),'RACE/OUT'),3);
});
test('balance-only writes denied',async()=>{
 const db=user();await assertFails(setDoc(bal(db,'ATTACK'),{partId:partDocumentId('ATTACK'),availableQty:100,lastMovementId:nextId(),updatedBy:UID,updatedAt:serverTimestamp()}));
});
test('movement-only writes denied',async()=>{
 const db=user(),r=req('ATTACK');await assertFails(setDoc(mov(db,r.operationId),{partId:partDocumentId(r.sku),sku:r.sku,type:r.type,qty:r.qty,reference:r.reference,beforeQty:0,afterQty:10,createdBy:UID,createdAt:serverTimestamp()}));
});
test('valid paired direct write allowed (rules, not UI, enforce invariants)',async()=>{
 const db=user();await assertSucceeds(pair(db,req('ATTACK',1)));assert.equal(await balance(db,'ATTACK'),1);
});
for(const [label,mo,bo] of [
 ['forged before',{beforeQty:2},{}],['forged after',{afterQty:50},{availableQty:50}],
 ['unmatched balance',{}, {availableQty:88}],['negative qty',{qty:-1},{}],
 ['fractional qty',{qty:0.5},{}],['quantity too large',{qty:1000001},{}],
 ['forged actor',{createdBy:'other'},{}],['forged updater',{}, {updatedBy:'other'}],
 ['forged timestamp',{createdAt:Timestamp.fromMillis(0)},{}],['forged balance timestamp',{}, {updatedAt:Timestamp.fromMillis(0)}],
 ['extra movement field',{extra:true},{}],['extra balance field',{}, {extra:true}],
 ['bad reference',{reference:' '},{}],['invalid type',{type:'adjustment'},{}],
 ['wrong sku',{sku:'OTHER'},{}],['wrong balance part',{}, {partId:'P_OTHER'}],
 ['wrong movement part',{partId:'P_OTHER'},{}],['unmatched movement ID',{}, {lastMovementId:'M_'+'f'.repeat(32)}]
])test(label+' denied',async()=>{const db=user();await assertFails(pair(db,req('ATTACK'),1,mo,bo));assert.equal(await balance(db,'ATTACK'),1)});
test('negative stock via direct batch denied',async()=>{await assertFails(pair(user(),req('ATTACK',2,'issue'),1))});
test('invalid ID denied',async()=>{await assertFails(pair(user(),req('ATTACK',1,'receipt','bad-id'),1))});
test('missing and inactive part direct batch denied',async()=>{await assertFails(pair(user(),req('MISSING')));await assertFails(pair(user(),req('INACTIVE')))});
test('balance capacity exceeded denied',async()=>{
 await env.withSecurityRulesDisabled(ctx=>setDoc(bal(ctx.firestore(),'CAP'),{partId:'P_CAP',availableQty:1000000000,lastMovementId:'M_'+'1'.repeat(32),updatedBy:UID,updatedAt:serverTimestamp()}));
 await assertFails(pair(user(),req('CAP',1),1000000000));
});
test('old ledger cannot be reused for changing balance, nor edited or deleted',async()=>{
 const db=user(),r=req('ATTACK',2);await assertSucceeds(post(db,r));
 await assertFails(pair(db,r,1));await assertFails(updateDoc(mov(db,r.operationId),{reference:'changed'}));await assertFails(deleteDoc(mov(db,r.operationId)));await assertFails(deleteDoc(bal(db,r.sku)));
 await assertFails(updateDoc(bal(db,r.sku),{updatedAt:serverTimestamp()}));assert.equal(await balance(db,r.sku),3);
});
test('two movements for one balance in same batch denied',async()=>{
 const db=user(),sku='ATTACK',partId=partDocumentId(sku),a=req(sku,1),b=req(sku,1),batch=writeBatch(db);
 for(const r of [a,b])batch.set(mov(db,r.operationId),{partId,sku,type:r.type,qty:1,reference:r.reference,beforeQty:3,afterQty:4,createdBy:UID,createdAt:serverTimestamp()});
 batch.set(bal(db,sku),{partId,availableQty:4,lastMovementId:b.operationId,updatedBy:UID,updatedAt:serverTimestamp()});await assertFails(batch.commit());
});
for(const [label,uid,provider] of [['unknown','unknown','password'],['inactive','inactive','password'],['viewer','viewer','password'],['storekeeper','keeper','password'],['wrong provider',UID,'google.com']])test(label+' cannot read or post',async()=>{
 const db=user(uid,provider);await assertFails(getDoc(bal(db,'ATTACK')));await assertFails(pair(db,req('ATTACK'),3,{createdBy:uid},{updatedBy:uid}));
});
test('signed-out denied; wrong organization denied',async()=>{
 const anon=env.unauthenticatedContext().firestore();await assertFails(getDoc(bal(anon,'ATTACK')));await assertFails(pair(anon,req('ATTACK'),3));
 await assertFails(pair(user(),req('OTHER'),0,{}, {},'other-org'));await assertFails(getDoc(bal(user(),'ATTACK','other-org')));
});
test('ledger and balance list require bounded queries',async()=>{
 const db=user();for(const c of ['stockBalances','stockMovements']){const col=collection(db,'organizations',ORG,c);await assertSucceeds(getDocs(query(col,limit(100))));await assertFails(getDocs(col));await assertFails(getDocs(query(col,limit(101))))}
});
test('existing part master still create/read and cannot edit or delete; other business collections locked',async()=>{
 const db=user(),p=ref(db,'parts','P_REGRESSION');await assertSucceeds(setDoc(p,part('REGRESSION')));assert.equal((await getDoc(p)).data().sku,'REGRESSION');
 await assertFails(updateDoc(p,{availableQty:3}));await assertFails(deleteDoc(p));await assertFails(setDoc(ref(db,'members','new'),{active:true,role:'admin'}));await assertFails(setDoc(ref(db,'receipts','x'),{qty:1}));await assertFails(setDoc(ref(db,'invoices','x'),{qty:1}));
});
