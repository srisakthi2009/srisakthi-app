// Combined live scenario. Creates only new, uniquely named development test records.
// No deletion or modification of any existing business record; completed run leaves stock zero.
import {doc,getDoc,runTransaction,serverTimestamp} from 'firebase/firestore';
import {partDocumentId,validatePart} from './part-model.mjs';
import {postStockTransaction} from './stock-transaction.mjs';
import {supplierDocumentId,validateSupplier,receiptDocumentId} from './purchase-model.mjs';
import {createCountedReceipt,addCountedLine,postCountedPurchaseLine,finalizeCountedReceipt} from './purchase-finalization.mjs';
import {beginPurchaseCancellation,reversePurchaseLine,finishPurchaseCancellation} from './purchase-reversal.mjs';
import {technicianDocumentId,validateTechnician} from './technician-model.mjs';
import {postTechnicianIssue,postTechnicianReturn} from './technician-transactions.mjs';
import {parseImportCsv,importTemplateCsv} from './part-import-model.mjs';
import {buildStockReport,exportStockCsv} from './report-model.mjs';
import {encodeBackupDocument,createBackupEnvelope,verifyBackupEnvelope} from './backup-model.mjs';

export async function runCombinedScenario(db,uid,token,report=()=>{},check=()=>{}){
 const project=db.app.options.projectId;
 if(!['srisakthi-stores-dev','demo-stores-v3'].includes(project)||!uid||!/^([A-F0-9]{20})$/.test(token))throw Error('Invalid development test session');
 const sku='LIVE/'+token,supplier='LIVE-'+token,tech='LIVE-'+token,invoice='LIVE/'+token;
 const org=doc(db,'organizations','sri-sakthi-electronics'),ref=(c,id)=>doc(org,c,id),part=ref('parts',partDocumentId(sku)),balance=ref('stockBalances',partDocumentId(sku)),receiptId=receiptDocumentId(supplier,invoice);
 const sr=ref('suppliers',supplierDocumentId(supplier)),tr=ref('technicians',technicianDocumentId(tech)),rr=ref('receipts',receiptId);
 const op=n=>'M_'+token.toLowerCase()+n.toString(16).padStart(12,'0');
 const eq=(a,b,label)=>{if(a!==b)throw Error(label+' expected '+b+', got '+a)};
 const get=async r=>{check();const s=await getDoc(r);if(!s.exists())throw Error('Missing '+r.path);return s.data()};
 const qty=async n=>eq((await get(balance)).availableQty,n,'Stock balance');
 const step=async(label,fn)=>{check();await fn();report(label)};
 const create=async(r,data)=>runTransaction(db,async tx=>{check();if((await tx.get(r)).exists())throw Error('Test document exists: '+r.path);tx.set(r,data)});
 const audit=()=>({createdBy:uid,createdAt:serverTimestamp()});
 const stock=(n,type,q)=>postStockTransaction(db,uid,{sku,type,qty:q,reference:'LIVE TEST '+token,operationId:op(n)},check);
 const denied=async(fn,pattern)=>{let reason;try{await fn()}catch(e){reason=e}if(!reason||!pattern.test(reason.message))throw Error('Expected rejection not observed: '+(reason?.message||'write succeeded'))};
 await step('New test IDs confirmed; active admin verified',async()=>{const m=await get(doc(org,'members',uid));eq(m.active,true,'Active');eq(m.role,'admin','Role');for(const r of [part,balance,sr,tr,rr])if((await getDoc(r)).exists())throw Error('Existing record detected; no writes started')});
 await step('Part Master / CSV parsing / new part',async()=>{const rows=parseImportCsv(importTemplateCsv()+sku+',TEST,Live test only,TEST,TEST,2\r\n');eq(rows.length,1,'CSV rows');eq(rows[0].error,null,'CSV validation');const data=validatePart(rows[0].part);await create(part,{...data,...audit(),updatedBy:uid,updatedAt:serverTimestamp()});eq((await get(part)).sku,sku,'SKU')});
 await step('Duplicate Part Code blocked',async()=>{await denied(()=>create(part,{...validatePart({sku,brand:'TEST',name:'Duplicate',category:'TEST',minStock:0}),...audit(),updatedBy:uid,updatedAt:serverTimestamp()}),/Test document exists/);eq((await get(part)).name,'Live test only','Original part')});
 await step('Stock IN 10 / balance 10',async()=>{await stock(1,'receipt',10);await qty(10)});
 await step('Stock OUT 2 / balance 8',async()=>{await stock(2,'issue',2);await qty(8)});
 await step('Retry same stock operation / balance unchanged',async()=>{eq((await stock(2,'issue',2)).replayed,true,'Replay');await qty(8)});
 await step('Excess Stock OUT blocked / balance unchanged',async()=>{await denied(()=>stock(3,'issue',9),/Insufficient/i);await qty(8);eq((await getDoc(ref('stockMovements',op(3)))).exists(),false,'Rejected ledger')});
 await step('Supplier and technician test records created',async()=>{await create(sr,{...validateSupplier({code:supplier,name:'LIVE TEST supplier'}),...audit()});await create(tr,{...validateTechnician({code:tech,name:'LIVE TEST technician'}),...audit()});eq((await get(sr)).code,supplier,'Supplier');eq((await get(tr)).code,tech,'Technician')});
 await step('Purchase draft (3 units) / no stock change',async()=>{eq(await createCountedReceipt(db,uid,{supplierCode:supplier,invoiceNo:invoice,invoiceDate:new Date().toISOString().slice(0,10)},check),receiptId,'Receipt ID');await addCountedLine(db,uid,receiptId,{sku,qty:3,unitCostPaise:1000},check);await qty(8)});
 await step('Purchase posted and finalized / balance 11',async()=>{await postCountedPurchaseLine(db,uid,{receiptId,sku,operationId:op(4)},check);eq((await postCountedPurchaseLine(db,uid,{receiptId,sku,operationId:op(4)},check)).replayed,true,'Post retry');await finalizeCountedReceipt(db,uid,receiptId,check);eq((await get(rr)).status,'finalized','Receipt status');await qty(11)});
 await step('Purchase cancellation / reversal / balance 8',async()=>{await beginPurchaseCancellation(db,uid,{receiptId,reason:'LIVE TEST only'},check);await reversePurchaseLine(db,uid,{receiptId,sku,operationId:op(5)},check);eq((await reversePurchaseLine(db,uid,{receiptId,sku,operationId:op(5)},check)).replayed,true,'Reversal retry');await finishPurchaseCancellation(db,uid,receiptId,check);eq((await get(rr)).status,'cancelled','Receipt status');await qty(8)});
 const issueId='I_'+op(6).slice(2);
 await step('Technician issue 2 / balance 6',async()=>{const r=await postTechnicianIssue(db,uid,{sku,technicianCode:tech,qty:2,jobRef:'LIVE TEST '+token,operationId:op(6)},check);eq(r.issueId,issueId,'Issue ID');await qty(6)});
 await step('Technician return 2 / balance 8',async()=>{await postTechnicianReturn(db,uid,{issueId,qty:2,operationId:op(7)},check);eq((await get(ref('issueSlips',issueId))).returnedQty,2,'Returned');await qty(8)});
 await step('Read-only stock report and CSV verified',async()=>{const data=buildStockReport([{id:part.id,...await get(part)}],[{id:part.id,...await get(balance)}],{balancesComplete:true});eq(data[0].availableQty,8,'Report quantity');if(!exportStockCsv(data).includes(sku))throw Error('CSV missing SKU')});
 await step('Test-only Stock OUT 8 / final balance zero',async()=>{await stock(8,'issue',8);await qty(0)});
 await step('Test-scope backup checksum verified',async()=>{const line=doc(rr,'lines',part.id),records=[];for(const r of [part,balance,sr,tr,rr,line,doc(line,'posting','result'),doc(line,'reversal','result'),ref('issueSlips',issueId),...[1,2,4,5,6,7,8].map(n=>ref('stockMovements',op(n)))])records.push({path:r.path.split('/').slice(2).join('/'),data:encodeBackupDocument(await get(r))});const b=await createBackupEnvelope(project,records);eq((await verifyBackupEnvelope(b)).documentCount,16,'Test backup count')});
 return {sku,supplier,tech,receiptId,issueId,finalQty:0};
}
