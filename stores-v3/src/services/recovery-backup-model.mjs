// R47 candidate: offline development snapshot codec and isolated memory rehearsal.
// Never connects to Firebase. A trusted, complete consistent snapshot adapter is
// still required; a checksum is not proof of completeness or authenticity.
import {createHash} from 'node:crypto';
import {ROOT,DEFECTIVE_STATUSES,masterView} from './recovery-posting.mjs';
import {partDocumentId} from './part-model.mjs';
import {buildRecoveryReport} from './recovery-report-model.mjs';
import {buildRecoveryAssetReport} from './recovery-asset-report.mjs';
export const BACKUP_COLLECTIONS=Object.freeze(['masters','suppliers','balances','batches','receipts','ledger','operations','openings','technicians','technicianIssues','technicianOutstanding','technicianReturns','defectiveClaims','defectiveLinks','defectiveEvents','adjustments','assets','assetSerials','assetAssignments','assetEvents','masterEvents']);
const MAX_ROWS=10000,MAX_BYTES=20*1024*1024;
const projects=new Set(['demo-stores-v3','srisakthi-stores-dev']);
const fail=m=>{throw Error(m)};
const own=(o,k)=>Object.hasOwn(o,k);
const plain=o=>o!==null&&typeof o==='object'&&(Object.getPrototypeOf(o)===Object.prototype||Object.getPrototypeOf(o)===null);
const hash=s=>createHash('sha256').update(s).digest('hex');
const id=v=>typeof v==='string'&&v.length>0&&v.length<=512&&!/[\/\x00-\x1f\x7f]/.test(v)&&v!=='.'&&v!=='..';
const count=(v,label)=>{if(!Number.isSafeInteger(v)||v<0)fail('Invalid '+label);return v;};
const same=(a,b)=>canonical(a)===canonical(b);
const add=(m,k,n)=>m.set(k,count((m.get(k)??0)+n,'quantity sum'));
const exact=(obj,keys)=>plain(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>own(obj,k));
// Explicitly limited JSON value set, no raw SDK objects or lossy number coercion.
// A future trusted Firestore adapter must explicitly encode/decode timestamps.
function canonical(v,depth=0){
 if(depth>24)fail('Backup nesting limit');
 if(v===null||typeof v==='boolean'||typeof v==='string'){
  if(typeof v==='string'&&v.length>100000)fail('Backup string limit');
  return JSON.stringify(v);
 }
 if(typeof v==='number'){if(!Number.isSafeInteger(v)||Object.is(v,-0))fail('Unsupported number');return JSON.stringify(v);}
 if(Array.isArray(v)){if(v.length>MAX_ROWS||Object.keys(v).length!==v.length)fail('Invalid array');return '['+v.map(x=>canonical(x,depth+1)).join(',')+']';}
 if(!plain(v))fail('Unsupported backup value (encode SDK timestamps explicitly)');
 const keys=Object.keys(v).sort();
 if(keys.length>200)fail('Too many fields');
 for(const k of keys)if(['__proto__','prototype','constructor'].includes(k)||/^(password|passwd|passphrase|privatekey|signingkey|apikey|accesstoken|refreshtoken|idtoken|credential[s]?|secret[s]?|serviceaccount|authorization)$/i.test(k.replace(/[_-]/g,'')))fail('Forbidden backup field');
 return '{'+keys.map(k=>JSON.stringify(k)+':'+canonical(v[k],depth+1)).join(',')+'}';
}
const identity={masters:'partId',balances:'partId',batches:'batchId',receipts:'receiptId',openings:'partId',technicianIssues:'slipId',technicianOutstanding:'lineId',technicianReturns:'returnId',defectiveClaims:'claimId',defectiveLinks:'consumptionId',adjustments:'adjustmentId',assets:'assetId',assetAssignments:'assignmentId',assetEvents:'eventId'};
function normalizeRecords(records){
 if(!exact(records,BACKUP_COLLECTIONS))fail('Missing or unexpected backup collection');
 let total=0;
 const out={};
 for(const kind of BACKUP_COLLECTIONS){
  const rows=records[kind];
  if(!Array.isArray(rows)||(total+=rows.length)>MAX_ROWS)fail('Backup record limit');
  const seen=new Set();
  out[kind]=rows.map(row=>{
   if(!exact(row,['id','data'])||!id(row.id)||seen.has(row.id)||!plain(row.data))fail('Invalid/duplicate document: '+kind);
   seen.add(row.id);
   const key=identity[kind];
   if(key&&own(row.data,key)&&row.data[key]!==row.id)fail('Document identity mismatch: '+kind);
   if((kind==='masters'||kind==='balances'||kind==='openings')&&partDocumentId(row.data.sku)!==row.id)fail('Part document identity mismatch');
   if(['suppliers','technicians'].includes(kind)&&own(row.data,'id')&&row.data.id!==row.id)fail('Master ID mismatch');
   return {id:row.id,data:JSON.parse(canonical(row.data))};
  }).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 }
 return out;
}
function reconcile(records,asOf){
 const m=Object.fromEntries(BACKUP_COLLECTIONS.map(k=>[k,new Map(records[k].map(r=>[r.id,r.data]))]));
 const get=(k,id)=>{const r=m[k].get(id);if(!r)fail('Missing reference: '+k+'/'+id);return r;};
 const rows=k=>records[k].map(r=>({...r.data,...(identity[k]?{[identity[k]]:r.id}:{})}));
 const report=buildRecoveryReport({complete:true,asOf,...Object.fromEntries(['masters','balances','batches','receipts','technicianOutstanding','defectiveClaims'].map(k=>[k,rows(k)]))});
 const assets=buildRecoveryAssetReport({complete:true,assets:rows('assets'),assetAssignments:rows('assetAssignments'),assetEvents:rows('assetEvents')});
 const eventsByOp=new Map(),ledgerFor=(op,partId)=>get('ledger','L_'+hash(JSON.stringify([op,partId]))),ledgerQty=new Map(),batchQty=new Map(),issuedReturnQty=new Map(),linkedQty=new Map(),seqByPart=new Map(),invoiceKeys=new Set();
 function operation(r){const o=get('operations',r.operationId);if(o.actor!==r.actor||o.type!==r.type||!/^[a-f0-9]{64}$/.test(o.fingerprint))fail('Operation provenance mismatch');eventsByOp.set(r.operationId,true);}
 function part(r){const p=get('masters',r.partId);if(p.sku!==(r.sku??r.oldSku))fail('Part reference mismatch');}
 function allocations(r,sign=0){
  if(!Array.isArray(r.allocations))fail('Missing allocations');
  let sum=0;const seen=new Set();
  for(const a of r.allocations){
   const b=get('batches',a.batchId);
   if(seen.has(a.batchId)||b.partId!==r.partId||a.sku!==b.sku||b.fixedRatePaise!==a.fixedRatePaise||b.inwardDate!==a.inwardDate||b.sequence!==a.sequence)fail('Batch allocation provenance mismatch');
   seen.add(a.batchId);const q=count(a.quantity,'allocation quantity');sum=count(sum+q,'allocation sum');
   batchQty.set(a.batchId,(batchQty.get(a.batchId)??0)+sign*q);
  }
  return sum;
 }
 for(const [id,o] of m.openings){operation(o);get('balances',id);part({...o,partId:id});ledgerFor(o.operationId,id);if(!Array.isArray(o.batches)||o.batches.reduce((n,b)=>n+count(b.quantity,'opening batch'),0)!==o.quantity)fail('Opening total mismatch');}
 for(const [id,r] of m.receipts){
  operation(r);get('suppliers',r.supplierId);
  const k=canonical([r.supplierId,r.invoiceNo.trim().normalize('NFKC').toUpperCase()]);
  if(invoiceKeys.has(k))fail('Duplicate supplier invoice');invoiceKeys.add(k);
  if(!Array.isArray(r.lines)||!r.lines.length)fail('Missing invoice lines');let total=0n;const seen=new Set();
  for(const l of r.lines){const p=partDocumentId(l.sku);get('masters',p);ledgerFor(r.operationId,p);if(seen.has(p))fail('Duplicate invoice line');seen.add(p);
   const value=BigInt(count(l.quantity,'receipt qty'))*BigInt(count(l.fixedRatePaise,'receipt rate'));if(String(value)!==l.lineValuePaise)fail('Receipt line value mismatch');total+=value;}
  if(String(total)!==r.totalFixedValuePaise)fail('Receipt total mismatch');
 }
 for(const [bid,b] of m.batches){
  part(b);const bal=get('balances',b.partId);count(b.quantity,'batch stock');count(b.sequence,'batch sequence');
  const seqs=seqByPart.get(b.partId)??new Set();if(!b.sequence||b.sequence>=bal.nextSequence||seqs.has(b.sequence))fail('Invalid batch sequence');seqs.add(b.sequence);seqByPart.set(b.partId,seqs);
  if([b.receiptId,b.openingId,b.adjustmentId].filter(Boolean).length!==1)fail('Invalid batch origin');
  let origin;
  if(b.receiptId){const r=get('receipts',b.receiptId);origin=r.lines.find(l=>l.sku===b.sku);if(r.inwardDate!==b.inwardDate)fail('Receipt date mismatch');if(bid!=='B_'+hash(JSON.stringify([b.receiptId,b.partId])))fail('Receipt batch ID mismatch');}
  if(b.openingId){const o=get('openings',b.openingId);if(b.openingId!==b.partId)fail('Opening provenance mismatch');origin=o.batches[b.sequence-1];if(bid!=='B_'+hash(JSON.stringify([o.operationId,b.partId,b.sequence-1])))fail('Opening batch ID mismatch');if(origin?.inwardDate!==b.inwardDate)fail('Opening date mismatch');}
  if(b.adjustmentId){const a=get('adjustments',b.adjustmentId);if(a.newBatchId!==bid||a.partId!==b.partId||a.inwardDate!==b.inwardDate)fail('Adjustment provenance mismatch');origin={quantity:a.delta,fixedRatePaise:a.fixedRatePaise};}
  if(!origin||origin.fixedRatePaise!==b.fixedRatePaise)fail('Batch origin rate mismatch');
  batchQty.set(bid,(batchQty.get(bid)??0)+count(origin.quantity,'origin quantity'));
 }
 for(const [pid,b] of m.balances){get('openings',pid);if(count(b.nextSequence,'next sequence')!==(seqByPart.get(pid)?.size??0)+1)fail('Missing historical batch or sequence');}
 for(const [id,r] of m.ledger){
  operation(r);part(r);get('balances',r.partId);
  const before=count(r.beforeQty??r.before,'ledger before'),after=count(r.afterQty,'ledger after');let expected;
  if(r.type==='opening'){const o=get('openings',r.partId);if(o.operationId!==r.operationId||before!==0||o.quantity!==r.quantity||!Array.isArray(r.batchIds)||r.batchIds.length!==o.batches.length)fail('Opening ledger mismatch');for(const x of r.batchIds)if(get('batches',x).openingId!==r.partId)fail('Opening batch mismatch');expected=r.quantity;}
  else if(r.type==='purchase'){const rec=get('receipts',r.receiptId),b=get('batches',r.batchId),line=rec.lines.find(l=>l.sku===r.sku);if(rec.operationId!==r.operationId||b.partId!==r.partId||b.receiptId!==r.receiptId||line?.quantity!==r.quantity||line.fixedRatePaise!==r.ratePaise)fail('Purchase ledger mismatch');expected=r.quantity;}
  else if(r.type==='stockOut'||r.type==='technicianIssue'){if(r.type==='technicianIssue'&&get('technicianIssues',r.slipId).operationId!==r.operationId)fail('Issue ledger mismatch');if(allocations(r,-1)!==r.quantity)fail('Issue allocation mismatch');expected=-r.quantity;}
  else if(r.type==='technicianReturn'){const ret=get('technicianReturns',r.returnId);if(ret.operationId!==r.operationId||!same(ret.allocations,r.allocations)||ret.quantity!==r.quantity)fail('Return ledger mismatch');expected=r.disposition==='Good / Unused'?r.quantity:0;if(allocations(r,expected?1:0)!==r.quantity)fail('Return allocation mismatch');}
  else if(r.type==='stockAdjustment'){const a=get('adjustments',r.adjustmentId);if(!same(a,r)||a.delta!==after-before)fail('Adjustment ledger mismatch');expected=a.delta;if(allocations(r,expected<0?-1:0)!==Math.max(0,-expected))fail('Adjustment allocation mismatch');}
  else fail('Unknown ledger event');
  if(!Number.isSafeInteger(expected)||after-before!==expected||id!=='L_'+hash(JSON.stringify([r.operationId,r.partId])))fail('Ledger delta/ID mismatch');
  ledgerQty.set(r.partId,(ledgerQty.get(r.partId)??0)+expected);
 }
 for(const [id,b] of m.batches)if(batchQty.get(id)!==b.quantity)fail('Batch history quantity mismatch');
 for(const [id,b] of m.balances)if(ledgerQty.get(id)!==b.quantity)fail('Ledger and stock balance mismatch');
 for(const [id,r] of m.technicianIssues){operation(r);get('technicians',r.technicianId);for(const l of r.lines){const p=partDocumentId(l.sku);ledgerFor(r.operationId,p);const line=get('technicianOutstanding','TL_'+hash(JSON.stringify([id,p])));if(line.issuedQuantity!==l.quantity)fail('Issue line quantity mismatch');}}
 for(const [id,r] of m.technicianReturns){operation(r);ledgerFor(r.operationId,r.partId);const l=get('technicianOutstanding',r.lineId);if(l.slipId!==r.slipId||l.technicianId!==r.technicianId||l.partId!==r.partId||!['Good / Unused','Used / Consumed'].includes(r.disposition))fail('Return provenance mismatch');add(issuedReturnQty,r.lineId,count(r.quantity,'return qty'));}
 for(const [id,r] of m.technicianOutstanding){
  const slip=get('technicianIssues',r.slipId);
  if(slip.technicianId!==r.technicianId||r.issuedQuantity!==(issuedReturnQty.get(id)??0)+r.quantity)fail('Technician custody mismatch');
  const issued=ledgerFor(slip.operationId,r.partId),remaining=new Map(issued.allocations.map(a=>[a.batchId,a.quantity]));
  for(const ret of m.technicianReturns.values())if(ret.lineId===id)for(const a of ret.allocations)remaining.set(a.batchId,(remaining.get(a.batchId)??0)-a.quantity);
  for(const a of r.allocations){if(remaining.get(a.batchId)!==a.quantity)fail('Custody batch history mismatch');remaining.delete(a.batchId);}
  if([...remaining.values()].some(q=>q!==0))fail('Custody batch history mismatch');
 }
 for(const [cid,c] of m.defectiveClaims){
  operation(c);const r=get('technicianReturns',c.consumptionId);
  if(r.disposition!=='Used / Consumed'||r.technicianId!==c.technicianId||!DEFECTIVE_STATUSES.includes(c.status))fail('Claim provenance mismatch');
  add(linkedQty,c.consumptionId,count(c.quantity,'claim qty'));if(linkedQty.get(c.consumptionId)>r.quantity)fail('Defective consumption limit');
  const events=rows('defectiveEvents').filter(e=>e.claimId===cid).sort((a,b)=>(a.revision??0)-(b.revision??0));
  if(events.length!==c.revision+1||events[0]?.to!=='Defective Part Received'||events.at(-1)?.to!==c.status)fail('Claim event history mismatch');
  for(let i=1;i<events.length;i++)if(events[i].revision!==i||events[i].from!==events[i-1].to)fail('Claim event sequence mismatch');
 }
 for(const [id,r] of m.defectiveLinks)if(linkedQty.get(id)!==r.quantity)fail('Defective link quantity mismatch');
 for(const [id] of linkedQty)get('defectiveLinks',id);
 for(const [,r] of m.defectiveEvents){operation(r);get('defectiveClaims',r.claimId);}
 for(const [,r] of m.adjustments){operation(r);ledgerFor(r.operationId,r.partId);}
 for(const [id,a] of m.assets){operation(a);if(a.serial!==null){const s=get('assetSerials','SER_'+hash(a.serial));if(s.assetId!==id||s.serial!==a.serial)fail('Asset serial mismatch');}}
 for(const [id,s] of m.assetSerials)if(get('assets',s.assetId).serial!==s.serial||id!=='SER_'+hash(s.serial))fail('Asset serial mismatch');
 for(const [,a] of m.assetAssignments){operation(a);get('technicians',a.technicianId);}
 const assetHistory=new Map(),assignmentHistory=new Map(),assetOpIds=new Set();
 for(const [eid,e] of m.assetEvents){
  operation(e);get('assets',e.assetId);
  if(eid!=='AE_'+hash(e.operationId)||assetOpIds.has(e.operationId))fail('Asset event identity mismatch');assetOpIds.add(e.operationId);
  const q=count(e.quantity,'asset event quantity'),a=assetHistory.get(e.assetId)??{quantity:0,availableQty:0,assignedQty:0,damagedQty:0,lostQty:0,registered:0};
  if(e.type==='assetRegister'||e.type==='assetReceive'){a.quantity+=q;a.availableQty+=q;if(e.type==='assetRegister')a.registered++;}
  else if(e.type==='assetIssue'||e.type==='assetReturn'){
   const as=get('assetAssignments',e.assignmentId);if(as.assetId!==e.assetId||as.technicianId!==e.technicianId)fail('Asset event assignment mismatch');
   const h=assignmentHistory.get(e.assignmentId)??{quantity:0,returnedQty:0,damagedQty:0,lostQty:0,issues:0};
   if(e.type==='assetIssue'){h.quantity+=q;h.issues++;a.availableQty-=q;a.assignedQty+=q;}
   else {const field={returned:'returnedQty',damaged:'damagedQty',lost:'lostQty'}[e.disposition];if(!field)fail('Invalid asset disposition');h[field]+=q;a.assignedQty-=q;if(field==='returnedQty')a.availableQty+=q;else a[field]+=q;}
   assignmentHistory.set(e.assignmentId,h);
  }else fail('Unknown asset event type');
  assetHistory.set(e.assetId,a);
 }
 for(const [id,a] of m.assets){const h=assetHistory.get(id);if(!h||h.registered!==1||['quantity','availableQty','assignedQty','damagedQty','lostQty'].some(k=>h[k]!==a[k]))fail('Asset event history mismatch');}
 for(const [id,a] of m.assetAssignments){const h=assignmentHistory.get(id);if(!h||h.issues!==1||['quantity','returnedQty','damagedQty','lostQty'].some(k=>h[k]!==a[k]))fail('Assignment event history mismatch');}

 const masterUpdates=new Map();
 for(const [,e] of m.masterEvents){
  const o=get('operations',e.operationId);if(o.actor!==e.actor||!['masters','suppliers','technicians'].includes(e.kind))fail('Invalid master event');
  if(e.action==='create'&&o.type==='masterCreate'){get(e.kind,e.id);}
  else if(e.action==='update'&&o.type==='masterUpdate'){
   const current=get(e.kind,e.id),before=masterView(e.kind,e.id,e.before),after=masterView(e.kind,e.id,e.after);
   if(!same(before,e.before)||!same(after,e.after)||after.revision!==before.revision+1||e.revision!==after.revision||typeof e.reason!=='string'||!e.reason.trim()||!same(o.result,{kind:e.kind,id:e.id,revision:e.revision,active:after.active}))fail('Invalid master update audit');
   const key=e.kind+'/'+e.id,list=masterUpdates.get(key)??[];list.push(e);masterUpdates.set(key,list);
  }else fail('Master event provenance mismatch');
  eventsByOp.set(e.operationId,true);
 }
 for(const [key,list] of masterUpdates){
  list.sort((a,b)=>a.revision-b.revision);if(list[0].revision!==1)fail('Master revision history missing');
  for(let i=1;i<list.length;i++)if(!same(list[i-1].after,list[i].before))fail('Master revision chain mismatch');
  const e=list.at(-1);if(!same(masterView(e.kind,e.id,get(e.kind,e.id)),e.after))fail('Master history does not match current master');
 }
 for(const kind of ['masters','suppliers','technicians'])for(const [id,r] of m[kind])if((r.revision??0)>0&&!masterUpdates.has(kind+'/'+id))fail('Missing master update history');
 for(const [id] of m.operations)if(!eventsByOp.has(id))fail('Orphan operation');
 return {good:report.good,cn:report.cn,aging:report.aging,unreconciledCount:report.unreconciledCount,assets:assets.summary};
}
function bodyFor({projectId,asOf,createdAt,records}){
 if(!projects.has(projectId))fail('Development source required');
 if(typeof asOf!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(asOf)||typeof createdAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(createdAt)||!Number.isFinite(Date.parse(createdAt))||new Date(createdAt).toISOString()!==createdAt)fail('Explicit valid snapshot date required');
 records=normalizeRecords(records);
 const counts=Object.fromEntries(BACKUP_COLLECTIONS.map(k=>[k,records[k].length]));
 const summary=reconcile(records,asOf);
 const body={format:'SSE-Stores-Recovery',schemaVersion:1,scope:ROOT,projectId,asOf,createdAt,counts,summary,records};
 if(Buffer.byteLength(canonical(body),'utf8')>MAX_BYTES-200)fail('Backup byte limit');
 return body;
}
export function createRecoveryBackup(snapshot){
 if(snapshot?.complete!==true||snapshot?.writesPaused!==true||snapshot.scope!==ROOT)fail('Complete paused development snapshot required');
 const body=bodyFor(snapshot);return canonical({...body,checksum:hash(canonical(body))});
}
export function verifyRecoveryBackup(text){
 if(typeof text!=='string'||Buffer.byteLength(text,'utf8')>MAX_BYTES)fail('Backup byte limit');
 const parsed=JSON.parse(text);
 if(!exact(parsed,['format','schemaVersion','scope','projectId','asOf','createdAt','counts','summary','records','checksum'])||parsed.format!=='SSE-Stores-Recovery'||parsed.schemaVersion!==1||parsed.scope!==ROOT)fail('Unknown backup schema/scope');
 const {checksum,...raw}=parsed;
 if(!/^[a-f0-9]{64}$/.test(checksum)||hash(canonical(raw))!==checksum)fail('Checksum mismatch');
 const body=bodyFor(raw);
 if(!same(body,raw))fail('Backup manifest or reconciliation mismatch');
 return {body,checksum};
}
// Only an in-memory target manufactured here is permitted; no SDK or project.
const rehearsalTargets=new WeakMap();
export function createIsolatedRecoveryTarget(){
 const target=Object.freeze({kind:'isolated-memory-rehearsal'});
 rehearsalTargets.set(target,null);
 return target;
}
export function rehearseRecoveryRestore(text,{target,confirmed,expectedChecksum}){
 const verified=verifyRecoveryBackup(text);
 if(confirmed!==true||expectedChecksum!==verified.checksum)fail('Explicit verified restore approval required');
 if(!rehearsalTargets.has(target)||rehearsalTargets.get(target)!==null)fail('Fresh isolated memory target required');
 // Stage in memory then independently validate readback before assigning target.
 const staged=structuredClone(verified.body.records);
 const readback=createRecoveryBackup({...verified.body,records:staged,complete:true,writesPaused:true});
 const check=verifyRecoveryBackup(readback);
 if(check.checksum!==verified.checksum)fail('Restore readback mismatch');
 rehearsalTargets.set(target,staged);
 return {status:'verified-isolated-memory',checksum:check.checksum,counts:check.body.counts,summary:check.body.summary};
}
export function readIsolatedRecoveryTarget(target){
 const rows=rehearsalTargets.get(target);if(!rows)fail('No verified isolated restore');
 return structuredClone(rows);
}
// IST day comparison; caller supplies last verified backup time and current time.
export function backupDueToday(lastVerifiedAt,now){
 const day=v=>{if(typeof v!=='string')fail('Invalid backup time');const d=new Date(v);if(!Number.isFinite(+d))fail('Invalid backup time');return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);};
 const current=day(now);
 if(lastVerifiedAt===null)return true;
 if(+new Date(lastVerifiedAt)>+new Date(now))fail('Backup time in future');
 return day(lastVerifiedAt)!==current;
}
