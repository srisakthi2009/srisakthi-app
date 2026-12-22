import {verifyRecoveryAudit} from '../src/services/recovery-check.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,collection,getDocs,writeBatch,Timestamp,query,limit,updateDoc,deleteDoc,serverTimestamp,getDocFromServer,getDocsFromServer} from 'firebase/firestore';
import {partDocumentId,validatePart} from '../src/services/part-model.mjs';
import {supplierDocumentId} from '../src/services/purchase-model.mjs';
import {technicianDocumentId} from '../src/services/technician-model.mjs';
import {encodeBackupDocument,createBackupEnvelope,verifyBackupEnvelope,recordsDigest} from '../src/services/backup-model.mjs';
import {runCombinedScenario} from '../src/services/combined-live-scenario.mjs';
const PROJECT='demo-stores-v3',ORG='sri-sakthi-electronics',UID='combined-admin';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8089')throw Error('Emulator only');
const productionRules=process.env.STORES_PRODUCTION_RULES==='1';
const rules=readFileSync(new URL(productionRules?'../firebase/firestore.production.rules':'../firebase/firestore.stage4.9.draft.rules',import.meta.url),'utf8');
test('combined live scenario uses actual candidate rules and finishes zero test stock',async()=>{
 const env=await initializeTestEnvironment({projectId:PROJECT,firestore:{host:'127.0.0.1',port:8089,rules}});
 try{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{const d=c.firestore();await setDoc(doc(d,'organizations',ORG),{name:'Synthetic'});await setDoc(doc(d,'organizations',ORG,'members',UID),{role:'admin',active:true});await setDoc(doc(d,'organizations',ORG,'parts','P_EXISTING'),{sku:'EXISTING',active:true});});
 const db=env.authenticatedContext(UID,{firebase:{sign_in_provider:'password'}}).firestore(),labels=[];
 const result=await runCombinedScenario(db,UID,'0123456789ABCDEF0123',l=>labels.push(l));
 assert.equal(labels.length,16);assert.equal(result.finalQty,0);assert.equal((await getDoc(doc(db,'organizations',ORG,'parts','P_EXISTING'))).data().sku,'EXISTING');
 await assert.rejects(runCombinedScenario(db,UID,'0123456789ABCDEF0123'),/Existing record detected/);
 }finally{await env.cleanup()}
});

