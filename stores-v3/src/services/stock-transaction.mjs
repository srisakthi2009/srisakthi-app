// Shared transaction implementation; does not initialize Firebase.
import {collection,doc,runTransaction,serverTimestamp} from 'firebase/firestore';
import {validateStockRequest,nextStockBalance,sameStockOperation} from './stock-model.mjs';
export async function postStockTransaction(db,uid,input,checkSession=()=>{}){
 const event=validateStockRequest(input);
 if(!['srisakthi-stores-dev','demo-stores-v3'].includes(db.app.options.projectId))throw new Error('Non-development database refused');
 if(!uid)throw new Error('Login required');
 const root=doc(db,'organizations','sri-sakthi-electronics');
 const balanceRef=doc(collection(root,'stockBalances'),event.partId);
 const moveRef=doc(collection(root,'stockMovements'),event.operationId);
 const partRef=doc(collection(root,'parts'),event.partId);
 // A stale concurrent commit can be refused by the paired security rules before
 // the SDK reports a transaction conflict. Retry from a fresh snapshot with the
 // same idempotency key, at most three additional attempts. Authorization is
 // still re-evaluated by Firestore for every request.
 for(let attempt=0;;attempt++){
 checkSession();
 try{return await runTransaction(db,async tx=>{
   checkSession();
   const existing=await tx.get(moveRef);
   if(existing.exists()){
     if(!sameStockOperation(existing.data(),event,uid))throw new Error('Operation ID conflict');
     return {movementId:event.operationId,replayed:true,afterQty:existing.data().afterQty};
   }
   const part=await tx.get(partRef);
   if(!part.exists()||part.data().active!==true||part.data().sku!==event.sku)throw new Error('Active part required');
   const balance=await tx.get(balanceRef);
   const beforeQty=balance.exists()?balance.data().availableQty:0;
   const afterQty=nextStockBalance(beforeQty,event);
   checkSession();
   tx.set(moveRef,{partId:event.partId,sku:event.sku,type:event.type,qty:event.qty,reference:event.reference,beforeQty,afterQty,createdBy:uid,createdAt:serverTimestamp()});
   tx.set(balanceRef,{partId:event.partId,availableQty:afterQty,lastMovementId:event.operationId,updatedBy:uid,updatedAt:serverTimestamp()});
   return {movementId:event.operationId,replayed:false,afterQty};
 });}catch(err){
   if(attempt>=3||!['permission-denied','aborted'].includes(err?.code))throw err;
   checkSession();
   await new Promise(resolve=>setTimeout(resolve,75*(attempt+1)+Math.random()*75));
 }
 }
}
