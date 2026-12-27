import {PRODUCT_GROUPS,AGE_BUCKETS,validateRecoveryPart} from '../services/recovery-stock-model.mjs';
import {REPORTS} from '../services/recovery-report-model.mjs';
import {normalizeSku} from '../services/part-model.mjs';
import {newOperationId,rupeesToPaise,amountText} from './recovery-client.mjs';
const $=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e};
const button=(text,fn,cls='secondary')=>{const b=$('button',text,cls);b.type='button';b.addEventListener('click',fn);return b};
const field=(label,name,type='text',options={})=>{
 const l=$('label',undefined,'field');l.append($('span',label));let i;
 if(type==='select'){i=$('select');for(const v of options.values??[]){const [key,text]=Array.isArray(v)?v:[v,v];i.append(new Option(text,key));}}
 else if(type==='textarea')i=$('textarea');else{i=$('input');i.type=type;}
 i.name=name;i.required=options.required!==false;if(options.value!==undefined)i.value=options.value;
 if(options.placeholder)i.placeholder=options.placeholder;if(options.min!==undefined)i.min=options.min;if(options.max!==undefined)i.max=options.max;if(type==='number')i.step='1';if(options.readOnly)i.readOnly=true;
 l.append(i);if(options.help)l.append($('small',options.help));return {l,i};
};
const panel=(heading,sub)=>{const p=$('section',undefined,'panel');p.append($('h2',heading));if(sub)p.append($('p',sub,'muted'));return p};
const table=(rows,cols)=>{const wrap=$('div',undefined,'tablewrap'),t=$('table'),head=$('thead'),hr=$('tr'),body=$('tbody');
 for(const [,label] of cols)hr.append($('th',label));head.append(hr);t.append(head,body);
 if(!rows.length){const r=$('tr'),td=$('td','No matching records');td.colSpan=cols.length;r.append(td);body.append(r);}
 for(const r of rows){const tr=$('tr');for(const [k,,format] of cols)tr.append($('td',format?format(r[k]):r[k]??'—'));body.append(tr);}
 wrap.append(t);return wrap;
};
const num=(v,label,min=0,max=1e6)=>{if(!/^\d+$/.test(v))throw Error(label+' must be a whole number');const n=Number(v);if(!Number.isSafeInteger(n)||n<min||n>max)throw Error(label+' outside allowed range');return n};
const todayISO=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const download=(name,text,type='text/csv;charset=utf-8')=>{const a=$('a'),url=URL.createObjectURL(new Blob([text],{type}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
const navItems=[['dashboard','Dashboard'],['masters','Part & Other Masters'],['purchase','Purchase / Inward'],['opening','Opening Stock'],['stockOut','Stock OUT'],['reports','Stock & Aging Reports'],['import','CSV Import'],['technicians','Technician'],['defective','Defective & CN'],['assets','Tools & Uniforms'],['backup','Backup & Recovery']];
const reportCols=[['sku','Part Code'],['name','Description'],['brand','Brand'],['category','Product Group'],['quantity','Qty'],['stockDate','Date'],['days','Days'],['ageBucket','Aging'],['fixedRatePaise','Rate',amountText],['valuePaise','Value',amountText],['reference','Reference'],['technicianId','Technician']];
export function mountRecoveryApp(root,client){
 if(!root||!['demo','development'].includes(client?.mode)||typeof client.call!=='function')throw Error('Invalid app configuration');
 const demo=client.mode==='demo';let active='dashboard',busy=false,page=0,reportId='available',data=null,reviewPending=false;
 root.replaceChildren();root.className='layout';
 const side=$('aside',undefined,'side'),brand=$('div',undefined,'brand'),brandMark=$('div','SS','monogram'),brandText=$('div');
 brandText.append($('strong','Sri Sakthi Electronics'),$('span','Stores V3'));brand.append(brandMark,brandText);side.append(brand);
 const nav=$('nav',undefined,'nav');nav.setAttribute('aria-label','Inventory modules');side.append(nav,$('div',demo?'Sample data · no connection':'Development only · admin session','side-foot'));
 const workspace=$('div',undefined,'workspace'),header=$('header',undefined,'top');
 header.append($('strong','Inventory Management'),$('span',demo?'DEMO · READ ONLY':'DEVELOPMENT ONLY','status'));
 const main=$('main',undefined,'main');main.id='main-panel';workspace.append(header,main);root.append(side,workspace);
 const buttons=new Map();
 for(const [key,label] of navItems){const b=button(label,()=>go(key), '');b.dataset.module=key;buttons.set(key,b);nav.append(b);}
 function setBusy(v){busy=v;for(const b of buttons.values())b.disabled=v;}
 function feedback(parent){const n=$('div',undefined,'feedback');n.setAttribute('role','status');parent.append(n);return n;}
 function message(n,text,cls=''){n.textContent=text;n.className='feedback '+cls;}
 function title(name,subtitle){const h=$('div',undefined,'hero'),text=$('div');text.append($('h1',name),$('p',subtitle,'muted'));h.append(text);main.append(h);return h;}
 async function go(key){
  if(busy)return;if(reviewPending&&!demo&&!confirm('Leave this reviewed entry? If a save was attempted, verify the ledger and operation ID before starting a new entry.'))return;reviewPending=false;active=key;page++;main.replaceChildren();for(const [id,b] of buttons)b.setAttribute('aria-current',id===key?'page':'false');
  try{
   if(key==='dashboard')await dashboard(page);else if(key==='reports')await reports(page);else if(key==='masters')masters();else if(key==='purchase')purchase();else if(key==='opening')opening();else if(key==='stockOut')stockOut();else if(key==='import')csvImport();else pending(key);
  }catch(e){main.append($('p',e.message,'error'));}
 }
 function pending(key){title(navItems.find(([k])=>k===key)[1],'Further workflow integration');const p=panel('Interface pending','The server model exists; this screen is not enabled in this increment.');p.classList.add('pending');main.append(p);}
 async function dashboard(epoch){
  const h=title('Stock Dashboard','Current inventory and aging report');h.append(button('Refresh',()=>go('dashboard')));
  main.append($('div',demo?'Preview uses synthetic sample inventory. No database connection.':'Development environment. Figures are server-calculated using historical fixed rates.','notice'));
  data=await client.call('dashboard');if(page!==epoch)return;
  const a=data.aging,metrics=$('div',undefined,'metrics');
  const metric=(label,qty,value,note,destination)=>{const b=button('',()=>{if(destination){reportId=destination;go('reports')}},'metric');if(!destination){b.disabled=true;b.style.opacity='1';}b.append($('small',label),$('strong',qty),$('b',amountText(value)),$('span',note));metrics.append(b)};
  metric('Available Stock',a.store.quantity,a.store.knownValuePaise,a.store.unknownRateQty+' unknown-rate units','available');
  metric('Technician Stock',a.technician.quantity,a.technician.knownValuePaise,a.technician.unknownRateQty+' unknown-rate units','technician');
  metric('Total Good Stock',data.good.quantity,data.good.knownValuePaise,data.good.unknownRateQty+' unknown-rate units');
  metric('Defective · In Store',a.defective.quantity,a.defective.knownValuePaise,a.defective.unknownRateQty+' unknown-rate units','defective');
  metric('45+ Days Available',a.store.age45PlusQty,a.store.age45PlusKnownValuePaise,a.store.age45PlusUnknownRateQty+' unknown-rate units','available45');
  metric('45+ Days Technician',a.technician.age45PlusQty,a.technician.age45PlusKnownValuePaise,a.technician.age45PlusUnknownRateQty+' unknown-rate units','technician45');
  metric('45+ Days Defective',a.defective.age45PlusQty,a.defective.age45PlusKnownValuePaise,a.defective.age45PlusUnknownRateQty+' unknown-rate units','defective45');
  metric('Pending Credit Note',data.cn.quantity,data.cn.expectedPaise,'Expected amount · not received cash','pendingCN');
  main.append($('p','As of '+data.asOf+' · '+data.unreconciledCount+' unreconciled active part(s)','muted'),metrics,$('h2','Quick actions'));
  const quick=$('div',undefined,'actions');for(const [key,name,note] of [['purchase','Purchase / Inward','Record supplier invoice'],['stockOut','Stock OUT','Issue available stock'],['masters','Add master','Create Part / Supplier / Technician'],['reports','Stock reports','Search and export']]){const b=button(name,()=>go(key),'quick');b.append($('small',note));quick.append(b);}main.append(quick);
  const alert=panel('Stock alerts','Low, zero, reorder and unreconciled stock.');alert.append(table(data.alerts.slice(0,12),[['sku','Part Code'],['name','Description'],['quantity','Available'],['minStock','Min'],['reorderLevel','Reorder'],['stockAlert','Status']]));alert.append(button('View all alerts',()=>{reportId='alerts';go('reports')}));main.append(alert);
 }
 async function reports(epoch){
  title('Stock & Aging Reports','Choose a report and apply filters.');
  const p=panel('Report filters'),f=$('div',undefined,'toolbar');
  const select=field('Report','report','select',{values:REPORTS,value:reportId}),search=field('Search','search','search',{required:false,placeholder:'Part code, name, reference'});
  const brand=field('Brand','brand','text',{required:false,placeholder:'Exact brand'}),group=field('Product group','category','select',{values:[['','All groups'],...PRODUCT_GROUPS],required:false}),tech=field('Technician ID','technicianId','text',{required:false}),age=field('Aging','ageBucket','select',{values:[['','All ages'],...AGE_BUCKETS],required:false});
  f.append(select.l,search.l,brand.l,group.l,tech.l,age.l);p.append(f);const output=$('div');const status=feedback(p);p.append(output);main.append(p);
  const filters=()=>Object.fromEntries([search,brand,group,tech,age].map(x=>[x.i.name,x.i.value.trim()]));
  let request=0,applied=null;const exportBtn=button('Export filtered CSV',async()=>{
    if(!applied)return;try{const r=await client.call('stockReport',{...applied,csv:true});download('SSE-'+(demo?'demo-':'dev-')+applied.id+'.csv',r.csv);}catch(e){message(status,e.message,'error');}
  },'primary');exportBtn.disabled=true;
  const refresh=async()=>{const n=++request;applied=null;exportBtn.disabled=true;output.replaceChildren();message(status,'Loading report…');const q={id:select.i.value,filters:filters()};reportId=q.id;
   try{const r=await client.call('stockReport',q);if(epoch!==page||n!==request)return;let cols=reportCols;
    if(['brand','group'].includes(q.id))cols=[['label','Group'],['quantity','Qty'],['knownValuePaise','Known Value',amountText],['unknownRateQty','Unknown-rate Qty']];
    else if(q.id==='alerts')cols=[['sku','Part Code'],['name','Description'],['brand','Brand'],['category','Group'],['quantity','Available'],['minStock','Min'],['reorderLevel','Reorder'],['stockAlert','Alert']];
    else if(q.id==='pendingCN'||q.id.includes('defective'))cols=[...reportCols,['claimStatus','Status'],['physicalLocation','Location'],['expectedClaimPaise','Expected CN',amountText],['receivedCreditPaise','Received CN',amountText]];
    output.replaceChildren(table(r.rows,cols));message(status,r.rows.length+' matching rows');applied=q;exportBtn.disabled=!r.rows.length;
   }catch(e){if(epoch===page&&n===request)message(status,e.message,'error');}
  };
  f.append(button('Apply filters',refresh,'primary'),exportBtn);select.i.addEventListener('change',refresh);
  for(const x of [search,brand,group,tech,age])x.i.addEventListener('input',()=>{applied=null;exportBtn.disabled=true;request++;message(status,'Filters changed. Apply filters to refresh the results.');output.replaceChildren()});
  await refresh();
 }
 function formBuilder(parent,definitions){const layout=$('div',undefined,'fields'),inputs={};
  for(const [label,name,type,opts] of definitions){const x=field(label,name,type,opts);layout.append(x.l);inputs[name]=x.i;}parent.append(layout);return inputs;}
 function checked(form,inputs){return Object.values(inputs).every(i=>i.reportValidity())&&form.reportValidity();}
 const values=inputs=>Object.fromEntries(Object.entries(inputs).map(([k,i])=>[k,i.value.trim()]));
 // Explicit review before writes. Freeze reviewed object; same operation ID on
 // uncertain response; no auto retry, no data persisted in browser storage.
 function review(parent,action,build,form,lockExtra=[]){
  const status=feedback(parent),box=$('div',undefined,'review');box.hidden=true;let payload=null;
  const lock=disabled=>{for(const e of [...form.elements,...lockExtra])if(e!==post&&e!==cancel&&e!==reviewBtn)e.disabled=disabled;};
  const reviewBtn=button('Review entry',()=>{
   try{if(!form.reportValidity())return;payload={operationId:newOperationId(),...build()};reviewPending=true;box.hidden=false;details.textContent=JSON.stringify(payload,null,2);post.disabled=demo;reviewBtn.disabled=true;lock(true);message(status,demo?'Demo review only. No data will be posted.':'Check reviewed entry, then confirm.');}
   catch(e){message(status,e.message,'error');}
  },'primary');
  const details=$('pre'),post=button('Confirm & save',async()=>{
   if(!payload||demo||busy)return;setBusy(true);post.disabled=true;cancel.disabled=true;message(status,'Saving reviewed entry…');
   try{const result=await client.call(action,payload);message(status,'Saved · '+(result.replayed?'Existing operation confirmed.':'Server confirmed.')+' Ref: '+payload.operationId,'success');box.hidden=true;payload=null;reviewPending=false;
    form.reset();lock(false);reviewBtn.disabled=false;parent.dispatchEvent(new Event('saved'));
   }catch(e){message(status,e.message+' · Outcome may be uncertain. Review server records before changing this entry. Retry uses same operation ID.','error');post.disabled=false;}
   finally{setBusy(false);cancel.disabled=false;}
  },'primary');
  const cancel=button('Cancel review',()=>{if(!demo&&!confirm('Discard the reviewed entry? If a save was attempted, verify the ledger first.'))return;payload=null;reviewPending=false;box.hidden=true;lock(false);reviewBtn.disabled=false;message(status,'Review cancelled');});
  box.append($('h3','Entry review'),$('p','Rates and tax in paise; part codes kept as text.','muted'),details,post,cancel);parent.append(reviewBtn,box);
  form.addEventListener('submit',e=>{e.preventDefault();if(!reviewBtn.disabled)reviewBtn.click()});
 }
 function masters(){
  title('Part & Other Masters','Create new records. Existing master edit and deactivation remain pending.');
  const p=panel('New master'),kind=field('Master type','kind','select',{values:[['masters','Part Master'],['suppliers','Supplier Master'],['technicians','Technician Master']]});
  p.append(kind.l);const body=$('div');p.append(body);main.append(p);
  function render(){
   body.replaceChildren();const f=$('form');body.append(f);let defs;
   if(kind.i.value==='masters')defs=[['Part Code','sku','text',{placeholder:'0001/A'}],['Brand','brand','text'],['Part Description','name','text'],['Product Group','category','select',{values:PRODUCT_GROUPS}],['Rack / Bin','location','text',{required:false}],['Minimum Stock','minStock','number',{min:0,value:0}],['Maximum Stock','maxStock','number',{min:0,value:20}],['Reorder Level','reorderLevel','number',{min:0,value:5}],['Fixed Rate (₹)','rate','text',{placeholder:'250.00'}]];
   else defs=[['Master ID','id','text'],['Name','name','text'],['Phone','phone','tel',{required:false}],...(kind.i.value==='suppliers'?[['Address','address','textarea',{required:false}]]:[])];
   const inputs=formBuilder(f,defs);review(f,'masterCreate',()=>{const v=values(inputs),k=kind.i.value;if(k==='masters'){const {rate,...record}=v;return {kind:k,record:validateRecoveryPart({...record,sku:normalizeSku(v.sku),minStock:num(v.minStock,'Minimum'),maxStock:num(v.maxStock,'Maximum'),reorderLevel:num(v.reorderLevel,'Reorder'),fixedRatePaise:rupeesToPaise(rate)})}}return {kind:k,record:v};},f,[kind.i]);
  }
  kind.i.addEventListener('change',render);render();
 }
 function lookup(container){
  const row=$('div',undefined,'lookup'),sku=field('Part Code','sku','text',{placeholder:demo?'Try 0001':'Enter part code'}),info=$('div','Search the Part Code to load stored details.','readout');let found=null,seq=0;
  const find=button('Find Part',async()=>{const n=++seq;found=null;info.textContent='Finding part…';try{const r=await client.call('masterLookup',{sku:sku.i.value});if(n!==seq)return;found=r;sku.i.value=r.part.sku;info.textContent=r.part.name+' · '+r.part.brand+' · '+r.part.category+' · Fixed rate '+amountText(r.part.fixedRatePaise)+' · Available '+(r.available??'Unreconciled');}catch(e){if(n===seq)info.textContent=e.message}},'primary');
  sku.i.addEventListener('input',()=>{seq++;found=null;info.textContent='Search again to load the selected part.'});row.append(sku.l,find);container.append(row,info);
  return {sku:sku.i,require:()=>{if(!found||normalizeSku(sku.i.value)!==found.part.sku)throw Error('Find the matching part before reviewing');return found;},reset:()=>{sku.i.value='';found=null;seq++;info.textContent='Search the Part Code to load stored details.'}};
 }
 function purchase(){
  title('Purchase / Inward','Multi-line supplier invoice. Fixed-rate details come from the Part Master.');
  const p=panel('Purchase details'),f=$('form');p.append(f);main.append(p);const i=formBuilder(f,[['Supplier ID','supplierId','text'],['Invoice Number','invoiceNo','text'],['Invoice Date','invoiceDate','date',{value:todayISO()}],['Inward Date','inwardDate','date',{value:todayISO()}],['Order Type','orderType','text',{value:'Normal'}],['Actual Invoice Tax (₹)','tax','text',{required:false}],['Remarks','remarks','text',{required:false}]]);
  f.append($('h3','Add invoice line'));const l=lookup(f),q=field('Quantity','qty','number',{min:1,value:1}),lineStatus=$('div',undefined,'feedback'),lineTable=$('div');let lines=[];
  f.append(q.l,button('Add line',()=>{try{const r=l.require(),qty=num(q.i.value,'Quantity',1);if(r.available===null)throw Error('Opening stock must be reconciled first');if(lines.some(x=>x.sku===r.part.sku))throw Error('Part already added; remove or consolidate quantity');if(lines.length>=40)throw Error('Maximum 40 lines');const s=r.line;lines.push({sku:s.sku,brand:s.brand,category:s.category,name:s.name,quantity:qty,fixedRatePaise:s.fixedRatePaise,lineValuePaise:(BigInt(qty)*BigInt(s.fixedRatePaise)).toString()});draw();l.reset();message(lineStatus,'Line added');}catch(e){message(lineStatus,e.message,'error')}}),lineStatus,lineTable);
  function draw(){lineTable.replaceChildren(table(lines,[['sku','Part Code'],['name','Description'],['brand','Brand'],['category','Group'],['quantity','Qty'],['fixedRatePaise','Rate',amountText],['lineValuePaise','Fixed Value',amountText]]));if(lines.length)lineTable.append(button('Remove last line',()=>{lines.pop();draw()}));lineTable.append($('p','Total fixed value: '+amountText(lines.reduce((s,r)=>s+BigInt(r.lineValuePaise),0n)),'muted'));}
  draw();l.sku.required=false;q.i.required=false;
  review(f,'purchase',()=>{if(!lines.length)throw Error('Add at least one invoice line');const {tax,...v}=values(i),sorted=[...lines].sort((a,b)=>a.sku<b.sku?-1:a.sku>b.sku?1:0);
   return {...v,taxPaise:rupeesToPaise(tax,{optional:true}),lines:sorted.map(x=>({sku:x.sku,quantity:x.quantity})),reviewedLines:sorted};},f);
  f.addEventListener('saved',()=>{lines=[];draw();l.reset()});
 }
 function opening(){
  title('Opening Stock','Verified count only. Opening cannot overwrite existing stock.');
  const p=panel('Opening entry','One initial batch or zero opening in this screen. Split historical batches via CSV import when enabled.');const f=$('form');p.append(f);main.append(p);
  const l=lookup(f),i=formBuilder(f,[['Opening Source','source','select',{values:[['physical-count','Physical count'],['new-empty','New empty'],['verified-legacy','Verified historical records']]}],['Count Date','countDate','date',{value:todayISO()}],['Counted Quantity','quantity','number',{min:0,value:0}],['Evidence Reference','reference','text'],['Historical Inward Date','inwardDate','date',{required:false}],['Historical Rate (₹)','rate','text',{required:false,help:'Blank means unknown, not zero'}]]);
  const checkbox=$('input');checkbox.type='checkbox';checkbox.required=true;const lab=$('label',undefined,'checkline');lab.append(checkbox,$('span','I verified the real count and evidence'));f.append(lab);
  review(f,'opening',()=>{const r=l.require();if(r.available!==null)throw Error('Opening already initialized');const v=values(i),quantity=num(v.quantity,'Quantity',0,1e6);if(v.source==='new-empty'&&quantity!==0)throw Error('New empty opening must be zero');return {sku:r.part.sku,source:v.source,countDate:v.countDate,quantity,reference:v.reference,verified:checkbox.checked,batches:quantity?[{quantity,inwardDate:v.inwardDate||null,fixedRatePaise:rupeesToPaise(v.rate,{optional:true}),sourceReference:v.reference}]:[]};},f);f.addEventListener('saved',l.reset);
 }
 function stockOut(){
  title('Stock OUT','Select part and quantity. Server performs FIFO allocation.');
  const p=panel('Issue available stock'),f=$('form');p.append(f);main.append(p);
  const l=lookup(f),i=formBuilder(f,[['Quantity','quantity','number',{min:1,value:1}],['Issue Date','issueDate','date',{value:todayISO()}],['Reference','reference','text'],['Remarks','remarks','text',{required:false}]]);
  review(f,'stockOut',()=>{const r=l.require(),v=values(i),quantity=num(v.quantity,'Quantity',1);if(r.available===null||quantity>r.available)throw Error('Insufficient reconciled stock');return {...v,sku:r.part.sku,quantity};},f);f.addEventListener('saved',l.reset);
 }
 function csvImport(){
  title('CSV Import','Preview, correct errors and confirm only the reviewed file. Native .xlsx reader remains pending.');
  const p=panel('Import template and validation'),kind=field('Import type','kind','select',{values:[['masters','Part Master'],['suppliers','Supplier Master'],['technicians','Technician Master'],['opening','Opening Stock'],['purchase','Purchase / Inward']]}),file=field('CSV file','file','file');file.i.accept='.csv,text/csv';
  p.append(kind.l,file.l,$('p','Format part and master IDs as Text in Excel. Keep leading zeros. Maximum 200 rows.','muted'));main.append(p);
  let staged=null,revision=0;const status=feedback(p),output=$('div');p.append(output);const confirmBtn=button('Confirm import',async()=>{if(!staged||demo||busy)return;setBusy(true);confirmBtn.disabled=true;file.i.disabled=kind.i.disabled=true;try{const r=await client.call('importExecute',{...staged,confirmed:true});message(status,'Import status: '+r.status+' · '+r.completed.length+' completed command(s)',r.status==='completed'?'success':'error');output.append($('pre',JSON.stringify(r,null,2),'review'));staged=null;}catch(e){message(status,e.message+' · Check already committed records before another import.','error');staged=null;}finally{setBusy(false);file.i.disabled=kind.i.disabled=false;}},'primary');confirmBtn.disabled=true;
  function reset(){revision++;staged=null;confirmBtn.disabled=true;output.replaceChildren();message(status,'Select file and run preview.');}
  file.i.addEventListener('change',reset);kind.i.addEventListener('change',reset);
  p.append(button('Download template',async()=>{try{const r=await client.call('importTemplate',{kind:kind.i.value});download('SSE-'+kind.i.value+'-template.csv',r.csv);}catch(e){message(status,e.message,'error');}}),button('Validate & preview',async()=>{
   reset();const n=revision;try{if(!file.i.files?.length)throw Error('Choose a CSV file');if(file.i.files[0].size>1000000)throw Error('CSV exceeds 1 MB');
    const source=await file.i.files[0].text(),k=kind.i.value;const r=await client.call('importPreview',{kind:k,source});if(n!==revision)return;message(status,r.ok?r.rowCount+' rows valid. Review before import.':'Invalid rows; no import permitted.',r.ok?'success':'error');
    output.replaceChildren(table(r.errors??[],[['row','Row'],['error','Error']]));if(r.ok){output.append($('pre',JSON.stringify(r.commands,null,2),'review'));staged={kind:k,source,expectedDigest:r.digest};confirmBtn.disabled=demo;}
   }catch(e){if(n===revision)message(status,e.message,'error');}
  },'primary'),confirmBtn);
  if(demo)p.append($('p','Demo validation and template calls are not connected to a server; no upload or posting takes place.','notice'));
 }
 go('dashboard');
 return Object.freeze({navigate:go});
}