// A bounded, synthetic-only restore rehearsal. No application restore feature,
// credentialed cloud connection, or writes outside the existing local emulator.
test('Stage 6 synthetic backup restore: empty emulator only, atomic round trip and reconciliation',async()=>{
 const token='FEDCBA9876543210FEDC';
 const env=await initializeTestEnvironment({projectId:PROJECT,firestore:{host:'127.0.0.1',port:8089,rules}});
 const tops=['parts','stockBalances','stockMovements','suppliers','receipts','technicians','issueSlips'];
 const op=n=>'M_'+token.toLowerCase()+n.toString(16).padStart(12,'0');
 const ref=(db,p)=>doc(db,'organizations',ORG,...p.split('/'));
 let paths,backup,partId,receiptId,issueId;
 const readRecords=async db=>Promise.all(paths.map(async path=>{
   const s=await getDoc(ref(db,path));assert(s.exists(),path+' missing');
   return {path,data:encodeBackupDocument(s.data())};
 }));
 const assertEmpty=async db=>{
   assert(!((await getDoc(doc(db,'organizations',ORG))).exists()),'Target org exists');
   for(const c of [...tops,'members','connectionTests']){
     assert.equal((await getDocs(collection(db,'organizations',ORG,c))).size,0,'Target is not empty: '+c);
   }
   for(const p of paths)assert(!(await getDoc(ref(db,p))).exists(),'Target has existing path');
 };
 const reconcile=records=>{
   const map=new Map(records.map(r=>[r.path,r.data]));
   assert.deepEqual([...map.keys()].sort(),paths.slice().sort(),'Unexpected or missing fixture record');
   const part=map.get('parts/'+partId),balance=map.get('stockBalances/'+partId);
   assert.equal(partDocumentId(part.sku),partId);
   let q=0;
   for(const n of [1,2,4,5,6,7,8]){
      const m=map.get('stockMovements/'+op(n));
      assert.equal(m.partId,partId);assert.equal(m.sku,part.sku);
      assert(Number.isSafeInteger(m.qty)&&m.qty>0);
      assert.equal(m.beforeQty,q);
      assert(['receipt','issue'].includes(m.type));
      q+=m.type==='receipt'?m.qty:-m.qty;assert(q>=0);
      assert.equal(m.afterQty,q);
   }
   assert.equal(q,balance.availableQty,'Ledger/balance mismatch');
   assert.equal(balance.lastMovementId,op(8));
   const receipt=map.get('receipts/'+receiptId),line=map.get('receipts/'+receiptId+'/lines/'+partId);
   assert.equal(receipt.status,'cancelled');assert.equal(line.sku,part.sku);
   const posting=map.get('receipts/'+receiptId+'/lines/'+partId+'/posting/result');
   const reversal=map.get('receipts/'+receiptId+'/lines/'+partId+'/reversal/result');
   assert.equal(posting.movementId,op(4));assert.equal(reversal.movementId,op(5));
   assert.equal(reversal.originalMovementId,posting.movementId);
   assert.equal(map.get('stockMovements/'+op(4)).qty,line.qty);
   assert.equal(map.get('stockMovements/'+op(5)).qty,line.qty);
   const slip=map.get('issueSlips/'+issueId);
   assert.equal(slip.partId,partId);assert.equal(slip.issueMovementId,op(6));assert.equal(slip.lastReturnMovementId,op(7));
   assert.equal(slip.qty,map.get('stockMovements/'+op(6)).qty);
   assert.equal(slip.returnedQty,map.get('stockMovements/'+op(7)).qty);
   assert(slip.returnedQty<=slip.qty);
   assert(map.has('technicians/'+slip.technicianId));
   assert.equal(q,0);
 };
 const restore=async(db,envelope,interrupt=false)=>{
   // Fixed demo project and exact allowlisted fixture paths; no general-purpose restore.
   assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8089');
   assert.equal(db.app.options.projectId,PROJECT);
   const verified=await verifyBackupEnvelope(envelope);assert.equal(verified.project,PROJECT);
   reconcile(envelope.records);
   await assertEmpty(db);
   const batch=writeBatch(db);
   for(const r of envelope.records.slice().sort((a,b)=>a.path.split('/').length-b.path.split('/').length)){
     const data=Object.fromEntries(Object.entries(r.data).map(([k,v])=>[k,v&&typeof v==='object'&&v.__type==='timestamp'?new Timestamp(v.seconds,v.nanoseconds):v]));
     batch.set(ref(db,r.path),data);
   }
   if(interrupt)throw Error('Synthetic interruption before commit');
   await batch.commit();
 };
 try{
   await env.clearFirestore();
   await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();await setDoc(doc(db,'organizations',ORG),{name:'Synthetic restore source'});await setDoc(doc(db,'organizations',ORG,'members',UID),{role:'admin',active:true});});
   const db=env.authenticatedContext(UID,{firebase:{sign_in_provider:'password'}}).firestore();
   const result=await runCombinedScenario(db,UID,token);
   partId=partDocumentId(result.sku);receiptId=result.receiptId;issueId=result.issueId;
   paths=['parts/'+partId,'stockBalances/'+partId,'suppliers/'+supplierDocumentId(result.supplier),'technicians/'+technicianDocumentId(result.tech),'receipts/'+receiptId,'receipts/'+receiptId+'/lines/'+partId,'receipts/'+receiptId+'/lines/'+partId+'/posting/result','receipts/'+receiptId+'/lines/'+partId+'/reversal/result','issueSlips/'+issueId,...[1,2,4,5,6,7,8].map(n=>'stockMovements/'+op(n))];
   const records=await readRecords(db);reconcile(records);
   backup=JSON.parse(JSON.stringify(await createBackupEnvelope(PROJECT,records)));
   const audit=await verifyRecoveryAudit(backup);assert.equal(audit.documentCount,16);assert.equal(audit.stockUnits,'0');
   assert.equal((await verifyBackupEnvelope(backup)).documentCount,16);
   // Reset only the disposable locally running demo database.
   await env.clearFirestore();
   await env.withSecurityRulesDisabled(async c=>{
     const target=c.firestore();
     const bad=structuredClone(backup);bad.records[0].data.invalid='modified';
     await assert.rejects(restore(target,bad),/checksum/);
     const wrong=structuredClone(backup.records);wrong.find(r=>r.path==='stockBalances/'+partId).data.availableQty=7;
     await assert.rejects(restore(target,await createBackupEnvelope(PROJECT,wrong)),/Ledger\/balance mismatch/);
     await assert.rejects(createBackupEnvelope(PROJECT,[...records,records[0]]),/duplicate/);
     await assert.rejects(createBackupEnvelope(PROJECT,[...records,{path:'members/not-allowed',data:{role:'admin'}}]),/path/);
     await assert.rejects(createBackupEnvelope(PROJECT,records.filter(r=>r.path!=='receipts/'+receiptId)),/parent/);
     await assert.rejects(restore(target,backup,true),/interruption/);
     await assertEmpty(target);
     await restore(target,backup);
     const first=await readRecords(target);reconcile(first);
     assert.equal(await recordsDigest(first),await recordsDigest(records));
     assert.equal((await verifyRecoveryAudit(await createBackupEnvelope(PROJECT,first))).stockUnits,'0');
     assert.equal((await createBackupEnvelope(PROJECT,first,backup.generatedAt)).sha256,backup.sha256);
     assert.equal((await getDocs(collection(target,'organizations',ORG,'members'))).size,0,'Membership must not be restored');
     await assert.rejects(restore(target,backup),/Target is not empty/);
   });
   await env.clearFirestore();
   await env.withSecurityRulesDisabled(async c=>{
     const target=c.firestore();await restore(target,backup);
     assert.equal(await recordsDigest(await readRecords(target)),await recordsDigest(records));
   });
 }finally{await env.clearFirestore();await env.cleanup()}
});

