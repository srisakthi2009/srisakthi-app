import {auth,db,assertDevConfig} from '../firebase/config.js';
import {doc,collection,runTransaction,serverTimestamp,getDocsFromServer,query,limit,orderBy} from 'firebase/firestore';
import {validateTechnician,technicianDocumentId} from './technician-model.mjs';
import {postTechnicianIssue,postTechnicianReturn} from './technician-transactions.mjs';
function context(){assertDevConfig(auth.app.options);assertDevConfig(db.app.options);const uid=auth.currentUser?.uid;if(!uid)throw Error('Login required');return {uid,root:doc(db,'organizations','sri-sakthi-electronics'),check:()=>{if(auth.currentUser?.uid!==uid)throw Error('Session changed')}}}
export async function createTechnician(input){const {uid,root,check}=context(),t=validateTechnician(input),ref=doc(collection(root,'technicians'),technicianDocumentId(t.code));await runTransaction(db,async tx=>{check();if((await tx.get(ref)).exists())throw Error('Duplicate technician');tx.set(ref,{...t,createdBy:uid,createdAt:serverTimestamp()})});return ref.id}
export async function issueStock(input){const {uid,check}=context();return postTechnicianIssue(db,uid,input,check)}
export async function returnStock(input){const {uid,check}=context();return postTechnicianReturn(db,uid,input,check)}
export async function listTechnicians(){const {root}=context();return (await getDocsFromServer(query(collection(root,'technicians'),orderBy('code'),limit(100)))).docs.map(d=>({...d.data(),id:d.id}))}
export async function listIssueSlips(){const {root}=context();return (await getDocsFromServer(query(collection(root,'issueSlips'),orderBy('createdAt','desc'),limit(100)))).docs.map(d=>({...d.data(),id:d.id}))}
