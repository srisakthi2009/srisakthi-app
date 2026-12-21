// Read-only backup envelope for Stores V3 records. No restore writes.
export const BACKUP_ORG='sri-sakthi-electronics';
export const BACKUP_LIMIT=10000;
const PROJECTS=['srisakthi-stores-dev','demo-stores-v3'];
const TOP=['parts','stockBalances','stockMovements','suppliers','receipts','technicians','issueSlips'];
const keysEqual=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===keys.slice().sort().join('|');
function validId(v){return typeof v==='string'&&v.length>0&&v.length<=1500&&v!=='.'&&v!=='..'&&!/[\u0000-\u001f\u007f/]/.test(v)}
export function allowedBackupPath(path){
 if(typeof path!=='string')return false;
 const p=path.split('/');
 if(p.some(x=>!validId(x)))return false;
 if(p.length===2)return TOP.includes(p[0]);
 if(p[0]!=='receipts'||p[2]!=='lines')return false;
 return p.length===4||(p.length===6&&['posting','reversal'].includes(p[4])&&p[5]==='result');
}
function timestamp(v){return keysEqual(v,['__type','seconds','nanoseconds'])&&v.__type==='timestamp'&&Number.isSafeInteger(v.seconds)&&v.seconds>=-62135596800&&v.seconds<=253402300799&&Number.isSafeInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1000000000}
function scalar(v){return v===null||typeof v==='string'||typeof v==='boolean'||Number.isSafeInteger(v)||timestamp(v)}
export function encodeBackupDocument(data){
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid document');
 const out=Object.create(null);
 for(const [k,v] of Object.entries(data)){
  if(!validId(k)||['__proto__','constructor','prototype'].includes(k))throw Error('Invalid field name');
  if(v&&typeof v==='object'&&typeof v.toDate==='function'&&Number.isSafeInteger(v.seconds)){
   const t={__type:'timestamp',seconds:v.seconds,nanoseconds:v.nanoseconds};if(!timestamp(t))throw Error('Invalid timestamp');out[k]=t;
  }else if(scalar(v))out[k]=v;else throw Error('Unsupported document value: '+k);
 }
 return out;
}
function checkRecords(records){
 if(!Array.isArray(records)||records.length>BACKUP_LIMIT)throw Error('Backup document limit exceeded');
 const seen=new Set();
 for(const r of records){
  if(!keysEqual(r,['path','data'])||!allowedBackupPath(r.path)||seen.has(r.path))throw Error('Invalid or duplicate backup path');
  seen.add(r.path);
  if(!r.data||typeof r.data!=='object'||Array.isArray(r.data))throw Error('Invalid document data');
  for(const [k,v] of Object.entries(r.data))if(!validId(k)||['__proto__','constructor','prototype'].includes(k)||!scalar(v))throw Error('Unsupported backup field');
 }
 for(const r of records){const p=r.path.split('/');if(p.length>=4&&!seen.has(p.slice(0,2).join('/')))throw Error('Missing receipt parent');if(p.length===6&&!seen.has(p.slice(0,4).join('/')))throw Error('Missing receipt line parent')}
 return records.slice().sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
}
function canonical(v){
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
 return JSON.stringify(v);
}
async function hash(v){const bytes=new TextEncoder().encode(canonical(v));if(bytes.length>20000000)throw Error('Backup exceeds 20 MB');const b=await crypto.subtle.digest('SHA-256',bytes);return Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('')}
export async function recordsDigest(records){return hash(checkRecords(records))}
export async function createBackupEnvelope(project,records,generatedAt=new Date().toISOString()){
 if(!PROJECTS.includes(project))throw Error('Non-development project refused');
 if(typeof generatedAt!=='string'||!Number.isFinite(Date.parse(generatedAt)))throw Error('Invalid export date');
 const sorted=checkRecords(records);
 const payload={schema:'stores-v3-audit-export-v1',project,organization:BACKUP_ORG,generatedAt,consistency:'two-pass-nontransactional',records:sorted,documentCount:sorted.length};
 return {...payload,sha256:await hash(payload)};
}
export async function verifyBackupEnvelope(b){
 if(!keysEqual(b,['schema','project','organization','generatedAt','consistency','records','documentCount','sha256'])||b.schema!=='stores-v3-audit-export-v1'||b.organization!==BACKUP_ORG||!PROJECTS.includes(b.project)||b.consistency!=='two-pass-nontransactional'||typeof b.sha256!=='string'||!/^([a-f0-9]{64})$/.test(b.sha256))throw Error('Invalid backup envelope');
 const expected=await createBackupEnvelope(b.project,b.records,b.generatedAt);
 if(b.documentCount!==expected.documentCount||b.sha256!==expected.sha256)throw Error('Backup checksum or count mismatch');
 return {documentCount:expected.documentCount,project:b.project,generatedAt:b.generatedAt,sha256:b.sha256};
}
