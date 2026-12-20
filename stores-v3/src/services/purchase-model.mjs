// Stage 4.3 — supplier and PURCHASE DRAFT only; no stock posting.
import {normalizeSku,partDocumentId} from './part-model.mjs';
function field(v,label,max,required=true){
 if(typeof v!=='string')throw new Error(label+' must be text');
 const s=v.trim();
 if((required&&!s)||[...s].length>max||/[\u0000-\u001f\u007f-\u009f]/u.test(s))throw new Error('Invalid '+label);
 return s;
}
export function supplierCode(value){
 const code=field(value,'supplier code',32).toUpperCase();
 if(!/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(code))throw new Error('Supplier code must contain letters, numbers, hyphen or underscore');
 return code;
}
export function supplierDocumentId(code){return 'S_'+supplierCode(code);}
export function validateSupplier(input){
 const code=supplierCode(input.code);
 const phone=field(input.phone??'','phone',32,false);
 if(phone&&!/^[0-9+(). -]+$/.test(phone))throw new Error('Invalid phone');
 return {code,name:field(input.name,'supplier name',160),phone,address:field(input.address??'','address',250,false),active:true};
}
export function invoiceNumber(value){
 const v=field(value,'supplier invoice number',64);
 if(!/^[!-~](?:[ -~]{0,62}[!-~])?$/.test(v))throw new Error('Invalid supplier invoice number');
 return v.toUpperCase();
}
export function receiptDocumentId(supplier,invoice){
 const v=invoiceNumber(invoice).replaceAll('%','%25').replaceAll('/','%2F');
 return 'R_'+supplierDocumentId(supplier)+'~'+v;
}
export function validateReceipt(input){
 const supplier=supplierCode(input.supplierCode),invoice=invoiceNumber(input.invoiceNo);
 if(typeof input.invoiceDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(input.invoiceDate))throw new Error('Invalid invoice date');
 const date=new Date(input.invoiceDate+'T00:00:00.000Z');
 if(!Number.isFinite(date.valueOf())||date.toISOString().slice(0,10)!==input.invoiceDate||date.getUTCFullYear()<2000)throw new Error('Invalid invoice date');
 return {supplierId:supplierDocumentId(supplier),invoiceNo:invoice,invoiceDate:date,status:'draft'};
}
export function validateReceiptLine(input){
 const sku=normalizeSku(input.sku);
 const {qty,unitCostPaise}=input;
 if(!Number.isSafeInteger(qty)||qty<1||qty>1000000)throw new Error('Invalid quantity');
 if(!Number.isSafeInteger(unitCostPaise)||unitCostPaise<0||unitCostPaise>100000000)throw new Error('Invalid unit cost');
 return {partId:partDocumentId(sku),sku,qty,unitCostPaise,lineTotalPaise:qty*unitCostPaise};
}
