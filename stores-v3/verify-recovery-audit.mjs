// Run from a private local computer. No network, credentials or database writes.
import {open} from 'node:fs/promises';
import {verifyRecoveryAudit} from './src/services/recovery-check.mjs';
let f;
try{
 if(process.argv.length!==3)throw Error('Usage: node verify-recovery-audit.mjs <private-backup.json>');
 f=await open(process.argv[2],'r');
 const st=await f.stat();
 if(!st.isFile()||st.size>20_000_000)throw Error('Backup file must be a regular file up to 20 MB');
 const bytes=Buffer.alloc(st.size+1);let offset=0;
 while(offset<bytes.length){const {bytesRead}=await f.read(bytes,offset,bytes.length-offset,null);if(!bytesRead)break;offset+=bytesRead}
 if(offset!==st.size)throw Error('Backup file changed during read');
 const result=await verifyRecoveryAudit(JSON.parse(bytes.subarray(0,offset).toString('utf8')));
 console.log(JSON.stringify(result,null,2));
 console.log('PASS: offline reconciliation only; not a restore test or production recovery guarantee.');
}catch(e){console.error('FAIL: '+e.message);process.exitCode=1}finally{await f?.close()}
