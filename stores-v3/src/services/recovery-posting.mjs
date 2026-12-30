// Trusted-server candidate only. Never bundle this into browser/Android code.
// Storage transaction contract: all reads before writes, atomic commit with retry.
// No Firebase initialization, deployment, or production project access here.
import {createHash} from 'node:crypto';
import {DEFECTIVE_STATUSES,nextClaimStatuses,ADJUSTMENT_REASONS,ASSET_CATEGORIES} from './recovery-workflow-contract.mjs';
export {DEFECTIVE_STATUSES,ADJUSTMENT_REASONS,ASSET_CATEGORIES};
import {normalizeSku,partDocumentId} from './part-model.mjs';
import {createInwardBatch,planFifoIssue,resolvePurchaseLine,planTechnicianDisposition,validateRecoveryPart} from './recovery-stock-model.mjs';
const ORG='organizations/sri-sakthi-electronics';
export const ROOT=ORG+'/recoveryV1/core';
export const BACKUP_PAUSE_PATH=ROOT+'/controls/backup';
export const MAX_LINES=40;
export const MAX_FIFO_BATCHES=200;
const projectIds=new Set(['demo-stores-v3','srisakthi-stores-dev']);
const key=(s)=>createHash('sha256').update(s).digest('hex');
const path=(collection,id)=>ROOT+'/'+collection+'/'+id;
const fail=(message)=>{throw new Error(message)};
const safeInt=(value,label,min=0,max=Number.MAX_SAFE_INTEGER)=>{
 if(!Number.isSafeInteger(value)||value<min||value>max)fail('Invalid '+label);
 return value;
};
const field=(value,label,max,optional=false)=>{
 if(typeof value!=='string')fail('Invalid '+label);
 const s=value.trim();
 if((!optional&&!s)||s.length>max||/[\x00-\x1f\x7f]/.test(s))fail('Invalid '+label);
 return s;
};
const identifier=(v,label)=>{if(typeof v!=='string'||! /^[A-Za-z0-9_-]{1,128}$/.test(v))fail('Invalid '+label);return v;};
const date=(v)=>{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||v.startsWith('0000'))fail('Invalid date');
 const d=new Date(v+'T00:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==v)fail('Invalid date');return v;
};
export function purchaseCommand(input){
 const lines=input.lines;
 if(!Array.isArray(lines)||!lines.length||lines.length>MAX_LINES)fail('Purchase line count outside limit');
 const seen=new Set();
 const normalized=lines.map(l=>{
   const sku=normalizeSku(l.sku);
   if(seen.has(sku))fail('Duplicate part in purchase; consolidate quantity');
   seen.add(sku);return {sku,quantity:safeInt(l.quantity,'quantity',1,1000000)};
 }).sort((a,b)=>a.sku<b.sku?-1:a.sku>b.sku?1:0);
 return {type:'purchase',operationId:identifier(input.operationId,'operation ID'),
   supplierId:identifier(input.supplierId,'supplier ID'),invoiceNo:field(input.invoiceNo,'invoice number',120),
   invoiceDate:date(input.invoiceDate),inwardDate:date(input.inwardDate),orderType:field(input.orderType,'order type',80),
   taxPaise:input.taxPaise===null?null:safeInt(input.taxPaise,'actual invoice tax'),
   remarks:field(input.remarks??'','remarks',500,true),lines:normalized,
   ...(input.reviewedLines===undefined?{}:{reviewedLines:input.reviewedLines})};
}
function issueCommand(input){
 return {type:'stockOut',operationId:identifier(input.operationId,'operation ID'),sku:normalizeSku(input.sku),
   quantity:safeInt(input.quantity,'quantity',1,1000000),issueDate:date(input.issueDate),
   reference:field(input.reference,'reference',160),remarks:field(input.remarks??'','remarks',500,true)};
}
export async function assertRecoveryAdmin(tx,actor,{allowPaused=false}={}){
 // actor must come from verified server auth, NOT caller JSON.
 const uid=identifier(actor?.uid,'verified UID');
 if(actor.provider!=='password')fail('Password-authenticated admin required');
 const member=await tx.get(ORG+'/members/'+uid);
 if(member?.active!==true||member.role!=='admin')fail('Active admin required');
 if(!allowPaused){const pause=await tx.get(BACKUP_PAUSE_PATH);if(pause!==null&&pause!==undefined&&pause.paused!==false)fail('Stores posting paused for backup');}
 return uid;
}
function balanceFor(data,sku){
 if(!data||data.sku!==sku||data.reconciled!==true)fail('Opening balance requires verified reconciliation');
 return {quantity:safeInt(data.quantity,'stored quantity',0,1000000000),nextSequence:safeInt(data.nextSequence,'next sequence',1),sku,reconciled:true};
}
async function checkOperation(tx,command,uid){
 const op=await tx.get(path('operations',command.operationId));
 if(!op)return null;
 if(op.actor!==uid||op.fingerprint!==key(JSON.stringify(command)))fail('Operation ID conflict');
 return {...op.result,replayed:true};
}
function recordOperation(tx,command,uid,result,stamp){
 tx.create(path('operations',command.operationId),{actor:uid,type:command.type,fingerprint:key(JSON.stringify(command)),result,createdAt:stamp});
}
function assertStore(store){
 if(!store||!projectIds.has(store.projectId)||typeof store.runTransaction!=='function'||typeof store.timestamp!=='function')fail('Non-development or invalid transaction store refused');
}
export async function postRecoveryPurchase(store,actor,input){
 assertStore(store);
 const c=purchaseCommand(input);
 // Supplier + normalized invoice: duplicate prevention, not just retry prevention.
 const receiptId='R_'+key(JSON.stringify([c.supplierId,c.invoiceNo.normalize('NFKC').toUpperCase()]));
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor), replay=await checkOperation(tx,c,uid);
   if(replay)return replay;
   if(await tx.get(path('receipts',receiptId)))fail('Supplier invoice already posted');
   const supplier=await tx.get(path('suppliers',c.supplierId));
   if(supplier?.active!==true)fail('Active supplier required');
   const planned=[];
   for(let i=0;i<c.lines.length;i++){
     const line=c.lines[i],partId=partDocumentId(line.sku);
     const master=await tx.get(path('masters',partId));
     const b=balanceFor(await tx.get(path('balances',partId)),line.sku);
     const value=resolvePurchaseLine(master,line);
     const batchId='B_'+key(JSON.stringify([receiptId,partId]));
     const batch=createInwardBatch(master,{...line,batchId,inwardDate:c.inwardDate,sequence:b.nextSequence});
     const after=safeInt(b.quantity+line.quantity,'resulting stock',0,1000000000);
     planned.push({partId,b,batch,value,after});
   }
   if(c.reviewedLines!==undefined&&JSON.stringify(planned.map(p=>p.value))!==JSON.stringify(c.reviewedLines))fail('Reviewed purchase details changed; preview again');
   const stamp=store.timestamp();
   const total=planned.reduce((sum,p)=>sum+BigInt(p.value.lineValuePaise),0n).toString();
   const result={receiptId,lineCount:planned.length,totalFixedValuePaise:total};
   tx.create(path('receipts',receiptId),{...c,lines:planned.map(p=>p.value),receiptId,actor:uid,createdAt:stamp,totalFixedValuePaise:total});
   for(const p of planned){
     tx.create(path('batches',p.batch.batchId),{...p.batch,partId:p.partId,receiptId,createdAt:stamp,actor:uid});
     tx.create(path('ledger','L_'+key(JSON.stringify([c.operationId,p.partId]))),{
       type:'purchase',partId:p.partId,sku:p.batch.sku,quantity:p.batch.quantity,beforeQty:p.b.quantity,afterQty:p.after,
       batchId:p.batch.batchId,receiptId,operationId:c.operationId,ratePaise:p.batch.fixedRatePaise,actor:uid,createdAt:stamp
     });
     tx.set(path('balances',p.partId),{...p.b,quantity:p.after,nextSequence:safeInt(p.b.nextSequence+1,'next sequence',1),updatedAt:stamp});
   }
   recordOperation(tx,c,uid,result,stamp);
   return {...result,replayed:false};
 });
}
export async function postRecoveryStockOut(store,actor,input){
 assertStore(store);const c=issueCommand(input),partId=partDocumentId(c.sku);
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);
   if(replay)return replay;
   const master=await tx.get(path('masters',partId));
   if(master?.active!==true||master.sku!==c.sku)fail('Active matching part required');
   const balance=balanceFor(await tx.get(path('balances',partId)),c.sku);
   // Query complete active set under same transaction; fail closed rather than allocate a partial FIFO set.
   const rows=await tx.activeBatches(partId,MAX_FIFO_BATCHES+1);
   if(rows.length>MAX_FIFO_BATCHES)fail('FIFO batch safety limit exceeded; review required');
   if(rows.some(r=>r.partId!==partId||r.quantity<=0))fail('Batch identity or quantity inconsistent');
   const sum=rows.reduce((n,r)=>safeInt(n+r.quantity,'batch sum'),0);
   if(sum!==balance.quantity)fail('Batch total disagrees with stock balance; reconcile first');
   const plan=planFifoIssue({sku:c.sku,quantity:c.quantity,batches:rows,issueDate:c.issueDate});
   const after=balance.quantity-c.quantity, stamp=store.timestamp();
   for(const a of plan.allocations){
     const row=plan.remainingBatches.find(b=>b.batchId===a.batchId);
     tx.update(path('batches',a.batchId),{quantity:row.quantity,updatedAt:stamp});
   }
   tx.create(path('ledger','L_'+key(JSON.stringify([c.operationId,partId]))),{
     ...c,partId,beforeQty:balance.quantity,afterQty:after,allocations:plan.allocations,
     knownValuePaise:plan.knownValuePaise,unknownRateQty:plan.unknownRateQty,actor:uid,createdAt:stamp
   });
   tx.set(path('balances',partId),{...balance,quantity:after,updatedAt:stamp});
   const result={partId,afterQty:after,knownValuePaise:plan.knownValuePaise,unknownRateQty:plan.unknownRateQty};
   recordOperation(tx,c,uid,result,stamp);return {...result,replayed:false};
 });
}
// Opening is a one-time, owner-verified reconciliation into the new namespace.
// Do not infer dates/rates from the current master. No legacy or production data is read.
export function openingCommand(input){
 const sku=normalizeSku(input.sku);
 const countDate=date(input.countDate);
 const quantity=safeInt(input.quantity,'verified count',0,1000000000);
 const source=input.source;
 if(!['physical-count','verified-legacy','new-empty'].includes(source))fail('Invalid opening source');
 if(source==='new-empty'&&quantity!==0)fail('New empty opening must be zero');
 if(!Array.isArray(input.batches)||input.batches.length>MAX_FIFO_BATCHES)fail('Invalid opening batch count');
 if(input.verified!==true)fail('Explicit opening review required');
 const batches=input.batches.map(b=>{
   const inwardDate=b.inwardDate===null?null:date(b.inwardDate);
   if(inwardDate!==null&&inwardDate>countDate)fail('Opening batch date after count date');
   return {quantity:safeInt(b.quantity,'batch quantity',1,1000000),inwardDate,
     fixedRatePaise:b.fixedRatePaise===null?null:safeInt(b.fixedRatePaise,'historical rate'),
     sourceReference:field(b.sourceReference,'batch evidence reference',160)};
 });
 if(batches.reduce((n,b)=>n+b.quantity,0)!==quantity)fail('Opening batch total must match verified count');
 return {type:'opening',operationId:identifier(input.operationId,'operation ID'),sku,quantity,countDate,source,
   reference:field(input.reference,'opening evidence reference',160),batches};
}
export async function postRecoveryOpening(store,actor,input){
 assertStore(store);
 const c=openingCommand(input),{sku,quantity,batches}=c,partId=partDocumentId(sku);
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
   const master=await tx.get(path('masters',partId));
   if(master?.active!==true||master.sku!==sku)fail('Active matching part required');
   if(await tx.get(path('balances',partId))||await tx.get(path('openings',partId)))fail('Opening already initialized; use audited adjustment');
   if((await tx.allBatches(partId,1)).length)fail('Existing batch history; reconcile manually');
   const stamp=store.timestamp();
   const rows=batches.map((b,i)=>({...b,sku,partId,batchId:'B_'+key(JSON.stringify([c.operationId,partId,i])),
     sequence:i+1,createdAt:stamp,actor:uid,openingId:partId}));
   const result={partId,quantity,unknownDateQty:rows.filter(b=>b.inwardDate===null).reduce((n,b)=>n+b.quantity,0),
      unknownRateQty:rows.filter(b=>b.fixedRatePaise===null).reduce((n,b)=>n+b.quantity,0)};
   tx.create(path('openings',partId),{...c,...result,actor:uid,createdAt:stamp});
   for(const b of rows)tx.create(path('batches',b.batchId),b);
   tx.create(path('balances',partId),{sku,quantity,nextSequence:rows.length+1,reconciled:true,updatedAt:stamp});
   tx.create(path('ledger','L_'+key(JSON.stringify([c.operationId,partId]))),{
     type:'opening',partId,sku,quantity,beforeQty:0,afterQty:quantity,reference:c.reference,operationId:c.operationId,
     batchIds:rows.map(b=>b.batchId),actor:uid,createdAt:stamp});
   recordOperation(tx,c,uid,result,stamp);return {...result,replayed:false};
 });
}
async function fifoRead(tx,line,issueDate){
 const partId=partDocumentId(line.sku),master=await tx.get(path('masters',partId));
 const snapshot=resolvePurchaseLine(master,line);
 const balance=balanceFor(await tx.get(path('balances',partId)),line.sku);
 const rows=await tx.activeBatches(partId,MAX_FIFO_BATCHES+1);
 if(rows.length>MAX_FIFO_BATCHES)fail('FIFO batch safety limit exceeded; review required');
 if(rows.some(r=>r.partId!==partId||r.quantity<=0))fail('Batch identity or quantity inconsistent');
 if(rows.reduce((n,r)=>safeInt(n+r.quantity,'batch sum'),0)!==balance.quantity)fail('Batch total disagrees with stock balance; reconcile first');
 const plan=planFifoIssue({sku:line.sku,quantity:line.quantity,batches:rows,issueDate});
 return {partId,snapshot,balance,plan,after:balance.quantity-line.quantity};
}
// General stock only. Per-slip immutable issue header; outstanding state per SKU.
// Bound total batches across all lines to keep the atomic transaction manageable.
export async function postRecoveryTechnicianIssue(store,actor,input){
 assertStore(store);
 if(!Array.isArray(input.lines)||!input.lines.length||input.lines.length>MAX_LINES)fail('Invalid issue line count');
 if(input.customerName!==undefined||input.customerPhone!==undefined||input.callId!==undefined||input.jobRef!==undefined)fail('General stock only; customer/call fields not accepted');
 const seen=new Set();
 const lines=input.lines.map(l=>{const sku=normalizeSku(l.sku);if(seen.has(sku))fail('Duplicate issue part');seen.add(sku);
   return {sku,quantity:safeInt(l.quantity,'issue quantity',1,1000000)};}).sort((a,b)=>a.sku<b.sku?-1:a.sku>b.sku?1:0);
 const c={type:'technicianIssue',operationId:identifier(input.operationId,'operation ID'),
   technicianId:identifier(input.technicianId,'technician ID'),issueDate:date(input.issueDate),
   remarks:field(input.remarks??'','remarks',500,true),lines};
 const slipId='T_'+key(c.operationId);
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
   const tech=await tx.get(path('technicians',c.technicianId));
   if(tech?.active!==true)fail('Active technician required');
   const planned=[];
   for(const line of lines)planned.push(await fifoRead(tx,line,c.issueDate));
   if(planned.reduce((n,p)=>n+p.plan.allocations.length,0)>MAX_FIFO_BATCHES)fail('Total issue batch safety limit exceeded');
   const stamp=store.timestamp(),total=planned.reduce((n,p)=>n+BigInt(p.plan.knownValuePaise),0n).toString();
   const unknownRateQty=planned.reduce((n,p)=>n+p.plan.unknownRateQty,0);
   tx.create(path('technicianIssues',slipId),{...c,slipId,knownValuePaise:total,unknownRateQty,actor:uid,createdAt:stamp});
   for(const p of planned){
     for(const a of p.plan.allocations){
       const b=p.plan.remainingBatches.find(r=>r.batchId===a.batchId);
       tx.update(path('batches',a.batchId),{quantity:b.quantity,updatedAt:stamp});
     }
     const lineId='TL_'+key(JSON.stringify([slipId,p.partId]));
     tx.create(path('technicianOutstanding',lineId),{lineId,slipId,technicianId:c.technicianId,partId:p.partId,
       sku:p.snapshot.sku,issueDate:c.issueDate,issuedQuantity:p.snapshot.quantity,quantity:p.snapshot.quantity,
       allocations:p.plan.allocations,updatedAt:stamp});
     tx.create(path('ledger','L_'+key(JSON.stringify([c.operationId,p.partId]))),{
       type:c.type,partId:p.partId,sku:p.snapshot.sku,quantity:p.snapshot.quantity,beforeQty:p.balance.quantity,
       afterQty:p.after,slipId,technicianId:c.technicianId,operationId:c.operationId,allocations:p.plan.allocations,actor:uid,createdAt:stamp});
     tx.set(path('balances',p.partId),{...p.balance,quantity:p.after,updatedAt:stamp});
   }
   const result={slipId,lineCount:planned.length,knownValuePaise:total,unknownRateQty};
   recordOperation(tx,c,uid,result,stamp);return {...result,replayed:false};
 });
}
// Good/Unused restores original cost/date; Used/Consumed only reduces technician
// balance. Defective old-part intake is intentionally refused until separately linked
// claim workflow exists, avoiding a second deduction of the consumed good part.
export async function postRecoveryTechnicianReturn(store,actor,input){
 assertStore(store);
 const sku=normalizeSku(input.sku),partId=partDocumentId(sku);
 if(!['Good / Unused','Used / Consumed'].includes(input.disposition))fail('Old customer defective intake needs separate linked workflow');
 const c={type:'technicianReturn',operationId:identifier(input.operationId,'operation ID'),sku,
   technicianId:identifier(input.technicianId,'technician ID'),slipId:identifier(input.slipId,'issue slip ID'),
   disposition:input.disposition,quantity:safeInt(input.quantity,'return quantity',1,1000000),
   returnDate:date(input.returnDate),remarks:field(input.remarks??'','remarks',500,true)};
 const lineId='TL_'+key(JSON.stringify([c.slipId,partId]));
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
   const line=await tx.get(path('technicianOutstanding',lineId));
   if(!line||line.technicianId!==c.technicianId||line.sku!==sku||line.partId!==partId||line.slipId!==c.slipId)fail('Matching outstanding issue required');
   if(c.returnDate<line.issueDate)fail('Return date before issue date');
   if(!Array.isArray(line.allocations)||line.allocations.some(a=>a.issueDate!==line.issueDate)||line.allocations.reduce((n,a)=>n+a.quantity,0)!==line.quantity)fail('Outstanding allocations inconsistent');
   const plan=planTechnicianDisposition({allocations:line.allocations,quantity:c.quantity,type:c.disposition});
   const balance=balanceFor(await tx.get(path('balances',partId)),sku);
   const restores=[];
   if(plan.restoreToStore.length){
     const rows=await tx.activeBatches(partId,MAX_FIFO_BATCHES+1);
     if(rows.length>MAX_FIFO_BATCHES||rows.reduce((n,b)=>safeInt(n+b.quantity,'batch sum'),0)!==balance.quantity)fail('Store batch total inconsistent or over safety limit');
     for(const a of plan.restoreToStore){
       const b=await tx.get(path('batches',a.batchId));
       if(!b||b.partId!==partId||b.sku!==sku||b.batchId!==a.batchId||b.inwardDate!==a.inwardDate||b.sequence!==a.sequence||b.fixedRatePaise!==a.fixedRatePaise)fail('Original batch identity or historical rate mismatch');
       restores.push({id:a.batchId,quantity:safeInt(b.quantity+a.quantity,'restored batch quantity',1,1000000)});
     }
   }
   const added=c.disposition==='Good / Unused'?c.quantity:0;
   const after=safeInt(balance.quantity+added,'resulting stock',0,1000000000),stamp=store.timestamp();
   for(const r of restores)tx.update(path('batches',r.id),{quantity:r.quantity,updatedAt:stamp});
   if(added)tx.set(path('balances',partId),{...balance,quantity:after,updatedAt:stamp});
   const outstandingQty=line.quantity-c.quantity;
   tx.update(path('technicianOutstanding',lineId),{quantity:outstandingQty,allocations:plan.remaining,updatedAt:stamp});
   const returnId='TR_'+key(c.operationId);
   tx.create(path('technicianReturns',returnId),{...c,returnId,lineId,partId,allocations:plan.disposed,
     beforeOutstanding:line.quantity,afterOutstanding:outstandingQty,actor:uid,createdAt:stamp});
   tx.create(path('ledger','L_'+key(JSON.stringify([c.operationId,partId]))),{
     ...c,partId,returnId,beforeQty:balance.quantity,afterQty:after,allocations:plan.disposed,actor:uid,createdAt:stamp});
   const result={returnId,outstandingQty,storeQty:after,restoredQty:added,consumedQty:plan.consumedQuantity};
   recordOperation(tx,c,uid,result,stamp);return {...result,replayed:false};
 });
}
// R41: customer-replaced OLD part only. A previously posted consumption
// establishes the maximum eligible quantity. No good stock/technician writes here.
export async function postRecoveryDefectiveIntake(store,actor,input){
 assertStore(store);
 if(input.source!=='customer-replaced-old-part')fail('Only customer-replaced old defective parts allowed');
 const oldSku=normalizeSku(input.oldSku),partId=partDocumentId(oldSku);
 const c={type:'defectiveIntake',operationId:identifier(input.operationId,'operation ID'),
   consumptionId:identifier(input.consumptionId,'consumption return ID'),technicianId:identifier(input.technicianId,'technician ID'),
   source:input.source,oldSku,quantity:safeInt(input.quantity,'defective quantity',1,1000000),
   arrivalDate:date(input.arrivalDate),warrantyType:field(input.warrantyType,'warranty type',80),
   condition:field(input.condition,'condition',160),reference:field(input.reference,'receipt reference',160),
   expectedClaimPaise:input.expectedClaimPaise===null?null:safeInt(input.expectedClaimPaise,'expected claim'),
   remarks:field(input.remarks??'','remarks',500,true)};
 const claimId='D_'+key(c.operationId);
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
   const used=await tx.get(path('technicianReturns',c.consumptionId));
   if(!used||used.disposition!=='Used / Consumed'||used.technicianId!==c.technicianId||used.returnId!==c.consumptionId)fail('Matching consumed return required');
   if(c.arrivalDate<used.returnDate)fail('Defective receipt predates consumption');
   const cap=safeInt(used.quantity,'consumed quantity',1,1000000);
   const linked=await tx.get(path('defectiveLinks',c.consumptionId));
   if(linked&&linked.consumptionId!==c.consumptionId)fail('Consumption link identity mismatch');
   const before=linked?safeInt(linked.quantity,'linked quantity',0,cap):0;
   if(before+c.quantity>cap)fail('Defective receipt exceeds linked consumed quantity');
   const master=await tx.get(path('masters',partId));
   if(!master||master.sku!==oldSku)fail('Old part must have a matching master');
   const valuation=master.fixedRatePaise===null||master.fixedRatePaise===undefined?null:safeInt(master.fixedRatePaise,'old part fixed-rate valuation');
   const stamp=store.timestamp();
   const status='Defective Part Received';
   tx.create(path('defectiveClaims',claimId),{...c,claimId,partId,issuedSku:used.sku,slipId:used.slipId,
     fixedRatePaise:valuation,valuationBasis:valuation===null?'unknown':'old-part master fixed rate at receipt',
     status,physicalLocation:'store',lastStatusDate:c.arrivalDate,revision:0,receivedCreditPaise:null,outcome:null,actor:uid,createdAt:stamp});
   tx.set(path('defectiveLinks',c.consumptionId),{consumptionId:c.consumptionId,quantity:before+c.quantity,updatedAt:stamp});
   tx.create(path('defectiveEvents','E_'+key(c.operationId)),{claimId,type:c.type,from:null,to:status,actor:uid,operationId:c.operationId,eventDate:c.arrivalDate,createdAt:stamp});
   const result={claimId,status,linkedQuantity:before+c.quantity};recordOperation(tx,c,uid,result,stamp);return {...result,replayed:false};
 });
}
// Strict candidate workflow. Status actions only capture evidence, never post cash.
// Rejected warranty skips all CN statuses and closes only with recorded disposition.
export async function advanceRecoveryDefectiveClaim(store,actor,input){
 assertStore(store);
 const to=input.to;
 if(!DEFECTIVE_STATUSES.includes(to))fail('Invalid claim status');
 const eventDate=date(input.eventDate),details=input.details??{};
 const c={type:'defectiveStatus',operationId:identifier(input.operationId,'operation ID'),
   claimId:identifier(input.claimId,'claim ID'),expectedRevision:safeInt(input.expectedRevision,'claim revision'),
   to,eventDate,remarks:field(input.remarks??'','remarks',500,true),details:{}};
 const requiredText=(k,max=160)=>{c.details[k]=field(details[k],k,max)};
 if(to==='Verified / Approved')requiredText('verificationReference');
 if(to==='SR Number Updated')requiredText('srNumber');
 if(to==='DPR Created'){requiredText('dprNumber');c.details.dprDate=date(details.dprDate);if(c.details.dprDate>eventDate)fail('DPR date after status date');}
 if(to==='Ready for Dispatch')requiredText('boxNumber');
 if(to==='Sent to Company'){requiredText('courier');requiredText('awb');}
 if(to==='Company Received')requiredText('companyReceiptReference');
 if(to==='Warranty Approved'||to==='Warranty Rejected')requiredText('warrantyDecisionReference');
 if(to==='Warranty Rejected')requiredText('rejectionReason',500);
 if(to==='Credit Note Received'){
   requiredText('cnNumber');c.details.cnDate=date(details.cnDate);
   if(c.details.cnDate>eventDate)fail('CN date after status date');
   c.details.receivedCreditPaise=safeInt(details.receivedCreditPaise,'actual CN amount',1);
 }
 if(to==='Credit Note Verified')requiredText('cnVerificationReference');
 if(to==='Credit Note Adjusted')requiredText('cnAdjustmentReference');
 if(to==='Closed'){
   const disposition=details.disposition;
   if(!['company retained','returned to store','returned to technician','documented disposal'].includes(disposition))fail('Recorded physical disposition required');
   c.details.disposition=disposition;requiredText('dispositionReference');
 }
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
   const claim=await tx.get(path('defectiveClaims',c.claimId));
   if(!claim||claim.claimId!==c.claimId)fail('Claim not found');
   if(claim.revision!==c.expectedRevision)fail('Stale claim revision; refresh');
   if(!nextClaimStatuses(claim.status).includes(to))fail('Invalid claim status transition');
   if(eventDate<claim.lastStatusDate)fail('Status date precedes previous event');
   const stamp=store.timestamp(),revision=safeInt(claim.revision+1,'new revision');
   const patch={...c.details,status:to,lastStatusDate:eventDate,revision,updatedAt:stamp,updatedBy:uid};
   if(to==='Sent to Company')patch.physicalLocation='in-transit';
   if(to==='Company Received')patch.physicalLocation='company';
   if(to==='Warranty Approved')patch.outcome='approved';
   if(to==='Warranty Rejected')patch.outcome='rejected';
   if(to==='Closed'){
     if(claim.outcome==='rejected'&&claim.receivedCreditPaise!==null)fail('Rejected claim cannot have received credit');
     if(claim.outcome==='approved'&&(!Number.isSafeInteger(claim.receivedCreditPaise)||claim.receivedCreditPaise<=0))fail('Approved close requires actual CN');
     patch.physicalLocation=c.details.disposition==='returned to store'?'store':c.details.disposition;
   }
   tx.update(path('defectiveClaims',c.claimId),patch);
   tx.create(path('defectiveEvents','E_'+key(c.operationId)),{...c,from:claim.status,revision,actor:uid,createdAt:stamp});
   const result={claimId:c.claimId,status:to,revision};recordOperation(tx,c,uid,result,stamp);return {...result,replayed:false};
 });
}
// Separate claim/physical-stock totals. Expected amounts are not actual received credits.
export function summarizeRecoveryClaims(claims){
 if(!Array.isArray(claims))fail('Claims required');
 const seen=new Set();
 let pendingQty=0,expected=0n,unknownExpectedQty=0,received=0n,physicalStoreQty=0,rejectedQty=0;
 for(const c of claims){
   const id=identifier(c.claimId,'claim ID');if(seen.has(id))fail('Duplicate claim');seen.add(id);
   if(!DEFECTIVE_STATUSES.includes(c.status))fail('Invalid status');
   const qty=safeInt(c.quantity,'claim quantity',1,1000000);
   if(c.physicalLocation==='store')physicalStoreQty=safeInt(physicalStoreQty+qty,'physical quantity');
   if(c.outcome==='rejected')rejectedQty=safeInt(rejectedQty+qty,'rejected quantity');
   if(c.receivedCreditPaise!==null){
     if(c.outcome!=='approved')fail('Received credit without approved warranty');
     received+=BigInt(safeInt(c.receivedCreditPaise,'received CN',1));
   }
   if(c.outcome!=='rejected'&&c.status!=='Closed'&&c.receivedCreditPaise===null){
     pendingQty=safeInt(pendingQty+qty,'pending quantity');
     if(c.expectedClaimPaise===null)unknownExpectedQty=safeInt(unknownExpectedQty+qty,'unknown expected quantity');
     else expected+=BigInt(safeInt(c.expectedClaimPaise,'expected claim'));
   }
 }
 return {pendingQty,pendingExpectedPaise:expected.toString(),unknownExpectedQty,receivedCreditPaise:received.toString(),physicalStoreQty,rejectedQty};
}
// R42: physical-count adjustment with stale-balance guard and mandatory evidence.
// Positive corrections use explicit historical rate/date (null if unavailable).
// Damaged new stock is removed from the identified batch, never from the CN register.

