// Trusted-server candidate: no browser credentials, no database writes in preview.
import {createHash} from 'node:crypto';
import {parseCsvRows} from './part-import-model.mjs';
import {normalizeSku,partDocumentId} from './part-model.mjs';
import {resolvePurchaseLine} from './recovery-stock-model.mjs';
import {purchaseCommand,openingCommand,masterCreateCommand,postRecoveryMasterCreate,postRecoveryOpening,postRecoveryPurchase,verifyRecoveryImportAdmin} from './recovery-posting.mjs';
import {recoveryReportCSV} from './recovery-report-model.mjs';
export const IMPORT_HEADERS=Object.freeze(Object.fromEntries(Object.entries({
 masters:['sku','brand','name','category','location','minStock','maxStock','reorderLevel','fixedRatePaise'],
 suppliers:['id','name','phone','address'],technicians:['id','name','phone'],
 opening:['sku','source','countDate','quantity','reference','batchQuantity','inwardDate','fixedRatePaise','sourceReference'],
 purchase:['supplierId','invoiceNo','invoiceDate','inwardDate','orderType','taxPaise','remarks','sku','quantity']
}).map(([k,v])=>[k,Object.freeze(v)])));
const fail=m=>{throw Error(m)};
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const number=(v,label,optional=false)=>{
 if(v===''&&optional)return null;
 if(typeof v==='string'&&/^\d+$/.test(v))v=Number(v);
 if(!Number.isSafeInteger(v)||v<0)fail(label+' must be a nonnegative whole number');
 return v;
};
const invoiceKey=(s,i)=>JSON.stringify([s,i.trim().normalize('NFKC').toUpperCase()]);
const headerFor=kind=>Object.hasOwn(IMPORT_HEADERS,kind)?IMPORT_HEADERS[kind]:fail('Unknown import type');
export function recoveryImportTemplate(kind){return '\uFEFF'+headerFor(kind).join(',')+'\r\n'}
function index(rows,key,label){
 if(!Array.isArray(rows))fail('Missing snapshot '+label);
 const m=new Map();for(const row of rows){const k=key(row);if(typeof k!=='string'||m.has(k))fail('Invalid or duplicate snapshot '+label);m.set(k,row);}return m;
}
export function previewRecoveryImport({kind,source,snapshot}){
 const headers=headerFor(kind);
 if(snapshot?.complete!==true)fail('Complete trusted snapshot required');
 const masters=index(snapshot.masters,r=>partDocumentId(r.sku),'masters');
 const suppliers=index(snapshot.suppliers,r=>r.id,'suppliers');
 const technicians=index(snapshot.technicians,r=>r.id,'technicians');
 const balances=index(snapshot.balances,r=>partDocumentId(r.sku),'balances');
 const openings=index(snapshot.openings,r=>partDocumentId(r.sku),'openings');
 const receipts=index(snapshot.receipts,r=>invoiceKey(r.supplierId,r.invoiceNo),'receipts');
 if(!Array.isArray(snapshot.batches))fail('Missing snapshot batches');
 const batchParts=new Set(snapshot.batches.map(r=>partDocumentId(r.sku)));
 const rows=typeof source==='string'?parseCsvRows(source):source;
 if(!Array.isArray(rows)||rows.length<2||rows.length>201)fail('Expected 1–200 data rows');
 if(!Array.isArray(rows[0])||rows[0].length!==headers.length||headers.some((h,i)=>h!==rows[0][i]))fail('Use exact template header and order');
 const errors=[],groups=new Map(),commands=[];
 const addError=(row,error)=>errors.push({row,error:String(error.message??error)});
 const ints=new Set(['minStock','maxStock','reorderLevel','fixedRatePaise','quantity','batchQuantity','taxPaise']);
 const seenRows=new Set();
 for(let i=1;i<rows.length;i++){
  const row=i+1;
  try{
   const cells=rows[i];
   if(!Array.isArray(cells)||cells.length!==headers.length)fail('Unexpected column count');
   const v=Object.fromEntries(headers.map((h,j)=>{
    const cell=cells[j]??'';
    if(typeof cell!=='string'&&!(ints.has(h)&&typeof cell==='number'))fail(h+' must be text (Excel: format identifiers as Text)');
    if(typeof cell==='string'&&(cell.length>500||/[\x00-\x1f\x7f]/.test(cell)||(/^\s*[=+\-@]/.test(cell)&&!(h==='phone'&&/^\+\d[\d ()-]*$/.test(cell.trim())))))fail('Unsafe or oversized cell: '+h);
    return [h,typeof cell==='string'?cell.trim():cell];
   }));
   const fingerprint=JSON.stringify(v);
   if(seenRows.has(fingerprint))fail('Duplicate row');seenRows.add(fingerprint);
   if(['masters','suppliers','technicians'].includes(kind)){
    if(kind==='masters')for(const h of ['minStock','maxStock','reorderLevel','fixedRatePaise'])v[h]=number(v[h],h);
    const c=masterCreateCommand({kind,record:v,operationId:'preview'});
    const existing={masters,suppliers,technicians}[kind];
    if(existing.has(c.id)||groups.has(c.id))fail('Duplicate or existing master');
    groups.set(c.id,{row});commands.push({rows:[row],command:c});
   }else if(kind==='opening'){
    const sku=normalizeSku(v.sku),id=partDocumentId(sku),master=masters.get(id);
    if(master?.active!==true)fail('Active part required');
    if(balances.has(id)||openings.has(id)||batchParts.has(id))fail('Opening already initialized or has batch history');
    const quantity=number(v.quantity,'Verified quantity');
    const head={sku,source:v.source,countDate:v.countDate,quantity,reference:v.reference};
    const batch=v.batchQuantity===''?null:{quantity:number(v.batchQuantity,'batch quantity'),inwardDate:v.inwardDate||null,fixedRatePaise:number(v.fixedRatePaise,'historical rate',true),sourceReference:v.sourceReference};
    if(!batch&&(quantity!==0||v.inwardDate!==''||v.fixedRatePaise!==''||v.sourceReference!==''))fail('Missing batch quantity or inconsistent zero opening');
    group(id,head,batch,row);
   }else{
    const sku=normalizeSku(v.sku),id=partDocumentId(sku);
    if(suppliers.get(v.supplierId)?.active!==true)fail('Active supplier required');
    const b=balances.get(id);if(b?.reconciled!==true||!Number.isSafeInteger(b.quantity)||b.quantity<0)fail('Verified opening required');
    const quantity=number(v.quantity,'Quantity');resolvePurchaseLine(masters.get(id),{sku,quantity});
    const idInvoice=invoiceKey(v.supplierId,v.invoiceNo);
    if(receipts.has(idInvoice))fail('Supplier invoice already posted');
    group(idInvoice,{supplierId:v.supplierId,invoiceNo:v.invoiceNo,invoiceDate:v.invoiceDate,inwardDate:v.inwardDate,orderType:v.orderType,taxPaise:number(v.taxPaise,'Actual tax',true),remarks:v.remarks},{sku,quantity},row);
   }
  }catch(e){addError(row,e)}
 }
 function group(id,head,line,row){
  let g=groups.get(id);
  if(!g){g={head,lines:[],rows:[]};groups.set(id,g);}
  if(JSON.stringify(g.head)!==JSON.stringify(head))fail('Inconsistent repeated header');
  if(line)g.lines.push(line);g.rows.push(row);
 }
 if(kind==='opening'||kind==='purchase')for(const g of groups.values()){
  try{
   const base={...g.head,operationId:'preview'};
   const c=kind==='opening'?openingCommand({...base,batches:g.lines,verified:true}):purchaseCommand({...base,lines:g.lines});
   if(kind==='purchase')c.reviewedLines=c.lines.map(l=>resolvePurchaseLine(masters.get(partDocumentId(l.sku)),l));
   commands.push({rows:g.rows,command:c});
  }catch(e){for(const row of g.rows)addError(row,e)}
 }
 // Any invalid row invalidates the whole preview; no partial approval.
 if(kind==='purchase'){
  const totals=new Map();
  for(const {rows,command} of commands)for(const line of command.lines){
   const id=partDocumentId(line.sku),qty=(totals.get(id)??balances.get(id).quantity)+line.quantity;
   totals.set(id,qty);if(qty>1000000000)for(const row of rows)addError(row,'Combined imports exceed stock limit');
  }
 }
 const ok=errors.length===0&&commands.length>0;
 return {ok,kind,rowCount:rows.length-1,errors,commands:ok?commands:[],digest:ok?hash([kind,commands]):null};
}
export function recoveryImportErrorCsv(preview){return recoveryReportCSV(preview.errors)}
// Caller MUST load trusted consistent snapshot and verified actor server-side.
// Per-command atomic, not file atomic. Stop on first failure; do not silently retry.
export async function executeRecoveryImport(store,actor,{kind,source,snapshot,expectedDigest,confirmed}){
 await verifyRecoveryImportAdmin(store,actor);
 if(confirmed!==true)fail('Explicit approval required');
 const preview=previewRecoveryImport({kind,source,snapshot});
 if(!preview.ok||preview.digest!==expectedDigest)fail('Invalid or changed preview');
 const completed=[];
 for(let i=0;i<preview.commands.length;i++){
  const {rows,command}=preview.commands[i];
  const input={...command,operationId:'IMP_'+hash([preview.digest,i])};
  try{
   const result=await (kind==='opening'?postRecoveryOpening(store,actor,{...input,verified:true}):kind==='purchase'?postRecoveryPurchase(store,actor,input):postRecoveryMasterCreate(store,actor,input));
   completed.push({rows,result});
  }catch(e){return {status:'stopped',completed,failed:{rows,error:e.message},pending:preview.commands.slice(i+1).map(c=>c.rows)}}
 }
 return {status:'completed',completed,failed:null,pending:[]};
}
