// Isolated SDK rehearsal only: not a public API, not a live restore utility.
// No caller-selected projects, credentials, databases or arbitrary document paths.
import {randomUUID} from 'node:crypto';
import {recoveryHostConfig} from './recovery-host-config.mjs';
import {encodeValue,decodeValue} from './recovery-snapshot-codec.mjs';
import {BACKUP_COLLECTIONS,createRecoveryBackup,verifyRecoveryBackup} from '../services/recovery-backup-model.mjs';
const fail=m=>{throw Error(m)};
export function planEmulatorRestore(text,{confirmed,expectedChecksum,Timestamp}={}){
 const verified=verifyRecoveryBackup(text);
 if(confirmed!==true||expectedChecksum!==verified.checksum)fail('Explicit verified restore approval required');
 if(verified.body.projectId!=='demo-stores-v3')fail('Synthetic emulator backup only');
 if(typeof Timestamp!=='function')fail('Timestamp codec required');
 const count=Object.values(verified.body.counts).reduce((a,b)=>a+b,0);
 // One atomic create-only batch; no partial writes. Conservative request limits.
 if(count>400||Buffer.byteLength(text,'utf8')>4*1024*1024)fail('Restore rehearsal exceeds atomic safety limit');
 const docs=BACKUP_COLLECTIONS.flatMap(kind=>verified.body.records[kind].map(({id,data})=>({path:verified.body.scope+'/'+kind+'/'+id,data:decodeValue(data,Timestamp)})));
 return {verified,docs};
}
export async function rehearseEmulatorRestore(text,{confirmed,expectedChecksum}={}){
 const config=recoveryHostConfig(process.env,'emulator');
 if(!config.emulator||config.projectId!=='demo-stores-v3')fail('Isolated emulator required');
 // CLI metadata is never SDK configuration.
 delete process.env.FIREBASE_CONFIG;
 const {initializeApp,deleteApp}=await import('firebase-admin/app');
 const {getFirestore,Timestamp}=await import('firebase-admin/firestore');
 const {verified,docs}=planEmulatorRestore(text,{confirmed,expectedChecksum,Timestamp});
 const name='restore-'+randomUUID(),app=initializeApp({projectId:config.projectId},name);
 // A new named database inside the loopback demo emulator, not default database.
 const db=getFirestore(app,name);
 try{
  if(db.projectId!==config.projectId||db.databaseId!==name)fail('Isolated database identity mismatch');
  // Check every permitted collection before writing; create-only writes cannot overwrite.
  for(const kind of BACKUP_COLLECTIONS)if(!(await db.collection(verified.body.scope+'/'+kind).limit(1).get()).empty)fail('Restore target is not empty');
  if(docs.length){
   const batch=db.batch();for(const d of docs)batch.create(db.doc(d.path),d.data);await batch.commit();
  }
  const records={};let remaining=docs.length;
  for(const kind of BACKUP_COLLECTIONS){
   const query=await db.collection(verified.body.scope+'/'+kind).limit(remaining+1).get();
   if(query.size>remaining)fail('Unexpected restore documents');
   records[kind]=query.docs.map(d=>({id:d.id,data:encodeValue(d.data(),Timestamp)}));remaining-=query.size;
  }
  if(remaining!==0)fail('Missing restored documents');
  const check=verifyRecoveryBackup(createRecoveryBackup({...verified.body,records,complete:true,writesPaused:true}));
  if(check.checksum!==verified.checksum)fail('Restore readback checksum mismatch');
  // No membership/auth/control records are copied. Verify forbidden scopes stay empty.
  for(const path of ['organizations/sri-sakthi-electronics/members',verified.body.scope+'/controls'])if(!(await db.collection(path).limit(1).get()).empty)fail('Excluded restore scope was populated');
  return {status:'verified-isolated-emulator',databaseId:name,checksum:check.checksum,counts:check.body.counts,summary:check.body.summary,records:check.body.records};
 }finally{await db.terminate();await deleteApp(app);}
}
