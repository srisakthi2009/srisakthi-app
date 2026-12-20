// Draft receipt intake. No stock movement, invoice/CRM writes, or production fallback.
import {doc,collection,runTransaction,serverTimestamp,getDocsFromServer,query,limit,orderBy} from 'firebase/firestore';
import {postPurchaseLineTransaction} from './purchase-posting.mjs';
import {auth,db,assertDevConfig} from '../firebase/config.js';
import {validateSupplier,supplierDocumentId,validateReceipt,receiptDocumentId,validateReceiptLine} from './purchase-model.mjs';
function ctx(){
 assertDevConfig(db.app.options);assertDevConfig(auth.app.options);
 const uid=auth.currentUser?.uid;if(!uid)throw new Error('Login required');
 return {uid,root:doc(db,'organizations','sri-sakthi-electronics')};
}
async function createOnly(ref,data,uid){
 await runTransaction(db,async tx=>{
  if(auth.currentUser?.uid!==uid)throw new Error('Session changed');
  if((await tx.get(ref)).exists())throw new Error('Duplicate record');
  tx.set(ref,{...data,createdBy:uid,createdAt:serverTimestamp()});
 });
 return ref.id;
}
export async function createSupplier(input){
 const {root,uid}=ctx(),s=validateSupplier(input);
 return createOnly(doc(collection(root,'suppliers'),supplierDocumentId(s.code)),s,uid);
}
export async function createPurchaseDraft(input){
 const {root,uid}=ctx(),r=validateReceipt(input),id=receiptDocumentId(input.supplierCode,r.invoiceNo);
 return createOnly(doc(collection(root,'receipts'),id),r,uid);
}
export async function addPurchaseDraftLine(receiptId,input){
 const {root,uid}=ctx(),line=validateReceiptLine(input);
 if(typeof receiptId!=='string'||!receiptId.startsWith('R_')||receiptId.includes('/'))throw new Error('Invalid receipt ID');
 return createOnly(doc(collection(doc(collection(root,'receipts'),receiptId),'lines'),line.partId),line,uid);
}
export async function listSuppliers(){
 const {root}=ctx();return (await getDocsFromServer(query(collection(root,'suppliers'),orderBy('code'),limit(100)))).docs.map(d=>({...d.data(),id:d.id}));
}
export async function listPurchaseDrafts(){
 const {root}=ctx();return (await getDocsFromServer(query(collection(root,'receipts'),orderBy('createdAt','desc'),limit(100)))).docs.map(d=>({...d.data(),id:d.id}));
}

// A line's immutable posting marker is the idempotency key, across tabs and users.
export async function postPurchaseLine(input){
 const {uid}=ctx();
 return postPurchaseLineTransaction(db,uid,input,()=>{
  if(auth.currentUser?.uid!==uid)throw Error('Session changed');
 });
}