// Whole-policy permission matrix for the same rule revision accepted in Stage 5.
// Only synthetic documents in the fixed local demo emulator are used.
test('Stage 6 admin-only policy: full collection access matrix, revocation and isolation',async()=>{
 const env=await initializeTestEnvironment({projectId:PROJECT,firestore:{host:'127.0.0.1',port:8089,rules}});
 const paths=['parts/P_SECURITY','stockBalances/P_SECURITY','stockMovements/M_SECURITY','suppliers/S_SECURITY','receipts/R_SECURITY','receipts/R_SECURITY/lines/P_SECURITY','receipts/R_SECURITY/lines/P_SECURITY/posting/result','receipts/R_SECURITY/lines/P_SECURITY/reversal/result','technicians/T_SECURITY','issueSlips/I_SECURITY'];
 const collections=[...new Set(paths.filter(p=>p.split('/').length<6).map(p=>p.split('/').slice(0,-1).join('/')))];
 const dref=(db,path,org=ORG)=>doc(db,'organizations',org,...path.split('/'));
 const cref=(db,path,org=ORG)=>collection(db,'organizations',org,...path.split('/'));
 const roles=[['other-admin','admin',true],['inactive-admin','admin',false],['viewer','viewer',true],['keeper','storekeeper',true],['technician','technician',true],['invalid-role','superadmin',true],['malformed-active','admin','true']];
 const auth=(uid,provider='password',extra={})=>env.authenticatedContext(uid,{firebase:{sign_in_provider:provider},...extra}).firestore();
 const readAll=async(db,allowed)=>{
   const check=allowed?assertSucceeds:assertFails;
   await check(getDocFromServer(doc(db,'organizations',ORG)));
   for(const p of paths)await check(getDocFromServer(dref(db,p)));
   for(const p of collections)await check(getDocsFromServer(query(cref(db,p),limit(100))));
 };
 const createPart=(db,uid,sku)=>setDoc(dref(db,'parts/'+partDocumentId(sku)),{
   ...validatePart({sku,name:'Synthetic only',brand:'TEST',category:'TEST',minStock:0}),
   createdBy:uid,updatedBy:uid,createdAt:serverTimestamp(),updatedAt:serverTimestamp()
 });
 try{
   await env.clearFirestore();
   await env.withSecurityRulesDisabled(async c=>{
     const db=c.firestore();
     await setDoc(doc(db,'organizations',ORG),{name:'Synthetic'});
     await setDoc(doc(db,'organizations','other-org'),{name:'Synthetic other'});
     for(const [uid,role,active] of [[UID,'admin',true],...roles])await setDoc(dref(db,'members/'+uid),{role,active});
     await setDoc(dref(db,'members/missing-active'),{role:'admin'});
     await setDoc(dref(db,'members/missing-role'),{active:true});
     for(const p of paths){
       await setDoc(dref(db,p),{sentinel:'own'});
       await setDoc(dref(db,p,'other-org'),{sentinel:'other'});
     }
     for(const c of ['invoices','crm','customers','unknownCollection']){
       await setDoc(doc(db,c,'synthetic'),{sentinel:'root'});
       await setDoc(dref(db,c+'/synthetic'),{sentinel:'org'});
     }
   });
   const admin=auth(UID);
   await readAll(admin,true);await readAll(auth('other-admin'),true);
   await assertSucceeds(createPart(admin,UID,'SECURITY/001'));
   await assertSucceeds(getDocFromServer(dref(admin,'members/'+UID)));
   await assertFails(getDocFromServer(dref(admin,'members/other-admin')));
   await assertFails(getDocsFromServer(query(cref(admin,'members'),limit(1))));
   await assertFails(updateDoc(dref(admin,'members/'+UID),{role:'viewer'}));
   await assertFails(setDoc(dref(admin,'members/new-admin'),{role:'admin',active:true}));
   await assertFails(deleteDoc(dref(admin,'members/other-admin')));
   await assertFails(updateDoc(doc(admin,'organizations',ORG),{name:'Changed'}));
   for(const p of collections){
     await assertFails(getDocsFromServer(cref(admin,p)));
     await assertFails(getDocsFromServer(query(cref(admin,p),limit(101))));
     await assertFails(getDocsFromServer(query(cref(admin,p,'other-org'),limit(1))));
   }
   await assertFails(getDocFromServer(doc(admin,'organizations','other-org')));
   for(const p of paths){
     await assertFails(getDocFromServer(dref(admin,p,'other-org')));
     await assertFails(updateDoc(dref(admin,p,'other-org'),{sentinel:'changed'}));
     await assertFails(deleteDoc(dref(admin,p)));
   }
   for(const p of ['receipts/R_SECURITY/lines/P_SECURITY/posting','receipts/R_SECURITY/lines/P_SECURITY/reversal'])await assertFails(getDocsFromServer(query(cref(admin,p),limit(1))));
   for(const c of ['invoices','crm','customers','unknownCollection']){
      await assertFails(getDocFromServer(doc(admin,c,'synthetic')));
      await assertFails(getDocFromServer(dref(admin,c+'/synthetic')));
      await assertFails(setDoc(doc(admin,c,'new'),{sentinel:'write'}));
      await assertFails(setDoc(dref(admin,c+'/new'),{sentinel:'write'}));
   }
   const denied=[
     ['anonymous',env.unauthenticatedContext().firestore(),UID],
     ...['inactive-admin','viewer','keeper','technician','invalid-role','malformed-active','missing-active','missing-role','nonmember'].map(u=>[u,auth(u),u]),
     ['claim-only',auth('claim-user','password',{admin:true,role:'admin'}),'claim-user'],
     ['wrong-provider',auth(UID,'google.com'),UID]
   ];
   for(const [label,db,uid] of denied){
      await readAll(db,false);
      await assertFails(createPart(db,uid,'DENIED/'+label.toUpperCase()));
      await assertFails(setDoc(dref(db,'members/'+uid),{role:'admin',active:true}));
      for(const p of paths)await assertFails(updateDoc(dref(db,p),{sentinel:'changed'}));
   }
   // Revoke a previously authenticated session; subsequent server reads/writes
   // must respect the current membership, without trusting cached UI state.
   await env.withSecurityRulesDisabled(async c=>updateDoc(dref(c.firestore(),'members/'+UID),{active:false}));
   await readAll(admin,false);
   await assertFails(createPart(admin,UID,'REVOKED'));
   await assertFails(setDoc(dref(admin,'members/'+UID),{role:'admin',active:true}));
   await readAll(auth('other-admin'),true);
 }finally{await env.clearFirestore();await env.cleanup()}
});

if(productionRules)test('Production disables diagnostic and accidental root members access',async()=>{
 const env=await initializeTestEnvironment({projectId:PROJECT,firestore:{host:'127.0.0.1',port:8089,rules}});
 const ref=(db)=>doc(db,'organizations',ORG,'connectionTests',UID);
 try{
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async c=>{
    const d=c.firestore();await setDoc(doc(d,'organizations',ORG),{name:'Synthetic'});
    await setDoc(doc(d,'organizations',ORG,'members',UID),{role:'admin',active:true});
    await setDoc(doc(d,'members',UID),{role:'admin',active:true});
  });
  const db=env.authenticatedContext(UID,{firebase:{sign_in_provider:'password'}}).firestore();
  await assertSucceeds(getDocFromServer(doc(db,'organizations',ORG)));
  await assertFails(getDocFromServer(doc(db,'members',UID)));
  await assertFails(setDoc(doc(db,'members',UID),{role:'admin',active:true}));
  await assertFails(getDocFromServer(ref(db)));
  await assertFails(setDoc(ref(db),{status:'ok',checkedBy:UID,checkedAt:serverTimestamp()}));
  await assertFails(deleteDoc(ref(db)));
 }finally{await env.clearFirestore();await env.cleanup()}
});
