// Candidate repository. Do not connect to live UI until stock rules pass emulator.
import {auth,db,assertDevConfig} from '../firebase/config.js';
import {postStockTransaction} from './stock-transaction.mjs';
export function newStockOperationId(){
 const bytes=globalThis.crypto.getRandomValues(new Uint8Array(16));
 return 'M_'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
export async function postStock(input){
 assertDevConfig(auth.app.options);assertDevConfig(db.app.options);
 const uid=auth.currentUser?.uid;
 if(!uid)throw new Error('Login required');
 return postStockTransaction(db,uid,input,()=>{
   if(auth.currentUser?.uid!==uid)throw new Error('Session changed');
 });
}
