import test from 'node:test';
import assert from 'node:assert/strict';
import {ROOT} from '../src/services/recovery-posting.mjs';
import {BACKUP_COLLECTIONS,createRecoveryBackup,verifyRecoveryBackup} from '../src/services/recovery-backup-model.mjs';
import {encodeValue,decodeValue} from '../src/server/recovery-snapshot-codec.mjs';
import {planEmulatorRestore} from '../src/server/recovery-emulator-restore.mjs';
class Timestamp{constructor(seconds,nanoseconds){this.seconds=seconds;this.nanoseconds=nanoseconds;}}
const fixture=(projectId='demo-stores-v3',count=1)=>({complete:true,writesPaused:true,scope:ROOT,projectId,asOf:'2026-12-27',createdAt:'2026-12-27T12:00:00.000Z',records:{...Object.fromEntries(BACKUP_COLLECTIONS.map(k=>[k,[]])),masters:Array.from({length:count},(_,i)=>({id:'P_X'+i,data:{sku:'X'+i,name:'Part',brand:'Haier',category:'TV',minStock:0,maxStock:20,reorderLevel:5,fixedRatePaise:2500,active:true,createdAt:{$sseTimestamp:[1798358400,123456789]}}}))}});
test('timestamp codec restores full precision and rejects malformed reserved tags',()=>{
 const v={stamp:new Timestamp(1798358400,123456789),nested:[null,new Timestamp(-1,1)]};
 assert.deepEqual(decodeValue(encodeValue(v,Timestamp),Timestamp),v);
 for(const tag of [{$sseTimestamp:[0,1e9]},{$sseTimestamp:[0,-1]},{$sseTimestamp:[0,1.1]},{$sseTimestamp:[0]},{$sseTimestamp:[253402300800,0]},{$sseTimestamp:[0,1],extra:true}])assert.throws(()=>decodeValue(tag,Timestamp),/Invalid restore timestamp/);
});
test('restore plan verifies checksum and emits only exact allowlisted records with decoded timestamps',()=>{
 const text=createRecoveryBackup(fixture()),{checksum}=verifyRecoveryBackup(text),opts={confirmed:true,expectedChecksum:checksum,Timestamp};
 const p=planEmulatorRestore(text,opts);assert.equal(p.docs.length,1);assert.equal(p.docs[0].path,ROOT+'/masters/P_X0');assert.deepEqual(p.docs[0].data.createdAt,new Timestamp(1798358400,123456789));
 assert.throws(()=>planEmulatorRestore(text,{...opts,confirmed:false}),/approval/);
 assert.throws(()=>planEmulatorRestore(text,{...opts,expectedChecksum:'bad'}),/approval/);
 assert.throws(()=>planEmulatorRestore(text.replace('Part','Altered'),opts),/Checksum/);
});
test('restore refuses live-development source, over-400 writes and malformed timestamps before SDK initialization',()=>{
 const plan=s=>{const text=createRecoveryBackup(s);return planEmulatorRestore(text,{confirmed:true,expectedChecksum:verifyRecoveryBackup(text).checksum,Timestamp});};
 assert.throws(()=>plan(fixture('srisakthi-stores-dev')),/Synthetic emulator/);
 assert.throws(()=>plan(fixture('demo-stores-v3',401)),/atomic safety limit/);
 const bad=fixture();bad.records.masters[0].data.createdAt={$sseTimestamp:[0,1e9]};assert.throws(()=>plan(bad),/Invalid restore timestamp/);
});
