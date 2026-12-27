import {recoveryHostConfig} from './recovery-host-config.mjs';
import {createRecoveryLocalHttp} from './recovery-local-http.mjs';
import {createRecoveryServer} from '../services/recovery-server.mjs';
// No SDK initialization until the explicit environment boundary passes.
try{
 const mode=process.argv[2]?.replace(/^--/,'');
 if(process.argv.length!==3)throw Error('Use --emulator, --live-dev or --cloud-dev only');
 const config=recoveryHostConfig(process.env,mode);
 if(config.emulator)delete process.env.FIREBASE_CONFIG;
 const {initializeApp,applicationDefault}=await import('firebase-admin/app');
 const {getAuth}=await import('firebase-admin/auth');
 const {getFirestore,FieldValue,Timestamp}=await import('firebase-admin/firestore');
 const app=initializeApp({projectId:config.projectId,...(config.emulator?{}:{credential:applicationDefault()})},'stores-recovery-local');
 const db=getFirestore(app),auth=getAuth(app);
 const server=createRecoveryServer({db,auth,serverTimestamp:()=>FieldValue.serverTimestamp(),Timestamp,emulatorOnly:config.emulator});
 const listener=createRecoveryLocalHttp({config,server,port:config.port??8787});
 listener.on('error',()=>{console.error('Stores localhost could not start. Check port 8787.');process.exitCode=1;});
 listener.listen(config.port??8787,config.cloud?'0.0.0.0':'127.0.0.1',()=>console.log('Stores V3 '+(config.emulator?'ISOLATED EMULATOR':'LIVE DEVELOPMENT ONLY')+' — '+(config.origin??'http://127.0.0.1:8787')));
}catch(e){console.error('Stores local server refused startup: '+(e?.message?.startsWith('Cannot find package')?'Install pinned dependencies first':e.message));process.exitCode=1;}
