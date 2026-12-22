// Offline DEV audit verification only. No Firebase SDK, credentials, or writes.
import {verifyBackupEnvelope} from './backup-model.mjs';
import {partDocumentId,normalizeSku} from './part-model.mjs';
import {MAX_BALANCE,validateStockRequest} from './stock-model.mjs';
import {supplierDocumentId,receiptDocumentId,validateReceiptLine} from './purchase-model.mjs';
const requireThat=(ok,message)=>{if(!ok)throw Error(message)};
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const add=(map,key,value)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(value)};
// Check whether all quantity transitions can form a path, with the saved last
// movement fixed at the end. This does not certify the historical time order.
function checkChain(edges,start,end){
 const degree=new Map(),links=new Map();
 for(const {beforeQty:a,afterQty:b} of edges){
  degree.set(a,(degree.get(a)||0)+1);degree.set(b,(degree.get(b)||0)-1);
  add(links,a,b);add(links,b,a);
 }
 const nodes=new Set([...degree.keys(),start,end]);
 for(const v of nodes)requireThat((degree.get(v)||0)===(v===start?1:0)-(v===end?1:0),'Stock ledger discontinuity');
 const seen=new Set([start]),queue=[start];
 for(let i=0;i<queue.length;i++)for(const v of links.get(queue[i])||[])if(!seen.has(v)){seen.add(v);queue.push(v)}
 requireThat([...nodes].every(v=>seen.has(v)),'Disconnected stock ledger');
}
export async function verifyRecoveryAudit(envelope){
 const meta=await verifyBackupEnvelope(envelope);
 const parts=new Map(),balances=new Map(),moves=new Map(),suppliers=new Map(),receipts=new Map(),techs=new Map(),slips=new Map(),lines=new Map(),posts=new Map(),reversals=new Map();
 const byCollection={parts,stockBalances:balances,stockMovements:moves,suppliers,receipts,technicians:techs,issueSlips:slips};
 for(const {path,data} of envelope.records){
  const p=path.split('/');
  if(p.length===2)byCollection[p[0]].set(p[1],data);
  else if(p.length===4)lines.set(p[1]+'/'+p[3],data);
  else (p[4]==='posting'?posts:reversals).set(p[1]+'/'+p[3],data);
 }
 const groups=new Map(),linked=new Set(),returnGroups=new Map(),receiptLines=new Map();
 for(const [id,p] of parts)requireThat(normalizeSku(p.sku)===p.sku&&partDocumentId(p.sku)===id&&typeof p.active==='boolean'&&integer(p.minStock,0,1000000),'Invalid part identity or minimum');
 for(const [id,m] of moves){
  const v=validateStockRequest({...m,operationId:id});
  requireThat(v.partId===m.partId&&v.sku===m.sku&&parts.get(m.partId)?.sku===m.sku,'Movement part mismatch');
  requireThat(integer(m.beforeQty,0,MAX_BALANCE)&&integer(m.afterQty,0,MAX_BALANCE)&&m.afterQty===m.beforeQty+(m.type==='receipt'?m.qty:-m.qty),'Invalid stock transition');
  requireThat(['purchaseReceiptId','purchaseReversalReceiptId','issueSlipId'].filter(k=>Object.hasOwn(m,k)).length<=1,'Ambiguous movement link');
  add(groups,m.partId,{...m,id});
  if(Object.hasOwn(m,'issueSlipId'))add(returnGroups,m.issueSlipId,{...m,id});
 }
 for(const [id,b] of balances){
  requireThat(parts.has(id)&&b.partId===id&&integer(b.availableQty,0,MAX_BALANCE),'Invalid stock balance');
  const g=groups.get(id)||[],last=moves.get(b.lastMovementId);
  requireThat(g.length&&last?.partId===id&&last.afterQty===b.availableQty,'Ledger/balance mismatch');
  checkChain(g.filter(m=>m.id!==b.lastMovementId),0,last.beforeQty);
 }
 for(const id of groups.keys())requireThat(balances.has(id),'Movement without balance');
 for(const [id,s] of suppliers)requireThat(supplierDocumentId(s.code)===id,'Invalid supplier identity');
 for(const [key,l] of lines){
  const [rid,pid]=key.split('/');
  const r=receipts.get(rid),part=parts.get(pid),v=validateReceiptLine(l);
  requireThat(r&&part&&l.partId===pid&&v.partId===pid&&l.sku===part.sku&&l.lineTotalPaise===v.lineTotalPaise,'Invalid receipt line');
  add(receiptLines,rid,key);
  for(const [kind,marker] of [['post',posts.get(key)],['reverse',reversals.get(key)]]){
   if(!marker)continue;
   const m=moves.get(marker.movementId);
   requireThat(m&&!linked.has(marker.movementId)&&m.partId===pid&&m.qty===l.qty&&m.type===(kind==='post'?'receipt':'issue')&&m[kind==='post'?'purchaseReceiptId':'purchaseReversalReceiptId']===rid,'Purchase movement mismatch');
   if(kind==='reverse')requireThat(posts.has(key)&&marker.originalMovementId===posts.get(key).movementId,'Reversal original mismatch');
   linked.add(marker.movementId);
  }
 }
 for(const [id,r] of receipts){
  const sup=suppliers.get(r.supplierId),keys=receiptLines.get(id)||[],posted=keys.filter(k=>posts.has(k)),reversed=keys.filter(k=>reversals.has(k));
  requireThat(sup&&receiptDocumentId(sup.code,r.invoiceNo)===id&&r.lineCount===keys.length&&r.postedCount===posted.length,'Receipt identity or counters mismatch');
  requireThat(['draft','finalized','reversing','cancelled'].includes(r.status),'Invalid receipt status');
  requireThat(r.status!=='finalized'||(keys.length>0&&posted.length===keys.length),'Finalized receipt incomplete');
  if(['reversing','cancelled'].includes(r.status))requireThat(r.reversedCount===reversed.length&&(r.status!=='cancelled'||reversed.length===posted.length),'Receipt reversal count mismatch');
  else requireThat(reversed.length===0,'Unexpected reversal');
 }
 for(const [id,s] of slips){
  const g=returnGroups.get(id)||[],issue=moves.get(s.issueMovementId),returns=g.filter(m=>m.type==='receipt');
  requireThat(techs.has(s.technicianId)&&parts.get(s.partId)?.sku===s.sku&&integer(s.qty,1,1000000)&&integer(s.returnedQty,0,s.qty),'Invalid issue slip');
  requireThat(issue?.issueSlipId===id&&issue.type==='issue'&&issue.qty===s.qty&&g.filter(m=>m.type==='issue').length===1,'Issue movement mismatch');
  requireThat(g.every(m=>m.partId===s.partId&&m.sku===s.sku&&m.reference===s.jobRef&&!linked.has(m.id)),'Issue slip movement mismatch');
  requireThat(returns.reduce((n,m)=>n+m.qty,0)===s.returnedQty&&(returns.length?returns.some(m=>m.id===s.lastReturnMovementId):s.lastReturnMovementId===''),'Technician return mismatch');
  for(const m of g)linked.add(m.id);
 }
 for(const [id,m] of moves)if(['purchaseReceiptId','purchaseReversalReceiptId','issueSlipId'].some(k=>Object.hasOwn(m,k)))requireThat(linked.has(id),'Orphan linked movement');
 const stockUnits=[...balances.values()].reduce((n,b)=>n+BigInt(b.availableQty),0n).toString();
 return {...meta,parts:parts.size,stockMovements:moves.size,stockUnits,receipts:receipts.size,issueSlips:slips.size,scope:'offline-business-reconciliation-only'};
}