export async function postRecoveryAdjustment(store,actor,input){
 assertStore(store);
 const sku=normalizeSku(input.sku),partId=partDocumentId(sku),reason=input.reason;
 if(!ADJUSTMENT_REASONS.includes(reason))fail('Approved adjustment reason required');
 const before=safeInt(input.expectedQuantity,'expected system quantity',0,1000000000),
   physical=safeInt(input.physicalQuantity,'counted physical quantity',0,1000000000),delta=physical-before;
 if(!delta||Math.abs(delta)>1000000)fail('Non-zero bounded correction required');
 if(['Missing Stock','Damaged Store Stock'].includes(reason)&&delta>0)fail('Loss or damage cannot increase stock');
 const countDate=date(input.countDate);
 const c={type:'stockAdjustment',operationId:identifier(input.operationId,'operation ID'),sku,reason,before,physical,countDate,
   evidence:field(input.evidence,'adjustment evidence',160),remarks:field(input.remarks,'adjustment remarks',500)};
 if(delta>0){
   c.inwardDate=input.inwardDate===null?null:date(input.inwardDate);
   if(c.inwardDate!==null&&c.inwardDate>countDate)fail('Correction batch date after count date');
   c.fixedRatePaise=input.fixedRatePaise===null?null:safeInt(input.fixedRatePaise,'historical adjustment rate');
 }
 if(reason==='Damaged Store Stock')c.affectedBatchId=identifier(input.affectedBatchId,'damaged batch ID');
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
   const master=await tx.get(path('masters',partId));
   if(master?.active!==true||master.sku!==sku)fail('Active matching master required');
   const balance=balanceFor(await tx.get(path('balances',partId)),sku);
   if(balance.quantity!==before)fail('Stale physical count; recount');
   const rows=await tx.activeBatches(partId,MAX_FIFO_BATCHES+1);
   if(rows.length>MAX_FIFO_BATCHES||rows.some(b=>b.partId!==partId||b.sku!==sku||b.quantity<=0)||rows.reduce((n,b)=>safeInt(n+b.quantity,'batch sum'),0)!==before)fail('Batch reconciliation required');
   let allocations=[],newBatch=null;
   if(delta>0){
     if(rows.length>=MAX_FIFO_BATCHES)fail('FIFO batch safety limit exceeded');
     newBatch={batchId:'B_'+key(c.operationId),sku,partId,quantity:delta,inwardDate:c.inwardDate,fixedRatePaise:c.fixedRatePaise,sequence:balance.nextSequence};
   }else if(reason==='Damaged Store Stock'){
     const b=rows.find(r=>r.batchId===c.affectedBatchId);
     if(!b||b.quantity< -delta||b.inwardDate!==null&&b.inwardDate>countDate)fail('Identified damaged batch insufficient or dated after count');
     allocations=[{batchId:b.batchId,sku,quantity:-delta,inwardDate:b.inwardDate,fixedRatePaise:b.fixedRatePaise,sequence:b.sequence}];
   }else{
     allocations=planFifoIssue({sku,quantity:-delta,batches:rows,issueDate:countDate}).allocations;
   }
   const stamp=store.timestamp(),adjustmentId='A_'+key(c.operationId);
   if(newBatch)tx.create(path('batches',newBatch.batchId),{...newBatch,adjustmentId,actor:uid,createdAt:stamp});
   for(const a of allocations){
     const b=rows.find(r=>r.batchId===a.batchId);
     tx.update(path('batches',a.batchId),{quantity:b.quantity-a.quantity,updatedAt:stamp});
   }
   const history={...c,partId,adjustmentId,delta,afterQty:physical,allocations,newBatchId:newBatch?.batchId??null,actor:uid,createdAt:stamp};
   tx.create(path('adjustments',adjustmentId),history);
   tx.create(path('ledger','L_'+key(JSON.stringify([c.operationId,partId]))),history);
   tx.set(path('balances',partId),{...balance,quantity:physical,nextSequence:newBatch?safeInt(balance.nextSequence+1,'next sequence',1):balance.nextSequence,updatedAt:stamp});
   const result={adjustmentId,beforeQty:before,afterQty:physical,delta};
   recordOperation(tx,c,uid,result,stamp);return {...result,replayed:false};
 });
}
// R28/R44 company asset inventory, entirely separate from spare-part stock.

