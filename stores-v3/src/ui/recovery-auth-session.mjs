import {mountRecoveryApp} from './recovery-app.mjs';
import {createRecoveryClient} from './recovery-client.mjs';
// Injectable adapter for synthetic browser tests. Production credentials,
// localStorage, Firestore client writes and cookie sessions are never used.
export function mountRecoverySession(root,{auth,signIn,signOut,projectId,emulatorOnly=false,hosted=false,fetchImpl=globalThis.fetch,mountApp=mountRecoveryApp}){
 if(projectId!==(emulatorOnly?'demo-stores-v3':'srisakthi-stores-dev')||typeof signIn!=='function'||typeof signOut!=='function')throw Error('Development session required');
 let generation=0,active=null,ending=false;
 const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e};
 function render(message=''){
  root.className='login-shell';root.replaceChildren();
  const panel=el('section',undefined,'login-card panel'),h=el('h1','Sri Sakthi Electronics'),sub=el('p','Stores V3 · '+(emulatorOnly?'ISOLATED EMULATOR':'DEVELOPMENT ONLY'),'notice');
  const form=el('form'),email=el('input'),password=el('input'),emailLabel=el('label','Admin email','field'),pwLabel=el('label','Password','field'),button=el('button','Admin sign in','primary'),status=el('p',message,'feedback');
  email.type='email';email.name='email';email.autocomplete='username';email.required=true;password.type='password';password.name='password';password.autocomplete='current-password';password.required=true;button.type='submit';status.setAttribute('role','status');emailLabel.append(email);pwLabel.append(password);form.append(emailLabel,pwLabel,button,status);panel.append(h,sub,form);root.append(panel);
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(button.disabled)return;button.disabled=true;status.textContent='Verifying admin…';const n=++generation;
   try{
    const result=await signIn(auth,email.value.trim(),password.value);password.value='';
    if(n!==generation)return;
    const user=result?.user;if(!user||typeof user.getIdToken!=='function'||!user.uid)throw Error('Invalid login');
    active=user;
    const client=createRecoveryClient({projectId,emulatorOnly,hosted,fetchImpl,tokenProvider:()=>{if(active!==user||n!==generation)throw Error('Session ended');return user.getIdToken();},onUnauthorized:()=>end('Access denied or session ended. Sign in again.')});
    const session=await client.call('sessionStart');if(n!==generation)return;
    if(session.uid!==user.uid||session.projectId!==projectId||session.role!=='admin')throw Error('Admin authorization required');
    root.className='';root.replaceChildren();
    const bar=el('div',undefined,'session-bar'),label=el('strong',emulatorOnly?'EMULATOR · ADMIN':'DEVELOPMENT · ADMIN'),logout=el('button','Sign out','secondary'),appRoot=el('div');
    logout.type='button';logout.addEventListener('click',async()=>{if(logout.disabled||!confirm('Sign out? If a save was attempted, verify its operation ID before retrying.'))return;logout.disabled=true;let timer;let message='Signed out.';try{await Promise.race([client.call('sessionEnd'),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Audit timeout')),3000);})]);}catch{message='Signed out locally. Sign-out audit receipt not confirmed.';}finally{clearTimeout(timer);if(n===generation)await end(message);}});bar.append(label,logout);root.append(bar,appRoot);mountApp(appRoot,client);
   }catch{if(n===generation)await end('Sign-in failed or active admin access denied. Check Development credentials.');}
   finally{password.value='';button.disabled=false;}
  });
 }
 async function end(message){if(ending)return;ending=true;generation++;active=null;root.replaceChildren(el('p','Ending session…','notice'));try{await signOut(auth);}catch{/* local token provider and view already cleared */}finally{ending=false;render(message);}}
 render();return Object.freeze({end});
}
