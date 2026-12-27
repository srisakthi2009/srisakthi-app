// R18–R27/R43: pure report model. No Firebase reads or writes.
// A complete, consistent CURRENT snapshot is required; not a historical reconstruction.
import {partDocumentId,normalizeSku} from './part-model.mjs';
import {PRODUCT_GROUPS,ageBucket,summarizeAging} from './recovery-stock-model.mjs';
export const REPORTS=Object.freeze([
 ['available','Available Stock'],['technician','Technician-wise Stock'],['defective','Defective Stock'],
 ['available45','45+ Days Available Stock'],['technician45','45+ Days Technician Stock'],
 ['defective45','45+ Days Defective Stock'],['pendingCN','Pending Credit Note'],
 ['alerts','Zero / Low / Reorder Stock'],['brand','Brand-wise Inventory Value'],['group','Product Group-wise Inventory Value']
]);
const fail=m=>{throw Error(m)};
function int(n,label,min=0,max=Number.MAX_SAFE_INTEGER){if(!Number.isSafeInteger(n)||n<min||n>max)fail('Invalid '+label);return n}
function str(v,label){if(typeof v!=='string'||!v.trim())fail('Invalid '+label);return v}
function index(rows,key){
 if(!Array.isArray(rows))fail('Missing snapshot collection '+key);
 const m=new Map();for(const row of rows){const id=str(row[key],key);if(m.has(id))fail('Duplicate '+key);m.set(id,row)}return m;
}
const money=(qty,rate)=>rate===null?null:(BigInt(qty)*BigInt(int(rate,'rate'))).toString();
const sum=(rows)=>rows.reduce((s,r)=>int(s+r.quantity,'aggregate quantity'),0);
const total=rows=>({quantity:sum(rows),knownValuePaise:rows.reduce((s,r)=>s+BigInt(r.valuePaise??0),0n).toString(),
 unknownRateQty:sum(rows.filter(r=>r.valuePaise===null))});
