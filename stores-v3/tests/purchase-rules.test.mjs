import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {doc,collection,setDoc,getDoc,getDocs,query,limit,updateDoc,deleteDoc,serverTimestamp,Timestamp,runTransaction} from 'firebase/firestore';
import {validateSupplier,validateReceipt,validateReceiptLine,supplierDocumentId,receiptDocumentId} from '../src/services/purchase-model.mjs';
import {postStockTransaction} from '../src/services/stock-transaction.mjs';
const PROJECT='demo-stores-v3',ORG='sri-sakthi-electronics',UID='purchase-admin';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8089')throw new Error('STOP: local emulator only');
const rules=readFileSync(new URL('../firebase/firestore.stage4.3.draft.rules',import.meta.url),'utf8');
let env;
const user=(uid=UID,provider='password')=>env.authenticatedContext(uid,{firebase:{sign_in_provider:provider}}).firestore();
const ref=(db,c,id,org=ORG)=>doc(db,'organizations',org,c,id);
const audit={createdBy:UID};
const stamped=(v,overrides={})=>({...v,...audit,createdAt:serverTimestamp(),...overrides});
const s=(db,code,overrides={},org=ORG)=>setDoc(ref(db,'suppliers',supplierDocumentId(code),org),stamped(validateSupplier({code,name:'Demo Supplier'}),overrides));
const receipt=(code='A',invoiceNo='INV/0001')=>({supplierCode:code,invoiceNo,invoiceDate:'2024-01-01'});
const r=(db,input=receipt(),overrides={},org=ORG)=>setDoc(ref(db,'receipts',receiptDocumentId(input.supplierCode,input.invoiceNo),org),stamped(validateReceipt(input),overrides));
const line=(db,receiptId,sku='TEST/0001',overrides={},lineId=null)=>{const x=validateReceiptLine({sku,qty:3,unitCostPaise:12345});return setDoc(doc(ref(db,'receipts',receiptId),'lines',lineId??x.partId),stamped(x,overrides))};
const RID=receiptDocumentId('A','INV/0001');
before(async()=>{
 env=await initializeTestEnvironment({projectId:PROJECT,firestore:{host:'127.0.0.1',port:8089,rules}});await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
 const db=ctx.firestore();await setDoc(doc(db,'organizations',ORG),{name:'Test'});
 for(const [u,role,active] of [[UID,'admin',true],['inactive','admin',false],['viewer','viewer',true],['keeper','storekeeper',true]])await setDoc(ref(db,'members',u),{role,active});
 for(const [sku,active] of [['TEST/0001',true],['TEST/0002',true],['INACTIVE',false],['STOCK',true]])await setDoc(ref(db,'parts','P_'+sku.replace('/','%2F')),{sku,active});
 await setDoc(ref(db,'suppliers','S_INACTIVE'),{code:'INACTIVE',active:false});
 });
});after(async()=>{if(env)await env.cleanup()});
test('admin creates and reads supplier; duplicates edits and deletes denied',async()=>{
 const db=user();await assertSucceeds(s(db,'A'));assert.equal((await getDoc(ref(db,'suppliers','S_A'))).data().name,'Demo Supplier');await assertFails(s(db,'A'));await assertFails(updateDoc(ref(db,'suppliers','S_A'),{name:'Edited'}));await assertFails(deleteDoc(ref(db,'suppliers','S_A')));
});
test('supplier scoped uniqueness and bounded lists',async()=>{
 const db=user();await assertSucceeds(s(db,'B'));const col=collection(db,'organizations',ORG,'suppliers');await assertSucceeds(getDocs(query(col,limit(100))));await assertFails(getDocs(col));await assertFails(getDocs(query(col,limit(101))));
});
test('invalid supplier fields and keys rejected',async()=>{
 const db=user();for(const o of [{name:' '},{phone:'ABC'},{active:false},{createdBy:'fake'},{extra:true},{createdAt:Timestamp.fromMillis(0)}])await assertFails(s(db,'INVALID',o));
 await assertFails(setDoc(ref(db,'suppliers','WRONG'),stamped(validateSupplier({code:'VALID',name:'Test'}))));
});
test('receipt starts as draft; duplicate same supplier invoice denied',async()=>{
 const db=user();await assertSucceeds(r(db));assert.equal((await getDoc(ref(db,'receipts',RID))).data().status,'draft');await assertFails(r(db));await assertSucceeds(r(db,receipt('B')));await assertSucceeds(r(db,receipt('A','INV%2F0001')));
});
test('receipt requires active supplier and valid amount/date/status fields',async()=>{
 const db=user();await assertFails(r(db,receipt('MISSING')));await assertFails(r(db,receipt('INACTIVE')));
 for(const o of [{status:'posted'},{invoiceDate:Timestamp.fromDate(new Date('2099-01-01'))},{invoiceDate:Timestamp.fromMillis(0)},{totalPaise:999},{createdBy:'fake'},{supplierId:'S_B'}])await assertFails(r(db,receipt('A','BAD'),o));
 await assertFails(updateDoc(ref(db,'receipts',RID),{status:'posted'}));await assertFails(deleteDoc(ref(db,'receipts',RID)));
});
test('concurrent duplicate draft exactly one wins',async()=>{
 const input=receipt('A','RACE/01'),id=receiptDocumentId(input.supplierCode,input.invoiceNo);
 const run=()=>{const db=user(),d=ref(db,'receipts',id);return runTransaction(db,async tx=>{if((await tx.get(d)).exists())throw Error('duplicate');tx.set(d,stamped(validateReceipt(input)))})};
 const outcomes=await Promise.allSettled([run(),run()]);assert.equal(outcomes.filter(o=>o.status==='fulfilled').length,1);
});
test('draft accepts one immutable line per active part, totals checked, NO balance written',async()=>{
 const db=user();await assertSucceeds(line(db,RID));const d=doc(ref(db,'receipts',RID),'lines','P_TEST%2F0001');assert.equal((await getDoc(d)).data().lineTotalPaise,37035);await assertFails(line(db,RID));await assertFails(updateDoc(d,{qty:4}));await assertFails(deleteDoc(d));
 assert.equal((await getDoc(ref(db,'stockBalances','P_TEST%2F0001'))).exists(),false);
});
test('line invalid amounts or mismatched keys rejected',async()=>{
 const db=user();for(const o of [{qty:0},{qty:1.5},{qty:-1},{unitCostPaise:-1},{lineTotalPaise:1},{partId:'P_OTHER'},{createdBy:'fake'},{extra:true}])await assertFails(line(db,RID,'TEST/0002',o));await assertFails(line(db,RID,'TEST/0002',{},'WRONG'));
});
test('missing receipt / inactive or missing part denied',async()=>{
 const db=user();await assertFails(line(db,'R_FAKE'));await assertFails(line(db,RID,'INACTIVE'));await assertFails(line(db,RID,'MISSING'));
});
test('receipt and line queries require bounds',async()=>{
 const db=user();for(const c of [collection(db,'organizations',ORG,'receipts'),collection(ref(db,'receipts',RID),'lines')]){await assertSucceeds(getDocs(query(c,limit(100))));await assertFails(getDocs(c));await assertFails(getDocs(query(c,limit(101))))}
});
for(const [uid,provider] of [['unknown','password'],['inactive','password'],['viewer','password'],['keeper','password'],[UID,'google.com']])test(uid+' '+provider+' denied',async()=>{
 const db=user(uid,provider);await assertFails(getDoc(ref(db,'suppliers','S_A')));await assertFails(getDoc(ref(db,'receipts',RID)));await assertFails(s(db,'DENIED',{createdBy:uid}));await assertFails(r(db,receipt('A','DENIED'),{createdBy:uid}));await assertFails(line(db,RID,'TEST/0002',{createdBy:uid}));
});
test('signed out / other organization denied',async()=>{
 const anon=env.unauthenticatedContext().firestore();await assertFails(getDoc(ref(anon,'receipts',RID)));await assertFails(s(anon,'ANON'));await assertFails(s(user(),'OTHER',{},'other-org'));await assertFails(r(user(),receipt(),{},'other-org'));
});
test('previous stock transaction rules still work and invoice/CRM remain locked',async()=>{
 const db=user();const x=await assertSucceeds(postStockTransaction(db,UID,{sku:'STOCK',qty:3,type:'receipt',operationId:'M_'+'a'.repeat(32),reference:'test'}));assert.equal(x.afterQty,3);
 await assertFails(setDoc(ref(db,'invoices','A'),{total:1}));await assertFails(setDoc(ref(db,'customers','A'),{name:'test'}));await assertFails(setDoc(ref(db,'members','new'),{role:'admin',active:true}));
});
