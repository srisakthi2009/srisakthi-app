// Pure stock posting model — no network or Firebase imports.
import {partDocumentId,normalizeSku} from './part-model.mjs';
export const MAX_MOVEMENT_QTY=1000000;
export const MAX_BALANCE=1000000000;
export function validateStockRequest(input){
  if(!input || typeof input!=='object') throw new Error('Stock details required');
  const sku=normalizeSku(input.sku);
  const {type,qty,operationId}=input;
  if(type!=='receipt' && type!=='issue') throw new Error('Only Stock IN or Stock OUT supported');
  if(!Number.isSafeInteger(qty)||qty<1||qty>MAX_MOVEMENT_QTY) throw new Error('Quantity must be a whole number from 1 to 1000000');
  if(typeof operationId!=='string'||!/^M_[a-f0-9]{32}$/.test(operationId)) throw new Error('Invalid operation ID');
  if(typeof input.reference!=='string') throw new Error('Reference required');
  const reference=input.reference.trim();
  if(!reference||Array.from(reference).length>120||/[\u0000-\u001f\u007f-\u009f]/u.test(reference)) throw new Error('Reference must be 1–120 characters');
  return Object.freeze({sku,partId:partDocumentId(sku),type,qty,operationId,reference});
}
export function nextStockBalance(current, input){
  const {type,qty}=validateStockRequest(input);
  if(!Number.isSafeInteger(current)||current<0||current>MAX_BALANCE) throw new Error('Invalid existing balance');
  const next=current+(type==='receipt'?qty:-qty);
  if(next<0) throw new Error('Insufficient stock');
  if(next>MAX_BALANCE) throw new Error('Stock capacity exceeded');
  return next;
}
export function sameStockOperation(movement,input,uid){
  const v=validateStockRequest(input);
  return !!movement&&movement.partId===v.partId&&movement.sku===v.sku&&movement.type===v.type&&movement.qty===v.qty&&movement.reference===v.reference&&movement.createdBy===uid;
}
