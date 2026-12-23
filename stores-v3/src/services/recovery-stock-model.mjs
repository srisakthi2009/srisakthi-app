// R01–R48 recovery foundation. Pure functions only: no Firestore or production writes.
// All prices are integer paise. Exports are not authorization or persistence boundaries.
import { normalizeSku, validatePart } from './part-model.mjs';

export const PRODUCT_GROUPS = Object.freeze([
  'Commercial AC', 'Drum Washing Machine', 'Freezer', 'Home Air Conditioner',
  'Intelligent Robot', 'Micro-wave Oven', 'Refrigerator', 'Small Appliances',
  'Washing Machine', 'Water Heater', "Other's", 'TV', 'Chimney'
]);
const MAX_QTY = 1000000;
function integer(value, label, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error('Invalid ' + label);
  return value;
}
function id(value, label) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new Error('Invalid ' + label);
  return value;
}
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.slice(0,4) === '0000') throw new Error('Invalid calendar date');
  const time = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0,10) !== value) throw new Error('Invalid calendar date');
  return value;
}
function rate(value) { return integer(value, 'fixed rate (paise)'); }
function knownRate(value) { return value === null ? null : rate(value); }
function knownDate(value) { return value === null ? null : validDate(value); }
function sumQty(rows) { return rows.reduce((n, row) => integer(n + row.quantity, 'total quantity'), 0); }
function freezeRows(rows) { return Object.freeze(rows.map(row => Object.freeze(row))); }

