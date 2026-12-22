// Read-only report formatting. Never infer zero from an incomplete balance scan.
export function buildStockReport(parts,balances,{balancesComplete=false}={}){
 const map=new Map(balances.map(b=>[b.id,b]));
 return parts.map(p=>{
 const b=map.get(p.id),q=b?b.availableQty:balancesComplete?0:null;
 if(q!==null&&(!Number.isSafeInteger(q)||q<0))throw Error('Invalid stock balance: '+p.id);
 if(!Number.isSafeInteger(p.minStock)||p.minStock<0)throw Error('Invalid minimum stock: '+p.id);
 return {id:p.id,sku:p.sku,name:p.name,brand:p.brand,category:p.category,location:p.location??'',active:p.active===true,minStock:p.minStock,availableQty:q,state:q===null?'Unknown':q===0?'Out of stock':q<=p.minStock?'Low stock':'Available'};
 });
}
export function summarizeStock(rows){
 let availableTotal=0n,low=0,out=0,unknown=0,active=0;
 for(const r of rows){if(!r.active)continue;active++;if(r.availableQty===null){unknown++;continue}availableTotal+=BigInt(r.availableQty);if(r.state==='Out of stock')out++;else if(r.state==='Low stock')low++}
 return {active,availableTotal:availableTotal.toString(),low,out,unknown};
}
// Excel-compatible UTF-8 CSV. Prefix formula-like text to prevent execution in spreadsheets.
// Import the SKU column as text to preserve leading zeroes; CSV has no type metadata.
function cell(value){let v=String(value??'');if(/^[\s\u0000-\u001f]*[=+@-]/u.test(v)||/^[\t\r\n]/u.test(v))v="'"+v;return '"'+v.replaceAll('"','""')+'"'}
export function exportStockCsv(rows){const fields=['sku','name','brand','category','location','minStock','availableQty','state','active'];return '\ufeff'+[fields.map(cell).join(','),...rows.map(r=>fields.map(f=>cell(r[f])).join(','))].join('\r\n')}
// Read a bounded complete collection; an exact-limit scan needs one extra probe.
export async function scanCompleteReport(fetchPage,{maxRecords=10000,pageSize=100}={}){
 if(!Number.isSafeInteger(maxRecords)||maxRecords<1||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100)throw Error('Invalid report scan limit');
 const rows=[],seen=new Set();let cursor=null;
 while(true){
  const size=Math.min(pageSize,maxRecords-rows.length+1);
  const docs=await fetchPage(cursor,size);
  if(!Array.isArray(docs)||docs.length>size)throw Error('Invalid report page');
  for(const d of docs){
   if(typeof d.id!=='string'||!d.id||seen.has(d.id))throw Error('Duplicate or invalid report document');
   if(rows.length===maxRecords)throw Error('Report exceeds '+maxRecords+' records; summary and CSV not available');
   seen.add(d.id);rows.push({...d.data(),id:d.id});
  }
  if(docs.length<size)return {rows,complete:true};
  cursor=docs.at(-1);
 }
}
