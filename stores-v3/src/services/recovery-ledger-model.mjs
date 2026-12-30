// Browser-safe report projection. Sort by business date, then actual posting timestamp.
// Historical value comes only from posted receipt/allocations/opening/correction.
import {partDocumentId} from './part-model.mjs';
import {recoveryAuditTimestamp} from './recovery-audit-model.mjs';
export const LEDGER_TYPES=Object.freeze(['opening','purchase','stockOut','technicianIssue','technicianReturn','stockAdjustment']);
const fail=m=>{throw Error(m)};
const count=(v,label)=>{if(!Number.isSafeInteger(v)||v<0)fail('Invalid '+label);return v;};
function day(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||v.startsWith('0000'))fail('Invalid business date');const d=new Date(v+'T00:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==v)fail('Invalid business date');return v;}
function index(rows,key){if(!Array.isArray(rows))fail('Incomplete ledger snapshot');const m=new Map();for(const r of rows){if(typeof r[key]!=='string'||!r[key]||m.has(r[key]))fail('Invalid ledger identity');m.set(r[key],r);}return m;}
function historical(rows){if(!Array.isArray(rows))fail('Historical valuation missing');let value=0n,unknown=0,quantity=0;for(const a of rows){const q=count(a.quantity,'quantity');quantity=count(quantity+q,'total');if(a.fixedRatePaise===null)unknown=count(unknown+q,'unknown rate');else value+=BigInt(q)*BigInt(count(a.fixedRatePaise,'historical rate'));}return {knownValuePaise:value.toString(),unknownRateQty:unknown,quantity};}
export function buildRecoveryLedger(s){
 if(s.complete!==true)fail('Complete ledger snapshot required');
 const masters=index(s.masters,'partId'),receipts=index(s.receipts,'receiptId'),openings=index(s.openings,'partId'),issues=index(s.technicianIssues,'slipId'),returns=index(s.technicianReturns,'returnId');
 const rows=[];
 for(const [ledgerId,e] of index(s.ledger,'ledgerId')){
  const m=masters.get(e.partId);if(!m||m.sku!==e.sku||partDocumentId(e.sku)!==e.partId||!LEDGER_TYPES.includes(e.type))fail('Ledger part identity or type mismatch');
  const before=count(e.beforeQty??e.before,'before'),after=count(e.afterQty,'after'),delta=after-before;
  let date,ref='',supplierId='',technicianId=e.technicianId??'',disposition=e.disposition??'',invoiceDate='',quantity,valuation;
  const requireLink=(row)=>{if(!row||row.operationId!==e.operationId)fail('Missing ledger source');return row;};
  if(e.type==='opening'){const o=requireLink(openings.get(e.partId));date=o.countDate;ref=o.reference;quantity=count(o.quantity,'opening');valuation=historical(o.batches);if(before!==0||delta!==quantity)fail('Opening delta mismatch');}
  else if(e.type==='purchase'){const r=requireLink(receipts.get(e.receiptId)),l=r.lines.find(x=>x.sku===e.sku);if(!l||l.quantity!==e.quantity||l.fixedRatePaise!==e.ratePaise)fail('Purchase provenance mismatch');date=r.inwardDate;invoiceDate=r.invoiceDate;ref=r.invoiceNo;supplierId=r.supplierId;quantity=count(e.quantity,'purchase');valuation=historical([l]);if(delta!==quantity)fail('Purchase delta mismatch');}
  else if(e.type==='stockOut'){date=e.issueDate;ref=e.reference;quantity=count(e.quantity,'issue');valuation=historical(e.allocations);if(delta!==-quantity)fail('Issue delta mismatch');}
  else if(e.type==='technicianIssue'){const r=requireLink(issues.get(e.slipId));date=r.issueDate;ref=e.slipId;technicianId=r.technicianId;quantity=count(e.quantity,'issue');valuation=historical(e.allocations);if(delta!==-quantity)fail('Issue delta mismatch');}
  else if(e.type==='technicianReturn'){const r=requireLink(returns.get(e.returnId));date=r.returnDate;ref=e.returnId;technicianId=r.technicianId;disposition=r.disposition;quantity=count(e.quantity,'return');valuation=historical(e.allocations);if(!['Good / Unused','Used / Consumed'].includes(disposition)||delta!==(disposition==='Good / Unused'?quantity:0))fail('Return delta mismatch');}
  else {date=e.countDate;ref=e.evidence;quantity=Math.abs(delta);if(!quantity||e.delta!==delta)fail('Adjustment delta mismatch');valuation=delta>0?historical([{quantity,fixedRatePaise:e.fixedRatePaise}]):historical(e.allocations);}
  if(valuation.quantity!==quantity)fail('Historical valuation quantity mismatch');
  rows.push({ledgerId,businessDate:day(date),postedAt:recoveryAuditTimestamp(e.createdAt),type:e.type,sku:e.sku,currentDescription:m.name,currentBrand:m.brand,currentGroup:m.category,quantity,storeIn:Math.max(delta,0),storeOut:Math.max(-delta,0),beforeQty:before,afterQty:after,knownValuePaise:valuation.knownValuePaise,unknownRateQty:valuation.unknownRateQty,reference:ref,invoiceDate,supplierId,technicianId,disposition,reason:e.reason??'',remarks:e.remarks??'',operationId:e.operationId,actor:e.actor});
 }
 return rows.sort((a,b)=>b.businessDate.localeCompare(a.businessDate)||(a.postedAt===null)-(b.postedAt===null)||(a.postedAt??'').localeCompare(b.postedAt??'')||a.ledgerId.localeCompare(b.ledgerId));
}
export function filterRecoveryLedger(rows,{search='',type='',from='',to='',brand='',category='',technicianId='',supplierId=''}={}){
 if(from)day(from);if(to)day(to);if(from&&to&&from>to)fail('Invalid date range');if(type&&!LEDGER_TYPES.includes(type))fail('Invalid movement type');
 const q=search.trim().toLowerCase();return rows.filter(r=>(!type||r.type===type)&&(!from||r.businessDate>=from)&&(!to||r.businessDate<=to)&&(!brand||r.currentBrand===brand)&&(!category||r.currentGroup===category)&&(!technicianId||r.technicianId===technicianId)&&(!supplierId||r.supplierId===supplierId)&&(!q||[r.sku,r.currentDescription,r.reference,r.operationId,r.ledgerId,r.actor].some(v=>String(v??'').toLowerCase().includes(q))));
}

// Receipt-level totals and separate line rows prevent invoice tax being
// repeated per part. Brand/group are immutable receipt line snapshots.
export function buildPurchaseHistory(receipts,{search='',supplierId='',brand='',category='',orderType='',from='',to=''}={}){
 if(from)day(from);if(to)day(to);if(from&&to&&from>to)fail('Invalid invoice date range');
 const headers=[],lines=[],query=search.trim().toLowerCase();
 for(const [receiptId,r] of index(receipts,'receiptId')){
  day(r.invoiceDate);day(r.inwardDate);
  if(!Array.isArray(r.lines)||!r.lines.length||r.lines.length>40||typeof r.invoiceNo!=='string'||typeof r.supplierId!=='string'||typeof r.orderType!=='string')fail('Invalid purchase history');
  const seen=new Set();let total=0n,quantity=0;
  const detail=r.lines.map(l=>{
   if(typeof l.sku!=='string'||seen.has(l.sku)||typeof l.name!=='string'||typeof l.brand!=='string'||typeof l.category!=='string')fail('Invalid receipt line identity');
   seen.add(l.sku);const q=count(l.quantity,'purchase quantity'),rate=count(l.fixedRatePaise,'historical rate'),value=BigInt(q)*BigInt(rate);
   if(!q||value.toString()!==l.lineValuePaise)fail('Receipt line valuation mismatch');
   quantity=count(quantity+q,'invoice quantity');total+=value;
   return {receiptId,invoiceNo:r.invoiceNo,sku:l.sku,name:l.name,brand:l.brand,category:l.category,quantity:q,fixedRatePaise:rate,lineValuePaise:value.toString()};
  });
  if(total.toString()!==r.totalFixedValuePaise)fail('Receipt total mismatch');
  const tax=r.taxPaise===null?null:count(r.taxPaise,'actual invoice tax');
  if((from&&r.invoiceDate<from)||(to&&r.invoiceDate>to)||(supplierId&&r.supplierId!==supplierId)||(orderType&&r.orderType!==orderType))continue;
  if((brand||category)&&!detail.some(l=>(!brand||l.brand===brand)&&(!category||l.category===category)))continue;
  if(query&&![receiptId,r.invoiceNo,r.supplierId,r.operationId,r.remarks,...detail.flatMap(l=>[l.sku,l.name,l.brand])].some(x=>String(x??'').toLowerCase().includes(query)))continue;
  headers.push({receiptId,supplierId:r.supplierId,invoiceNo:r.invoiceNo,invoiceDate:r.invoiceDate,inwardDate:r.inwardDate,orderType:r.orderType,brands:[...new Set(detail.map(l=>l.brand))].sort().join(', '),lineCount:detail.length,quantity,totalFixedValuePaise:total.toString(),actualTaxPaise:tax,remarks:r.remarks??'',operationId:r.operationId,actor:r.actor});
  lines.push(...detail);
  if(lines.length>10000)fail('Purchase history exceeds safe row limit; narrow invoice dates or filters');
 }
 headers.sort((a,b)=>b.invoiceDate.localeCompare(a.invoiceDate)||a.receiptId.localeCompare(b.receiptId));
 return {headers,lines};
}
