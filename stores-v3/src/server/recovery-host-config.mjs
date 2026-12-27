// Boundary for the local operator-run Stores V3 server. Never accepts runtime
// project IDs from browser traffic, never loads service-account JSON from HTTP.
export const DEV_PROJECT='srisakthi-stores-dev',EMULATOR_PROJECT='demo-stores-v3';
const fail=m=>{throw Error(m)};
const loopbackService=(value,port)=>value==='127.0.0.1:'+port;
export function recoveryHostConfig(env,mode){
 if(!['emulator','live-dev'].includes(mode))fail('Choose explicit --emulator or --live-dev');
 const emulator=mode==='emulator',projectId=emulator?EMULATOR_PROJECT:DEV_PROJECT;
 for(const k of ['GCLOUD_PROJECT','GOOGLE_CLOUD_PROJECT','GCP_PROJECT'])if(env[k]&&env[k]!==projectId)fail('Conflicting environment project');
 // FIREBASE_CONFIG can override app options; require explicit config only.
 if(env.FIREBASE_CONFIG)fail('Remove FIREBASE_CONFIG for this local host');
 if(emulator){
  if(!loopbackService(env.FIREBASE_AUTH_EMULATOR_HOST,9099)||!loopbackService(env.FIRESTORE_EMULATOR_HOST,8080))fail('Both loopback Auth and Firestore emulators required');
  if(env.GOOGLE_APPLICATION_CREDENTIALS)fail('Remove live credentials before emulator use');
  return Object.freeze({projectId,emulator,web:{apiKey:'demo-stores-emulator-key',authDomain:'demo-stores-v3.firebaseapp.com',projectId,authEmulator:'http://127.0.0.1:9099'}});
 }
 if(env.FIREBASE_AUTH_EMULATOR_HOST||env.FIRESTORE_EMULATOR_HOST)fail('Emulator variables must be absent in live development mode');
 // Explicitly supplied DEV Web config is public Firebase client configuration,
 // not a private service key. ADC is loaded separately by the Admin SDK.
 let config;try{config=JSON.parse(env.STORES_DEV_WEB_CONFIG_JSON??'');}catch{fail('Set STORES_DEV_WEB_CONFIG_JSON to the Development web config');}
 if(!config||Object.keys(config).some(k=>!['apiKey','authDomain','projectId','appId','messagingSenderId','storageBucket','measurementId'].includes(k))||config.projectId!==DEV_PROJECT||config.authDomain!==DEV_PROJECT+'.firebaseapp.com'||config.appId!=='1:972537613112:web:0af19630ff5fbd12d2cfcd'||typeof config.apiKey!=='string'||!/^AIza[A-Za-z0-9_-]{35}$/.test(config.apiKey))fail('Refusing non-matching Development web config');
 return Object.freeze({projectId,emulator,web:{apiKey:config.apiKey,authDomain:config.authDomain,projectId,appId:config.appId}});
}
