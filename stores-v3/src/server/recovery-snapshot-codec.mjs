const fail=m=>{throw Error(m)};
const own=(o,k)=>Object.hasOwn(o,k);
const plain=o=>o!==null&&typeof o==='object'&&(Object.getPrototypeOf(o)===Object.prototype||Object.getPrototypeOf(o)===null);
// Preserve SDK Timestamp seconds+nanos without converting to milliseconds.
// Reserved tag rejected in ordinary maps to avoid ambiguity on restore.
export function encodeValue(v,Timestamp,depth=0){
 if(depth>24)fail('Snapshot nesting limit');
 if(v instanceof Timestamp){
  if(!Number.isSafeInteger(v.seconds)||!Number.isInteger(v.nanoseconds)||v.nanoseconds<0||v.nanoseconds>=1e9)fail('Invalid timestamp');
  return {$sseTimestamp:[v.seconds,v.nanoseconds]};
 }
 if(v===null||typeof v==='string'||typeof v==='boolean'||Number.isSafeInteger(v))return v;
 if(Array.isArray(v))return v.map(x=>encodeValue(x,Timestamp,depth+1));
 if(!plain(v)||own(v,'$sseTimestamp')||Object.keys(v).some(k=>['__proto__','constructor','prototype'].includes(k)))fail('Unsupported snapshot value');
 return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encodeValue(x,Timestamp,depth+1)]));
}
// Only the exact reserved tag represents a timestamp. Reject ambiguous or malformed maps.
export function decodeValue(v,Timestamp,depth=0){
 if(depth>24)fail('Restore nesting limit');
 if(v===null||typeof v==='string'||typeof v==='boolean'||Number.isSafeInteger(v))return v;
 if(Array.isArray(v))return v.map(x=>decodeValue(x,Timestamp,depth+1));
 if(!plain(v)||Object.keys(v).some(k=>['__proto__','constructor','prototype'].includes(k)))fail('Unsupported restore value');
 if(own(v,'$sseTimestamp')){
  const t=v.$sseTimestamp;
  if(Object.keys(v).length!==1||!Array.isArray(t)||t.length!==2||!Number.isSafeInteger(t[0])||t[0]<-62135596800||t[0]>253402300799||!Number.isInteger(t[1])||t[1]<0||t[1]>=1e9)fail('Invalid restore timestamp');
  return new Timestamp(t[0],t[1]);
 }
 return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,decodeValue(x,Timestamp,depth+1)]));
}
