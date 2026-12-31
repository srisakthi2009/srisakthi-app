// Firebase SDK pinned to the same version as the existing Stores development app.
import {mountRecoverySession} from './recovery-auth-session.mjs';
const root=document.querySelector('#session');
try{
 const local=location.origin==='http://127.0.0.1:8787';
 const hosted=/^https:\/\/sse-stores-recovery-dev-972537613112\.[a-z]+-[a-z0-9]+[0-9]\.run\.app$/.test(location.origin);
 if(!local&&!hosted)throw Error('Approved Development host required');
 const res=await fetch('/api/stores-recovery/config',{cache:'no-store',credentials:hosted?'same-origin':'omit',redirect:'error'});if(!res.ok)throw Error('Config unavailable');
 const {authEmulator,hostedOrigin,...config}=await res.json(),emulatorOnly=config.projectId==='demo-stores-v3';
 if((hosted?(hostedOrigin!==location.origin||emulatorOnly):hostedOrigin!==undefined)||config.projectId!==(emulatorOnly?'demo-stores-v3':'srisakthi-stores-dev')||config.authDomain!==config.projectId+'.firebaseapp.com'||(emulatorOnly?authEmulator!=='http://127.0.0.1:9099':authEmulator!==undefined))throw Error('Development configuration required');
 const {initializeApp}=await import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js');
 const {initializeAuth,inMemoryPersistence,connectAuthEmulator,signInWithEmailAndPassword,signOut}=await import('https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js');
 const app=initializeApp(config,'stores-recovery-local-browser'),auth=initializeAuth(app,{persistence:inMemoryPersistence});
 if(emulatorOnly)connectAuthEmulator(auth,authEmulator,{disableWarnings:true});
 mountRecoverySession(root,{auth,signIn:signInWithEmailAndPassword,signOut,projectId:config.projectId,emulatorOnly,hosted});
}catch{root.textContent='Development login unavailable. Open the approved Development host; no production fallback.';}
