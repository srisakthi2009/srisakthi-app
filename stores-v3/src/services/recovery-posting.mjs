// Trusted-server candidate only. Never bundle this into browser/Android code.
// Storage transaction contract: all reads before writes, atomic commit with retry.
// No Firebase initialization, deployment, or production project access here.
import {createHash} from 'node:crypto';
import {normalizeSku,partDocumentId} from './part-model.mjs';
import {createInwardBatch,planFifoIssue,resolvePurchaseLine} from './recovery-stock-model.mjs';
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
   create(p,d){raw.create(db.doc(p),d);},set(p,d){raw.set(db.doc(p),d);},update(p,d){raw.update(db.doc(p),d);}
 }))});
}
