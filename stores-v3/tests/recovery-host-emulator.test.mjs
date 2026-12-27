// Actual Firebase SDK integration, isolated demo project ONLY.
// Never run without BOTH local emulator variables.
import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveryHostConfig} from '../src/server/recovery-host-config.mjs';
const config=recoveryHostConfig(process.env,'emulator');
 if(config.emulator)delete process.env.FIREBASE_CONFIG;
const {initializeApp:adminInit,deleteApp:adminDelete}=await import('firebase-admin/app');
const {getAuth:adminAuth}=await import('firebase-admin/auth');
const {getFirestore:adminDb,FieldValue,Timestamp}=await import('firebase-admin/firestore');
const {initializeApp,deleteApp}=await import('firebase/app');
const {initializeAuth,inMemoryPersistence,connectAuthEmulator,createUserWithEmailAndPassword,signOut}=await import('firebase/auth');
const {getFirestore,connectFirestoreEmulator,doc,setDoc,terminate}=await import('firebase/firestore');
const {createRecoveryServer}=await import('../src/services/recovery-server.mjs');
const {ROOT}=await import('../src/services/recovery-posting.mjs');
const {partDocumentId}=await import('../src/services/part-model.mjs');
const {rehearseEmulatorRestore}=await import('../src/server/recovery-emulator-restore.mjs');
test('actual emulator password token, admin membership, posting transaction, backup and denial',async()=>{
 const app=adminInit({projectId:config.projectId},'recovery-actual-emulator'),db=adminDb(app),auth=adminAuth(app);
 const browser=initializeApp({apiKey:'demo-emulator-key',projectId:config.projectId,authDomain:'demo-stores-v3.firebaseapp.com'},'recovery-actual-client');
 const clientAuth=initializeAuth(browser,{persistence:inMemoryPersistence});connectAuthEmulator(clientAuth,'http://127.0.0.1:9099',{disableWarnings:true});
 const clientDb=getFirestore(browser);connectFirestoreEmulator(clientDb,'127.0.0.1',8080);
 try{
  const email='stores-'+Date.now()+'@example.test',password='synthetic-only-Password1!',user=(await createUserWithEmailAndPassword(clientAuth,email,password)).user;
  const server=createRecoveryServer({auth,db,serverTimestamp:()=>FieldValue.serverTimestamp(),Timestamp,emulatorOnly:true,now:()=>new Date('2026-12-27T12:00:00Z')});
  const run=async(action,input={})=>server.dispatch({authorization:'Bearer '+await user.getIdToken(),action,input});
  await assert.rejects(run('sessionCheck'),/Active admin/);
  const member=db.doc('organizations/sri-sakthi-electronics/members/'+user.uid);
  await member.set({active:true,role:'admin'});
  assert.equal((await run('sessionCheck')).projectId,'demo-stores-v3');
  await assert.rejects(setDoc(doc(clientDb,ROOT+'/masters/P_FORBIDDEN'),{sku:'FORBIDDEN'}),/permission/i);
  const sku='0001/A',record={sku,name:'Cover',brand:'Haier',category:'TV',location:'A1',minStock:0,maxStock:20,reorderLevel:5,fixedRatePaise:2500};
  await run('masterCreate',{operationId:'EM_MASTER',kind:'masters',record});
  const opening={operationId:'EM_OPEN',sku,quantity:5,batches:[{quantity:3,inwardDate:'2026-09-01',fixedRatePaise:1200,sourceReference:'COUNT'},{quantity:2,inwardDate:'2026-12-20',fixedRatePaise:2500,sourceReference:'COUNT-NEW'}],source:'physical-count',verified:true,countDate:'2026-12-27',reference:'COUNT'};
  await run('opening',opening);
  assert.equal((await run('opening',opening)).replayed,true);
  assert.equal((await run('masterLookup',{sku})).available,5);
  const issue={operationId:'EM_OUT',sku,quantity:4,issueDate:'2026-12-27',reference:'TEST'};
  assert.equal((await run('stockOut',issue)).afterQty,1);
  assert.equal((await run('stockOut',issue)).replayed,true);
  assert.equal((await db.doc(ROOT+'/balances/'+partDocumentId(sku)).get()).data().quantity,1);
  assert.equal((await run('dashboard')).good.quantity,1);
  const audit=(await run('operationAudit')).rows;assert(audit.length===3);assert(audit.every(r=>r.postedAt&&r.postedAt.endsWith('Z')));
  await run('backupPause',{pauseId:'EM_PAUSE',confirmed:true});
  await assert.rejects(run('stockOut',{...issue,operationId:'EM_DENIED',quantity:1}),/paused/);
  const backup=await run('backupExport',{pauseId:'EM_PAUSE',confirmed:true});
  assert.equal((await run('backupVerify',{content:backup.content})).checksum,backup.checksum);
  const expected=JSON.parse(backup.content),restored=await rehearseEmulatorRestore(backup.content,{confirmed:true,expectedChecksum:backup.checksum});
  assert.equal(restored.status,'verified-isolated-emulator');assert.equal(restored.checksum,backup.checksum);
  assert.deepEqual(restored.counts,expected.counts);assert.deepEqual(restored.records,expected.records);
  assert.equal(restored.summary.good.quantity,1);assert.equal(restored.summary.good.knownValuePaise,'2500');
  const old=restored.records.batches.find(r=>r.data.inwardDate==='2026-09-01'),recent=restored.records.batches.find(r=>r.data.inwardDate==='2026-12-20');
  assert.equal(old.data.quantity,0);assert.equal(recent.data.quantity,1);
  assert.equal((await run('backupExport',{pauseId:'EM_PAUSE',confirmed:true})).checksum,backup.checksum,'Source snapshot must remain unchanged');
  await run('backupResume',{pauseId:'EM_PAUSE',confirmed:true});
  await member.update({active:false});await assert.rejects(run('sessionCheck'),/Active admin/);
  await signOut(clientAuth);
 }finally{await terminate(clientDb);await deleteApp(browser);await adminDelete(app);}
});
