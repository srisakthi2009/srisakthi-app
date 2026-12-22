// Offline owner-operated tool. Never deploys, signs or uploads anything.
import {readFile,mkdir,writeFile,realpath} from 'node:fs/promises';
import {resolve,dirname,join,relative,isAbsolute,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {makeWebCandidate,makeNativeCandidate,NATIVE_PINS,RULES_SHA,sha256} from './src/services/release-candidate.mjs';
const root=dirname(fileURLToPath(import.meta.url));
try{
 if(process.argv.length!==5||process.argv[2]!=='--prepare-private-candidate')throw Error('Usage: node prepare-release-candidate.mjs --prepare-private-candidate <private-config.json> <new-private-output-directory>');
 const plan=JSON.parse(await readFile(process.argv[3],'utf8')),out=resolve(process.argv[4]);
 const parent=await realpath(dirname(out)),realOut=join(parent,out.split(sep).at(-1)),repo=await realpath(join(root,'..')),rel=relative(repo,realOut);
 if(rel===''||(!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel)))throw Error('Output must be outside repository');
 const html=makeWebCandidate(await readFile(join(root,'stores-v3-dev.html'),'utf8'),plan);
 const files=Object.fromEntries(await Promise.all(Object.keys(NATIVE_PINS).map(async p=>[p,await readFile(join(root,'android-dev',p),'utf8')])));
 const native=makeNativeCandidate(files,plan),rules=await readFile(join(root,'firebase/firestore.stage4.9.draft.rules'),'utf8');
 if(sha256(rules)!==RULES_SHA)throw Error('Rules source changed; review required');
 await mkdir(realOut,{mode:0o700}); // fails if already exists, never overwrites
 await writeFile(join(realOut,'stores-v3-production-candidate.html'),html,{mode:0o600,flag:'wx'});
 for(const [p,s] of Object.entries(native)){const dest=join(realOut,'android-production',p);await mkdir(dirname(dest),{recursive:true,mode:0o700});await writeFile(dest,s,{mode:0o600,flag:'wx'})}
 await writeFile(join(realOut,'rules-REFERENCE-DO-NOT-DEPLOY.txt'),rules,{mode:0o600,flag:'wx'});
 await writeFile(join(realOut,'NOT-RELEASED.txt'),'Private production candidate only. No deployment, live rules review, release signing or owner acceptance performed. Do not connect to production until approved.\n',{flag:'wx'});
 console.log('Private candidate files prepared. No deployment or signing performed.');
}catch(e){console.error('FAIL: '+e.message);process.exitCode=1}
