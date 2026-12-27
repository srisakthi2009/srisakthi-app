// Restricted, dependency-free OOXML workbook adapter. No formula execution,
// external resource loading, macros, hidden worksheets or legacy .xls support.
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const fail=m=>{throw Error(m)};
const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL='http://schemas.openxmlformats.org/package/2006/relationships';
const DOCREL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const LIMIT=12*1024*1024;
export const XLSX_MIME='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const crcTable=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i>>>0});
export function crc32(a){let c=0xffffffff;for(const b of a)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
const bytes=n=>new Uint8Array(n);
const view=a=>new DataView(a.buffer,a.byteOffset,a.byteLength);
const join=parts=>{const n=parts.reduce((s,a)=>s+a.length,0);if(n>20*1024*1024)fail('Workbook exceeds export limit');const out=bytes(n);let i=0;for(const a of parts){out.set(a,i);i+=a.length}return out};
function zip(files){
 const locals=[],central=[];let offset=0;
 for(const [name,text] of Object.entries(files)){
  const n=enc.encode(name),d=enc.encode(text),crc=crc32(d),h=bytes(30),v=view(h);
  v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);
  v.setUint32(14,crc,true);v.setUint32(18,d.length,true);v.setUint32(22,d.length,true);v.setUint16(26,n.length,true);
  const c=bytes(46),w=view(c);w.setUint32(0,0x02014b50,true);w.setUint16(4,20,true);w.setUint16(6,20,true);w.setUint16(8,0x800,true);w.setUint32(16,crc,true);w.setUint32(20,d.length,true);w.setUint32(24,d.length,true);w.setUint16(28,n.length,true);w.setUint32(42,offset,true);
  locals.push(h,n,d);central.push(c,n);offset+=h.length+n.length+d.length;
 }
 const directory=join(central),e=bytes(22),v=view(e),n=Object.keys(files).length;
 v.setUint32(0,0x06054b50,true);v.setUint16(8,n,true);v.setUint16(10,n,true);v.setUint32(12,directory.length,true);v.setUint32(16,offset,true);
 return join([...locals,directory,e]);
}
function xmlText(v){
 const s=String(v);if(s.length>32767||/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(s))fail('Invalid Excel cell text');
 return s.replace(/_x[0-9a-fA-F]{4}_/g,m=>'_x005F_'+m.slice(1)).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\r','&#13;');
}
function col(i){let s='';for(i++;i;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s}
const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export function writeRecoveryXlsx(rows,{template=false}={}){
 if(!Array.isArray(rows)||!rows.length||rows.length>10001||!Array.isArray(rows[0])||!rows[0].length||rows[0].length>100)fail('Invalid workbook dimensions');
 const width=rows[0].length;if(rows.length*width>250000)fail('Workbook exceeds 250,000 cell limit');let charCount=0;const style=template?' s="1"':'';
 const body=rows.map((r,i)=>{
  if(!Array.isArray(r)||r.length!==width)fail('Inconsistent workbook columns');
  return '<row r="'+(i+1)+'">'+r.map((v,j)=>{
   const ref=col(j)+(i+1);if(v===null||v===undefined)v='';
   if(typeof v==='number'&&Number.isSafeInteger(v)&&Math.abs(v)<1e15)return '<c r="'+ref+'"'+style+'><v>'+v+'</v></c>';
   if(!['number','string','boolean'].includes(typeof v)||typeof v==='number'&&!Number.isSafeInteger(v))fail('Unsupported workbook value');
   const s=xmlText(v);charCount+=s.length;if(charCount>8*1024*1024)fail('Workbook text limit exceeded');
   return '<c r="'+ref+'"'+style+' t="inlineStr"><is><t xml:space="preserve">'+s+'</t></is></c>';
  }).join('')+'</row>';
 }).join('');
 return zip({
  '[Content_Types].xml':xml+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
  '_rels/.rels':xml+'<Relationships xmlns="'+REL+'"><Relationship Id="rId1" Type="'+DOCREL+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  'xl/workbook.xml':xml+'<workbook xmlns="'+NS+'" xmlns:r="'+DOCREL+'"><sheets><sheet name="Stores" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels':xml+'<Relationships xmlns="'+REL+'"><Relationship Id="rId1" Type="'+DOCREL+'/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="'+DOCREL+'/styles" Target="styles.xml"/></Relationships>',
  'xl/styles.xml':xml+'<styleSheet xmlns="'+NS+'"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
  'xl/worksheets/sheet1.xml':xml+'<worksheet xmlns="'+NS+'">'+(template?'<cols><col min="1" max="'+width+'" width="22" customWidth="1" style="1"/></cols>':'')+'<sheetData>'+body+'</sheetData></worksheet>'
 });
}
export function reportRecoveryXlsx(rows){
 if(!Array.isArray(rows)||!rows.length)fail('No report rows');
 const keys=[...new Set(rows.flatMap(r=>Object.keys(r)))];
 return writeRecoveryXlsx([keys,...rows.map(r=>keys.map(k=>r[k]??''))]);
}
async function inflate(data,size){
 if(typeof DecompressionStream!=='function')fail('This browser cannot read compressed Excel files; use CSV instead');
 const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();let length=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>size)fail('Excel decompression size mismatch');chunks.push(value)}}finally{await reader.cancel().catch(()=>{})}
 return join(chunks);
}
export async function readRecoveryZip(input){
 const a=input instanceof Uint8Array?input:new Uint8Array(input);
 if(a.length<22||a.length>2*1024*1024)fail('Excel file must be at most 2 MB');
 const v=view(a),u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true);
 let e=-1;for(let i=a.length-22;i>=Math.max(0,a.length-65557);i--)if(u32(i)===0x06054b50&&i+22+u16(i+20)===a.length){e=i;break}
 if(e<0||u16(e+4)||u16(e+6)||u16(e+8)!==u16(e+10))fail('Invalid or multi-disk Excel archive');
 const count=u16(e+10),start=u32(e+16);if(!count||count>100||start+u32(e+12)!==e)fail('Invalid Excel directory');
 const out=new Map(),intervals=[];let p=start,total=0;
 for(let i=0;i<count;i++){
  if(p+46>e||u32(p)!==0x02014b50)fail('Invalid Excel directory entry');
  const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),compressed=u32(p+20),size=u32(p+24),nl=u16(p+28),el=u16(p+30),cl=u16(p+32),off=u32(p+42);
  if(p+46+nl+el+cl>e||u16(p+34)||flags&~0x80e||![0,8].includes(method)||!nl||off+30>start||u32(off)!==0x04034b50)fail('Unsupported Excel archive entry');
  const name=dec.decode(a.subarray(p+46,p+46+nl));p+=46+nl+el+cl;
  if(!/^[a-zA-Z0-9_./\[\]-]+$/.test(name)||name.startsWith('/')||name.split('/').some(x=>x==='..'||x==='.')||out.has(name)||/vbaProject|externalLinks|embeddings|activeX|macrosheets/i.test(name))fail('Unsafe Excel archive entry');
  const localN=u16(off+26),dataStart=off+30+localN+u16(off+28),end=dataStart+compressed;
  if(dataStart>start||end>start||localN!==nl||dec.decode(a.subarray(off+30,off+30+localN))!==name||u16(off+6)!==flags||u16(off+8)!==method)fail('Invalid Excel local entry');
  if(!(flags&8)&&(u32(off+14)!==crc||u32(off+18)!==compressed||u32(off+22)!==size))fail('Excel directory mismatch');
  if(intervals.some(([l,r])=>off<r&&end>l))fail('Overlapping Excel archive entries');intervals.push([off,end]);
  total+=size;if(total>LIMIT||size>LIMIT)fail('Expanded Excel file exceeds limit');
  const raw=a.subarray(dataStart,end),data=method===0?raw:await inflate(raw,size);
  if(data.length!==size||crc32(data)!==crc)fail('Excel archive checksum mismatch');
  out.set(name,data);
 }
 if(p!==e)fail('Unexpected Excel directory data');return out;
}
function parseXml(files,path,root,ns){
 if(!files.has(path))fail('Missing Excel component: '+path);
 const source=dec.decode(files.get(path));if(/<!DOCTYPE|<!ENTITY/i.test(source))fail('Unsupported Excel XML declaration');
 const doc=new DOMParser().parseFromString(source,'application/xml'),r=doc.documentElement;
 if(r.localName!==root||r.namespaceURI!==ns||doc.getElementsByTagName('parsererror').length)fail('Invalid Excel XML: '+path);return r;
}
const kids=(node,name,ns=NS)=>Array.from(node.children).filter(e=>e.localName===name&&e.namespaceURI===ns);
const only=(node,name,ns=NS)=>{const a=kids(node,name,ns);if(a.length!==1)fail('Invalid Excel '+name);return a[0]};
const decodeText=s=>s.replace(/_x([0-9a-fA-F]{4})_/g,(_,h)=>String.fromCharCode(parseInt(h,16)));
function stringItem(e){return decodeText(kids(e,'t').map(x=>x.textContent).join('')+kids(e,'r').map(x=>kids(x,'t').map(t=>t.textContent).join('')).join(''))}
export async function readRecoveryXlsx(input){
 const files=await readRecoveryZip(input);
 if(typeof DOMParser!=='function')fail('Excel XML reader requires a browser');
 const types=parseXml(files,'[Content_Types].xml','Types','http://schemas.openxmlformats.org/package/2006/content-types');
 if(Array.from(types.children).some(x=>/macroEnabled|vbaProject/i.test(x.getAttribute('ContentType')??'')))fail('Macro-enabled workbooks are not allowed');
 // Reject all external relationship targets, including hyperlinks.
 for(const name of files.keys())if(name.endsWith('.rels')){
  const r=parseXml(files,name,'Relationships',REL);for(const rel of kids(r,'Relationship',REL))if(rel.getAttribute('TargetMode')==='External'||/^[a-z]+:/i.test(rel.getAttribute('Target')??''))fail('External Excel links are not allowed');
 }
 const wb=parseXml(files,'xl/workbook.xml','workbook',NS),sheets=kids(only(wb,'sheets'),'sheet');
 if(sheets.length!==1||!['','visible'].includes(sheets[0].getAttribute('state')??''))fail('Use one visible worksheet only');
 const rels=parseXml(files,'xl/_rels/workbook.xml.rels','Relationships',REL),rr=kids(rels,'Relationship',REL).filter(x=>x.getAttribute('Id')===sheets[0].getAttributeNS(DOCREL,'id'));
 if(rr.length!==1||rr[0].getAttribute('Type')!==DOCREL+'/worksheet')fail('Invalid worksheet relationship');
 const target=rr[0].getAttribute('Target')??'',path=target.startsWith('/')?target.slice(1):'xl/'+target;
 if(!/^xl\/worksheets\/[a-zA-Z0-9_-]+\.xml$/.test(path))fail('Unsupported worksheet path');
 const sheet=parseXml(files,path,'worksheet',NS);
 if(Array.from(sheet.getElementsByTagNameNS(NS,'col')).some(x=>['1','true'].includes(x.getAttribute('hidden'))))fail('Hidden worksheet columns are not allowed');
 if(sheet.getElementsByTagNameNS(NS,'f').length||sheet.getElementsByTagNameNS(NS,'mergeCell').length)fail('Formulas and merged cells are not allowed');
 const shared=files.has('xl/sharedStrings.xml')?kids(parseXml(files,'xl/sharedStrings.xml','sst',NS),'si').map(stringItem):[];
 const rows=[];let previous=0,width=0;
 for(const row of kids(only(sheet,'sheetData'),'row')){
  const ri=Number(row.getAttribute('r'));if(!Number.isInteger(ri)||ri<=previous||ri>201||row.getAttribute('hidden')==='1'||row.getAttribute('hidden')==='true')fail('Use at most 200 data rows, without hidden rows');
  if(ri!==previous+1)fail('Blank or missing worksheet row');previous=ri;
  const cells=[];let prior=-1;
  for(const cell of kids(row,'c')){
   const m=/^([A-Z]{1,2})([1-9]\d*)$/.exec(cell.getAttribute('r')??'');if(!m||Number(m[2])!==ri)fail('Invalid Excel cell reference');
   const ci=[...m[1]].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1;
   if(ci<=prior||ci>=100)fail('Invalid Excel cell order or width');prior=ci;
   const type=cell.getAttribute('t')??'n',vs=kids(cell,'v');if(vs.length>1)fail('Invalid cell value');let value=vs[0]?.textContent??'';
   if(type==='inlineStr')value=stringItem(only(cell,'is'));
   else if(type==='s'){if(!/^\d+$/.test(value)||Number(value)>=shared.length)fail('Invalid shared string index');value=shared[Number(value)]}
   else if(type==='n'&&value!==''){if(!/^[-+]?\d+(?:\.0+)?$/.test(value)||!Number.isSafeInteger(Number(value))||Math.abs(Number(value))>=1e15)fail('Use whole numbers or text in Excel cells');value=Number(value)}
   else if(type!=='n'&&type!=='str')fail('Unsupported Excel cell type');
   if(typeof value==='string'&&value.length>500)fail('Excel import cell exceeds 500 characters');
   cells[ci]=value;
  }
  if(ri===1){width=cells.length;if(!width)fail('Missing Excel header')}
  if(cells.length>width&&cells.slice(width).some(x=>x!==''&&x!==undefined))fail('Unexpected Excel columns');
  const values=Array.from({length:width},(_,i)=>cells[i]??'');if(!values.some(x=>x!==''))fail('Empty worksheet row');rows.push(values);
 }
 if(!rows.length)fail('Empty Excel worksheet');return rows;
}