export function validateRecoveryPart(input) {
  const base = validatePart(input);
  if (!PRODUCT_GROUPS.includes(base.category)) throw new Error('Select an approved Product Group');
  const maxStock = integer(input.maxStock, 'maximum stock', base.minStock, MAX_QTY);
  const reorderLevel = integer(input.reorderLevel, 'reorder level', base.minStock, maxStock);
  return Object.freeze({...base, fixedRatePaise: rate(input.fixedRatePaise), maxStock, reorderLevel});
}
// Lookup accepts only an active existing master and never trusts user-supplied transaction descriptions/rate.
export function resolvePurchaseLine(master, {sku, quantity}) {
  if (master?.active !== true) throw new Error('Active master is required');
  const part = validateRecoveryPart(master);
  if (normalizeSku(sku) !== part.sku) throw new Error('Part code mismatch');
  const qty = integer(quantity, 'quantity', 1, MAX_QTY);
  return Object.freeze({sku:part.sku, brand:part.brand, category:part.category,
    name:part.name, quantity:qty, fixedRatePaise:part.fixedRatePaise,
    lineValuePaise:(BigInt(qty)*BigInt(part.fixedRatePaise)).toString()});
}
export function createInwardBatch(master, input) {
  const line = resolvePurchaseLine(master, input);
  return Object.freeze({batchId:id(input.batchId,'batch ID'), sku:line.sku,
    inwardDate:validDate(input.inwardDate), sequence:integer(input.sequence,'posting sequence'),
    fixedRatePaise:line.fixedRatePaise, quantity:line.quantity});
}
function validateBatches(batches, sku) {
  if (!Array.isArray(batches)) throw new Error('Batches required');
  const seen = new Set();
  return batches.map(b => {
    const batchId = id(b.batchId,'batch ID');
    if (seen.has(batchId)) throw new Error('Duplicate batch ID');
    seen.add(batchId);
    if (normalizeSku(b.sku)!==sku) throw new Error('Mixed part codes in FIFO allocation');
    return {batchId,sku,inwardDate:knownDate(b.inwardDate),sequence:integer(b.sequence,'posting sequence'),
      fixedRatePaise:knownRate(b.fixedRatePaise),quantity:integer(b.quantity,'batch balance',0,MAX_QTY)};
  });
}
// Oldest actual inward date first. Posting sequence and ID are deterministic tie-breakers.
// An unknown legacy date cannot establish FIFO order: reconcile it instead of inventing a date.
export function planFifoIssue({sku, quantity, batches, issueDate}) {
  sku=normalizeSku(sku);
  validDate(issueDate);
  let need = integer(quantity,'issue quantity',1,MAX_QTY);
  const rows=validateBatches(batches,sku);
  const eligible=rows.filter(b=>b.quantity>0);
  if (eligible.some(b=>b.inwardDate===null)) throw new Error('Reconcile unknown inward dates before FIFO issue');
  const available=eligible.filter(b=>b.inwardDate<=issueDate);
  if (sumQty(available)<need) throw new Error('Insufficient stock on issue date');
  available.sort((a,b)=> a.inwardDate.localeCompare(b.inwardDate) || a.sequence-b.sequence ||
    (a.batchId < b.batchId ? -1 : a.batchId > b.batchId ? 1 : 0));
  const allocations=[];
  for (const batch of available) {
    if (!need) break;
    const taken=Math.min(need,batch.quantity);
    allocations.push({...batch,quantity:taken,issueDate});
    batch.quantity-=taken;
    need-=taken;
  }
  const knownValue=allocations.reduce((n,a)=>n+(a.fixedRatePaise===null?0n:BigInt(a.quantity)*BigInt(a.fixedRatePaise)),0n);
  return Object.freeze({allocations:freezeRows(allocations),remainingBatches:freezeRows(rows),
    knownValuePaise:knownValue.toString(),unknownRateQty:sumQty(allocations.filter(a=>a.fixedRatePaise===null))});
}
// Return dispositions are applied to outstanding allocations, not to store stock a second time.
// Good / Unused can restore the original batch; Used / Consumed cannot.
export const RETURN_TYPES=Object.freeze(['Good / Unused','Used / Consumed','Defective']);
export function planTechnicianDisposition({allocations, quantity, type}) {
  if (!Array.isArray(allocations) || !allocations.length) throw new Error('Outstanding issue allocations required');
  if (!RETURN_TYPES.includes(type)) throw new Error('Invalid return type');
  let need=integer(quantity,'return quantity',1,MAX_QTY);
  const sku=normalizeSku(allocations[0].sku);
  const remaining=validateBatches(allocations,sku).map((b,i)=>({...b,issueDate:validDate(allocations[i].issueDate)}));
  if (sumQty(remaining)<need) throw new Error('Return exceeds outstanding quantity');
  const disposed=[];
  for(const row of remaining) {
    if (!need) break;
    const taken=Math.min(need,row.quantity);
    if(taken) disposed.push({...row,quantity:taken});
    row.quantity-=taken; need-=taken;
  }
  return Object.freeze({remaining:freezeRows(remaining),disposed:freezeRows(disposed),
    restoreToStore:freezeRows(type==='Good / Unused'?disposed.map(({issueDate,...b})=>b):[]),
    consumedQuantity:type==='Good / Unused'?0:quantity,
    customerDefectiveIntakeRequired:type==='Defective'});
}
export const AGE_BUCKETS=Object.freeze(['0–30','31–44','45–60','61–90','91+','Unknown']);
export function ageBucket(date, asOf) {
  validDate(asOf);
  if (date===null) return 'Unknown';
  validDate(date);
  const days=(Date.parse(asOf+'T00:00:00Z')-Date.parse(date+'T00:00:00Z'))/86400000;
  if(days<0) throw new Error('Future stock date');
  return days<=30?'0–30':days<=44?'31–44':days<=60?'45–60':days<=90?'61–90':'91+';
}
// Input rows are separately classified physical balances (NOT movement history).
// Store age = original inward date; technician = issue date; defective = arrival date.
// Unknown costs/dates remain visible and are never converted to zero-day or zero-rate stock.
export function summarizeAging(rows,asOf) {
  validDate(asOf);
  if (!Array.isArray(rows)) throw new Error('Stock rows required');
  const kinds={store:'inwardDate',technician:'issueDate',defective:'arrivalDate'};
  const result=Object.fromEntries(Object.keys(kinds).map(kind=>[kind,{
    quantity:0,knownValuePaise:0n,unknownRateQty:0,unknownAgeQty:0,age45PlusQty:0,
    age45PlusKnownValuePaise:0n,age45PlusUnknownRateQty:0,
    buckets:Object.fromEntries(AGE_BUCKETS.map(b=>[b,0]))
  }]));
  for(const row of rows) {
    if(!Object.hasOwn(kinds,row.kind)) throw new Error('Unknown stock category');
    const qty=integer(row.quantity,'stock quantity',0,MAX_QTY);
    const r=result[row.kind], cost=knownRate(row.fixedRatePaise), bucket=ageBucket(row[kinds[row.kind]],asOf);
    const value=cost===null?0n:BigInt(qty)*BigInt(cost);
    const add=(key,n)=>{r[key]=integer(r[key]+n,key);};
    add('quantity',qty); r.knownValuePaise+=value;
    r.buckets[bucket]=integer(r.buckets[bucket]+qty,'bucket quantity');
    if(cost===null) add('unknownRateQty',qty);
    if(bucket==='Unknown') add('unknownAgeQty',qty);
    if(['45–60','61–90','91+'].includes(bucket)) {
      add('age45PlusQty',qty); r.age45PlusKnownValuePaise+=value;
      if(cost===null) add('age45PlusUnknownRateQty',qty);
    }
  }
  return Object.freeze(Object.fromEntries(Object.entries(result).map(([kind,r])=>[kind,Object.freeze({
    ...r,knownValuePaise:r.knownValuePaise.toString(),age45PlusKnownValuePaise:r.age45PlusKnownValuePaise.toString(),
    buckets:Object.freeze(r.buckets)
  })])));
}
