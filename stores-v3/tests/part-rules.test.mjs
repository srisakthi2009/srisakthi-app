import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, limit, setDoc, updateDoc, deleteDoc, serverTimestamp, Timestamp, runTransaction } from 'firebase/firestore';

const PROJECT = 'demo-stores-v3';
const ORG = 'sri-sakthi-electronics';
const host = '127.0.0.1', port = 8089;
if (process.env.FIRESTORE_EMULATOR_HOST !== host + ':' + port)
  throw new Error('STOP: expected local emulator only at 127.0.0.1:8089.');
const rules = readFileSync(new URL('../firebase/firestore.stage4.1.draft.rules', import.meta.url), 'utf8');
let env;
const path = (db, sku, org = ORG) => doc(db, 'organizations', org, 'parts', 'P_' + sku.replaceAll('%','%25').replaceAll('/','%2F'));
const adminId = 'test-admin';
const user = (uid, provider = 'password') => env.authenticatedContext(uid, {firebase:{sign_in_provider:provider}}).firestore();
const sample = (sku, overrides = {}) => ({
  sku, name:'Demo part', brand:'Haier', category:'Washing Machine', location:'R1',
  minStock:0, active:true, createdBy:adminId, updatedBy:adminId,
  createdAt:serverTimestamp(), updatedAt:serverTimestamp(), ...overrides
});
const create = (db, code, overrides = {}, org = ORG) => setDoc(path(db,code,org),sample(code,overrides));
before(async () => {
  env = await initializeTestEnvironment({projectId:PROJECT,firestore:{host,port,rules}});
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db=ctx.firestore();
    await setDoc(doc(db,'organizations',ORG),{name:'Synthetic test organization'});
    for(const [uid,role,active] of [[adminId,'admin',true],['inactive','admin',false],['viewer','viewer',true],['keeper','storekeeper',true]])
      await setDoc(doc(db,'organizations',ORG,'members',uid),{role,active});
  });
});
after(async()=>{if(env)await env.cleanup()});
test('admin can create and read slash SKU with leading zeros',async()=>{
 const db=user(adminId), ref=path(db,'HA/000258');
 await assertSucceeds(create(db,'HA/000258'));
 const snap=await assertSucceeds(getDoc(ref));
 assert.equal(snap.data().sku,'HA/000258');assert.equal(snap.id,'P_HA%2F000258');
});
test('percent-literal SKU and slash SKU are distinct',async()=>{
 const db=user(adminId);
 await assertSucceeds(create(db,'HA%2F000258'));
 assert.equal((await getDoc(path(db,'HA%2F000258'))).data().sku,'HA%2F000258');
});
test('Tamil description and special symbols accepted',async()=>{
 await assertSucceeds(create(user(adminId),'A + B.#(C)',{name:'டெஸ்ட் பாகம்',location:''}));
});
test('admin list requires limit <= 100',async()=>{
 const db=user(adminId), coll=collection(db,'organizations',ORG,'parts');
 await assertSucceeds(getDocs(query(coll,limit(100))));
 await assertFails(getDocs(coll));await assertFails(getDocs(query(coll,limit(101))));
});
test('duplicate setDoc and direct edits or deletion denied',async()=>{
 const db=user(adminId), ref=path(db,'HA/000258');
 await assertFails(create(db,'HA/000258',{brand:'Candy'}));
 await assertFails(updateDoc(ref,{name:'Changed'}));await assertFails(deleteDoc(ref));
 assert.equal((await getDoc(ref)).data().brand,'Haier');
});
test('concurrent transaction attempts create exactly one unique SKU',async()=>{
 const code='RACE/0001';
 const claim=()=>{const db=user(adminId);const ref=path(db,code);return runTransaction(db,async tx=>{if((await tx.get(ref)).exists())throw new Error('Duplicate');tx.set(ref,sample(code));});};
 const results=await Promise.allSettled([claim(),claim()]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await getDoc(path(user(adminId),code))).data().sku,code);
});
test('signed-out cannot create, get or list',async()=>{
 const db=env.unauthenticatedContext().firestore();
 await assertFails(create(db,'UNAUTH'));await assertFails(getDoc(path(db,'HA/000258')));
 await assertFails(getDocs(query(collection(db,'organizations',ORG,'parts'),limit(10))));
});
for(const [label,uid,provider] of [['unknown user','unknown','password'],['inactive admin','inactive','password'],['viewer','viewer','password'],['storekeeper','keeper','password'],['wrong provider',adminId,'google.com']]){
 test(label+' cannot read or create',async()=>{
  const db=user(uid,provider);await assertFails(getDoc(path(db,'HA/000258')));
  await assertFails(create(db,'DENIED',{createdBy:uid,updatedBy:uid}));
 });
}
test('other organization denied',async()=>{const db=user(adminId);await assertFails(create(db,'OTHER',{},'other-org'));await assertFails(getDoc(path(db,'HA/000258','other-org')))});
test('wrong document key and encoded escape collision denied',async()=>{
 const db=user(adminId);
 await assertFails(setDoc(doc(db,'organizations',ORG,'parts','P_WRONG'),sample('ABC')));
 await assertFails(setDoc(doc(db,'organizations',ORG,'parts','P_HA%2F000258'),sample('HA%2F000258')));
});
for(const [label,sku,overrides] of [
 ['lowercase','lowercase',{}],['leading space',' A',{}],['non-ASCII code','தமிழ்',{}],['oversized SKU','X'.repeat(65),{}],
 ['negative min stock','NEG',{minStock:-1}],['fractional min stock','FRAC',{minStock:1.5}],
 ['wrong min stock type','STRING',{minStock:'2'}],['unexpected field','EXTRA',{availableQty:10}],
 ['empty description','BLANK',{name:'   '}],['control character','CTRL',{name:'abc\nxyz'}],
 ['inactive on create','INACT',{active:false}],['forged actor','ACTOR',{createdBy:'forged'}],
 ['forged timestamp','TIME',{createdAt:Timestamp.fromMillis(0)}]
]){
 test(label+' denied',async()=>{await assertFails(create(user(adminId),sku,overrides))});
}
test('admin cannot write stock or promote members',async()=>{
 const db=user(adminId);
 await assertFails(setDoc(doc(db,'organizations',ORG,'stockBalances','P_HA%2F000258'),{availableQty:999}));
 await assertFails(setDoc(doc(db,'organizations',ORG,'members','unknown'),{role:'admin',active:true}));
});

