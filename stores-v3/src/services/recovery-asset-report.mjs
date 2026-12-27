// R44 asset reports are separate from stock and claim KPIs.
const fail=m=>{throw Error(m)};
function count(v,label){if(!Number.isSafeInteger(v)||v<0)fail('Invalid '+label);return v}
function index(rows,key){
 if(!Array.isArray(rows))fail('Missing '+key+' collection');
 const map=new Map();for(const r of rows){if(typeof r[key]!=='string'||!r[key]||map.has(r[key]))fail('Invalid/duplicate '+key);map.set(r[key],r)}return map;
}
function value(qty,rate){return rate===null?null:(BigInt(qty)*BigInt(count(rate,'asset rate'))).toString()}
function total(rows,qtyKey='quantity',rateKey='unitValuePaise'){
 let quantity=0,knownValuePaise=0n,unknownRateQty=0;
 for(const r of rows){const q=count(r[qtyKey],qtyKey);quantity=count(quantity+q,'total quantity');const v=value(q,r[rateKey]);
  if(v===null)unknownRateQty=count(unknownRateQty+q,'unknown quantity');else knownValuePaise+=BigInt(v);}
 return {quantity,knownValuePaise:knownValuePaise.toString(),unknownRateQty};
}
const qtyFields=['availableQty','assignedQty','damagedQty','lostQty'];
export function buildRecoveryAssetReport(snapshot){
 if(snapshot.complete!==true)fail('Complete consistent asset snapshot required');
 const assets=index(snapshot.assets,'assetId'),assignments=index(snapshot.assetAssignments,'assignmentId'),events=index(snapshot.assetEvents,'eventId');
 const serials=new Set(),codes=new Set(),pending=[],assetRows=[],assignedByAsset=new Map();
 for(const a of assets.values()){
  if(typeof a.code!=='string'||!a.code||codes.has(a.code))fail('Duplicate or invalid asset code');codes.add(a.code);
  if(a.serial!==null){if(typeof a.serial!=='string'||!a.serial||serials.has(a.serial)||a.quantity!==1)fail('Invalid serialized asset');serials.add(a.serial)}
  const q=count(a.quantity,'asset quantity');
  if(qtyFields.reduce((n,f)=>n+count(a[f],f),0)!==q)fail('Asset quantity mismatch');
  assetRows.push({assetId:a.assetId,code:a.code,name:a.name,category:a.category,serial:a.serial,
   quantity:q,availableQty:a.availableQty,assignedQty:a.assignedQty,damagedQty:a.damagedQty,lostQty:a.lostQty,
   unitValuePaise:a.unitValuePaise,depositPaise:a.depositPaise,registeredValuePaise:value(q,a.unitValuePaise)});
 }
 for(const a of assignments.values()){
  const asset=assets.get(a.assetId);if(!asset||a.code!==asset.code||a.serial!==asset.serial||a.unitValuePaise!==asset.unitValuePaise||a.depositPaise!==asset.depositPaise)fail('Asset assignment provenance mismatch');
  const q=count(a.outstandingQty,'outstanding');
  if(q+['returnedQty','damagedQty','lostQty'].reduce((n,f)=>n+count(a[f],f),0)!==count(a.quantity,'issued quantity'))fail('Assignment quantity mismatch');
  assignedByAsset.set(a.assetId,count((assignedByAsset.get(a.assetId)??0)+q,'assigned sum'));
  if(q)pending.push({assignmentId:a.assignmentId,assetId:a.assetId,code:a.code,name:asset.name,category:asset.category,serial:asset.serial,
   technicianId:a.technicianId,issueDate:a.issueDate,condition:a.condition,quantity:q,unitValuePaise:a.unitValuePaise,
   valuePaise:value(q,a.unitValuePaise),nominalDepositPaise:value(q,a.depositPaise),depositPaise:a.depositPaise});
 }
 for(const a of assets.values())if(a.assignedQty!==(assignedByAsset.get(a.assetId)??0))fail('Assigned quantity does not reconcile');
 const statement=[...events.values()].map(e=>{
   const asset=assets.get(e.assetId);if(!asset)fail('Asset event missing master');
   return {eventId:e.eventId,code:asset.code,name:asset.name,category:asset.category,serial:asset.serial,type:e.type,
     date:e.eventDate??e.issueDate??e.registeredDate,technicianId:e.technicianId??null,quantity:e.quantity,
     disposition:e.disposition??null,condition:e.condition??null,reference:e.reference??'',remarks:e.remarks??'',actor:e.actor};
 });
 const technicians=[...new Set(pending.map(r=>r.technicianId))].sort().map(technicianId=>({technicianId,...total(pending.filter(r=>r.technicianId===technicianId))}));
 return {assetRows,pending,statement,technicians,summary:{
  registered:total(assetRows),available:total(assetRows,'availableQty'),assigned:total(assetRows,'assignedQty'),
  damaged:total(assetRows,'damagedQty'),lost:total(assetRows,'lostQty'),
  outstandingNominalDeposit:total(pending,'quantity','depositPaise')
 }};
}
export function filterRecoveryAssetRows(rows,{technicianId='',category='',search=''}={}){
 const q=search.trim().toLowerCase();
 return rows.filter(r=>(!technicianId||r.technicianId===technicianId)&&(!category||r.category===category)&&
  (!q||[r.code,r.name,r.serial,r.technicianId,r.reference,r.disposition].some(v=>String(v??'').toLowerCase().includes(q))));
}