function dateFields(date,asOf){
 const bucket=ageBucket(date,asOf);
 return {stockDate:date,ageBucket:bucket,days:date===null?null:(Date.parse(asOf+'T00:00:00Z')-Date.parse(date+'T00:00:00Z'))/86400000};
}
function describe(master){
 return {sku:master.sku,name:str(master.name,'part name'),brand:str(master.brand,'brand'),category:master.category};
}
function part(masters,sku,id){
 const m=masters.get(id);if(!m||m.sku!==sku||partDocumentId(sku)!==id)fail('Part identity mismatch');return m;
}
export function buildRecoveryReport(snapshot){
 const {asOf}=snapshot;ageBucket(null,asOf);
 if(snapshot.complete!==true)fail('Complete consistent snapshot required');
 const masters=index(snapshot.masters,'partId'),balances=index(snapshot.balances,'partId'),
 batches=index(snapshot.batches,'batchId'),outstanding=index(snapshot.technicianOutstanding,'lineId'),
 claims=index(snapshot.defectiveClaims,'claimId'),receipts=index(snapshot.receipts,'receiptId');
 const store=[],technician=[],defective=[],pendingCN=[],alerts=[];
 const storeQty=new Map(),techAllocations=new Set();
 for(const [id,m] of masters){
   if(normalizeSku(m.sku)!==m.sku||partDocumentId(m.sku)!==id||!PRODUCT_GROUPS.includes(m.category))fail('Invalid master identity/group');
   describe(m);
 }
 for(const b of batches.values()){
   const m=part(masters,b.sku,b.partId);
   const qty=int(b.quantity,'batch quantity',0,1000000);
   if(!qty)continue;
   const date=dateFields(b.inwardDate,asOf);
   const val=money(qty,b.fixedRatePaise);
   let reference=b.sourceReference??b.adjustmentId??b.openingId??'';
   if(b.receiptId){const r=receipts.get(b.receiptId);if(!r)fail('Missing receipt provenance');reference=str(r.invoiceNo,'invoice number')}
   store.push({kind:'store',id:b.batchId,...describe(m),quantity:qty,fixedRatePaise:b.fixedRatePaise,valuePaise:val,
     inwardDate:b.inwardDate,...date,reference,technicianId:null,claimStatus:null});
   storeQty.set(b.partId,int((storeQty.get(b.partId)??0)+qty,'store stock'));
 }
 for(const [id,b] of balances){
   part(masters,b.sku,id);
   if(b.reconciled!==true||int(b.quantity,'balance quantity')!==(storeQty.get(id)??0))fail('Store balance and FIFO batches disagree');
 }
 for(const id of storeQty.keys())if(!balances.has(id))fail('Missing reconciled balance');
 for(const [id,m] of masters){
   if(m.active!==true)continue;
   const b=balances.get(id),qty=b?b.quantity:null;
   const min=int(m.minStock,'minimum stock'),reorder=int(m.reorderLevel,'reorder level');
   if(reorder<min)fail('Reorder below minimum');
   const status=qty===null?'Unreconciled':qty===0?'Zero':qty<=min?'Low':qty<=reorder?'Reorder':'Normal';
   if(status!=='Normal')alerts.push({...describe(m),id,quantity:qty,minStock:min,reorderLevel:reorder,stockAlert:status});
 }
 for(const o of outstanding.values()){
   const m=part(masters,o.sku,o.partId);
   const qty=int(o.quantity,'technician outstanding',0,1000000);
   if(!Array.isArray(o.allocations)||sum(o.allocations)!==qty)fail('Outstanding allocations disagree');
   const issued=dateFields(o.issueDate,asOf);
   if(o.issueDate===null)fail('Issue date required');
   for(const a of o.allocations){
     const q=int(a.quantity,'allocation quantity',0,1000000);
     const b=batches.get(a.batchId);
     if(!b||b.sku!==o.sku||b.partId!==o.partId||a.sku!==o.sku||a.inwardDate!==b.inwardDate||a.fixedRatePaise!==b.fixedRatePaise||a.sequence!==b.sequence||a.issueDate!==o.issueDate)fail('Technician allocation provenance mismatch');
     const id=o.lineId+':'+a.batchId;if(techAllocations.has(id))fail('Duplicate technician allocation');techAllocations.add(id);
     if(q)technician.push({kind:'technician',id,...describe(m),quantity:q,fixedRatePaise:a.fixedRatePaise,valuePaise:money(q,a.fixedRatePaise),
       issueDate:o.issueDate,...issued,reference:str(o.slipId,'issue slip'),technicianId:str(o.technicianId,'technician'),claimStatus:null});
   }
 }
 for(const c of claims.values()){
   const m=part(masters,c.oldSku,c.partId),q=int(c.quantity,'defective quantity',1,1000000),date=dateFields(c.arrivalDate,asOf);
   const row={kind:'defective',id:c.claimId,...describe(m),quantity:q,fixedRatePaise:c.fixedRatePaise,valuePaise:money(q,c.fixedRatePaise),
     arrivalDate:c.arrivalDate,...date,reference:c.reference??'',technicianId:c.technicianId??null,claimStatus:str(c.status,'claim status'),
     physicalLocation:str(c.physicalLocation,'physical location'),expectedClaimPaise:c.expectedClaimPaise===null?null:String(int(c.expectedClaimPaise,'expected claim')),
     receivedCreditPaise:c.receivedCreditPaise===null?null:String(int(c.receivedCreditPaise,'received CN',1)),outcome:c.outcome??null};
   if(row.receivedCreditPaise!==null&&row.outcome!=='approved')fail('Received CN without approved claim');
   // Defective stock = physically in store, even if claim closed. Claim pipeline is separate.
   if(c.physicalLocation==='store')defective.push(row);
   if(c.status!=='Closed'&&row.outcome!=='rejected'&&row.receivedCreditPaise===null)pendingCN.push(row);
 }
 const rows=[...store,...technician,...defective];
 const aging=summarizeAging(rows,asOf);
 const good=total([...store,...technician]);
 const received=[...claims.values()].reduce((s,c)=>s+BigInt(c.receivedCreditPaise??0),0n).toString();
 const cn={quantity:sum(pendingCN),expectedPaise:pendingCN.reduce((s,c)=>s+BigInt(c.expectedClaimPaise??0),0n).toString(),
   unknownExpectedQty:sum(pendingCN.filter(c=>c.expectedClaimPaise===null)),receivedCreditPaise:received};
 return {asOf,store,technician,defective,pendingCN,alerts,aging,good,cn,
   unreconciledCount:alerts.filter(r=>r.stockAlert==='Unreconciled').length};
}
const is45=r=>r.days!==null&&r.days>=45;
function matching(rows,filters){
 const query=(filters.search??'').trim().toLowerCase();
 return rows.filter(r=>(!filters.brand||r.brand===filters.brand)&&(!filters.category||r.category===filters.category)&&
   (!filters.technicianId||r.technicianId===filters.technicianId)&&(!filters.ageBucket||r.ageBucket===filters.ageBucket)&&
   (!query||[r.sku,r.name,r.brand,r.category,r.reference,r.technicianId,r.claimStatus,r.stockAlert,r.physicalLocation].some(v=>String(v??'').toLowerCase().includes(query))));
}
function aggregate(rows,field,keys=null){
 const grouped=new Map((keys??[]).map(k=>[k,[]]));
 for(const r of rows){if(!grouped.has(r[field]))grouped.set(r[field],[]);grouped.get(r[field]).push(r)}
 return [...grouped].map(([label,selected])=>({label,...total(selected)})).sort((a,b)=>a.label.localeCompare(b.label));
}
export function selectRecoveryReport(report,id,filters={}){
 const byId={available:report.store,technician:report.technician,defective:report.defective,
  available45:report.store.filter(is45),technician45:report.technician.filter(is45),defective45:report.defective.filter(is45),
  pendingCN:report.pendingCN,alerts:report.alerts};
 if(id==='brand'||id==='group'){
   const rows=matching([...report.store,...report.technician],filters);
   return aggregate(rows,id==='brand'?'brand':'category',id==='group'&&!filters.category?PRODUCT_GROUPS:null);
 }
 if(!Object.hasOwn(byId,id))fail('Unknown report');
 return matching(byId[id],filters);
}
// Formula-safe CSV. Codes must be imported into Excel as text to retain leading zeros.
const csvCell=v=>{let s=v===null||v===undefined?'':String(v);if(/^[\s]*[=+\-@]|^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
export function recoveryReportCSV(rows){
 if(!Array.isArray(rows))fail('Rows required');
 const columns=[...new Set(rows.flatMap(r=>Object.keys(r)))];
 return '\uFEFF'+[columns.map(csvCell).join(','),...rows.map(r=>columns.map(k=>csvCell(r[k])).join(','))].join('\r\n');
}
