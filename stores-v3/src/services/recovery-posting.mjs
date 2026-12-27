// Trusted-server candidate only. Never bundle this into browser/Android code.
// Storage transaction contract: all reads before writes, atomic commit with retry.
// No Firebase initialization, deployment, or production project access here.
import {createHash} from 'node:crypto';
import {normalizeSku,partDocumentId} from './part-model.mjs';
import {createInwardBatch,planFifoIssue,resolvePurchaseLine,planTechnicianDisposition} from './recovery-stock-model.mjs';
const ORG='organizations/sri-sakthi-electronics';
export const ROOT=ORG+'/recoveryV1/core';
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
function purchaseCommand(input){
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
   remarks:field(input.remarks??'','remarks',500,true),lines:normalized};
}
function issueCommand(input){
 return {type:'stockOut',operationId:identifier(input.operationId,'operation ID'),sku:normalizeSku(input.sku),
   quantity:safeInt(input.quantity,'quantity',1,1000000),issueDate:date(input.issueDate),
   reference:field(input.reference,'reference',160),remarks:field(input.remarks??'','remarks',500,true)};
}
async function assertAdmin(tx,actor){
 // actor must come from verified server auth, NOT caller JSON.
 const uid=identifier(actor?.uid,'verified UID');
 if(actor.provider!=='password')fail('Password-authenticated admin required');
 const member=await tx.get(ORG+'/members/'+uid);
 if(member?.active!==true||member.role!=='admin')fail('Active admin required');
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
   const uid=await assertAdmin(tx,actor), replay=await checkOperation(tx,c,uid);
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
   const uid=await assertAdmin(tx,actor),replay=await checkOperation(tx,c,uid);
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
export async function postRecoveryOpening(store,actor,input){
 assertStore(store);
 const sku=normalizeSku(input.sku),partId=partDocumentId(sku);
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
 const c={type:'opening',operationId:identifier(input.operationId,'operation ID'),sku,quantity,countDate,source,
   reference:field(input.reference,'opening evidence reference',160),batches};
 return store.runTransaction(async tx=>{
   const uid=await assertAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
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
   const uid=await assertAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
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
   const uid=await assertAdmin(tx,actor),replay=await checkOperation(tx,c,uid);if(replay)return replay;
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
   async allBatches(partId,limit){
     const snap=await raw.get(db.collection(ROOT+'/batches').where('partId','==',partId).limit(limit));
     return snap.docs.map(d=>d.data());
   },
   create(p,d){raw.create(db.doc(p),d);},set(p,d){raw.set(db.doc(p),d);},update(p,d){raw.update(db.doc(p),d);}
 }))});
}