const assetKey=code=>'AS_'+key(normalizeSku(code));
const assetCount=(v,label)=>safeInt(v,label,0,1000000000);
const usableCondition=v=>{const normalized=typeof v==='string'?['New','Good','Serviceable'].find(c=>c.toLowerCase()===v.trim().toLowerCase()):undefined;if(!normalized)fail('Usable asset condition required');return normalized;};
function assetBalance(a,assetId){
 if(!a||a.assetId!==assetId||assetKey(a.code)!==assetId)fail('Asset identity mismatch');
 for(const f of ['quantity','availableQty','assignedQty','damagedQty','lostQty'])assetCount(a[f],f);
 if(a.availableQty+a.assignedQty+a.damagedQty+a.lostQty!==a.quantity)fail('Asset balance mismatch');
 if(a.serial!==null&&a.quantity!==1)fail('Serialized asset must be unique');
 return a;
}
// Register value in integer paise; optional unknown value/deposit remains null.
export async function registerRecoveryAsset(store,actor,input){
 assertStore(store);
 const code=normalizeSku(input.code),assetId=assetKey(code);
 const category=input.category;
 if(!ASSET_CATEGORIES.includes(category))fail('Invalid asset category');
 const serial=input.serial===null||input.serial===''?null:normalizeSku(input.serial);
 const quantity=safeInt(input.quantity,'initial asset quantity',1,1000000);
 if(serial!==null&&quantity!==1)fail('Serialized asset quantity must be one');
 const c={type:'assetRegister',operationId:identifier(input.operationId,'operation ID'),code,
  name:field(input.name,'asset name',160),category,serial,quantity,
  unitValuePaise:input.unitValuePaise===null?null:safeInt(input.unitValuePaise,'asset unit value'),
  depositPaise:input.depositPaise===null?null:safeInt(input.depositPaise,'deposit per unit'),
  registeredDate:date(input.registeredDate),condition:usableCondition(input.condition),
  reference:field(input.reference,'registration reference',160),remarks:field(input.remarks??'','remarks',500,true)};
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
   if(await tx.get(path('assets',assetId)))fail('Asset code already registered');
   const serialId=serial===null?null:'SER_'+key(serial);
   if(serialId&&await tx.get(path('assetSerials',serialId)))fail('Asset serial already registered');
   const stamp=store.timestamp();
   tx.create(path('assets',assetId),{...c,assetId,active:true,availableQty:quantity,assignedQty:0,damagedQty:0,lostQty:0,lastEventDate:c.registeredDate,actor:uid,createdAt:stamp});
   if(serialId)tx.create(path('assetSerials',serialId),{assetId,serial,createdAt:stamp});
   tx.create(path('assetEvents','AE_'+key(c.operationId)),{...c,assetId,actor:uid,createdAt:stamp});
   const result={assetId,availableQty:quantity};recordOperation(tx,c,uid,result,stamp);return {...result,replayed:false};
 });
}
// Additional untagged units may be received only at the same registered valuation;
// different valuation needs a distinct asset lot/code, preserving prior history.
export async function receiveRecoveryAssetUnits(store,actor,input){
 assertStore(store);
 const code=normalizeSku(input.code),assetId=assetKey(code);
 const c={type:'assetReceive',operationId:identifier(input.operationId,'operation ID'),code,
  quantity:safeInt(input.quantity,'received quantity',1,1000000),eventDate:date(input.eventDate),
  unitValuePaise:input.unitValuePaise===null?null:safeInt(input.unitValuePaise,'asset unit value'),
  condition:usableCondition(input.condition),reference:field(input.reference,'receipt reference',160),remarks:field(input.remarks??'','remarks',500,true)};
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
   const a=assetBalance(await tx.get(path('assets',assetId)),assetId);
   if(a.active!==true||a.serial!==null)fail('Only active untagged asset may receive additional units');
   if(c.unitValuePaise!==a.unitValuePaise)fail('New valuation requires distinct asset code');
   if(c.eventDate<a.lastEventDate)fail('Backdated asset event');
   const quantity=assetCount(a.quantity+c.quantity,'total quantity'),availableQty=assetCount(a.availableQty+c.quantity,'available quantity'),stamp=store.timestamp();
   tx.update(path('assets',assetId),{quantity,availableQty,lastEventDate:c.eventDate,updatedAt:stamp});
   tx.create(path('assetEvents','AE_'+key(c.operationId)),{...c,assetId,actor:uid,beforeAvailable:a.availableQty,afterAvailable:availableQty,createdAt:stamp});
   const result={assetId,availableQty};recordOperation(tx,c,uid,result,stamp);return {...result,replayed:false};
 });
}
export async function issueRecoveryAsset(store,actor,input){
 assertStore(store);
 const code=normalizeSku(input.code),assetId=assetKey(code);
 const c={type:'assetIssue',operationId:identifier(input.operationId,'operation ID'),code,
  technicianId:identifier(input.technicianId,'technician ID'),quantity:safeInt(input.quantity,'issue quantity',1,1000000),
  issueDate:date(input.issueDate),condition:usableCondition(input.condition),
  reference:field(input.reference,'issue reference',160),remarks:field(input.remarks??'','remarks',500,true)};
 const assignmentId='AA_'+key(c.operationId);
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
   const a=assetBalance(await tx.get(path('assets',assetId)),assetId);
   const technician=await tx.get(path('technicians',c.technicianId));
   if(a.active!==true||technician?.active!==true)fail('Active asset and technician required');
   if(c.issueDate<a.lastEventDate)fail('Backdated asset event');
   if(c.quantity>a.availableQty)fail('Insufficient available asset quantity');
   const availableQty=a.availableQty-c.quantity,assignedQty=assetCount(a.assignedQty+c.quantity,'assigned quantity'),stamp=store.timestamp();
   tx.create(path('assetAssignments',assignmentId),{...c,assignmentId,assetId,name:a.name,category:a.category,serial:a.serial,
     unitValuePaise:a.unitValuePaise,depositPaise:a.depositPaise,outstandingQty:c.quantity,returnedQty:0,damagedQty:0,lostQty:0,status:'with technician',actor:uid,createdAt:stamp});
   tx.update(path('assets',assetId),{availableQty,assignedQty,lastEventDate:c.issueDate,updatedAt:stamp});
   tx.create(path('assetEvents','AE_'+key(c.operationId)),{...c,assetId,assignmentId,actor:uid,beforeAvailable:a.availableQty,afterAvailable:availableQty,createdAt:stamp});
   const result={assetId,assignmentId,availableQty,assignedQty};recordOperation(tx,c,uid,result,stamp);return {...result,replayed:false};
 });
}
// Good return increases availability. Damage/loss closes custody and remains
// separately recorded, never silently returned to usable stock or to spare parts.
export async function returnRecoveryAsset(store,actor,input){
 assertStore(store);
 const disposition=input.disposition;
 if(!['returned','damaged','lost'].includes(disposition))fail('Invalid asset disposition');
 const c={type:'assetReturn',operationId:identifier(input.operationId,'operation ID'),assignmentId:identifier(input.assignmentId,'assignment ID'),
   technicianId:identifier(input.technicianId,'technician ID'),quantity:safeInt(input.quantity,'return quantity',1,1000000),disposition,
   eventDate:date(input.eventDate),condition:disposition==='returned'?usableCondition(input.condition):field(input.condition,'return condition',160),
   reference:field(input.reference,'return evidence',160),remarks:field(input.remarks??'','remarks',500,disposition==='returned')};
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
   const assignment=await tx.get(path('assetAssignments',c.assignmentId));
   if(!assignment||assignment.assignmentId!==c.assignmentId||assignment.technicianId!==c.technicianId)fail('Matching asset assignment required');
   const a=assetBalance(await tx.get(path('assets',assignment.assetId)),assignment.assetId);
   for(const f of ['quantity','outstandingQty','returnedQty','damagedQty','lostQty'])assetCount(assignment[f],f);
   if(assignment.outstandingQty+assignment.returnedQty+assignment.damagedQty+assignment.lostQty!==assignment.quantity||
      assignment.unitValuePaise!==a.unitValuePaise||assignment.serial!==a.serial)fail('Assignment balance/provenance mismatch');
   if(c.eventDate<assignment.issueDate||c.eventDate<a.lastEventDate)fail('Backdated asset event');
   if(c.quantity>assignment.outstandingQty||c.quantity>a.assignedQty)fail('Return exceeds outstanding asset quantity');
   const outstandingQty=assignment.outstandingQty-c.quantity,assignedQty=a.assignedQty-c.quantity;
   const returnedQty=assignment.returnedQty+(disposition==='returned'?c.quantity:0);
   const damagedQty=assignment.damagedQty+(disposition==='damaged'?c.quantity:0);
   const lostQty=assignment.lostQty+(disposition==='lost'?c.quantity:0);
   const availableQty=a.availableQty+(disposition==='returned'?c.quantity:0),stamp=store.timestamp();
   const status=outstandingQty?'with technician':lostQty?'lost':damagedQty?'damaged':'returned';
   tx.update(path('assetAssignments',c.assignmentId),{outstandingQty,returnedQty,damagedQty,lostQty,status,lastReturnDate:c.eventDate,updatedAt:stamp});
   tx.update(path('assets',a.assetId),{availableQty,assignedQty,damagedQty:a.damagedQty+(disposition==='damaged'?c.quantity:0),lostQty:a.lostQty+(disposition==='lost'?c.quantity:0),lastEventDate:c.eventDate,updatedAt:stamp});
   tx.create(path('assetEvents','AE_'+key(c.operationId)),{...c,assetId:a.assetId,actor:uid,beforeOutstanding:assignment.outstandingQty,afterOutstanding:outstandingQty,beforeAvailable:a.availableQty,afterAvailable:availableQty,createdAt:stamp});
   const result={assetId:a.assetId,assignmentId:c.assignmentId,outstandingQty,availableQty,status};recordOperation(tx,c,uid,result,stamp);return {...result,replayed:false};
 });
}
// Adapter for a trusted Admin Firestore instance. Caller supplies verified project ID
// from the server's configured Firebase app and a serverTimestamp factory.
// No client permission is sufficient to invoke these functions; endpoint/auth work pending.
export function createRecoveryAdminStore({db,projectId,serverTimestamp}){
 if(!projectIds.has(projectId)||!db||typeof db.runTransaction!=='function'||typeof serverTimestamp!=='function')fail('Invalid development Admin Firestore');
 // Bind the app project when SDK supplies it. Actual adapter integration is pending emulator tests.
 if(db.projectId!==projectId)fail('Firestore project mismatch');
 return Object.freeze({projectId,timestamp:serverTimestamp,runTransaction:fn=>db.runTransaction(raw=>fn({
   async get(p){const snap=await raw.get(db.doc(p));return snap.exists?snap.data():null;},
   async activeBatches(partId,limit){
     const snap=await raw.get(db.collection(ROOT+'/batches').where('partId','==',partId).where('quantity','>',0).limit(limit));
     return snap.docs.map(d=>{const row=d.data();if(d.id!==row.batchId)fail('Batch document ID mismatch');return row;});
   },
   async scan(kind,limit){
     if(!/^[A-Za-z]+$/.test(kind)||!Number.isSafeInteger(limit)||limit<1||limit>10001)fail('Invalid collection scan');
     const snap=await raw.get(db.collection(ROOT+'/'+kind).limit(limit));
     return snap.docs.map(d=>({id:d.id,data:d.data()}));
   },
   async allBatches(partId,limit){
     const snap=await raw.get(db.collection(ROOT+'/batches').where('partId','==',partId).limit(limit));
     return snap.docs.map(d=>d.data());
   },
   create(p,d){raw.create(db.doc(p),d);},set(p,d){raw.set(db.doc(p),d);},update(p,d){raw.update(db.doc(p),d);}
 }))});
}

