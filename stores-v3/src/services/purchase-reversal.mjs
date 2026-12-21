// Stage 4.9: compensating stock OUT, no ledger deletion and no production access.
import {doc,runTransaction,serverTimestamp} from 'firebase/firestore';
import {partDocumentId} from './part-model.mjs';
import {validateStockRequest,nextStockBalance} from './stock-model.mjs';
const ORG='sri-sakthi-electronics';
function guard(db,uid,id){
 if(!['srisakthi-stores-dev','demo-stores-v3'].includes(db.app.options.projectId))throw Error('Non-development database refused');
 if(!uid)throw Error('Login required');
 if(typeof id!=='string'||!id.startsWith('R_')||id.includes('/')||id.length>240)throw Error('Invalid receipt ID');
}
function receipt(db,id){return doc(db,'organizations',ORG,'receipts',id)}
function counters(r){if(!Number.isSafeInteger(r.lineCount)||!Number.isSafeInteger(r.postedCount)||r.postedCount<0||r.postedCount>r.lineCount||r.lineCount>1000)throw Error('Unsupported receipt schema')}
function reversed(r){counters(r);if(!Number.isSafeInteger(r.reversedCount)||r.reversedCount<0||r.reversedCount>r.postedCount)throw Error('Invalid reversal counters')}
function validateReason(reason){const v=typeof reason==='string'?reason.trim():'';if(!v||[...v].length>160||/[\u0000-\u001f\u007f]/.test(v))throw Error('Cancellation reason required (max 160 characters)');return v}
export async function beginPurchaseCancellation(db,uid,{receiptId,reason},check=()=>{}){
 guard(db,uid,receiptId);const why=validateReason(reason),ref=receipt(db,receiptId);check();
 return runTransaction(db,async tx=>{check();const s=await tx.get(ref);if(!s.exists())throw Error('Receipt missing');const r=s.data();counters(r);
 if(['reversing','cancelled'].includes(r.status)){if(r.cancelReason!==why)throw Error('Cancellation reason conflict');return {replayed:true,status:r.status}}
 if(!['draft','finalized'].includes(r.status))throw Error('Receipt status invalid');
 check();tx.update(ref,{status:'reversing',cancelReason:why,cancelStartedBy:uid,cancelStartedAt:serverTimestamp(),reversedCount:0,lastReversedId:''});return {replayed:false,status:'reversing'};
 });
}
export async function reversePurchaseLine(db,uid,{receiptId,sku,operationId},check=()=>{}){
 guard(db,uid,receiptId);
 if(typeof operationId!=='string'||!/^M_[a-f0-9]{32}$/.test(operationId))throw Error('Invalid operation ID');
 const pid=partDocumentId(sku),rref=receipt(db,receiptId),line=doc(rref,'lines',pid),orig=doc(line,'posting','result'),rev=doc(line,'reversal','result');
 const mref=doc(db,'organizations',ORG,'stockMovements',operationId),bref=doc(db,'organizations',ORG,'stockBalances',pid);
 for(let attempt=0;;attempt++){check();try{return await runTransaction(db,async tx=>{
  check();const [rs,ls,os,vs]=await Promise.all([tx.get(rref),tx.get(line),tx.get(orig),tx.get(rev)]);
  if(!rs.exists()||!ls.exists()||!os.exists())throw Error('Posted purchase line required');
  const r=rs.data(),l=ls.data(),o=os.data();
  if(!['reversing','cancelled'].includes(r.status))throw Error('Receipt is not reversing');
  reversed(r);
  if(vs.exists()){
   const v=vs.data(),ms=await tx.get(doc(db,'organizations',ORG,'stockMovements',v.movementId));
   if(v.originalMovementId!==o.movementId||!ms.exists()||ms.data().purchaseReversalReceiptId!==receiptId||ms.data().partId!==pid)throw Error('Reversal integrity error');
   return {movementId:v.movementId,replayed:true,afterQty:ms.data().afterQty};
  }
  if(r.status!=='reversing'||r.reversedCount>=r.postedCount)throw Error('Receipt is not reversing');
  const [old,existing,balance]=await Promise.all([tx.get(doc(db,'organizations',ORG,'stockMovements',o.movementId)),tx.get(mref),tx.get(bref)]);
  if(!old.exists()||old.data().purchaseReceiptId!==receiptId||old.data().partId!==pid||old.data().qty!==l.qty)throw Error('Original posting integrity error');
  if(existing.exists())throw Error('Operation ID conflict');
  const request=validateStockRequest({sku:l.sku,type:'issue',qty:l.qty,reference:'Reversal: '+r.invoiceNo,operationId});
  if(request.partId!==pid)throw Error('Part mismatch');
  const beforeQty=balance.exists()?balance.data().availableQty:0,afterQty=nextStockBalance(beforeQty,request);
  check();tx.set(mref,{partId:pid,sku:l.sku,type:'issue',qty:l.qty,reference:request.reference,beforeQty,afterQty,purchaseReversalReceiptId:receiptId,createdBy:uid,createdAt:serverTimestamp()});
  tx.set(bref,{partId:pid,availableQty:afterQty,lastMovementId:operationId,updatedBy:uid,updatedAt:serverTimestamp()});
  tx.set(rev,{movementId:operationId,originalMovementId:o.movementId,createdBy:uid,createdAt:serverTimestamp()});
  tx.update(rref,{reversedCount:r.reversedCount+1,lastReversedId:pid});
  return {movementId:operationId,replayed:false,afterQty};
 });}catch(e){if(attempt>=3||!['permission-denied','aborted'].includes(e?.code))throw e;check();await new Promise(r=>setTimeout(r,75*(attempt+1)+Math.random()*75))}}
}
export async function finishPurchaseCancellation(db,uid,receiptId,check=()=>{}){
 guard(db,uid,receiptId);check();const ref=receipt(db,receiptId);
 return runTransaction(db,async tx=>{check();const s=await tx.get(ref);if(!s.exists())throw Error('Receipt missing');const r=s.data();reversed(r);
 if(r.status==='cancelled')return {replayed:true};
 if(r.status!=='reversing'||r.reversedCount!==r.postedCount)throw Error('Reverse every posted line before cancellation');
 check();tx.update(ref,{status:'cancelled',cancelledBy:uid,cancelledAt:serverTimestamp()});return {replayed:false};
 });
}
