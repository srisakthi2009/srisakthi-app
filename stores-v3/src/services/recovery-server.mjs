import {createHash} from 'node:crypto';
import {encodeValue} from '../server/recovery-snapshot-codec.mjs';
import {buildOperationAudit,filterOperationAudit,buildClaimTimeline,recoveryAuditTimestamp} from './recovery-audit-model.mjs';
// Development-only trusted server integration candidate. NOT a browser module.
// Factory inputs are deployment configuration, never request body values.
// No server listener, hosting, live Firebase access or production restore.
import * as posting from './recovery-posting.mjs';
import {buildRecoveryLedger,filterRecoveryLedger,buildPurchaseHistory} from './recovery-ledger-model.mjs';
import {normalizeSku,partDocumentId,validatePart} from './part-model.mjs';
import {resolvePurchaseLine,validateRecoveryPart} from './recovery-stock-model.mjs';
import {buildRecoveryReport,selectRecoveryReport,recoveryReportCSV} from './recovery-report-model.mjs';
import {buildRecoveryAssetReport,filterRecoveryAssetRows} from './recovery-asset-report.mjs';
import {previewRecoveryImport,executeRecoveryImport,recoveryImportTemplate} from './recovery-import-model.mjs';
import {BACKUP_COLLECTIONS,createRecoveryBackup,verifyRecoveryBackup,backupDueToday} from './recovery-backup-model.mjs';
const DEV='srisakthi-stores-dev',DEMO='demo-stores-v3';
const MAX_ROWS=10000,MAX_BODY=21*1024*1024;
const EXPORT_RECEIPT=posting.ROOT+'/controls/backupExportReceipt',VERIFIED_RECEIPT=posting.ROOT+'/controls/backupVerifiedReceipt';
const fail=m=>{throw Error(m)};
const own=(o,k)=>Object.hasOwn(o,k);
const plain=o=>o!==null&&typeof o==='object'&&(Object.getPrototypeOf(o)===Object.prototype||Object.getPrototypeOf(o)===null);
const exact=(o,keys)=>plain(o)&&Object.keys(o).every(k=>keys.includes(k));
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const actions=Object.freeze({
 masterUpdate:[posting.postRecoveryMasterUpdate,['operationId','kind','key','record','active','expectedRevision','reason']],
 masterCreate:[posting.postRecoveryMasterCreate,['operationId','kind','record']],
 opening:[posting.postRecoveryOpening,['operationId','sku','quantity','countDate','source','reference','batches','verified']],
 purchase:[posting.postRecoveryPurchase,['operationId','supplierId','invoiceNo','invoiceDate','inwardDate','orderType','taxPaise','remarks','lines','reviewedLines']],
 stockOut:[posting.postRecoveryStockOut,['operationId','sku','quantity','issueDate','reference','remarks']],
 technicianIssue:[posting.postRecoveryTechnicianIssue,['operationId','technicianId','issueDate','lines','reference','remarks']],
 technicianReturn:[posting.postRecoveryTechnicianReturn,['operationId','sku','technicianId','slipId','disposition','quantity','returnDate','remarks']],
 defectiveIntake:[posting.postRecoveryDefectiveIntake,['operationId','consumptionId','technicianId','source','oldSku','quantity','arrivalDate','warrantyType','condition','reference','expectedClaimPaise','remarks']],
 defectiveStatus:[posting.advanceRecoveryDefectiveClaim,['operationId','claimId','expectedRevision','to','eventDate','remarks','details']],
 adjustment:[posting.postRecoveryAdjustment,['operationId','sku','reason','expectedQuantity','physicalQuantity','countDate','evidence','remarks','inwardDate','fixedRatePaise','affectedBatchId']],
 assetRegister:[posting.registerRecoveryAsset,['operationId','code','name','category','serial','quantity','unitValuePaise','depositPaise','registeredDate','condition','reference','remarks']],
 assetReceive:[posting.receiveRecoveryAssetUnits,['operationId','code','quantity','eventDate','unitValuePaise','condition','reference','remarks']],
 assetIssue:[posting.issueRecoveryAsset,['operationId','code','technicianId','quantity','issueDate','condition','reference','remarks']],
 assetReturn:[posting.returnRecoveryAsset,['operationId','assignmentId','technicianId','quantity','disposition','eventDate','condition','reference','remarks']]
});
const MASTER_KINDS=['masters','suppliers','technicians'];
const LEDGER_COLLECTIONS=['masters','ledger','receipts','openings','technicianIssues','technicianReturns'];
const REPORT_COLLECTIONS=['masters','balances','batches','technicianOutstanding','defectiveClaims','receipts'];
const ASSET_COLLECTIONS=['assets','assetAssignments','assetEvents'];
const WORKFLOW_ROWS=Object.freeze({
 outstanding:['technicianOutstanding',['lineId','slipId','technicianId','sku','quantity','issueDate']],
 consumption:['technicianReturns',['returnId','technicianId','sku','quantity','returnDate','disposition']],
 claims:['defectiveClaims',['claimId','oldSku','issuedSku','technicianId','quantity','status','revision','physicalLocation','arrivalDate','lastStatusDate','expectedClaimPaise','receivedCreditPaise','reference','srNumber','dprNumber','cnNumber','cnDate','outcome']],
 batches:['batches',['batchId','sku','quantity','inwardDate','fixedRatePaise']],
 adjustments:['adjustments',['adjustmentId','sku','reason','before','physical','delta','countDate','evidence','remarks','actor','operationId']],
 technicians:['technicians',['id','name','active']]
});
const IMPORT_COLLECTIONS=['masters','suppliers','technicians','balances','openings','receipts','batches'];
const identity={ledger:'ledgerId',openings:'partId',technicianIssues:'slipId',technicianReturns:'returnId',masters:'partId',balances:'partId',batches:'batchId',receipts:'receiptId',technicianOutstanding:'lineId',defectiveClaims:'claimId',suppliers:'id',technicians:'id',assetEvents:'eventId',assets:'assetId',assetAssignments:'assignmentId'};
const asOf=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
function fromRecords(records){
 return Object.fromEntries(Object.entries(records).map(([kind,list])=>[kind,list.map(({id,data})=>{
   const key=identity[kind];if(key&&own(data,key)&&data[key]!==id)fail('Document identity mismatch');
   return {...data,...(key?{[key]:id}:{})};
 })]));
}
function safeInput(action,input){
 if(!plain(input))fail('Invalid request payload');
 const str=JSON.stringify(input);
 if(typeof str!=='string'||Buffer.byteLength(str,'utf8')>MAX_BODY)fail('Request exceeds limit');
 if(!['backupVerify','backupRecordVerification'].includes(action)&&Buffer.byteLength(str,'utf8')>2*1024*1024)fail('Request exceeds limit');
 return input;
}
function checkKeys(input,keys){if(!exact(input,keys))fail('Unexpected request fields');}
function filters(v,keys){if(v===undefined)return {};checkKeys(v,keys);for(const x of Object.values(v))if(typeof x!=='string'||x.length>160)fail('Invalid report filter');return v;}
export function createRecoveryServer({auth,db,serverTimestamp,Timestamp,now=()=>new Date(),emulatorOnly=false}){
 const project=emulatorOnly===true?DEMO:DEV;
 if(auth?.app?.options?.projectId!==project||db?.projectId!==project||typeof auth.verifyIdToken!=='function'||typeof Timestamp!=='function'||typeof now!=='function')fail('Development Firebase configuration required');
 const store=posting.createRecoveryAdminStore({db,projectId:project,serverTimestamp});
 async function actorFor(authorization){
  if(typeof authorization!=='string'||authorization.length>16384||!/^Bearer [A-Za-z0-9._-]+$/.test(authorization))fail('Authentication required');
  let decoded;try{decoded=await auth.verifyIdToken(authorization.slice(7),true);}catch{fail('Authentication failed');}
  if(!id(decoded?.uid)||decoded.sub!==decoded.uid||decoded.aud!==project||decoded.iss!=='https://securetoken.google.com/'+project||decoded.firebase?.sign_in_provider!=='password')fail('Development password admin required');
  return Object.freeze({uid:decoded.uid,provider:'password',authTime:decoded.auth_time});
 }
 async function read(actor,kinds,{backup=false,pauseId}={}){
  // Single transaction: membership check + bounded collection queries, no snapshot
  // or project identity accepted from the client. No stale pagination.
  const timestamp=now();if(!(timestamp instanceof Date)||!Number.isFinite(+timestamp))fail('Invalid server time');
  return store.runTransaction(async tx=>{
   await posting.assertRecoveryAdmin(tx,actor,{allowPaused:true});
   const pause=await tx.get(posting.BACKUP_PAUSE_PATH);
   if(backup&&(pause?.paused!==true||pause.owner!==actor.uid||pause.pauseId!==pauseId))fail('Matching manual backup pause required');
   const records={};let remaining=MAX_ROWS;
   for(const kind of kinds){
    const rows=await tx.scan(kind,remaining+1);
    if(!Array.isArray(rows)||rows.length>remaining)fail('Snapshot too large; no partial report or backup');
    records[kind]=rows.map(({id,data})=>({id,data:encodeValue(data,Timestamp)}));
    remaining-=rows.length;
   }
   return {complete:true,writesPaused:backup,scope:posting.ROOT,projectId:project,asOf:asOf(timestamp),createdAt:timestamp.toISOString(),records};
  });
 }
 async function membership(actor){return store.runTransaction(tx=>posting.assertRecoveryAdmin(tx,actor,{allowPaused:true}));}
 async function pauseChange(actor,input,paused){
  checkKeys(input,['pauseId','confirmed']);
  if(!id(input.pauseId)||input.confirmed!==true)fail('Explicit pause/resume confirmation required');
  return store.runTransaction(async tx=>{
   const uid=await posting.assertRecoveryAdmin(tx,actor,{allowPaused:true}),existing=await tx.get(posting.BACKUP_PAUSE_PATH);
   if(paused){
    if(existing&&existing.paused!==false){
     if(existing.owner===uid&&existing.pauseId===input.pauseId&&existing.paused===true)return {paused:true,pauseId:existing.pauseId,replayed:true};
     fail('Backup already paused; owner must resume');
    }
    if(existing?.pauseId===input.pauseId)fail('Use a fresh pause ID');
   }else if(existing?.paused!==true||existing.owner!==uid||existing.pauseId!==input.pauseId)fail('Matching backup pause owner and ID required');
   tx.set(posting.BACKUP_PAUSE_PATH,{paused,owner:uid,pauseId:input.pauseId,updatedAt:store.timestamp()});
   return {paused,pauseId:input.pauseId,replayed:false};
  });
 }
 async function dispatch({authorization,action,input={}}){
  const actor=await actorFor(authorization);
  if(typeof action!=='string')fail('Unknown Stores action');
  input=safeInput(action,input);
  if(own(actions,action)){const [post,fields]=actions[action];checkKeys(input,fields);return post(store,actor,input);}
  if(action==='sessionCheck'){checkKeys(input,[]);await membership(actor);return {uid:actor.uid,projectId:project,role:'admin'};}
  if(action==='sessionStart'||action==='sessionEnd'){
   checkKeys(input,[]);if(!Number.isSafeInteger(actor.authTime)||actor.authTime<=0||actor.authTime>253402300799)fail('Verified authentication time required');
   const auditId='A_'+createHash('sha256').update(JSON.stringify([actor.uid,actor.authTime])).digest('hex');
   const base=posting.ROOT+'/sessionAudit/'+auditId,startPath=base+'_IN',endPath=base+'_OUT';
   return store.runTransaction(async tx=>{
    await posting.assertRecoveryAdmin(tx,actor,{allowPaused:true});
    const start=await tx.get(startPath),end=await tx.get(endPath);
    if(action==='sessionEnd'&&!start)fail('Recorded admin sign-in required');
    const existing=action==='sessionStart'?start:end;
    if(!existing)tx.create(action==='sessionStart'?startPath:endPath,{actor:actor.uid,authTime:actor.authTime,event:action==='sessionStart'?'ADMIN_SIGN_IN':'SIGN_OUT_REQUEST',createdAt:store.timestamp()});
    return {uid:actor.uid,projectId:project,role:'admin',auditId,replayed:!!existing};
   });
  }
  if(action==='sessionAudit'){
   checkKeys(input,[]);const snap=await read(actor,['sessionAudit']);
   return {rows:snap.records.sessionAudit.map(({id,data:d})=>{
    if(!id.match(/^A_[a-f0-9]{64}_(IN|OUT)$/)||typeof d.actor!=='string'||!['ADMIN_SIGN_IN','SIGN_OUT_REQUEST'].includes(d.event)||!Number.isSafeInteger(d.authTime)||d.authTime<=0||d.authTime>253402300799)fail('Invalid session audit record');
    return {auditId:id,actor:d.actor,event:d.event,authAt:new Date(d.authTime*1000).toISOString(),postedAt:recoveryAuditTimestamp(d.createdAt)};
   }).sort((a,b)=>(b.postedAt??'').localeCompare(a.postedAt??'')||a.auditId.localeCompare(b.auditId))};
  }
  if(action==='backupStatus'){
   checkKeys(input,[]);return store.runTransaction(async tx=>{
    const uid=await posting.assertRecoveryAdmin(tx,actor,{allowPaused:true}),state=await tx.get(posting.BACKUP_PAUSE_PATH);
    if(!state||state.paused===false)return {paused:false,owned:false,pauseId:null};
    if(state.paused!==true||!id(state.pauseId))fail('Invalid backup control state');
    return {paused:true,owned:state.owner===uid,pauseId:state.owner===uid?state.pauseId:null};
   });
  }
  if(action==='backupDailyStatus'){
   checkKeys(input,[]);return store.runTransaction(async tx=>{
    const uid=await posting.assertRecoveryAdmin(tx,actor,{allowPaused:true}),verified=await tx.get(VERIFIED_RECEIPT),current=await tx.get(EXPORT_RECEIPT),pause=await tx.get(posting.BACKUP_PAUSE_PATH);
    const snapshotAt=verified?.snapshotAt??null,verifiedAt=verified?.verifiedAt??null;
    return {due:backupDueToday(snapshotAt,now().toISOString()),snapshotAt,verifiedAt,currentPauseVerified:!!(verified&&current&&pause?.paused===true&&pause.owner===uid&&verified.owner===uid&&verified.pauseId===pause.pauseId&&current.pauseId===pause.pauseId&&current.checksum===verified.checksum)};
   });
  }
  if(action==='masterDirectory'){
   checkKeys(input,['kind','search']);if(!MASTER_KINDS.includes(input.kind))fail('Unknown master kind');
   if(input.search!==undefined&&(typeof input.search!=='string'||input.search.length>160))fail('Invalid search');
   const snap=await read(actor,[input.kind]),q=(input.search??'').trim().toLowerCase();
   const rows=snap.records[input.kind].map(({id,data})=>posting.masterView(input.kind,id,data)).filter(r=>!q||[r.sku,r.id,r.name,r.brand,r.category].some(x=>String(x??'').toLowerCase().includes(q)));
   return {rows};
  }
  if(action==='masterAudit'){
   checkKeys(input,['kind','key']);if(!MASTER_KINDS.includes(input.kind))fail('Unknown master kind');
   const target=input.kind==='masters'?partDocumentId(input.key):input.key;if(input.kind!=='masters'&&!id(target))fail('Invalid master ID');
   const snap=await read(actor,['masterEvents']);return {rows:snap.records.masterEvents.map(({data})=>data).filter(r=>r.kind===input.kind&&r.id===target).map(r=>({...r,postedAt:recoveryAuditTimestamp(r.createdAt)})).sort((a,b)=>(b.revision??0)-(a.revision??0))};
  }
  if(action==='operationAudit'){
   checkKeys(input,['filters']);const snap=await read(actor,['operations']);
   return {rows:filterOperationAudit(buildOperationAudit(snap.records.operations),filters(input.filters,['search','type','actor','from','to']))};
  }
  if(action==='claimTimeline'){
   checkKeys(input,['claimId']);if(!id(input.claimId))fail('Invalid claim ID');
   const snap=await read(actor,['defectiveClaims','defectiveEvents','operations']),claim=fromRecords(snap.records).defectiveClaims.find(r=>r.claimId===input.claimId);
   if(!claim)fail('Claim not found');
   return {rows:buildClaimTimeline({claim,events:snap.records.defectiveEvents.map(r=>r.data),operations:snap.records.operations})};
  }
  if(action==='oldPartLookup'){
   checkKeys(input,['sku']);const sku=normalizeSku(input.sku),partId=partDocumentId(sku);
   return store.runTransaction(async tx=>{
    await posting.assertRecoveryAdmin(tx,actor,{allowPaused:true});
    const master=await tx.get(posting.ROOT+'/masters/'+partId);
    if(!master||master.sku!==sku||typeof master.active!=='boolean')fail('Matching old-part master required');
    const {name,brand,category}=validatePart(master),rate=master.fixedRatePaise??null;
    if(rate!==null&&(!Number.isSafeInteger(rate)||rate<0))fail('Invalid old part valuation');
    return {part:{sku,name,brand,category,active:master.active,fixedRatePaise:rate}};
   });
  }
  if(action==='purchaseHistory'){
   checkKeys(input,['filters']);const snap=await read(actor,['receipts']);
   return buildPurchaseHistory(fromRecords(snap.records).receipts,filters(input.filters,['search','supplierId','brand','category','orderType','from','to']));
  }
  if(action==='ledgerReport'){
   checkKeys(input,['filters','csv']);const snap=await read(actor,LEDGER_COLLECTIONS),report=buildRecoveryLedger({...fromRecords(snap.records),complete:true}),rows=filterRecoveryLedger(report,filters(input.filters,['search','type','from','to','brand','category','technicianId','supplierId']));
   return input.csv===true?{csv:recoveryReportCSV(rows)}:{rows};
  }
  if(action==='workflowRows'){
   checkKeys(input,['kind']);if(!own(WORKFLOW_ROWS,input.kind))fail('Unknown workflow view');
   const [collection,fields]=WORKFLOW_ROWS[input.kind],snapshot=await read(actor,[collection]);
   let rows=fromRecords(snapshot.records)[collection];
   if(input.kind==='outstanding'||input.kind==='batches')rows=rows.filter(r=>r.quantity>0);
   if(input.kind==='consumption')rows=rows.filter(r=>r.disposition==='Used / Consumed');
   if(input.kind==='technicians')rows=rows.filter(r=>r.active===true);
   return {rows:rows.map(r=>Object.fromEntries(fields.map(k=>[k,r[k]??null])))};
  }
  if(action==='backupPause')return pauseChange(actor,input,true);
  if(action==='backupResume')return pauseChange(actor,input,false);
  if(action==='masterLookup'){
   checkKeys(input,['sku']);const sku=normalizeSku(input.sku),partId=partDocumentId(sku);
   return store.runTransaction(async tx=>{
    await posting.assertRecoveryAdmin(tx,actor,{allowPaused:true});
    const master=await tx.get(posting.ROOT+'/masters/'+partId);
    if(!master||master.active!==true||master.sku!==sku)fail('Active matching part required');
    const data=validateRecoveryPart(master),line=resolvePurchaseLine(master,{sku,quantity:1});
    const balance=await tx.get(posting.ROOT+'/balances/'+partId);
    if(balance&&(balance.sku!==sku||balance.reconciled!==true||!Number.isSafeInteger(balance.quantity)||balance.quantity<0))fail('Invalid part balance');
    return {part:data,line,available:balance?.quantity??null};
   });
  }
  if(action==='dashboard'||action==='stockReport'){
   checkKeys(input,action==='dashboard'?[]:['id','filters','csv']);
   const snapshot=await read(actor,REPORT_COLLECTIONS),report=buildRecoveryReport({...fromRecords(snapshot.records),complete:true,asOf:snapshot.asOf});
   if(action==='dashboard')return report;
   const selected=selectRecoveryReport(report,input.id,filters(input.filters,['brand','category','technicianId','ageBucket','search']));
   return input.csv===true?{csv:recoveryReportCSV(selected)}:{rows:selected};
  }
  if(action==='assetReport'){
   checkKeys(input,['filters','csv']);const snapshot=await read(actor,ASSET_COLLECTIONS);
   const report=buildRecoveryAssetReport({...fromRecords(snapshot.records),complete:true});
   if(input.csv===true)return {csv:recoveryReportCSV(filterRecoveryAssetRows(report.pending,filters(input.filters,['technicianId','category','search'])))};
   return {...report,pending:filterRecoveryAssetRows(report.pending,filters(input.filters,['technicianId','category','search']))};
  }
  if(action==='importTemplate'){checkKeys(input,['kind']);await membership(actor);return {csv:recoveryImportTemplate(input.kind)};}
  if(action==='importPreview'||action==='importExecute'){
   checkKeys(input,action==='importPreview'?['kind','source']:['kind','source','expectedDigest','confirmed']);
   const s=await read(actor,IMPORT_COLLECTIONS),snapshot={...fromRecords(s.records),complete:true};
   return action==='importPreview'?previewRecoveryImport({...input,snapshot}):executeRecoveryImport(store,actor,{...input,snapshot});
  }
  if(action==='backupExport'){
   checkKeys(input,['pauseId','confirmed']);if(input.confirmed!==true||!id(input.pauseId))fail('Explicit backup confirmation required');
   const snapshot=await read(actor,BACKUP_COLLECTIONS,{backup:true,pauseId:input.pauseId});
   const content=createRecoveryBackup(snapshot),v=verifyRecoveryBackup(content);
   // Only metadata is stored, never the backup file, credentials or business data.
   // Re-check pause and membership atomically before recording the issued snapshot.
   await store.runTransaction(async tx=>{
    const uid=await posting.assertRecoveryAdmin(tx,actor,{allowPaused:true}),pause=await tx.get(posting.BACKUP_PAUSE_PATH);
    if(pause?.paused!==true||pause.owner!==uid||pause.pauseId!==input.pauseId)fail('Matching manual backup pause required');
    tx.set(EXPORT_RECEIPT,{checksum:v.checksum,owner:uid,pauseId:input.pauseId,snapshotAt:v.body.createdAt,projectId:project});
   });
   return {content,checksum:v.checksum,counts:v.body.counts,createdAt:v.body.createdAt};
  }
  if(action==='backupVerify'){
   checkKeys(input,['content']);await membership(actor);const v=verifyRecoveryBackup(input.content);
   return {checksum:v.checksum,counts:v.body.counts,summary:v.body.summary,createdAt:v.body.createdAt};
  }
  if(action==='backupRecordVerification'){
   checkKeys(input,['content','confirmed']);if(input.confirmed!==true)fail('Explicit verification receipt confirmation required');
   const v=verifyRecoveryBackup(input.content);if(v.body.projectId!==project)fail('Matching backup project required');
   const verifiedAt=now().toISOString();backupDueToday(v.body.createdAt,verifiedAt);
   return store.runTransaction(async tx=>{
    const uid=await posting.assertRecoveryAdmin(tx,actor,{allowPaused:true}),issued=await tx.get(EXPORT_RECEIPT),previous=await tx.get(VERIFIED_RECEIPT);
    if(!issued||issued.owner!==uid||issued.projectId!==project||issued.checksum!==v.checksum||issued.snapshotAt!==v.body.createdAt)fail('Saved file does not match latest server-issued export');
    if(previous?.checksum===v.checksum&&previous.owner===uid&&previous.pauseId===issued.pauseId)return {snapshotAt:previous.snapshotAt,verifiedAt:previous.verifiedAt,replayed:true};
    if(previous&&+new Date(previous.snapshotAt)>+new Date(v.body.createdAt))fail('Older backup cannot replace latest verification');
    tx.set(VERIFIED_RECEIPT,{checksum:v.checksum,owner:uid,pauseId:issued.pauseId,snapshotAt:v.body.createdAt,verifiedAt,projectId:project});
    return {snapshotAt:v.body.createdAt,verifiedAt,replayed:false};
   });
  }
  if(action==='backupDue'){checkKeys(input,['lastVerifiedAt']);await membership(actor);return {due:backupDueToday(input.lastVerifiedAt,now().toISOString())};}
  fail('Unknown Stores action');
 }
 return Object.freeze({dispatch});
}

