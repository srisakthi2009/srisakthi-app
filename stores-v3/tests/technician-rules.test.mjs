import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,updateDoc,deleteDoc,serverTimestamp,writeBatch,collection,query,getDocs,limit} from 'firebase/firestore';
import {postTechnicianIssue,postTechnicianReturn} from '../src/services/technician-transactions.mjs';
import {postStockTransaction} from '../src/services/stock-transaction.mjs';
import {validateTechnician,validateIssue,returnRequest,nextReturned} from '../src/services/technician-model.mjs';
import {partDocumentId} from '../src/services/part-model.mjs';
const PROJECT='demo-stores-v3',ORG='sri-sakthi-electronics',UID='tech-admin';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8089')throw Error('Emulator only');
const rules=readFileSync(new URL('../firebase/firestore.stage4.5.draft.rules',import.meta.url),'utf8');
let env,seq=0,mainIssue,raceIssue;
const user=(uid=UID,provider='password')=>env.authenticatedContext(uid,{firebase:{sign_in_provider:provider}}).firestore();
const ref=(db,c,id,org=ORG)=>doc(db,'organizations',org,c,id);
const id=()=> 'M_'+(++seq).toString(16).padStart(32,'0');
const input=(sku='TEST/0001',qty=4,operationId=id(),technicianCode='TECH-01')=>({sku,qty,operationId,technicianCode,jobRef:'DEMO-JOB'});
const issue=(db,x,uid=UID)=>postTechnicianIssue(db,uid,x);
const ret=(db,issueId,qty,operationId=id(),uid=UID)=>postTechnicianReturn(db,uid,{issueId,qty,operationId});
const qty=async(db,sku)=>(await getDoc(ref(db,'stockBalances',partDocumentId(sku)))).data().availableQty;
const audit=()=>({createdBy:UID,createdAt:serverTimestamp()});
const stamped=()=>({updatedBy:UID,updatedAt:serverTimestamp()});
before(async()=>{
 env=await initializeTestEnvironment({projectId:PROJECT,firestore:{host:'127.0.0.1',port:8089,rules}});await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
 const db=ctx.firestore();await setDoc(doc(db,'organizations',ORG),{name:'Synthetic'});
 for(const [u,role,active] of [[UID,'admin',true],['second-admin','admin',true],['inactive','admin',false],['viewer','viewer',true],['keeper','storekeeper',true]])await setDoc(ref(db,'members',u),{role,active});
 for(const sku of ['TEST/0001','RACE','ATTACK','DIRECT','EMPTY','INACTIVE'])await setDoc(ref(db,'parts',partDocumentId(sku)),{sku,active:sku!=='INACTIVE'});
 await setDoc(ref(db,'technicians','T_INACTIVE'),{code:'INACTIVE',active:false});
 });
 for(const sku of ['TEST/0001','RACE','ATTACK','DIRECT'])await postStockTransaction(user(),UID,{sku,type:'receipt',qty:10,reference:'Initial mock stock',operationId:id()});
});after(async()=>{if(env)await env.cleanup()});
test('pure validation rejects invalid technician and return',()=>{assert.equal(validateTechnician({code:'tech-01',name:'Demo'}).code,'TECH-01');assert.throws(()=>validateTechnician({code:'T/X',name:'Demo'}));assert.throws(()=>returnRequest({issueId:'bad',operationId:id(),qty:1}));assert.throws(()=>nextReturned({qty:5,returnedQty:3},3));assert.equal(nextReturned({qty:5,returnedQty:3},2),5)});
test('admin creates technician, duplicate/edit/delete denied',async()=>{
 const db=user(),t=ref(db,'technicians','T_TECH-01'),v={...validateTechnician({code:'TECH-01',name:'Test technician',phone:'123'}),...audit()};
 await assertSucceeds(setDoc(t,v));await assertFails(setDoc(t,v));await assertFails(updateDoc(t,{active:false}));await assertFails(deleteDoc(t));assert.equal((await getDoc(t)).data().name,'Test technician');
 const c=collection(db,'organizations',ORG,'technicians');await assertSucceeds(getDocs(query(c,limit(100))));await assertFails(getDocs(c));
});
test('issue stock creates immutable link, balance decreases',async()=>{
 const db=user(),x=input();const result=await assertSucceeds(issue(db,x));mainIssue=result.issueId;assert.equal(result.afterQty,6);assert.equal(await qty(db,x.sku),6);
 const s=(await getDoc(ref(db,'issueSlips',mainIssue))).data();assert.equal(s.qty,4);assert.equal(s.returnedQty,0);assert.equal(s.technicianId,'T_TECH-01');
 const m=(await getDoc(ref(db,'stockMovements',x.operationId))).data();assert.equal(m.issueSlipId,mainIssue);assert.equal(m.type,'issue');
 const again=await assertSucceeds(issue(db,x));assert.equal(again.replayed,true);assert.equal(await qty(db,x.sku),6);await assert.rejects(issue(db,{...x,qty:3}),/conflict/);
});
test('invalid technician, inactive part or insufficient stock rejected',async()=>{
 const db=user();await assert.rejects(issue(db,input('TEST/0001',1,id(),'MISSING')),/Active technician/);await assert.rejects(issue(db,input('TEST/0001',1,id(),'INACTIVE')),/Active technician/);await assert.rejects(issue(db,input('INACTIVE')),/Active part/);await assert.rejects(issue(db,input('EMPTY')),/Insufficient/);
});
test('partial return restores qty; repeat ID cannot duplicate; excess return denied',async()=>{
 const db=user(),op=id();const r=await assertSucceeds(ret(db,mainIssue,2,op));assert.equal(r.returnedQty,2);assert.equal(await qty(db,'TEST/0001'),8);
 assert.equal((await assertSucceeds(ret(db,mainIssue,2,op))).replayed,true);assert.equal(await qty(db,'TEST/0001'),8);
 await assert.rejects(ret(db,mainIssue,3),/outstanding/);await assert.rejects(ret(db,mainIssue,1,op),/conflict/);
 await assertSucceeds(ret(db,mainIssue,2));assert.equal(await qty(db,'TEST/0001'),10);await assert.rejects(ret(db,mainIssue,1),/outstanding/);
});
test('concurrent issue from same SKU cannot oversell',async()=>{
 const [a,b]=await Promise.allSettled([issue(user(),input('RACE',7)),issue(user('second-admin'),input('RACE',7),'second-admin')]);const results=[a,b];assert.equal(results.filter(x=>x.status==='fulfilled').length,1);raceIssue=results.find(x=>x.status==='fulfilled').value.issueId;assert.equal(await qty(user(),'RACE'),3);
});
test('concurrent return cannot exceed issued qty',async()=>{
 const results=await Promise.allSettled([ret(user(),raceIssue,5),ret(user('second-admin'),raceIssue,5,id(),'second-admin')]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(await qty(user(),'RACE'),8);
});
const direct=(db,sku='ATTACK',opts={})=>{
 const op=id(),issueId='I_'+op.slice(2),partId=partDocumentId(sku),b=writeBatch(db),base={partId,sku,type:'issue',qty:3,reference:'DEMO-JOB',beforeQty:10,afterQty:7,issueSlipId:issueId,...audit()};
 if(opts.omit!=='m')b.set(ref(db,'stockMovements',op),{...base,...opts.move});
 if(opts.omit!=='b')b.set(ref(db,'stockBalances',partId),{partId,availableQty:7,lastMovementId:op,...stamped(),...opts.balance});
 if(opts.omit!=='s')b.set(ref(db,'issueSlips',issueId),{technicianId:'T_TECH-01',partId,sku,jobRef:'DEMO-JOB',qty:3,returnedQty:0,issueMovementId:op,lastReturnMovementId:'',...audit(),...stamped(),...opts.slip});
 return b.commit()
};
for(const omit of ['m','b','s'])test('partial issue missing '+omit+' denied',async()=>{await assertFails(direct(user(),'ATTACK',{omit}));assert.equal(await qty(user(),'ATTACK'),10)});
for(const [label,opts] of [['forged qty',{slip:{qty:4}}],['forged technician',{slip:{technicianId:'T_MISSING'}}],['initial returned qty',{slip:{returnedQty:1}}],['forged reference',{move:{reference:'other'}}],['forged actor',{slip:{createdBy:'x'}}],['both purchase and issue links',{move:{purchaseReceiptId:'R_X'}}]])test(label+' denied',async()=>{await assertFails(direct(user(),'ATTACK',opts))});
test('valid direct atomic issue accepted',async()=>{await assertSucceeds(direct(user(),'DIRECT'));assert.equal(await qty(user(),'DIRECT'),7)});
test('direct over-return or forged return count denied atomically',async()=>{
 const db=user(),s=(await getDoc(ref(db,'issueSlips',raceIssue))).data(),beforeQty=await qty(db,s.sku);
 for(const [amount,result] of [[3,8],[1,7]]){
  const op=id(),batch=writeBatch(db);
  batch.set(ref(db,'stockMovements',op),{partId:s.partId,sku:s.sku,type:'receipt',qty:amount,reference:s.jobRef,beforeQty,afterQty:beforeQty+amount,issueSlipId:raceIssue,...audit()});
  batch.set(ref(db,'stockBalances',s.partId),{partId:s.partId,availableQty:beforeQty+amount,lastMovementId:op,...stamped()});
  batch.update(ref(db,'issueSlips',raceIssue),{returnedQty:result,lastReturnMovementId:op,...stamped()});
  await assertFails(batch.commit());
 }
 assert.equal(await qty(db,s.sku),beforeQty);
});
test('slip edit/delete and return-only writes denied',async()=>{const db=user(),s=ref(db,'issueSlips',mainIssue);await assertFails(updateDoc(s,{technicianId:'T_OTHER'}));await assertFails(updateDoc(s,{returnedQty:1,lastReturnMovementId:id(),...stamped()}));await assertFails(deleteDoc(s))});
for(const [uid,provider] of [['unknown','password'],['inactive','password'],['viewer','password'],['keeper','password'],[UID,'google.com']])test(uid+' '+provider+' denied',async()=>{const db=user(uid,provider);await assertFails(getDoc(ref(db,'issueSlips',mainIssue)));await assertFails(getDoc(ref(db,'technicians','T_TECH-01')));await assertFails(direct(db))});
test('unauthenticated and CRM/Invoice remain locked',async()=>{const db=env.unauthenticatedContext().firestore();await assertFails(getDoc(ref(db,'technicians','T_TECH-01')));await assertFails(direct(db));await assertFails(setDoc(ref(user(),'invoices','x'),{total:1}));await assertFails(setDoc(ref(user(),'customers','x'),{name:'Test'}))});

import {validatePart} from '../src/services/part-model.mjs';
import {validateSupplier,validateReceipt,validateReceiptLine,receiptDocumentId} from '../src/services/purchase-model.mjs';
import {postPurchaseLineTransaction} from '../src/services/purchase-posting.mjs';
import {buildStockReport,summarizeStock,exportStockCsv} from '../src/services/report-model.mjs';
test('combined workflow under latest rules: new part, supplier, purchase, issue, return and report',async()=>{
 const db=user(),sku='0000/COMBINED',partId=partDocumentId(sku),receiptId=receiptDocumentId('COMBINED','INV/1');
 const p=ref(db,'parts',partId),supplier=ref(db,'suppliers','S_COMBINED'),receipt=ref(db,'receipts',receiptId);
 await assertSucceeds(setDoc(p,{...validatePart({sku,name:'Combined demo',brand:'Haier',category:'Demo',minStock:5}),...audit(),...stamped()}));
 await assertFails(setDoc(p,{...validatePart({sku,brand:'Candy',name:'Duplicate',category:'Demo',minStock:1}),...audit(),...stamped()}));
 await assertSucceeds(setDoc(supplier,{...validateSupplier({code:'COMBINED',name:'Demo supplier'}),...audit()}));
 await assertSucceeds(setDoc(receipt,{...validateReceipt({supplierCode:'COMBINED',invoiceNo:'INV/1',invoiceDate:'2024-01-01'}),...audit()}));
 await assertSucceeds(setDoc(doc(receipt,'lines',partId),{...validateReceiptLine({sku,qty:10,unitCostPaise:1250}),...audit()}));
 const purchase=await assertSucceeds(postPurchaseLineTransaction(db,UID,{sku,receiptId,operationId:id()}));assert.equal(purchase.afterQty,10);
 const issued=await assertSucceeds(issue(db,input(sku,7)));assert.equal(await qty(db,sku),3);
 const balanceRef=ref(db,'stockBalances',partId);
 const report=async()=>buildStockReport([{id:partId,...(await getDoc(p)).data()}],[{id:partId,...(await getDoc(balanceRef)).data()}],{balancesComplete:true});
 assert.equal((await report())[0].state,'Low stock');
 await assertSucceeds(ret(db,issued.issueId,3));assert.equal(await qty(db,sku),6);
 const rows=await report();assert.equal(rows[0].state,'Available');assert.equal(summarizeStock(rows).availableTotal,'6');assert.ok(exportStockCsv(rows).includes(sku));
 const replay=await assertSucceeds(postPurchaseLineTransaction(db,UID,{sku,receiptId,operationId:id()}));assert.equal(replay.replayed,true);assert.equal(await qty(db,sku),6);
});
