import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const dir=path.dirname(fileURLToPath(import.meta.url));
const entries=[['reports','Dashboard / Reports'],['part-master','Part Master'],['stock','Stock IN / OUT'],['purchase-reversal','Supplier & Purchase'],['technician','Technician Issue / Return'],['part-import','CSV Import'],['backup','Backup & Verification']];
const project='srisakthi-stores-dev';
function one(s,re,label){const m=[...s.matchAll(new RegExp(re.source,re.flags.includes('g')?re.flags:re.flags+'g'))];if(m.length!==1)throw Error(label+' expected one match, got '+m.length);return m[0]}
let cfg,modules=[];
for(const [id,title] of entries){
 const html=fs.readFileSync(path.join(dir,'stage4-'+id+'-dev.html'),'utf8');
 const code=one(html,/<script type="module">([\s\S]*?)<\/script>/,'module '+id)[1];
 const config=one(code,/^const cfg=Object\.freeze\(.*\);$/m,'config '+id)[0];
 if(cfg&&cfg!==config)throw Error('Config mismatch');cfg=config;
 const style=one(html,/<style>([\s\S]*?)<\/style>/,'style '+id)[1];
 const markup=one(html,/<main>([\s\S]*?)<\/main>/,'main '+id)[1];
 let lines=code.split('\n'),result=[],loginCount=0,logoutCount=0,busyCount=0,appCount=0,authCount=0;
 for(let line of lines){
  if(line.startsWith('import ')||line.startsWith('const cfg=')||line.startsWith('if(app.options.'))continue;
  if(line.startsWith('const $=')){result.push('const $=id=>root.getElementById(id);');if(line.includes('initializeApp('))appCount++;continue}
  if(line.startsWith('const app=initializeApp(')){appCount++;continue}
  if(line.startsWith('const auth=initializeAuth(')){authCount++;line=line.replace(/^const auth=initializeAuth\(app,\{persistence:inMemoryPersistence\}\)(?:,\s*db=getFirestore\(app\),\s*|;)/,m=>m.endsWith(';')?'':'const ');if(!line)continue;}
  if(line.startsWith('const db=getFirestore(app),'))line=line.replace(/^const db=getFirestore\(app\),\s*/,'const ');
  if(line.startsWith("$('login').addEventListener")){
    loginCount++;
    const start=one(line,/try\{const \{user\}=await signInWithEmailAndPassword\(auth,\$\('email'\)\.value,(?:password|pw)\);(?:password|pw)='';/,'login '+id);
    const marker=one(line,/\}catch\((err|e)\)\{try\{await signOut\(auth\)\}catch\{\}/,'login catch '+id);
    const body=line.slice(start.index+start[0].length,marker.index);
    line='async function activate(user){setBusy(true);try{'+body+";return true;}catch(error){ready=false;$('workspace').hidden=true;status('auth-status',error.code||error.message,false);throw error;}finally{setBusy(false)}}";
  }
  if(line.startsWith("$('logout').addEventListener")){logoutCount++;continue}
  if(line.startsWith('function setBusy(')){busyCount++;line=line.replace(/busy=(\w+);/, 'busy=$1;onBusy($1);');}
  line=line.replaceAll('document.querySelectorAll(', 'root.querySelectorAll(');
  if(id==='backup'&&line.includes('globalThis.storesBackupModel')){line='const {BACKUP_ORG,BACKUP_LIMIT,TOP,encodeBackupDocument,recordsDigest,createBackupEnvelope,verifyBackupEnvelope}=localBackupModel;'}
  result.push(line);
 }
 if([loginCount,logoutCount,busyCount,appCount,authCount].some(n=>n!==1))throw Error('Adapter shape changed '+id+' '+[loginCount,logoutCount,busyCount,appCount,authCount]);
 let pre='';
 if(id==='backup'){
  pre=one(html,/<script>([\s\S]*?)<\/script>/,'offline backup module')[1].replace('(()=>{','const localBackupModel=(()=>{').replace('document.getElementById(id)','root.getElementById(id)').replace('globalThis.storesBackupModel=Object.freeze','return Object.freeze');
 }
 const moduleSource=pre+'\n'+result.join('\n')+'\nreturn {activate};';
 if(/initializeApp\(|initializeAuth\(|signInWithEmailAndPassword\(|await signOut\(/.test(moduleSource))throw Error('Unexpected independent auth '+id);
 modules.push({id,title,style,markup,source:moduleSource});
}
const quote=s=>JSON.stringify(s).replaceAll('<','\\u003c');
const templates=modules.map(m=>quote(m.id)+':{style:'+quote(m.style)+',markup:'+quote(m.markup)+'}').join(',\n');
const factories=modules.map(m=>quote(m.id)+':function(root,onBusy){\n'+m.source+'\n}').join(',\n');
const shell=`<!doctype html><html lang="ta"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://www.gstatic.com; style-src 'unsafe-inline'; connect-src https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com; form-action 'none'; base-uri 'none'; object-src 'none'"><title>Sri Sakthi Electronics | Stores V3 Development</title>
<style>
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,Segoe UI,sans-serif;color:#18324a;background:#f2f5f9}button,input{font:inherit}button{cursor:pointer}button:disabled{cursor:not-allowed;opacity:.55}[hidden]{display:none!important}
header{background:#132f49;color:#fff;display:flex;align-items:center;justify-content:space-between;padding:16px 26px;gap:15px}header h1{font-size:19px;margin:0}header small{color:#bccee0;display:block}header .tag{background:#ffe0a1;color:#543500;font-weight:700;font-size:12px;padding:6px 10px;border-radius:4px}.shell{display:grid;grid-template-columns:235px minmax(0,1fr);min-height:calc(100vh - 78px)}aside{background:#fff;border-right:1px solid #dce4ed;padding:22px 14px;display:flex;flex-direction:column;gap:6px}aside h2{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#64748b;margin:5px 12px 10px}aside button{border:0;text-align:left;background:transparent;color:#29465f;padding:11px 12px;border-radius:6px;font-weight:600}aside button[aria-current="page"]{background:#e7f0fa;color:#154f8a}aside button:hover:not(:disabled){background:#edf3f8}aside hr{border:0;border-top:1px solid #dce4ed;width:100%;margin:16px 0}.content{min-width:0;padding:20px 25px}.notice{background:#fff5db;border:1px solid #ebd5a0;border-radius:8px;padding:12px 15px;color:#70501e;margin-bottom:16px}.login{max-width:460px;margin:45px auto;background:#fff;border:1px solid #dce4ed;border-radius:12px;padding:28px}.login h2{margin-top:0}.login label{display:block;font-weight:650;margin:14px 0 5px}.login input{width:100%;padding:11px;border:1px solid #b4c0cf;border-radius:7px}.primary{border:0;background:#195b99;color:white;padding:11px 18px;border-radius:7px;font-weight:700;margin-top:18px}.status{min-height:24px;color:#126645}.error{color:#b22222}.toolbar{display:flex;justify-content:space-between;gap:12px;align-items:center;color:#475e73;font-size:13px}.toolbar button{border:1px solid #c9d5e0;border-radius:6px;background:white;padding:8px 11px}.panel-host{display:block}.module-error{background:#fff;border:1px solid #e4b9b9;border-radius:8px;padding:15px;color:#a51e1e} @media(max-width:760px){header{padding:13px}header h1{font-size:16px}.shell{grid-template-columns:1fr}aside{flex-direction:row;overflow-x:auto;padding:8px;white-space:nowrap;border-bottom:1px solid #dce4ed}aside h2,aside hr{display:none}.content{padding:12px}.login{margin:20px auto}}
</style></head><body><header><div><h1>Sri Sakthi Electronics · Stores V3</h1><small>Inventory Management</small></div><span class="tag">DEVELOPMENT ONLY</span></header>
<div class="shell"><aside id="nav" hidden aria-label="Stores modules"><h2>Stores</h2>${entries.map(([id,title])=>'<button type="button" data-module="'+id+'">'+title+'</button>').join('')}<hr><button id="logout" type="button">Logout</button></aside>
<div class="content"><div class="notice">Development Firebase: <strong>${project}</strong>. Test data only. Production, Invoice, CRM மாற்றப்படவில்லை.</div>
<section id="login-panel" class="login"><h2>Admin Login</h2><p>Development account மட்டும் பயன்படுத்தவும்.</p><form id="login"><label for="email">Email</label><input id="email" type="email" autocomplete="username" required><label for="password">Password</label><input id="password" type="password" autocomplete="current-password" required><button class="primary" id="login-btn" disabled>Login</button></form><p id="login-status" class="status" role="status">Loading Firebase SDK…</p></section>
<section id="workspace" hidden><div class="toolbar"><span id="session" role="status"></span><button id="reload" type="button">Reload module</button></div><p id="module-error" class="module-error" role="alert" hidden></p><div id="mounts"></div></section></div></div>
<script type="module">
import {initializeApp} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-app.js';
import {initializeAuth,inMemoryPersistence,signInWithEmailAndPassword,signOut} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';
import {getFirestore,collection,doc,getDoc,getDocs,query,orderBy,limit,startAfter,runTransaction,serverTimestamp,documentId} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-firestore-lite.js';
${cfg}
const app=initializeApp(cfg,'stores-v3-integrated-dev');
if(app.options.projectId!=='srisakthi-stores-dev'||app.options.authDomain!=='srisakthi-stores-dev.firebaseapp.com')throw Error('Wrong development project');
const auth=initializeAuth(app,{persistence:inMemoryPersistence}),db=getFirestore(app);
const org=doc(db,'organizations','sri-sakthi-electronics');
const templates={${templates}},factories={${factories}};
const $=id=>document.getElementById(id),mounted=new Map();let active=null,transition=false,operation=false;
function sync(){const disabled=transition||operation;for(const b of $('nav').querySelectorAll('button')){b.disabled=disabled;if(b.dataset.module)b.setAttribute('aria-current',b.dataset.module===active?'page':'false')}$('reload').disabled=disabled;$('login-btn').disabled=transition}
function lock(x){operation=x;sync()}
function moduleError(message){$('module-error').textContent=message;$('module-error').hidden=!message}
async function admin(user){if(!user||auth.currentUser?.uid!==user.uid)throw Error('Session ended');const [o,m]=await Promise.all([getDoc(org),getDoc(doc(org,'members',user.uid))]);if(!o.exists()||!m.exists()||m.data().active!==true||m.data().role!=='admin')throw Error('Active development administrator required');return o.data().name}
async function show(id,force=false){
 if(transition||operation||!auth.currentUser||!Object.hasOwn(templates,id))return;
 transition=true;sync();moduleError('');try{
  await admin(auth.currentUser);
  if(force&&mounted.has(id)){mounted.get(id).host.remove();mounted.delete(id)}
  for(const x of mounted.values())x.host.hidden=true;
  active=id;
  if(!mounted.has(id)){
   const host=document.createElement('section');host.className='panel-host';host.hidden=true;const root=host.attachShadow({mode:'open'});
   const style=document.createElement('style');style.textContent=templates[id].style+'\\n:host{display:block;color:#18324a;font:15px/1.5 system-ui,Segoe UI,sans-serif}main{max-width:none;padding:0}main>h2{font-size:24px}[hidden]{display:none!important}';
   const main=document.createElement('main');main.innerHTML=templates[id].markup;root.append(style,main);$('mounts').append(host);
   try{const controls=factories[id](root,lock);await controls.activate(auth.currentUser);const section=root.getElementById('login').closest('section');section.hidden=true;mounted.set(id,{host,controls})}catch(error){host.remove();throw error}
  }
  mounted.get(id).host.hidden=false;
 }catch(error){for(const x of mounted.values())x.host.hidden=true;moduleError((error.code||error.message)+' — Check the Development rules or Reload module.');}finally{transition=false;operation=false;sync()}
}
$('login').addEventListener('submit',async e=>{e.preventDefault();if(transition||operation)return;transition=true;sync();let pw=$('password').value;$('password').value='';try{const {user}=await signInWithEmailAndPassword(auth,$('email').value,pw);pw='';const name=await admin(user);$('session').textContent='Connected: '+name+' · Development';$('login-panel').hidden=true;$('workspace').hidden=false;$('nav').hidden=false;transition=false;sync();await show('reports')}catch(error){try{await signOut(auth)}catch{}$('login-status').textContent=error.code||error.message;$('login-status').className='status error'}finally{pw='';transition=false;sync()}});
$('nav').addEventListener('click',e=>{const b=e.target.closest('button[data-module]');if(b)show(b.dataset.module)});
$('reload').addEventListener('click',()=>{if(active&&!transition&&!operation&&confirm('Reload this module? Unsaved form values will be cleared.'))show(active,true)});
$('logout').addEventListener('click',async()=>{if(transition||operation)return;transition=true;sync();try{await signOut(auth);for(const x of mounted.values())x.host.remove();mounted.clear();active=null;moduleError('');$('nav').hidden=true;$('workspace').hidden=true;$('login-panel').hidden=false;$('session').textContent='';$('login-status').textContent='Logged out';$('login-status').className='status'}catch(error){moduleError(error.code||error.message)}finally{transition=false;sync()}});
$('login-status').textContent='Ready — Development only';sync();
</script></body></html>`;
fs.writeFileSync(path.join(dir,'stores-v3-dev.html'),shell);