export function masterCreateCommand(input){
 const kind=input.kind;
 let record,id;
 if(kind==='masters'){record=validateRecoveryPart(input.record);id=partDocumentId(record.sku);}
 else if(kind==='suppliers'||kind==='technicians'){
   id=identifier(input.record.id,'master ID');
   record={id,name:field(input.record.name,'name',160),phone:field(input.record.phone??'','phone',50,true),active:true};
   if(kind==='suppliers')record.address=field(input.record.address??'','address',500,true);
 }else fail('Invalid master kind');
 return {type:'masterCreate',operationId:identifier(input.operationId,'operation ID'),kind,id,record};
}
export async function postRecoveryMasterCreate(store,actor,input){
 assertStore(store);const c=masterCreateCommand(input);
 return store.runTransaction(async tx=>{
   const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
   if(await tx.get(path(c.kind,c.id)))fail('Master already exists; no overwrite');
   const stamp=store.timestamp(),result={kind:c.kind,id:c.id};
   tx.create(path(c.kind,c.id),{...c.record,revision:0,createdAt:stamp,actor:uid});
   tx.create(path('masterEvents','M_'+key(c.operationId)),{...result,action:'create',actor:uid,operationId:c.operationId,createdAt:stamp});
   recordOperation(tx,c,uid,result,stamp);
   return {...result,replayed:false};
 });
}
export async function verifyRecoveryImportAdmin(store,actor){
 assertStore(store);return store.runTransaction(tx=>assertRecoveryAdmin(tx,actor));
}

