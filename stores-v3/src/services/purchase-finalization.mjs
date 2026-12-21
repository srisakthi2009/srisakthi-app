// Purchase line receives stock exactly once via immutable marker + balance + ledger.
import {doc,collection,runTransaction,serverTimestamp} from 'firebase/firestore';
import {partDocumentId} from './part-model.mjs';
import {validateStockRequest,nextStockBalance} from './stock-model.mjs';
export async function postCountedPurchaseLine(db,uid,{receiptId,sku,operationId},checkSession=()=>{}){
 if(!['srisakthi-stores-dev','demo-stores-v3'].includes(db.app.options.projectId))throw Error('Non-development database refused');
 if(!uid)throw Error('Login required');
 if(typeof receiptId!=='string'||!receiptId.startsWith('R_')||receiptId.includes('/')||receiptId.length>240)throw Error('Invalid purchase receipt ID');
 if(typeof operationId!=='string'||!/^M_[a-f0-9]{32}$/.test(operationId))throw Error('Invalid operation ID');
 const partId=partDocumentId(sku);
 const root=doc(db,'organizations','sri-sakthi-electronics');
 const receiptRef=doc(collection(root,'receipts'),receiptId),lineRef=doc(collection(receiptRef,'lines'),partId);
 const markerRef=doc(collection(lineRef,'posting'),'result'),balanceRef=doc(collection(root,'stockBalances'),partId);
 const moveRef=doc(collection(root,'stockMovements'),operationId),partRef=doc(collection(root,'parts'),partId);
 for(let attempt=0;;attempt++){
  checkSession();
  try{return await runTransaction(db,async tx=>{
   checkSession();
   const marker=await tx.get(markerRef);
   if(marker.exists()){
     const id=marker.data().movementId,old=await tx.get(doc(collection(root,'stockMovements'),id));
     if(!old.exists()||old.data().purchaseReceiptId!==receiptId||old.data().partId!==partId)throw Error('Posting integrity error');
     return {movementId:id,replayed:true,afterQty:old.data().afterQty};
   }
   const receipt=await tx.get(receiptRef),line=await tx.get(lineRef),part=await tx.get(partRef);
   if(!receipt.exists()||receipt.data().status!=='draft'||!line.exists())throw Error('Draft line required');
   assertCounters(receipt.data());
   if(receipt.data().postedCount>=receipt.data().lineCount)throw Error('Invalid posting count');
   if(!part.exists()||part.data().active!==true||line.data().sku!==part.data().sku)throw Error('Active part required');
   const event=validateStockRequest({sku:line.data().sku,type:'receipt',qty:line.data().qty,operationId,reference:receipt.data().invoiceNo});
   if(event.partId!==partId)throw Error('Part mismatch');
   const existing=await tx.get(moveRef);
   if(existing.exists())throw Error('Operation ID conflict');
   const balance=await tx.get(balanceRef),beforeQty=balance.exists()?balance.data().availableQty:0,afterQty=nextStockBalance(beforeQty,event);
   checkSession();
   tx.set(moveRef,{partId,sku:event.sku,type:'receipt',qty:event.qty,reference:event.reference,beforeQty,afterQty,purchaseReceiptId:receiptId,createdBy:uid,createdAt:serverTimestamp()});
   tx.set(balanceRef,{partId,availableQty:afterQty,lastMovementId:operationId,updatedBy:uid,updatedAt:serverTimestamp()});
   tx.set(markerRef,{movementId:operationId,createdBy:uid,createdAt:serverTimestamp()});
   tx.update(receiptRef,{postedCount:receipt.data().postedCount+1,lastPostedId:partId});
   return {movementId:operationId,replayed:false,afterQty};
  });}catch(err){
   if(attempt>=3||!['permission-denied','aborted'].includes(err?.code))throw err;
   checkSession();await new Promise(r=>setTimeout(r,75*(attempt+1)+Math.random()*75));
  }
 }
}

import {validateReceipt,receiptDocumentId,validateReceiptLine} from './purchase-model.mjs';
function guard(db,uid){
 if(!['srisakthi-stores-dev','demo-stores-v3'].includes(db.app.options.projectId))throw Error('Non-development database refused');
 if(!uid)throw Error('Login required');
}
function receiptDoc(db,id){
 if(typeof id!=='string'||!id.startsWith('R_')||id.includes('/')||id.length>240)throw Error('Invalid receipt ID');
 return doc(db,'organizations','sri-sakthi-electronics','receipts',id);
}
function assertCounters(r){
 if(!Number.isSafeInteger(r.lineCount)||!Number.isSafeInteger(r.postedCount)||r.lineCount<0||r.lineCount>1000||r.postedCount<0||r.postedCount>r.lineCount)throw Error('Unsupported receipt schema or counters');
}
export async function createCountedReceipt(db,uid,input,checkSession=()=>{}){
 guard(db,uid);checkSession();
 const data=validateReceipt(input),id=receiptDocumentId(input.supplierCode,data.invoiceNo),ref=receiptDoc(db,id);
 return runTransaction(db,async tx=>{
  checkSession();if((await tx.get(ref)).exists())throw Error('Duplicate receipt');
  checkSession();tx.set(ref,{...data,lineCount:0,postedCount:0,lastLineId:'',lastPostedId:'',createdBy:uid,createdAt:serverTimestamp()});return id;
 });
}
export async function addCountedLine(db,uid,receiptId,input,checkSession=()=>{}){
 guard(db,uid);checkSession();
 const line=validateReceiptLine(input),r=receiptDoc(db,receiptId),l=doc(collection(r,'lines'),line.partId);
 return runTransaction(db,async tx=>{
  checkSession();const [rs,ls]=await Promise.all([tx.get(r),tx.get(l)]);
  if(!rs.exists()||rs.data().status!=='draft')throw Error('Draft receipt required');
  const data=rs.data();assertCounters(data);
  if(ls.exists())throw Error('Duplicate part line');
  if(data.lineCount>=1000)throw Error('Receipt line limit reached');
  checkSession();tx.set(l,{...line,createdBy:uid,createdAt:serverTimestamp()});tx.update(r,{lineCount:data.lineCount+1,lastLineId:line.partId});return line.partId;
 });
}
export async function finalizeCountedReceipt(db,uid,receiptId,checkSession=()=>{}){
 guard(db,uid);checkSession();const ref=receiptDoc(db,receiptId);
 return runTransaction(db,async tx=>{
  checkSession();const r=await tx.get(ref);
  if(!r.exists())throw Error('Receipt missing');
  const data=r.data();assertCounters(data);
  if(data.status==='finalized')return {receiptId,replayed:true};
  if(data.status!=='draft'||data.lineCount===0||data.lineCount!==data.postedCount)throw Error('All non-empty receipt lines must be posted');
  checkSession();tx.update(ref,{status:'finalized',finalizedBy:uid,finalizedAt:serverTimestamp()});return {receiptId,replayed:false};
 });
}
