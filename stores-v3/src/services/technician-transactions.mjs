import {doc,collection,runTransaction,serverTimestamp} from 'firebase/firestore';
import {validateIssue,returnRequest,nextReturned} from './technician-model.mjs';
import {nextStockBalance,validateStockRequest} from './stock-model.mjs';
function context(db,uid){if(!['srisakthi-stores-dev','demo-stores-v3'].includes(db.app.options.projectId))throw Error('Non-development database refused');if(!uid)throw Error('Login required');const root=doc(db,'organizations','sri-sakthi-electronics');return (c,id)=>doc(collection(root,c),id)}
async function retry(db,check,fn){for(let a=0;;a++){check();try{return await runTransaction(db,fn)}catch(e){if(a>=3||!['permission-denied','aborted'].includes(e?.code))throw e;check();await new Promise(r=>setTimeout(r,75*(a+1)+Math.random()*75))}}}
function moves(tx,ref,e,issueId,beforeQty,afterQty,uid){tx.set(ref('stockMovements',e.operationId),{partId:e.partId,sku:e.sku,type:e.type,qty:e.qty,reference:e.reference,beforeQty,afterQty,issueSlipId:issueId,createdBy:uid,createdAt:serverTimestamp()});tx.set(ref('stockBalances',e.partId),{partId:e.partId,availableQty:afterQty,lastMovementId:e.operationId,updatedBy:uid,updatedAt:serverTimestamp()})}
export async function postTechnicianIssue(db,uid,input,check=()=>{}){
 const e=validateIssue(input),ref=context(db,uid);
 return retry(db,check,async tx=>{
 check();const slipRef=ref('issueSlips',e.issueId),existing=await tx.get(slipRef);
 if(existing.exists()){const s=existing.data(),m=await tx.get(ref('stockMovements',e.operationId));if(s.technicianId!==e.technicianId||s.partId!==e.partId||s.qty!==e.qty||s.jobRef!==e.reference||s.createdBy!==uid||!m.exists())throw Error('Issue ID conflict');return {issueId:e.issueId,replayed:true,afterQty:m.data().afterQty}}
 const [tech,part,balance,old]=await Promise.all([tx.get(ref('technicians',e.technicianId)),tx.get(ref('parts',e.partId)),tx.get(ref('stockBalances',e.partId)),tx.get(ref('stockMovements',e.operationId))]);
 if(!tech.exists()||tech.data().active!==true)throw Error('Active technician required');
 if(!part.exists()||part.data().active!==true||part.data().sku!==e.sku)throw Error('Active part required');
 if(old.exists())throw Error('Operation ID conflict');
 const beforeQty=balance.exists()?balance.data().availableQty:0,afterQty=nextStockBalance(beforeQty,e);
 check();moves(tx,ref,e,e.issueId,beforeQty,afterQty,uid);
 tx.set(slipRef,{technicianId:e.technicianId,partId:e.partId,sku:e.sku,jobRef:e.reference,qty:e.qty,returnedQty:0,issueMovementId:e.operationId,lastReturnMovementId:'',createdBy:uid,createdAt:serverTimestamp(),updatedBy:uid,updatedAt:serverTimestamp()});
 return {issueId:e.issueId,replayed:false,afterQty}
 });
}
export async function postTechnicianReturn(db,uid,input,check=()=>{}){
 const r=returnRequest(input),ref=context(db,uid);
 return retry(db,check,async tx=>{
 check();const slipRef=ref('issueSlips',r.issueId),snap=await tx.get(slipRef);if(!snap.exists())throw Error('Issue slip not found');const s=snap.data();
 const old=await tx.get(ref('stockMovements',r.operationId));
 if(old.exists()){const m=old.data();if(m.issueSlipId!==r.issueId||m.qty!==r.qty||m.type!=='receipt'||m.createdBy!==uid)throw Error('Operation ID conflict');return {issueId:r.issueId,replayed:true,afterQty:m.afterQty,returnedQty:s.returnedQty}}
 const returnedQty=nextReturned(s,r.qty),e=validateStockRequest({sku:s.sku,type:'receipt',qty:r.qty,operationId:r.operationId,reference:s.jobRef});
 const [part,balance]=await Promise.all([tx.get(ref('parts',e.partId)),tx.get(ref('stockBalances',e.partId))]);if(!part.exists()||part.data().active!==true)throw Error('Active part required');
 const beforeQty=balance.exists()?balance.data().availableQty:0,afterQty=nextStockBalance(beforeQty,e);
 check();moves(tx,ref,e,r.issueId,beforeQty,afterQty,uid);tx.update(slipRef,{returnedQty,lastReturnMovementId:r.operationId,updatedBy:uid,updatedAt:serverTimestamp()});
 return {issueId:r.issueId,replayed:false,afterQty,returnedQty}
 });
}
