// Candidate repository. Do not connect to live UI until stock rules pass emulator.
import {collection,doc,runTransaction,serverTimestamp} from 'firebase/firestore';
import {auth,db,assertDevConfig} from '../firebase/config.js';
import {validateStockRequest,nextStockBalance,sameStockOperation} from './stock-model.mjs';
export function newStockOperationId(){
 const bytes=globalThis.crypto.getRandomValues(new Uint8Array(16));
 return 'M_'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
export async function postStock(input){
 const event=validateStockRequest(input);
 assertDevConfig(auth.app.options);assertDevConfig(db.app.options);
 const uid=auth.currentUser?.uid;
 if(!uid)throw new Error('Login required');
 const root=doc(db,'organizations','sri-sakthi-electronics');
 const balanceRef=doc(collection(root,'stockBalances'),event.partId);
 const moveRef=doc(collection(root,'stockMovements'),event.operationId);
 const partRef=doc(collection(root,'parts'),event.partId);
 return runTransaction(db,async tx=>{
   if(auth.currentUser?.uid!==uid)throw new Error('Session changed');
   const existing=await tx.get(moveRef);
   if(existing.exists()){
     if(!sameStockOperation(existing.data(),event,uid))throw new Error('Operation ID conflict');
     return {movementId:event.operationId,replayed:true,availableQty:existing.data().afterQty};
   }
   const part=await tx.get(partRef);
   if(!part.exists()||part.data().active!==true||part.data().sku!==event.sku)throw new Error('Active part required');
   const balance=await tx.get(balanceRef);
   const beforeQty=balance.exists()?balance.data().availableQty:0;
   const afterQty=nextStockBalance(beforeQty,event);
   tx.set(moveRef,{partId:event.partId,sku:event.sku,type:event.type,qty:event.qty,reference:event.reference,beforeQty,afterQty,createdBy:uid,createdAt:serverTimestamp()});
   tx.set(balanceRef,{partId:event.partId,availableQty:afterQty,lastMovementId:event.operationId,updatedBy:uid,updatedAt:serverTimestamp()});
   return {movementId:event.operationId,replayed:false,availableQty:afterQty};
 });
}