// Run last, in the existing local emulator only. Restore the original rules afterwards.
// This checks the isolated candidate, not a deployed rule set.
test('recovery schema admits admin reads but denies every client-side write',async()=>{
 const recoveryRules=readFileSync(new URL('../firebase/firestore.recovery-candidate.rules',import.meta.url),'utf8');
 let recoveryEnv;
 try{
  recoveryEnv=await initializeTestEnvironment({projectId:PROJECT,firestore:{host,port,rules:recoveryRules}});
  const root=['organizations',ORG,'recoveryV1','core'];
  const kinds=['masters','suppliers','balances','batches','receipts','ledger','operations','openings','technicians','technicianIssues','technicianOutstanding','technicianReturns','defectiveClaims','defectiveLinks','defectiveEvents','adjustments','assets','assetSerials','assetAssignments','assetEvents','masterEvents'];
  await recoveryEnv.withSecurityRulesDisabled(async ctx=>{
   for(const kind of kinds)await setDoc(doc(ctx.firestore(),...root,kind,'sample'),{synthetic:true});
   await setDoc(doc(ctx.firestore(),...root,'controls','backup'),{paused:true,owner:adminId,pauseId:'sample'});
  });
  const admin=recoveryEnv.authenticatedContext(adminId,{firebase:{sign_in_provider:'password'}}).firestore();
  for(const kind of kinds){
   const ref=doc(admin,...root,kind,'sample');
   await assertSucceeds(getDoc(ref));
   await assertSucceeds(getDocs(query(collection(admin,...root,kind),limit(10))));
   await assertFails(getDocs(collection(admin,...root,kind)));
   await assertFails(setDoc(doc(admin,...root,kind,'new'),{synthetic:true}));
   await assertFails(updateDoc(ref,{synthetic:false}));await assertFails(deleteDoc(ref));
  }
  for(const db of [
   recoveryEnv.unauthenticatedContext().firestore(),
   recoveryEnv.authenticatedContext('viewer',{firebase:{sign_in_provider:'password'}}).firestore(),
   recoveryEnv.authenticatedContext('inactive',{firebase:{sign_in_provider:'password'}}).firestore(),
   recoveryEnv.authenticatedContext(adminId,{firebase:{sign_in_provider:'google.com'}}).firestore()
  ]){
   await assertFails(getDoc(doc(db,...root,'balances','sample')));
   await assertFails(setDoc(doc(db,...root,'balances','new'),{quantity:100}));
  }
  await assertFails(getDoc(doc(admin,'organizations','other-org','recoveryV1','core','balances','sample')));
  await assertFails(getDoc(doc(admin,...root,'unknown','sample')));
  const pauseRef=doc(admin,...root,'controls','backup');
  await assertFails(getDoc(pauseRef));await assertFails(updateDoc(pauseRef,{paused:false}));
  await assertFails(deleteDoc(pauseRef));await assertFails(setDoc(doc(admin,...root,'controls','new'),{paused:false}));
 }finally{
  if(recoveryEnv)await recoveryEnv.cleanup();
  const restored=await initializeTestEnvironment({projectId:PROJECT,firestore:{host,port,rules}});
  await restored.cleanup();
 }
});
