import {validatePart,partDocumentId} from './part-model.mjs';
export const CSV_HEADERS=['Part Code','Brand','Part Description','Product Group','Rack / Bin Location','Minimum Stock'];
export const MAX_IMPORT_ROWS=200;
export function parseCsvRows(text){
 if(typeof text!=='string'||text.length>1000000)throw Error('CSV file exceeds 1,000,000 characters');
 const s=text.replace(/^\uFEFF/,'');
 const rows=[];let row=[],cell='',quoted=false,closed=false;
 function flush(){row.push(cell);cell='';closed=false}
 function newline(){flush();if(row.some(v=>v!==''))rows.push(row);row=[];if(rows.length>MAX_IMPORT_ROWS+1)throw Error('Maximum 200 data rows per file')}
 for(let i=0;i<s.length;i++){
  const c=s[i];
  if(quoted){if(c==='"'){if(s[i+1]==='"'){cell+='"';i++}else{quoted=false;closed=true}}else cell+=c;continue}
  if(c===','){flush();continue}
  if(c==='\n'||c==='\r'){if(c==='\r'&&s[i+1]==='\n')i++;newline();continue}
  if(closed)throw Error('Unexpected character after quoted cell');
  if(c==='"'){if(cell!=='')throw Error('Invalid quote');quoted=true;continue}
  cell+=c;
 }
 if(quoted)throw Error('Unclosed quote');
 if(row.length||cell!==''||closed)newline();
 if(!rows.length)throw Error('CSV is empty');
 return rows;
}
export function parseImportCsv(text){
 const rows=parseCsvRows(text);
 const headers=rows.shift().map(x=>x.trim());
 if(headers.length!==CSV_HEADERS.length||headers.some((x,i)=>x!==CSV_HEADERS[i]))throw Error('Use the exact template header and column order');
 if(!rows.length)throw Error('No data rows');
 const entries=rows.map((cells,i)=>{
  const result={row:i+2,part:null,id:null,error:null};
  try{
   if(cells.length!==6)throw Error('Expected six columns');
   const [sku,brand,name,category,location,min]=cells;
   if(!/^\d+$/.test(min.trim()))throw Error('Minimum Stock must be a whole number');
   result.part=validatePart({sku,brand,name,category,location,minStock:Number(min.trim())});
   result.id=partDocumentId(result.part.sku);
  }catch(e){result.error=e.message}
  return result;
 });
 const counts=new Map();for(const r of entries)if(r.id)counts.set(r.id,(counts.get(r.id)||0)+1);
 for(const r of entries)if(r.id&&counts.get(r.id)>1)r.error='Duplicate Part Code within file';
 return entries;
}
export function importTemplateCsv(){
 return '\uFEFF'+CSV_HEADERS.join(',')+'\r\n';
}
