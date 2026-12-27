// Boundary for the local operator-run Stores V3 server. Never accepts runtime
// project IDs from browser traffic, never loads service-account JSON from HTTP.
export const DEV_PROJECT='srisakthi-stores-dev',EMULATOR_PROJECT='demo-stores-v3';
export const CLOUD_SERVICE='sse-stores-recovery-dev',DEV_PROJECT_NUMBER='972537613112';
export function recoveryCloudOrigin(region){
 if(typeof region!=='string'||!(/^[a-z]+-[a-z0-9]+[0-9]$/).test(region))throw Error('Explicit Cloud Run region required');
 return `https://${CLOUD_SERVICE}-${DEV_PROJECT_NUMBER}.${region}.run.app`;
}
const fail=m=>{throw Error(m)};
const loopbackService=(value,port)=>value==='127.0.0.1:'+port;
export function recoveryHostConfig(env,mode){
 if(!['emulator','live-dev','cloud-dev'].includes(mode))fail('Choose explicit --emulator, --live-dev or --cloud-dev');
 const emulator=mode==='emulator',projectId=emulator?EMULATOR_PROJECT:DEV_PROJECT;
 for(const k of ['GCLOUD_PROJECT','GOOGLE_CLOUD_PROJECT','GCP_PROJECT'])if(env[k]&&env[k]!==projectId)fail('Conflicting environment project');
 // Firebase CLI supplies FIREBASE_CONFIG during emulators:exec. Accept only
 // a JSON config claiming the exact isolated demo project; never use its fields.
 if(env.FIREBASE_CONFIG){
  if(!emulator)fail('Remove FIREBASE_CONFIG for live development');
  let cli;try{cli=JSON.parse(env.FIREBASE_CONFIG);}catch{fail('Invalid emulator FIREBASE_CONFIG');}
  if(!cli||typeof cli!=='object'||Array.isArray(cli)||cli.projectId!==EMULATOR_PROJECT)fail('Non-demo FIREBASE_CONFIG refused');
 }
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
 const web={apiKey:config.apiKey,authDomain:config.authDomain,projectId,appId:config.appId};
 if(mode==='cloud-dev'){
  if(env.STORES_CLOUD_DEV_ENABLED!=='YES'||env.K_SERVICE!==CLOUD_SERVICE||!env.K_REVISION?.startsWith(CLOUD_SERVICE+'-')||env.GOOGLE_APPLICATION_CREDENTIALS)fail('Explicit Cloud Run DEV service with keyless identity required');
  const origin=recoveryCloudOrigin(env.STORES_CLOUD_REGION);
  const port=Number(env.PORT);
  if(!Number.isInteger(port)||port<1024||port>65535||env.STORES_CLOUD_ORIGIN!==origin)fail('Matching Cloud Run DEV origin and port required');
  return Object.freeze({projectId,emulator,cloud:true,origin,port,web:{...web,hostedOrigin:origin}});
 }
 return Object.freeze({projectId,emulator,web});
}
