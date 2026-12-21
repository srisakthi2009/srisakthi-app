import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,collection,getDocs,writeBatch,Timestamp} from 'firebase/firestore';
import {partDocumentId} from '../src/services/part-model.mjs';
import {supplierDocumentId} from '../src/services/purchase-model.mjs';
import {technicianDocumentId} from '../src/services/technician-model.mjs';
import {encodeBackupDocument,createBackupEnvelope,verifyBackupEnvelope,recordsDigest} from '../src/services/backup-model.mjs';
import {runCombinedScenario} from '../src/services/combined-live-scenario.mjs';
const PROJECT='demo-stores-v3',ORG='sri-sakthi-electronics',UID='combined-admin';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8089')throw Error('Emulator only');
const rules=readFileSync(new URL('../firebase/firestore.stage4.9.draft.rules',import.meta.url),'utf8');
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
