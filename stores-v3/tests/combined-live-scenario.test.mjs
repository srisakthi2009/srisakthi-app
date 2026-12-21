import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc} from 'firebase/firestore';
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