// Revisioned master maintenance. No physical deletes; immutable identity, historical
// receipt/batch valuation, existing custody and append-only audit are preserved.
export function masterView(kind,id,record){
 if(!record||typeof record.active!=='boolean')fail('Invalid master state');
 const c=masterCreateCommand({operationId:'VIEW',kind,record});
 if(c.id!==id)fail('Master identity mismatch');
 return {...c.record,active:record.active,revision:safeInt(record.revision??0,'master revision')};
}
export async function postRecoveryMasterUpdate(store,actor,input){
 assertStore(store);
 const {kind,record}=input;
 if(!record||typeof record!=='object'||Array.isArray(record)||typeof input.active!=='boolean')fail('Master record and active flag required');
 const keys=kind==='masters'?['sku','name','brand','category','location','minStock','maxStock','reorderLevel','fixedRatePaise']:kind==='suppliers'?['id','name','phone','address']:kind==='technicians'?['id','name','phone']:[];
 if(!keys.length||Object.keys(record).some(k=>!keys.includes(k)))fail('Unexpected master fields');
 const base=masterCreateCommand({operationId:input.operationId,kind,record});
 const target=kind==='masters'?partDocumentId(input.key):identifier(input.key,'master ID');
 if(base.id!==target)fail('Master identity cannot change');
 const c={type:'masterUpdate',operationId:base.operationId,kind,id:target,expectedRevision:safeInt(input.expectedRevision,'expected master revision'),reason:field(input.reason,'change reason',500),record:{...base.record,active:input.active}};
 return store.runTransaction(async tx=>{
  const uid=await assertRecoveryAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
  const row=await tx.get(path(kind,target));if(!row)fail('Master not found');
  const before=masterView(kind,target,row);if(before.revision!==c.expectedRevision)fail('Stale master revision; refresh');
  const revision=safeInt(before.revision+1,'new revision'),after={...c.record,revision};
  if(JSON.stringify({...before,revision})===JSON.stringify(after))fail('No master change');
  async function has(kind,predicate){
   const rows=await tx.scan(kind,10001);if(!Array.isArray(rows)||rows.length>10000)fail('Custody check exceeds safe limit; do not deactivate');
   return rows.some(({data})=>predicate(data));
  }
  if(before.active&&!after.active){
   if(kind==='masters'){
    const balance=await tx.get(path('balances',target)),batches=await tx.activeBatches(target,MAX_FIFO_BATCHES+1);
    if(batches.length||balance&&balanceFor(balance,before.sku).quantity!==0)fail('Part still has store stock');
    if(await has('technicianOutstanding',r=>r.partId===target&&r.quantity!==0))fail('Part still with technician');
    if(await has('defectiveClaims',r=>r.partId===target&&(r.status!=='Closed'||r.physicalLocation==='store')))fail('Part has unresolved or in-store defective stock');
   }else if(kind==='technicians'){
    if(await has('technicianOutstanding',r=>r.technicianId===target&&r.quantity!==0))fail('Technician has outstanding parts');
    if(await has('assetAssignments',r=>r.technicianId===target&&r.outstandingQty!==0))fail('Technician has outstanding assets');
    if(await has('defectiveClaims',r=>r.technicianId===target&&r.status!=='Closed'))fail('Technician has unresolved defective claims');
   }
  }
  const stamp=store.timestamp(),result={kind,id:target,revision,active:after.active};
  tx.update(path(kind,target),{...after,updatedAt:stamp,updatedBy:uid});
  tx.create(path('masterEvents','M_'+key(c.operationId)),{kind,id:target,action:'update',before,after,reason:c.reason,revision,actor:uid,operationId:c.operationId,createdAt:stamp});
  recordOperation(tx,c,uid,result,stamp);return {...result,replayed:false};
 });
}
