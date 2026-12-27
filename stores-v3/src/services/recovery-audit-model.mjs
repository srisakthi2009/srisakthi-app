// Read-only audit projections. All inputs originate from one authorized,
// complete, bounded server snapshot. No modification, cash posting or logins.
import {nextClaimStatuses} from './recovery-workflow-contract.mjs';
const fail=m=>{throw Error(m)};
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const validId=v=>typeof v==='string'&&ID.test(v);
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const actions=['masterCreate','masterUpdate','opening','purchase','stockOut','technicianIssue','technicianReturn','defectiveIntake','defectiveStatus','stockAdjustment','assetRegister','assetReceive','assetIssue','assetReturn'];
export function recoveryAuditTimestamp(v){
 // Legacy synthetic test timestamps are not genuine SDK Timestamps.
 if(!v||typeof v!=='object'||!Array.isArray(v.$sseTimestamp))return null;
 const [seconds,nanos]=v.$sseTimestamp;
 if(v.$sseTimestamp.length!==2||!Number.isSafeInteger(seconds)||!Number.isInteger(nanos)||nanos<0||nanos>=1e9)fail('Invalid posted timestamp');
 const d=new Date(seconds*1000);if(!Number.isFinite(+d))fail('Invalid posted timestamp');
 return d.toISOString().replace('.000Z','.'+String(nanos).padStart(9,'0')+'Z');
}
function operationMap(records){
 if(!Array.isArray(records))fail('Missing operation history');
 const map=new Map();
 for(const {id,data:o} of records){
  if(!validId(id)||map.has(id)||!o||!validId(o.actor)||!actions.includes(o.type)||!/^[a-f0-9]{64}$/.test(o.fingerprint)||!o.result||typeof o.result!=='object'||Array.isArray(o.result))fail('Invalid operation audit record');
  map.set(id,o);
 }return map;
}
function checkedOperation(map,e,type){
 const o=map.get(e.operationId);
 if(!o||o.actor!==e.actor||o.type!==type)fail('Audit operation provenance mismatch');return o;
}
export function buildOperationAudit(records){
 const rows=[...operationMap(records)].map(([operationId,o])=>({operationId,type:o.type,actor:o.actor,postedAt:recoveryAuditTimestamp(o.createdAt),result:JSON.stringify(o.result)}));
 return rows.sort((a,b)=>(b.postedAt??'').localeCompare(a.postedAt??'')||a.operationId.localeCompare(b.operationId));
}
export function filterOperationAudit(rows,{search='',type='',actor='',from='',to=''}={}){
 if((from&&!date(from))||(to&&!date(to))||(from&&to&&from>to))fail('Invalid UTC posted date range');
 if(type&&!actions.includes(type))fail('Unknown operation type');
 const q=search.trim().toLowerCase();
 return rows.filter(r=>(!type||r.type===type)&&(!actor||r.actor===actor)&&(!from||r.postedAt&&r.postedAt.slice(0,10)>=from)&&(!to||r.postedAt&&r.postedAt.slice(0,10)<=to)&&(!q||[r.operationId,r.type,r.actor,r.result].some(x=>String(x??'').toLowerCase().includes(q))));
}
const evidenceKeys=['verificationReference','srNumber','dprNumber','dprDate','boxNumber','courier','awb','companyReceiptReference','warrantyDecisionReference','rejectionReason','cnNumber','cnDate','receivedCreditPaise','cnVerificationReference','cnAdjustmentReference','disposition','dispositionReference'];
export function buildClaimTimeline({claim,events,operations}){
 if(!claim||!validId(claim.claimId)||!Number.isSafeInteger(claim.revision)||claim.revision<0||!date(claim.arrivalDate)||!date(claim.lastStatusDate))fail('Invalid claim history header');
 const ops=operationMap(operations);
 const list=events.filter(e=>e.claimId===claim.claimId).sort((a,b)=>(a.revision??0)-(b.revision??0));
 if(list.length!==claim.revision+1)fail('Claim history incomplete');
 const rows=[],seen=new Set();let previous=null,priorDate=claim.arrivalDate;
 for(let i=0;i<list.length;i++){
  const e=list[i],type=i===0?'defectiveIntake':'defectiveStatus',revision=e.revision??0;
  if(revision!==i||e.type!==type||e.from!==previous||seen.has(e.operationId)||!date(e.eventDate)||e.eventDate<priorDate)fail('Claim event sequence mismatch');
  if(i===0?(e.to!=='Defective Part Received'||e.operationId!==claim.operationId||e.eventDate!==claim.arrivalDate):!nextClaimStatuses(previous).includes(e.to)||e.expectedRevision!==i-1)fail('Invalid claim transition history');
  const op=checkedOperation(ops,e,type);
  if(op.result.claimId!==claim.claimId||op.result.status!==e.to||(i>0&&op.result.revision!==i))fail('Claim event result mismatch');
  const details=e.details??{};
  if(!details||typeof details!=='object'||Array.isArray(details)||Object.keys(details).some(k=>!evidenceKeys.includes(k)))fail('Unknown claim evidence');
  for(const [k,v] of Object.entries(details)){
   if(k==='receivedCreditPaise'?(!Number.isSafeInteger(v)||v<=0):typeof v!=='string'||!v.trim())fail('Invalid claim evidence');
   if(claim[k]!==v)fail('Claim evidence does not match current record');
  }
  if(e.to==='Credit Note Received'&&(!details.cnNumber||!date(details.cnDate)||!Number.isSafeInteger(details.receivedCreditPaise)))fail('Missing credit note evidence');
  rows.push({claimId:claim.claimId,oldSku:claim.oldSku,revision,eventDate:e.eventDate,postedAt:recoveryAuditTimestamp(e.createdAt),from:e.from,to:e.to,actor:e.actor,operationId:e.operationId,remarks:i===0?claim.remarks??'':e.remarks??'',...Object.fromEntries(evidenceKeys.map(k=>[k,details[k]??null])),receiptReference:i===0?claim.reference:null,expectedClaimPaise:i===0?claim.expectedClaimPaise:null});
  previous=e.to;priorDate=e.eventDate;seen.add(e.operationId);
 }
 if(previous!==claim.status||priorDate!==claim.lastStatusDate)fail('Claim history does not match current status');
 if(claim.receivedCreditPaise!==null&&!rows.some(r=>r.receivedCreditPaise===claim.receivedCreditPaise))fail('Claim credit note history missing');
 return rows;
}
