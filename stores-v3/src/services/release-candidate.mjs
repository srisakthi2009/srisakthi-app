// Offline, explicitly configured candidate preparation. No deploy/sign/network.
import {createHash} from 'node:crypto';
export const PRODUCTION_PACKAGE='com.srisakthi.storesv3';
export const SOURCE_SHA='1471d600653b0f0802ff7eae023c92d61f8d37d4d68cfefefa2f68e5662d15b2';
export const RULES_SHA='4c59071ecba40de067d0f20ebc977f4031dc6235402be37747ff925655857d65';
export const sha256=s=>createHash('sha256').update(s).digest('hex');
const requireThat=(ok,msg)=>{if(!ok)throw Error(msg)};
const exactKeys=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===keys.slice().sort().join('|');
function replaceExact(s,from,to,count=1){
 requireThat(s.split(from).length-1===count,'Pinned source adapter mismatch');
 return s.replaceAll(from,()=>to);
}
export function validateReleaseConfig(plan){
 requireThat(exactKeys(plan,['projectId','firebaseWebConfig']),'Supply only project ID and public Firebase web config');
 const {projectId:p,firebaseWebConfig:c}=plan;
 requireThat(typeof p==='string'&&/^srisakthi-stores-prod(?:-[a-z0-9]+)?$/.test(p)&&p.length<=30,'Separate Stores production ID required; DEV/CRM/demo denied');
 requireThat(exactKeys(c,['apiKey','authDomain','projectId','storageBucket','messagingSenderId','appId']),'Invalid public web configuration fields (no credentials or secrets)');
 requireThat(c.projectId===p&&c.authDomain===p+'.firebaseapp.com'&&[p+'.firebasestorage.app',p+'.appspot.com'].includes(c.storageBucket),'Firebase project or domain mismatch');
 requireThat(typeof c.apiKey==='string'&&/^AIza[A-Za-z0-9_-]{35}$/.test(c.apiKey)&&typeof c.messagingSenderId==='string'&&/^\d{6,20}$/.test(c.messagingSenderId)&&typeof c.appId==='string'&&new RegExp('^1:'+c.messagingSenderId+':web:[0-9a-f]{10,64}$').test(c.appId),'Invalid web app identity');
 // These checks validate shape, not ownership or a live project's existence.
 return Object.freeze({...c});
}
export function makeWebCandidate(source,plan){
 const c=validateReleaseConfig(plan),p=c.projectId;
 requireThat(sha256(source)===SOURCE_SHA,'Unreviewed source; stop and review changes');
 const old=source.match(/^const cfg=Object\.freeze\(.*\);$/gm);
 requireThat(old?.length===1,'Missing pinned Firebase config');
 requireThat(!['apiKey','appId','messagingSenderId'].some(k=>old[0].includes(JSON.stringify(c[k]))),'DEV web app credentials cannot be reused');
 let s=replaceExact(source,old[0],`const cfg=Object.freeze(${JSON.stringify(c)});`);
 s=replaceExact(s,"['srisakthi-stores-dev','demo-stores-v3']",JSON.stringify([p]),6);
 s=replaceExact(s,"if(app.options.projectId!=='srisakthi-stores-dev'||app.options.authDomain!=='srisakthi-stores-dev.firebaseapp.com')throw Error('Wrong development project');",`if(Object.keys(cfg).some(k=>app.options[k]!==cfg[k])||cfg.projectId!==${JSON.stringify(p)})throw Error('Wrong production candidate configuration');`);
 s=s.replaceAll('srisakthi-stores-dev',p).replaceAll('stores-v3-integrated-dev','stores-v3-integrated-production')
 .replaceAll('stores-v3-dev-stock.csv','stores-v3-production-stock.csv').replaceAll('stores-v3-dev-backup-','stores-v3-production-backup-')
 .replaceAll('DEVELOPMENT ONLY','PRODUCTION CANDIDATE — NOT APPROVED')
 .replaceAll('Test data only','Owner-approved data only').replaceAll('சோதனைப் பதிவுகள் மட்டும்','அங்கீகரிக்கப்பட்ட பதிவுகள் மட்டும்')
 .replaceAll('Production, Invoice, CRM மாற்றப்படவில்லை.','Invoice / CRM இணைக்கப்படவில்லை.')
 .replaceAll('Production, Invoice, CRM இணைக்கப்படவில்லை.','Invoice / CRM இணைக்கப்படவில்லை.')
 .replaceAll('Invoice / CRM / Production இணைக்கப்படவில்லை.','Invoice / CRM இணைக்கப்படவில்லை.')
 .replaceAll('One browser tab for testing.','One browser tab for stock entry.')
 .replaceAll('Stage 4.9 candidate rules only.','Release rules must be independently approved.')
 .replaceAll('no production access','no cross-project access')
 .replaceAll('DEVELOPMENT','PRODUCTION').replaceAll('Development','Production').replaceAll('development','production');
 requireThat(!/srisakthi-stores-dev|demo-stores-v3|stores-v3-integrated-dev|stores-v3-dev-(stock|backup)|\bdevelopment\b/i.test(s),'Stale DEV references');
 return s;
}
export const NATIVE_PINS=Object.freeze({
 'build-mobile.mjs':'6ea7844bdacbfefad4e073411924fdd204305dc8232c46f96da118a8ff9b5bd6',
 'apply-native.mjs':'2ffb2476955f0a0986091bcacad6cf9ba161a91806b3bd974cdc35687edba82f',
 'capacitor.config.json':'a3a19df4840f68d411f35d00f777a28000595a6efc9fd9f60f16e2de39299e50',
 'package.json':'d55beacf1a551d1b1c837bef251574e4cbe631d0e9a7da3d2610cba239ee8ab0',
 'native/MainActivity.java':'3f548c92bca58c6d0652c8fcb7d65295d2ca5da0de9d8b027ecfc572adf9af3a',
 'native/StoresFilePlugin.java':'999620d24b7809db1ae24a566257e6b408409e5e99c5d1c42aa041e06d5fd814'
});
export function makeNativeCandidate(files,plan){
 const c=validateReleaseConfig(plan);
 requireThat(exactKeys(files,Object.keys(NATIVE_PINS)),'Native source set mismatch');
 for(const [p,h] of Object.entries(NATIVE_PINS))requireThat(sha256(files[p])===h,'Unreviewed native source');
 const out={...files},config=JSON.parse(out['capacitor.config.json']);
 config.appId=PRODUCTION_PACKAGE;config.appName='Sri Sakthi Stores';out['capacitor.config.json']=JSON.stringify(config,null,2)+'\n';
 out['build-mobile.mjs']=out['build-mobile.mjs'].replaceAll('stores-v3-dev.html','stores-v3-production-candidate.html').replaceAll('stores-v3-dev-stock.csv','stores-v3-production-stock.csv').replaceAll('stores-v3-dev-backup-','stores-v3-production-backup-').replaceAll('srisakthi-stores-dev',c.projectId).replaceAll('Development','Production');
 out['apply-native.mjs']=replaceExact(out['apply-native.mjs'],'com/srisakthi/storesv3/dev','com/srisakthi/storesv3');
 for(const p of ['native/MainActivity.java','native/StoresFilePlugin.java'])out[p]=replaceExact(out[p],'package com.srisakthi.storesv3.dev;','package com.srisakthi.storesv3;');
 const pkg=JSON.parse(out['package.json']);pkg.name='sri-sakthi-stores-android-production';out['package.json']=JSON.stringify(pkg,null,2)+'\n';
 return out;
}
// Evidence parser for a *locally* executed successful apksigner verify and aapt
// dump badging. Not a signer; the caller must execute both tools on same APK.
export function verifySigningEvidence({badging,verifyOutput,verifyExitCode,expectedFingerprint,expectedVersionCode}){
 requireThat(verifyExitCode===0&&typeof verifyOutput==='string','APK signature verification failed');
 requireThat(typeof expectedFingerprint==='string'&&/^[0-9a-f]{64}$/.test(expectedFingerprint)&&Number.isSafeInteger(expectedVersionCode)&&expectedVersionCode>0,'Owner certificate SHA-256 and version required');
 const fingerprints=[...verifyOutput.matchAll(/^Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]{64})\s*$/gm)].map(m=>m[1].toLowerCase());
 requireThat(fingerprints.length===1&&fingerprints[0]===expectedFingerprint,'Unexpected signing certificate');
 requireThat(!/^Signer #\d+ certificate DN:.*Android Debug/im.test(verifyOutput),'Debug certificate refused');
 const pkg=typeof badging==='string'&&badging.match(/^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m);
 requireThat(pkg&&pkg[1]===PRODUCTION_PACKAGE&&Number(pkg[2])===expectedVersionCode&&!/^application-debuggable\s*$/m.test(badging),'Wrong package, version or debuggable APK');
 return {packageId:pkg[1],versionCode:expectedVersionCode,versionName:pkg[3],certificateSha256:fingerprints[0]};
}