// Fetch Request/Response bridge for future trusted same-origin HTTPS host.
// No listener or credentials initialized. No cookies, CORS wildcard or
// client-supplied actor. Limit streamed bytes even if Content-Length lies.
export function createRecoveryHttpHandler(server){
 if(typeof server?.dispatch!=='function')fail('Trusted Stores server required');
 const response=(status,body)=>new Response(JSON.stringify(body),{status,headers:{
  'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'
 }});
 return async request=>{
  if(request.method!=='POST')return response(405,{ok:false,error:'POST required'});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')??''))return response(415,{ok:false,error:'JSON request required'});
  const authorization=request.headers.get('authorization');
  if(typeof authorization!=='string'||!/^Bearer [A-Za-z0-9._-]+$/.test(authorization)||authorization.length>16384)return response(401,{ok:false,error:'Authentication required'});
  const length=request.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_BODY))return response(413,{ok:false,error:'Request too large'});
  let body;
  try{
   if(!request.body)return response(400,{ok:false,error:'Missing request body'});
   const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,text='';
   while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;
    if(size>MAX_BODY){await reader.cancel();return response(413,{ok:false,error:'Request too large'});}
    text+=decoder.decode(value,{stream:true});
   }
   body=JSON.parse(text+decoder.decode());
   if(!exact(body,['action','input'])||typeof body.action!=='string'||body.action.length>80||body.action==='')return response(400,{ok:false,error:'Invalid action request'});
  }catch{return response(400,{ok:false,error:'Invalid JSON request'});}
  try{return response(200,{ok:true,result:await server.dispatch({authorization,action:body.action,input:body.input})});}
  catch(e){
   const message=e?.message;
   if(['Authentication required','Authentication failed','Development password admin required'].includes(message))return response(401,{ok:false,error:'Authentication required'});
   if(message==='Active admin required')return response(403,{ok:false,error:'Active admin required'});
   if(message==='Stores posting paused for backup')return response(409,{ok:false,error:message});
   // Only known, static business validation messages may leave the server.
   const safeMessages=new Map([
    ['Usable asset condition required','Select a usable condition: New, Good or Serviceable.'],
    ['Stale claim revision; refresh','Claim changed. Verify its current status and refresh records before a new review.'],
    ['Stale master revision; refresh','Master changed. Refresh the master before a new review.'],
    ['Insufficient available asset quantity','Insufficient available asset quantity. Verify the current register.'],
    ['Return exceeds outstanding asset quantity','Return quantity exceeds outstanding quantity. Verify the current assignment.'],
    ['Insufficient stock on issue date','Insufficient stock on the selected issue date. Verify available stock and date.'],
    ['Invalid remarks','Enter valid remarks for this operation.'],
    ['Backdated asset event','Asset event date is earlier than the previous event. Verify the date.'],
   ]);
   if(safeMessages.has(message))return response(400,{ok:false,error:safeMessages.get(message)});
   // Do not expose raw SDK/stack/credential error details.
   return response(400,{ok:false,error:'Stores action refused; review inputs, permissions or pending operations'});
  }
 };
}
