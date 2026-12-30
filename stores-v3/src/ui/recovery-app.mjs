import {readRecoveryXlsx,writeRecoveryXlsx,reportRecoveryXlsx,XLSX_MIME} from '../services/recovery-xlsx.mjs';
import {parseCsvRows} from '../services/part-import-model.mjs';
import {PRODUCT_GROUPS,AGE_BUCKETS,validateRecoveryPart} from '../services/recovery-stock-model.mjs';
import {LEDGER_TYPES} from '../services/recovery-ledger-model.mjs';
import {recoveryReportCSV} from '../services/recovery-report-model.mjs';
import {REPORTS} from '../services/recovery-report-model.mjs';
import {nextClaimStatuses,ADJUSTMENT_REASONS,ASSET_CATEGORIES} from '../services/recovery-workflow-contract.mjs';
import {normalizeSku} from '../services/part-model.mjs';
import {newOperationId,rupeesToPaise,amountText} from './recovery-client.mjs';
const $=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e};
const button=(text,fn,cls='secondary')=>{const b=$('button',text,cls);b.type='button';b.addEventListener('click',fn);return b};
const field=(label,name,type='text',options={})=>{
 const l=$('label',undefined,'field');l.append($('span',label));let i;
 if(type==='select'){i=$('select');for(const v of options.values??[]){const [key,text]=Array.isArray(v)?v:[v,v];i.append(new Option(text,key));}}
 else if(type==='textarea')i=$('textarea');else{i=$('input');i.type=type;}
 i.name=name;i.required=options.required!==false;if(options.value!==undefined){i.value=options.value;if(type==='select'){for(const o of i.options)o.defaultSelected=o.value===String(options.value);}else i.defaultValue=options.value;}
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
const excelDownload=(name,rows)=>download(name,reportRecoveryXlsx(rows),XLSX_MIME);
const navItems=[['dashboard','Dashboard'],['masters','Part & Other Masters'],['masterMaintenance','Master Maintenance'],['purchase','Purchase / Inward'],['purchaseHistory','Purchase History'],['opening','Opening Stock'],['stockOut','Stock OUT'],['ledger','Stock Ledger'],['audit','Operation Audit'],['reports','Stock & Aging Reports'],['import','Excel / CSV Import'],['technicians','Technician'],['defective','Defective & CN'],['adjustment','Stock Adjustment'],['assets','Tools & Uniforms'],['backup','Backup & Recovery']];
const reportCols=[['sku','Part Code'],['name','Description'],['brand','Brand'],['category','Product Group'],['quantity','Qty'],['stockDate','Date'],['days','Days'],['ageBucket','Aging'],['fixedRatePaise','Rate',amountText],['valuePaise','Value',amountText],['reference','Reference'],['technicianId','Technician']];
export function mountRecoveryApp(root,client){
 if(!root||!['demo','development'].includes(client?.mode)||typeof client.call!=='function')throw Error('Invalid app configuration');
 const demo=client.mode==='demo';let active='dashboard',busy=false,page=0,reportId='available',data=null,reviewPending=false;
 root.replaceChildren();root.className='layout';
 const side=$('aside',undefined,'side'),brand=$('div',undefined,'brand'),brandMark=$('div','SS','monogram'),brandText=$('div');
 brandText.append($('strong','Sri Sakthi Electronics'),$('span','Stores V3'));brand.append(brandMark,brandText);side.append(brand);
 const nav=$('nav',undefined,'nav');nav.setAttribute('aria-label','Inventory modules');side.append(nav,$('div',demo?'Sample data · no connection':client.emulatorOnly?'Isolated emulator · admin session':'Development only · admin session','side-foot'));
 const workspace=$('div',undefined,'workspace'),header=$('header',undefined,'top');
 header.append($('strong','Inventory Management'),$('span',demo?'DEMO · READ ONLY':client.emulatorOnly?'EMULATOR ONLY':'DEVELOPMENT ONLY','status'));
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
   if(key==='dashboard')await dashboard(page);else if(key==='reports')await reports(page);else if(key==='masters')masters();else if(key==='masterMaintenance')masterMaintenance();else if(key==='ledger')ledger();else if(key==='audit')operationAudit();else if(key==='purchase')purchase();else if(key==='purchaseHistory')purchaseHistory();else if(key==='opening')opening();else if(key==='stockOut')stockOut();else if(key==='import')csvImport();else if(key==='technicians')technicians();else if(key==='defective')defective();else if(key==='adjustment')adjustment();else if(key==='assets')assets();else if(key==='backup')backup();else pending(key);
  }catch(e){main.append($('p',e.message,'error'));}
 }
 function pending(key){title(navItems.find(([k])=>k===key)[1],'Further workflow integration');const p=panel('Interface pending','The server model exists; this screen is not enabled in this increment.');p.classList.add('pending');main.append(p);}
 async function dashboard(epoch){
  const h=title('Stock Dashboard','Current inventory and aging report');h.append(button('Refresh',()=>go('dashboard')));
  main.append($('div',demo?'Preview uses synthetic sample inventory. No database connection.':client.emulatorOnly?'Isolated emulator. Test records only.':'Development environment. Figures are server-calculated using historical fixed rates.','notice'));
  data=await client.call('dashboard');if(page!==epoch)return;
  if(!demo){try{const b=await client.call('backupDailyStatus');if(page!==epoch)return;const n=$('div',undefined,'notice');n.append($('span',b.due?'Daily backup due (IST).':'Today’s saved backup verification recorded (IST).'),button('Backup & Recovery',()=>go('backup')));main.append(n);}catch{if(page!==epoch)return;main.append($('p','Daily backup status unavailable.','muted'));}}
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
  let request=0,applied=null,loaded=[];const exportBtn=button('Export filtered CSV',()=>{
    if(!applied)return;try{download('SSE-'+(demo?'demo-':'dev-')+applied.id+'.csv',recoveryReportCSV(loaded));}catch(e){message(status,e.message,'error');}
  },'primary'), excelBtn=button('Export filtered Excel',()=>{if(!applied)return;try{excelDownload('SSE-'+(demo?'demo-':'dev-')+applied.id+'.xlsx',loaded);}catch(e){message(status,e.message,'error');}});exportBtn.disabled=excelBtn.disabled=true;
  const refresh=async()=>{const n=++request;applied=null;loaded=[];exportBtn.disabled=excelBtn.disabled=true;output.replaceChildren();message(status,'Loading report…');const q={id:select.i.value,filters:filters()};reportId=q.id;
   try{const r=await client.call('stockReport',q);if(epoch!==page||n!==request)return;let cols=reportCols;
    if(['brand','group'].includes(q.id))cols=[['label','Group'],['quantity','Qty'],['knownValuePaise','Known Value',amountText],['unknownRateQty','Unknown-rate Qty']];
    else if(q.id==='alerts')cols=[['sku','Part Code'],['name','Description'],['brand','Brand'],['category','Group'],['quantity','Available'],['minStock','Min'],['reorderLevel','Reorder'],['stockAlert','Alert']];
    else if(q.id==='pendingCN'||q.id.includes('defective'))cols=[...reportCols,['claimStatus','Status'],['physicalLocation','Location'],['expectedClaimPaise','Expected CN',amountText],['receivedCreditPaise','Received CN',amountText]];
    output.replaceChildren(table(r.rows,cols));message(status,r.rows.length+' matching rows');applied=q;loaded=r.rows;exportBtn.disabled=excelBtn.disabled=!r.rows.length;
   }catch(e){if(epoch===page&&n===request)message(status,e.message,'error');}
  };
  f.append(button('Apply filters',refresh,'primary'),exportBtn,excelBtn);select.i.addEventListener('change',refresh);
  for(const x of [search,brand,group,tech,age])x.i.addEventListener('input',()=>{applied=null;loaded=[];exportBtn.disabled=excelBtn.disabled=true;request++;message(status,'Filters changed. Apply filters to refresh the results.');output.replaceChildren()});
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
   try{const result=await client.call(action,payload);message(status,'Saved · '+(result.replayed?'Existing operation confirmed.':'Server confirmed.')+' Ref: '+payload.operationId+' · '+JSON.stringify(statusResult(result)),'success');box.hidden=true;const savedPayload=payload;payload=null;reviewPending=false;
    form.reset();lock(false);reviewBtn.disabled=false;parent.dispatchEvent(new CustomEvent('saved',{detail:{payload:savedPayload,result}}));
   }catch(e){message(status,e.message+' · Outcome may be uncertain. Review server records before changing this entry. Retry uses same operation ID.','error');post.disabled=false;}
   finally{setBusy(false);cancel.disabled=false;}
  },'primary');
  const cancel=button('Cancel review',()=>{if(!demo&&!confirm('Discard the reviewed entry? If a save was attempted, verify the ledger first.'))return;payload=null;reviewPending=false;box.hidden=true;lock(false);reviewBtn.disabled=false;message(status,'Review cancelled');});
  box.append($('h3','Entry review'),$('p','Rates and tax in paise; part codes kept as text.','muted'),details,post,cancel);parent.append(reviewBtn,box);
  form.addEventListener('submit',e=>{e.preventDefault();if(!reviewBtn.disabled)reviewBtn.click()});
 }
 function masters(){
  title('Part & Other Masters','Create new records. Use Master Maintenance to edit or deactivate an existing master.');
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
 function lookup(container,{oldPart=false}={}){
  const row=$('div',undefined,'lookup'),sku=field('Part Code','sku','text',{placeholder:demo?(oldPart?'Try OLD/0001':'Try 0001'):'Enter part code'}),info=$('div','Search the Part Code to load stored details.','readout');let found=null,seq=0;
  const find=button('Find Part',async()=>{const n=++seq;found=null;info.textContent='Finding part…';try{const r=await client.call(oldPart?'oldPartLookup':'masterLookup',{sku:sku.i.value});if(n!==seq)return;found=r;sku.i.value=r.part.sku;info.textContent=r.part.name+' · '+r.part.brand+' · '+r.part.category+' · Fixed rate '+amountText(r.part.fixedRatePaise)+(oldPart?' · '+(r.part.active?'Active master':'Inactive master · defective intake only'):' · Available '+(r.available??'Unreconciled'));}catch(e){if(n===seq)info.textContent=e.message}},'primary');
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
 function purchaseHistory(){
  title('Purchase History','Invoice-date search. Historical fixed-rate value is not actual supplier cost. Actual invoice tax is shown once per invoice; unknown stays Unknown.');
  const p=panel('Find supplier invoices'),f=$('div',undefined,'toolbar'),out=$('div'),st=feedback(p);p.append(f,out);main.append(p);
  const inputs={};
  for(const [label,key,type] of [['Invoice / part / description','search','text'],['Supplier ID','supplierId','text'],['Brand at purchase','brand','text'],['Order type','orderType','text'],['Invoice from','from','date'],['Invoice to','to','date']]){
   const x=field(label,key,type,{required:false});f.append(x.l);inputs[key]=x.i;
  }
  const g=field('Product group at purchase','category','select',{required:false,values:[['','All'],...PRODUCT_GROUPS]});f.append(g.l);inputs.category=g.i;
  let revision=0;
  async function load(){const n=++revision;out.replaceChildren();message(st,'Loading…');try{
   const r=await client.call('purchaseHistory',{filters:values(inputs)});if(n!==revision)return;
   out.append($('h3','Invoice register'),table(r.headers,[['invoiceNo','Invoice'],['supplierId','Supplier'],['invoiceDate','Invoice date'],['inwardDate','Inward date'],['orderType','Order type'],['brands','Brands at purchase'],['quantity','Qty'],['totalFixedValuePaise','Fixed value',amountText],['actualTaxPaise','Actual tax',amountText],['remarks','Remarks'],['receiptId','Receipt ID']]));
   exportLoaded(out,'purchase-invoices',r.headers,st);
   out.append($('h3','All lines of matching invoices'),table(r.lines,[['invoiceNo','Invoice'],['receiptId','Receipt ID'],['sku','Part Code'],['name','Description at purchase'],['brand','Brand'],['category','Group'],['quantity','Qty'],['fixedRatePaise','Historical rate',amountText],['lineValuePaise','Fixed value',amountText]]));
   exportLoaded(out,'purchase-lines',r.lines,st);
   message(st,r.headers.length+' matching invoices · '+r.lines.length+' lines');
  }catch(e){if(revision===n)message(st,e.message,'error');}}
  for(const i of Object.values(inputs))i.addEventListener('input',()=>{revision++;out.replaceChildren();message(st,'Apply filters to refresh.');});
  f.append(button('Apply filters',load,'primary'));load();
 }
 function opening(){
  title('Opening Stock','Verified count only. Opening cannot overwrite existing stock.');
  const p=panel('Opening entry','One initial batch or zero opening in this screen. Split historical batches via Excel / CSV import when enabled.');const f=$('form');p.append(f);main.append(p);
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
  title('Excel / CSV Import','Preview, correct errors and confirm only the reviewed file.');
  const p=panel('Import template and validation'),kind=field('Import type','kind','select',{values:[['masters','Part Master'],['suppliers','Supplier Master'],['technicians','Technician Master'],['opening','Opening Stock'],['purchase','Purchase / Inward']]}),file=field('Excel or CSV file','file','file');file.i.accept='.xlsx,.csv,text/csv,'+XLSX_MIME;
  p.append(kind.l,file.l,$('p','Format identifiers, phone and dates as Text in Excel (YYYY-MM-DD for dates). One visible worksheet, 200 data rows, 2 MB XLSX / 1 MB CSV. No formulas or merged cells. Rates are integer paise.','muted'));main.append(p);
  let staged=null,revision=0;const status=feedback(p),output=$('div');p.append(output);const confirmBtn=button('Confirm import',async()=>{if(!staged||demo||busy)return;setBusy(true);confirmBtn.disabled=true;file.i.disabled=kind.i.disabled=true;try{const r=await client.call('importExecute',{...staged,confirmed:true});message(status,'Import status: '+r.status+' · '+r.completed.length+' completed command(s)',r.status==='completed'?'success':'error');output.append($('pre',JSON.stringify(r,null,2),'review'));staged=null;}catch(e){message(status,e.message+' · Check already committed records before another import.','error');staged=null;}finally{setBusy(false);file.i.disabled=kind.i.disabled=false;}},'primary');confirmBtn.disabled=true;
  function reset(){revision++;staged=null;confirmBtn.disabled=true;output.replaceChildren();message(status,'Select file and run preview.');}
  file.i.addEventListener('change',reset);kind.i.addEventListener('change',reset);
  p.append(button('Download CSV template',async()=>{try{const k=kind.i.value,r=await client.call('importTemplate',{kind:k});download('SSE-'+k+'-template.csv',r.csv);}catch(e){message(status,e.message,'error');}}),button('Download Excel template',async()=>{try{const k=kind.i.value,r=await client.call('importTemplate',{kind:k});download('SSE-'+k+'-template.xlsx',writeRecoveryXlsx(parseCsvRows(r.csv),{template:true}),XLSX_MIME);}catch(e){message(status,e.message,'error');}}),button('Validate & preview',async()=>{
   reset();const n=revision;try{if(!file.i.files?.length)throw Error('Choose an Excel or CSV file');const chosen=file.i.files[0],k=kind.i.value,ext=chosen.name.toLowerCase().split('.').pop();
    if(!['csv','xlsx'].includes(ext))throw Error('Choose .xlsx or .csv');
    if(ext==='csv'&&chosen.size>1000000)throw Error('CSV exceeds 1 MB');
    if(ext==='xlsx'&&chosen.size>2*1024*1024)throw Error('Excel exceeds 2 MB');
    const source=ext==='xlsx'?await readRecoveryXlsx(await chosen.arrayBuffer()):await chosen.text();
    if(n!==revision)return;const r=await client.call('importPreview',{kind:k,source});if(n!==revision)return;message(status,r.ok?r.rowCount+' rows valid. Review before import.':'Invalid rows; no import permitted.',r.ok?'success':'error');
    output.replaceChildren(table(r.errors??[],[['row','Row'],['error','Error']]));if(r.ok){output.append($('pre',JSON.stringify(r.commands,null,2),'review'));staged={kind:k,source,expectedDigest:r.digest};confirmBtn.disabled=demo;}
   }catch(e){if(n===revision)message(status,e.message,'error');}
  },'primary'),confirmBtn);
  if(demo)p.append($('p','Demo validation and template calls are not connected to a server; no upload or posting takes place.','notice'));
 }
 // Single active workflow tab prevents accidental simultaneous reviews.
 function workflowTabs(options){
  const bar=$('div',undefined,'toolbar'),body=$('div');main.append(bar,body);
  for(const [name,render] of options){const b=button(name,()=>{
   if(busy)return;if(reviewPending&&!demo&&!confirm('Leave reviewed entry? Verify any attempted save first.'))return;
   reviewPending=false;body.replaceChildren();for(const x of bar.children)x.setAttribute('aria-pressed',String(x===b));
   const work=$('div');body.append(work);Promise.resolve().then(()=>render(work)).catch(e=>work.append($('p',e.message,'error')));
  });bar.append(b);}bar.firstChild.click();
 }
 function workflowForm(body,heading,sub){const p=panel(heading,sub),f=$('form');p.append(f);body.append(p);return f;}
 const qtyField=['Quantity','quantity','number',{min:1,value:1}],noteField=['Remarks','remarks','text',{required:false}];
 const dateField=(label,name)=>[label,name,'date',{value:todayISO()}];
 const textField=(label,name)=>[label,name,'text'];
 const optionalText=(label,name)=>[label,name,'text',{required:false}];
 const rowsFor=async kind=>(await client.call('workflowRows',{kind})).rows;
 function chooseRows(f,label,name,rows,key,describe){
  const x=field(label,name,'select',{values:[['','Select a record'],...rows.map(r=>[r[key],describe(r)])]});f.append(x.l);
  let current=rows;
  return {i:x.i,get:()=>{const r=!x.i.disabled&&current.find(r=>r[key]===x.i.value);if(!r)throw Error('Select a current record');return r;},replace:(next,selected='')=>{
   current=next;x.i.replaceChildren(new Option(next.length?'Select a record':'No eligible records',''),...next.map(r=>new Option(describe(r),r[key])));
   x.i.value=next.some(r=>r[key]===selected)?selected:'';x.i.disabled=false;x.i.dispatchEvent(new Event('change'));
  },invalidate:()=>{current=[];x.i.replaceChildren(new Option('Refreshing records…',''));x.i.disabled=true;x.i.dispatchEvent(new Event('change'));}};
 }
 // Refresh from server after a confirmed save, never infer quantities or revisions locally.
 function refreshSelection(form,sel,fetchRows,{preserve=()=>'',after=()=>{}}={}){
  const st=feedback(form);let loading=false,wanted='';
  const retry=button('Refresh records',()=>{if(!busy&&!reviewPending)void reload(wanted);});retry.hidden=true;form.append(retry);
  async function reload(selected){
   if(loading)return;loading=true;wanted=selected;retry.hidden=true;sel.invalidate();message(st,'Refreshing current records…');
   try{const rows=await fetchRows();if(!form.isConnected)return;sel.replace(rows,selected);after();message(st,rows.length?'Current records refreshed.':'No eligible records remaining.');}
   catch{if(form.isConnected){message(st,'Saved entry is not repeated. Could not refresh records. Click Refresh records.','error');retry.hidden=false;}}
   finally{loading=false;}
  }
  form.addEventListener('saved',e=>{void reload(preserve(e.detail));});
 }
 const statusResult=(result)=>Object.fromEntries(Object.entries(result).filter(([k])=>k!=='replayed'));
 function technicians(){
  title('Technician Issue & Return','General stock only. Customer-replaced defective parts use the separate Defective & CN workflow.');
  workflowTabs([
   ['General stock issue',async body=>{
    const techs=await rowsFor('technicians'),f=workflowForm(body,'Issue to technician','FIFO allocation and custody recorded by server. No customer or call fields.');
    const tech=chooseRows(f,'Technician','technicianId',techs,'id',r=>r.name+' · '+r.id),i=formBuilder(f,[dateField('Issue date','issueDate'),noteField]);
    const l=lookup(f),q=field('Quantity','qty','number',{min:1,value:1}),st=feedback(f),out=$('div');let lines=[];
    l.sku.required=false;q.i.required=false;f.append(q.l,button('Add line',()=>{try{const r=l.require(),quantity=num(q.i.value,'Quantity',1);
      if(r.available===null||quantity>r.available)throw Error('Insufficient reconciled stock');if(lines.length>=40||lines.some(x=>x.sku===r.part.sku))throw Error('Duplicate part or line limit');
      lines.push({sku:r.part.sku,name:r.part.name,quantity});draw();l.reset();message(st,'Line added');}catch(e){message(st,e.message,'error');}}),out);
    function draw(){out.replaceChildren(table(lines,[['sku','Part code'],['name','Description'],['quantity','Qty']]));if(lines.length)out.append(button('Remove last line',()=>{lines.pop();draw()}));}draw();
    review(f,'technicianIssue',()=>{if(!lines.length)throw Error('Add a part');return {...values(i),technicianId:tech.get().id,lines:lines.map(({sku,quantity})=>({sku,quantity}))};},f);
    f.addEventListener('saved',()=>{lines=[];draw();l.reset()});
   }],
   ['Return / consumption',async body=>{
    const rows=await rowsFor('outstanding'),f=workflowForm(body,'Return against issue slip','Good / Unused restores original batch. Used / Consumed reduces technician custody only. Defective intake is separate.');
    const sel=chooseRows(f,'Outstanding issue','lineId',rows,'lineId',r=>r.slipId+' · '+r.technicianId+' · '+r.sku+' · Qty '+r.quantity);
    const i=formBuilder(f,[['Disposition','disposition','select',{values:['Good / Unused','Used / Consumed']}],qtyField,dateField('Return date','returnDate'),noteField]);
    review(f,'technicianReturn',()=>{const r=sel.get(),v=values(i),quantity=num(v.quantity,'Quantity',1);if(quantity>r.quantity)throw Error('Exceeds outstanding quantity');return {...v,quantity,sku:r.sku,technicianId:r.technicianId,slipId:r.slipId};},f);
    refreshSelection(f,sel,()=>rowsFor('outstanding'));
   }],
   ['Outstanding stock',async body=>{const rows=await rowsFor('outstanding');const p=panel('Technician custody');p.append(table(rows,[['technicianId','Technician'],['slipId','Issue slip'],['sku','Part code'],['quantity','Outstanding'],['issueDate','Issue date']]));body.append(p);}]
  ]);
 }
 const claimEvidence={
  'Verified / Approved':[textField('Verification reference','verificationReference')],
  'SR Number Updated':[textField('SR number','srNumber')],
  'DPR Created':[textField('DPR number','dprNumber'),dateField('DPR date','dprDate')],
  'Ready for Dispatch':[textField('Box number','boxNumber')],
  'Sent to Company':[textField('Courier','courier'),textField('AWB','awb')],
  'Company Received':[textField('Company receipt reference','companyReceiptReference')],
  'Warranty Approved':[textField('Decision reference','warrantyDecisionReference')],
  'Warranty Rejected':[textField('Decision reference','warrantyDecisionReference'),textField('Rejection reason','rejectionReason')],
  'Credit Note Received':[textField('CN number','cnNumber'),dateField('CN date','cnDate'),textField('Actual CN amount (₹)','receivedCreditPaise')],
  'Credit Note Verified':[textField('CN verification reference','cnVerificationReference')],
  'Credit Note Adjusted':[textField('CN adjustment reference','cnAdjustmentReference')],
  'Closed':[['Physical disposition','disposition','select',{values:['company retained','returned to store','returned to technician','documented disposal']}],textField('Disposition reference','dispositionReference')]
 };
 function exportLoaded(parent,label,rows,status){
  for(const ext of ['csv','xlsx']){
   const b=button('Export '+label+' '+(ext==='csv'?'CSV':'Excel'),()=>{try{const name='SSE-'+(demo?'demo-':'dev-')+label+'.'+ext;if(ext==='csv')download(name,recoveryReportCSV(rows));else excelDownload(name,rows);}catch(e){if(status)message(status,e.message,'error');else parent.append($('p',e.message,'error'));}});
   b.disabled=!rows.length;parent.append(b);
  }
 }
 function localHistory(parent,rows,cols,label,{searchFields,filterField,filterLabel='Status'}={}){
  const f=$('div',undefined,'toolbar'),out=$('div'),status=feedback(parent),q=field('Search records','historySearch','search',{required:false}),filter=filterField?field(filterLabel,'historyFilter','select',{required:false,values:[['','All'],...new Set(rows.map(r=>r[filterField]).filter(v=>typeof v==='string'&&v))]}):null;
  f.append(q.l);if(filter)f.append(filter.l);parent.append(f,out);
  const refresh=()=>{const query=q.i.value.trim().toLowerCase(),filtered=rows.filter(r=>(!filter?.i.value||r[filterField]===filter.i.value)&&(!query||(searchFields??Object.keys(r)).some(k=>String(r[k]??'').toLowerCase().includes(query))));
   out.replaceChildren(table(filtered,cols));exportLoaded(out,label,filtered,status);message(status,filtered.length+' matching records · export uses loaded rows');};
  q.i.addEventListener('input',refresh);filter?.i.addEventListener('change',refresh);refresh();
 }
 function defective(){
  title('Defective Management & Credit Note','Only customer-replaced OLD parts; no second deduction of good stock. Credit notes are evidence, not cash postings.');
  workflowTabs([
   ['Receive old defective part',async body=>{
    const rows=await rowsFor('consumption'),f=workflowForm(body,'Linked defective intake','Select a previously consumed return. Server checks linked quantity and identifies old part separately.');
    const sel=chooseRows(f,'Consumed return','consumptionId',rows,'returnId',r=>r.returnId+' · '+r.technicianId+' · '+r.sku+' · Qty '+r.quantity);
    const l=lookup(f,{oldPart:true}),i=formBuilder(f,[qtyField,dateField('Arrival date','arrivalDate'),textField('Warranty type','warrantyType'),textField('Condition','condition'),textField('Receipt reference','reference'),optionalText('Expected claim (₹)','expectedClaim'),noteField]);
    review(f,'defectiveIntake',()=>{const r=sel.get(),{expectedClaim,...v}=values(i),quantity=num(v.quantity,'Quantity',1);if(quantity>r.quantity)throw Error('Exceeds consumed quantity');return {...v,quantity,consumptionId:r.returnId,technicianId:r.technicianId,source:'customer-replaced-old-part',oldSku:l.require().part.sku,expectedClaimPaise:rupeesToPaise(expectedClaim,{optional:true})};},f);
    f.addEventListener('saved',l.reset);refreshSelection(f,sel,()=>rowsFor('consumption'));
   }],
   ['Update claim / CN',async body=>{
    const rows=await rowsFor('claims'),f=workflowForm(body,'Claim status update','Current revision and permitted next status are loaded from the selected claim.');
    const sel=chooseRows(f,'Claim','claimId',rows.filter(r=>nextClaimStatuses(r.status).length),'claimId',r=>r.claimId+' · '+r.oldSku+' · '+r.status);
    const next=field('Next status','to','select',{values:[['','Select claim first']]}),i=formBuilder(f,[dateField('Status date','eventDate'),noteField]),dynamic=$('div');f.append(next.l,dynamic);let evidence={};
    function draw(){dynamic.replaceChildren();evidence=formBuilder(dynamic,claimEvidence[next.i.value]??[]);}
    sel.i.addEventListener('change',()=>{let r;try{r=sel.get();}catch{}next.i.replaceChildren(new Option('Select next status',''),...nextClaimStatuses(r?.status).map(x=>new Option(x,x)));draw();});next.i.addEventListener('change',draw);
    review(f,'defectiveStatus',()=>{const r=sel.get(),to=next.i.value;if(!nextClaimStatuses(r.status).includes(to))throw Error('Invalid next status');const details=values(evidence);if(to==='Credit Note Received')details.receivedCreditPaise=rupeesToPaise(details.receivedCreditPaise);return {...values(i),claimId:r.claimId,expectedRevision:r.revision,to,details};},f);
    refreshSelection(f,sel,async()=> (await rowsFor('claims')).filter(r=>nextClaimStatuses(r.status).length),{preserve:e=>e.payload.claimId});
   }],
   ['Claim register',async body=>{
    const rows=await rowsFor('claims'),p=panel('Defective & credit note register');body.append(p);
    localHistory(p,rows,[['claimId','Claim'],['oldSku','Old part'],['issuedSku','Issued part'],['technicianId','Technician'],['quantity','Qty'],['arrivalDate','Arrival'],['status','Status'],['physicalLocation','Location'],['lastStatusDate','Last update'],['reference','Receipt ref'],['srNumber','SR'],['dprNumber','DPR'],['cnNumber','CN number'],['cnDate','CN date'],['expectedClaimPaise','Expected CN',amountText],['receivedCreditPaise','Actual CN',amountText],['outcome','Outcome']],'claims',{filterField:'status'});
   }],
   ['Claim timeline',async body=>{
    const rows=await rowsFor('claims'),p=panel('Claim timeline','Revision order and evidence. Expected and actual credit remain distinct.');body.append(p);
    const sel=chooseRows(p,'Claim','timelineClaim',rows,'claimId',r=>r.claimId+' · '+r.oldSku+' · '+r.status),out=$('div'),st=feedback(p);let rev=0;
    sel.i.addEventListener('change',()=>{rev++;out.replaceChildren();message(st,'Load selected claim history.');});
    p.append(button('Load claim history',async()=>{const seq=++rev;out.replaceChildren();message(st,'Loading…');try{const r=await client.call('claimTimeline',{claimId:sel.get().claimId});if(seq!==rev)return;
     const cols=[['revision','Revision'],['eventDate','Business date'],['postedAt','Posted UTC'],['from','From'],['to','To'],['actor','Admin'],['operationId','Operation'],['remarks','Remarks'],['receiptReference','Receipt ref'],['expectedClaimPaise','Expected CN',amountText],['verificationReference','Verification'],['srNumber','SR'],['dprNumber','DPR'],['dprDate','DPR date'],['boxNumber','Box'],['courier','Courier'],['awb','AWB'],['companyReceiptReference','Company receipt'],['warrantyDecisionReference','Warranty decision'],['rejectionReason','Rejection reason'],['cnNumber','CN'],['cnDate','CN date'],['receivedCreditPaise','Actual CN',amountText],['cnVerificationReference','CN verification'],['cnAdjustmentReference','CN adjustment'],['disposition','Disposition'],['dispositionReference','Disposition ref']];
     out.replaceChildren(table(r.rows,cols));exportLoaded(out,'claim-timeline',r.rows,st);message(st,r.rows.length+' history records');
    }catch(e){if(seq===rev)message(st,e.message,'error');}},'primary'),out);
   }]
  ]);
 }
 function adjustment(){
  title('Stock Adjustment & Audit','Admin only. Physical count difference, reason and evidence are mandatory; no silent stock changes.');
  workflowTabs([
   ['Record adjustment',async body=>{
    const batches=await rowsFor('batches'),f=workflowForm(body,'Physical stock reconciliation','Positive correction needs historical rate/date if known. For damaged new stock select the affected batch.');
    const l=lookup(f),i=formBuilder(f,[['Reason','reason','select',{values:ADJUSTMENT_REASONS}],['Physical quantity','physicalQuantity','number',{min:0,value:0}],dateField('Count date','countDate'),textField('Evidence reference','evidence'),textField('Reason details','remarks'),['Historical inward date','inwardDate','date',{required:false}],optionalText('Historical rate (₹)','rate')]);
    const batch=field('Affected damaged batch','affectedBatchId','select',{required:false,values:[['','Not applicable'],...batches.map(b=>[b.batchId,b.sku+' · '+b.batchId+' · Qty '+b.quantity])]});f.append(batch.l);
    review(f,'adjustment',()=>{const r=l.require(),v=values(i),physicalQuantity=num(v.physicalQuantity,'Physical quantity',0,1e9),expectedQuantity=r.available;
      if(expectedQuantity===null||physicalQuantity===expectedQuantity)throw Error('Reconciled balance and non-zero difference required');const out={sku:r.part.sku,reason:v.reason,physicalQuantity,expectedQuantity,countDate:v.countDate,evidence:v.evidence,remarks:v.remarks};
      if(physicalQuantity>expectedQuantity){if(['Missing Stock','Damaged Store Stock'].includes(v.reason))throw Error('Loss/damage cannot increase stock');out.inwardDate=v.inwardDate||null;out.fixedRatePaise=rupeesToPaise(v.rate,{optional:true});}
      if(v.reason==='Damaged Store Stock'){const b=batches.find(b=>b.batchId===batch.i.value&&b.sku===r.part.sku);if(!b||b.quantity<expectedQuantity-physicalQuantity)throw Error('Select matching damaged batch with sufficient quantity');out.affectedBatchId=b.batchId;}return out;},f);
    f.addEventListener('saved',l.reset);
   }],
   ['Adjustment history',async body=>{const rows=await rowsFor('adjustments'),p=panel('Adjustment audit history');body.append(p);localHistory(p,rows,[['adjustmentId','ID'],['sku','Part Code'],['reason','Reason'],['before','Before'],['physical','Counted'],['delta','Difference'],['evidence','Evidence'],['remarks','Remarks'],['actor','Admin'],['operationId','Operation'],['countDate','Date']],'adjustments',{filterField:'reason',filterLabel:'Reason'});}]
  ]);
 }
 function assets(){
  title('Tools & Uniforms','Separate company asset register and technician custody. No changes to spare-part balances.');
  const condition=['Condition','condition','select',{values:['New','Good','Serviceable']}];
  workflowTabs([
   ['Register asset',body=>{
    const f=workflowForm(body,'New tool / uniform'),i=formBuilder(f,[textField('Asset code','code'),textField('Asset name','name'),['Category','category','select',{values:ASSET_CATEGORIES}],optionalText('Serial number','serial'),qtyField,optionalText('Unit value (₹)','value'),optionalText('Deposit per unit (₹)','deposit'),dateField('Registered date','registeredDate'),condition,textField('Reference','reference'),noteField]);
    review(f,'assetRegister',()=>{const {value,deposit,...v}=values(i),quantity=num(v.quantity,'Quantity',1);if(v.serial&&quantity!==1)throw Error('Serialized asset quantity must be one');return {...v,code:normalizeSku(v.code),serial:v.serial||null,quantity,unitValuePaise:rupeesToPaise(value,{optional:true}),depositPaise:rupeesToPaise(deposit,{optional:true})};},f);
   }],
   ['Receive / add units',async body=>{
    const r=await client.call('assetReport',{}),f=workflowForm(body,'Receive additional units','Same asset code and current registered rate; new valuation needs a distinct code.');
    const sel=chooseRows(f,'Asset','code',r.assetRows.filter(a=>a.serial===null),'code',a=>a.code+' · '+a.name);
    const i=formBuilder(f,[qtyField,dateField('Receipt date','eventDate'),condition,textField('Reference','reference'),noteField]);
    review(f,'assetReceive',()=>{const a=sel.get(),v=values(i);return {...v,code:a.code,quantity:num(v.quantity,'Quantity',1),unitValuePaise:a.unitValuePaise};},f);refreshSelection(f,sel,async()=> (await client.call('assetReport',{})).assetRows.filter(a=>a.serial===null));
   }],
   ['Issue asset',async body=>{
    const r=await client.call('assetReport',{}),techs=await rowsFor('technicians'),f=workflowForm(body,'Issue tool / uniform');
    const sel=chooseRows(f,'Asset','code',r.assetRows.filter(a=>a.availableQty>0),'code',a=>a.code+' · '+a.name+' · Available '+a.availableQty);
    const tech=chooseRows(f,'Technician','technicianId',techs,'id',r=>r.name+' · '+r.id),i=formBuilder(f,[qtyField,dateField('Issue date','issueDate'),condition,textField('Reference','reference'),noteField]);
    review(f,'assetIssue',()=>{const a=sel.get(),v=values(i),quantity=num(v.quantity,'Quantity',1);if(quantity>a.availableQty)throw Error('Exceeds available asset quantity');return {...v,code:a.code,technicianId:tech.get().id,quantity};},f);refreshSelection(f,sel,async()=> (await client.call('assetReport',{})).assetRows.filter(a=>a.availableQty>0));
   }],
   ['Return / damage / loss',async body=>{
    const r=await client.call('assetReport',{}),f=workflowForm(body,'Return company asset','Damage and loss require remarks; neither increases usable stock.');
    const sel=chooseRows(f,'Assignment','assignmentId',r.pending,'assignmentId',a=>a.assignmentId+' · '+a.technicianId+' · '+a.code+' · Qty '+a.quantity);
    const i=formBuilder(f,[qtyField,['Disposition','disposition','select',{values:[['returned','Good returned'],['damaged','Damaged'],['lost','Lost']]}],dateField('Return date','eventDate'),condition,textField('Reference','reference'),noteField]);
    function drawCondition(){const d=i.disposition.value,choices=d==='returned'?['Good','Serviceable','New']:[d==='damaged'?'Damaged':'Lost'];i.condition.replaceChildren(...choices.map(c=>new Option(c,c)));i.remarks.required=d!=='returned';}
    i.disposition.addEventListener('change',drawCondition);drawCondition();f.addEventListener('saved',drawCondition);
    review(f,'assetReturn',()=>{const a=sel.get(),v=values(i),quantity=num(v.quantity,'Quantity',1);if(quantity>a.quantity)throw Error('Exceeds outstanding asset quantity');if(v.disposition!=='returned'&&!v.remarks)throw Error('Reason required for damage/loss');return {...v,assignmentId:a.assignmentId,technicianId:a.technicianId,quantity};},f);refreshSelection(f,sel,async()=> (await client.call('assetReport',{})).pending);
   }],
   ['Asset & custody reports',async body=>{
    const p=panel('Asset register'),tech=field('Technician filter','technicianId','text',{required:false}),search=field('Search','search','text',{required:false}),out=$('div');p.append(tech.l,search.l);body.append(p);let applied=null,rev=0,loaded=null;
    const exports=[];
    for(const [key,label] of [['assetRows','register'],['pending','pending'],['statement','activity']])for(const ext of ['csv','xlsx']){
     const b=button('Export '+label+' '+(ext==='csv'?'CSV':'Excel'),()=>{if(!applied||!loaded?.[key]?.length)return;try{const name='SSE-asset-'+label+'.'+ext;if(ext==='csv')download(name,recoveryReportCSV(loaded[key]));else excelDownload(name,loaded[key]);}catch(e){out.append($('p',e.message,'error'));}});
     b.disabled=true;exports.push({key,b});
    }
    const disableExports=()=>{for(const {b} of exports)b.disabled=true};
    async function load(){const seq=++rev;applied=null;loaded=null;disableExports();out.replaceChildren($('p','Loading…'));try{const filters={technicianId:tech.i.value.trim(),search:search.i.value.trim()},r=await client.call('assetReport',{filters});if(seq!==rev)return;
      out.replaceChildren($('p','Registered: '+r.summary.registered.quantity+' · Available: '+r.summary.available.quantity+' · Assigned: '+r.summary.assigned.quantity+' · Damaged: '+r.summary.damaged.quantity+' · Lost: '+r.summary.lost.quantity),table(r.assetRows,[['code','Code'],['name','Name'],['category','Group'],['quantity','Total'],['availableQty','Available'],['assignedQty','Assigned'],['damagedQty','Damaged'],['lostQty','Lost']]),$('h3','Outstanding assignments (filtered)'),table(r.pending,[['assignmentId','ID'],['technicianId','Technician'],['code','Code'],['quantity','Qty'],['valuePaise','Value',amountText],['nominalDepositPaise','Nominal deposit',amountText]]),$('h3','Asset activity (all)'),table(r.statement,[['code','Code'],['type','Event'],['date','Date'],['technicianId','Technician'],['quantity','Qty'],['reference','Evidence'],['actor','Admin']]));applied=filters;loaded=r;for(const {key,b} of exports)b.disabled=!r[key].length;}catch(e){out.replaceChildren($('p',e.message,'error'));}}
    for(const x of [tech,search])x.i.addEventListener('input',()=>{rev++;applied=null;loaded=null;disableExports();out.replaceChildren($('p','Apply filters to refresh.'));});p.append(button('Apply filters',load),...exports.map(x=>x.b),out);await load();
   }]
  ]);
 }
 function backup(){
  title('Backup & Recovery','Daily manual backup. Pause writes, export, verify saved file, then explicitly resume. No live restore in this candidate.');
  const p=panel('Backup controls','Keep backup private. Verification checks checksum and internal consistency, not a real database restore.');main.append(p);
  const stateText=$('p','Checking backup status…'),last=$('p','No recorded backup verification.'),status=feedback(p),file=field('Saved backup JSON','backupFile','file',{required:false});file.i.accept='.json,application/json';
  let state=null,daily=null,pauseId=null,exported=null,verified=false,verifiedFile=null;const buttons=[];
  function sync(){const own=state?.paused===true&&state.owned===true;pause.disabled=demo||!state||state.paused;exp.disabled=demo||!own;resume.disabled=demo||!own;verify.disabled=demo||!file.i.files?.length;record.disabled=demo||!verifiedFile||verifiedFile!==file.i.files?.[0];stateText.textContent=state?state.paused?(own?'Writes paused by your admin session.':'Writes paused by another admin. Contact owner.'):'Writes available.':'Status unknown. Refresh before taking action.';file.i.disabled=false;refresh.disabled=false;}
  async function readState(){state=await client.call('backupStatus');if(state.owned)pauseId=state.pauseId;else if(!state.paused)pauseId=null;daily=await client.call('backupDailyStatus');verified=daily.currentPauseVerified;last.textContent=(daily.due?'Daily backup due (IST).':'Today’s backup verification recorded (IST).')+' '+(daily.snapshotAt?'Last verified snapshot: '+daily.snapshotAt:'No recorded verification.');sync();}
  async function action(fn){if(busy||demo)return;setBusy(true);for(const b of buttons)b.disabled=true;file.i.disabled=true;try{await fn();}catch(e){message(status,e.message+' · Refresh server status before continuing.','error');state=null;}finally{try{await readState();}catch{state=null;sync();}setBusy(false);sync();}}
  const refresh=button('Refresh backup status',async()=>{if(busy)return;setBusy(true);for(const b of buttons)b.disabled=true;try{await readState();}catch(e){state=null;message(status,e.message,'error');}finally{setBusy(false);sync();}});
  const pause=button('Pause development writes',()=>{if(!confirm('Pause inventory writes in DEVELOPMENT for manual backup?'))return;action(async()=>{pauseId=pauseId??newOperationId();await client.call('backupPause',{pauseId,confirmed:true});exported=null;verified=false;verifiedFile=null;message(status,'Pause confirmed. Download backup next.','success');});},'primary');
  const exp=button('Download backup JSON',()=>action(async()=>{const r=await client.call('backupExport',{pauseId,confirmed:true});exported=r.checksum;verified=false;verifiedFile=null;download('SSE-development-backup-'+r.createdAt.replace(/[:.]/g,'-')+'.json',r.content,'application/json');message(status,'Backup downloaded. Select the saved file and verify checksum.','success');}),'primary');
  const verify=button('Verify saved backup',()=>action(async()=>{const f=file.i.files?.[0];if(!f||f.size>20*1024*1024)throw Error('Choose a backup JSON within 20 MiB');const r=await client.call('backupVerify',{content:await f.text()});verifiedFile=f;message(status,'Checksum and consistency verified. '+(exported===r.checksum?'Matches this session export. ':'')+'Record verification only for the latest server-issued backup.','success');}));
  const record=button('Record daily verification',()=>{if(!confirm('Record verification of this saved file against the latest Development export? Only the verification receipt will be saved.'))return;action(async()=>{const f=file.i.files?.[0];if(!f||f!==verifiedFile)throw Error('Verify the selected file first');await client.call('backupRecordVerification',{content:await f.text(),confirmed:true});message(status,'Daily backup verification recorded. This is not a live restore.','success');});});
  const resume=button('Resume development writes',()=>{if(!confirm(verified?'Resume DEVELOPMENT writes after verified export?':'Current export verification not recorded. Resume DEVELOPMENT writes without confirmed backup?'))return;action(async()=>{await client.call('backupResume',{pauseId,confirmed:true});message(status,verified?'Writes resumed after verified export.':'Writes resumed without confirmed backup.','success');});});
  buttons.push(refresh,pause,exp,verify,record,resume);file.i.addEventListener('change',()=>{verifiedFile=null;sync();});p.append(stateText,refresh,pause,exp,file.l,verify,record,last,resume);
  if(demo)p.append($('p','Demo mode: backup actions disabled; no database or files are changed.','notice'));
  readState().catch(e=>{state=null;sync();message(status,e.message,'error');});sync();
 }

 function masterMaintenance(){
  title('Master Maintenance','Edit existing master fields with mandatory reason and revision. Codes are immutable. No deletion.');
  const p=panel('Find master'),kind=field('Master type','kind','select',{values:[['masters','Part Master'],['suppliers','Supplier Master'],['technicians','Technician Master']]}),q=field('Search code / name / brand','search','text',{required:false}),out=$('div'),detail=$('div'),status=feedback(p);
  p.append(kind.l,q.l,out,detail);main.append(p);let seq=0;
  function clear(){if(busy)return;if(reviewPending&&!demo&&!confirm('Discard reviewed change? Verify any attempted save first.'))return false;reviewPending=false;detail.replaceChildren();return true;}
  async function load(){if(!clear())return;const n=++seq,k=kind.i.value;out.replaceChildren($('p','Loading…'));try{
   const {rows}=await client.call('masterDirectory',{kind:k,search:q.i.value.trim()});if(n!==seq)return;
   const sel=chooseRows(out,'Existing master','masterKey',rows,k==='masters'?'sku':'id',r=>(r.sku??r.id)+' · '+r.name+' · '+(r.active?'Active':'Inactive'));
   const selectBtn=button('Edit selected master',()=>{if(!clear())return;try{edit(k,sel.get());}catch(e){message(status,e.message,'error');}},'primary');
   out.append($('p',rows.length+' matching masters'),selectBtn);message(status,'');
  }catch(e){if(n===seq){out.replaceChildren();message(status,e.message,'error');}}}
  kind.i.addEventListener('change',()=>{seq++;out.replaceChildren();if(!reviewPending)detail.replaceChildren();message(status,'Search to load selected master type.');});
  p.append(button('Search masters',load,'primary'));
  function edit(k,r){
   const f=workflowForm(detail,'Edit '+(r.sku??r.id),'Revision '+r.revision+' · Historical transactions retain their original rates.');
   const tf=(label,key)=>[label,key,'text',{value:r[key]??''}],opt=(label,key)=>[label,key,'text',{value:r[key]??'',required:false}],nf=(label,key)=>[label,key,'number',{min:0,value:r[key]}];
   const defs=k==='masters'?[['Part Code','sku','text',{value:r.sku,readOnly:true}],tf('Brand','brand'),tf('Part Description','name'),['Product Group','category','select',{values:PRODUCT_GROUPS,value:r.category}],opt('Rack / Bin','location'),nf('Minimum Stock','minStock'),nf('Maximum Stock','maxStock'),nf('Reorder Level','reorderLevel'),['Fixed Rate (₹)','rate','text',{value:String(Math.floor(r.fixedRatePaise/100))+'.'+String(r.fixedRatePaise%100).padStart(2,'0')}]]:[['Master ID','id','text',{value:r.id,readOnly:true}],tf('Name','name'),opt('Phone','phone'),...(k==='suppliers'?[opt('Address','address')]:[])];
   const i=formBuilder(f,[...defs,['State','active','select',{values:[['true','Active'],['false','Inactive']],value:String(r.active)}],textField('Change reason','reason')]);
   review(f,'masterUpdate',()=>{const {active,reason,rate,...record}=values(i);if(k==='masters'){record.minStock=num(record.minStock,'Minimum');record.maxStock=num(record.maxStock,'Maximum');record.reorderLevel=num(record.reorderLevel,'Reorder');record.fixedRatePaise=rupeesToPaise(rate);validateRecoveryPart(record);}return {kind:k,key:r.sku??r.id,expectedRevision:r.revision,active:active==='true',reason,record};},f,[kind.i,q.i,...out.querySelectorAll('button,select')]);
   f.addEventListener('saved',()=>{for(const el of f.querySelectorAll('input,select,button'))el.disabled=true;f.append($('p','Refresh master search before another change.','notice'));});
   const audit=$('div');detail.append(button('View audit history',async()=>{try{const {rows}=await client.call('masterAudit',{kind:k,key:r.sku??r.id});audit.replaceChildren(table(rows,[['revision','Revision'],['action','Action'],['reason','Reason'],['actor','Admin'],['postedAt','Posted UTC'],['operationId','Operation']]),...rows.filter(x=>x.before&&x.after).map(r=>$('pre',JSON.stringify({revision:r.revision,before:r.before,after:r.after},null,2),'review')));exportLoaded(audit,'master-history',rows.map(x=>({kind:x.kind,id:x.id,revision:x.revision??0,action:x.action,reason:x.reason??'',actor:x.actor,postedAt:x.postedAt,operationId:x.operationId,before:x.before?JSON.stringify(x.before):'',after:x.after?JSON.stringify(x.after):''})));}catch(e){audit.replaceChildren($('p',e.message,'error'));}}),audit);
  }
  load();
 }
 function operationAudit(){
  title('Operation Audit','Committed Stores operations and separate authorized session events. Dates are UTC.');
  const p=panel('Find committed operation'),f=$('div',undefined,'toolbar'),out=$('div'),st=feedback(p);main.append(p);
  const inputs={};for(const [label,name,type] of [['Operation ID / result','search','text'],['Admin UID','actor','text'],['Posted from (UTC)','from','date'],['Posted to (UTC)','to','date']]){const x=field(label,name,type,{required:false});f.append(x.l);inputs[name]=x.i;}
  const type=field('Operation type','type','select',{required:false,values:[['','All'],...['masterCreate','masterUpdate','opening','purchase','stockOut','technicianIssue','technicianReturn','defectiveIntake','defectiveStatus','stockAdjustment','assetRegister','assetReceive','assetIssue','assetReturn']]});f.append(type.l);inputs.type=type.i;
  let rev=0;async function load(){const n=++rev;out.replaceChildren();message(st,'Loading…');try{const r=await client.call('operationAudit',{filters:values(inputs)});if(n!==rev)return;out.replaceChildren(table(r.rows,[['postedAt','Posted UTC'],['operationId','Operation ID'],['type','Type'],['actor','Admin'],['result','Committed result']]));exportLoaded(out,'operations',r.rows,st);message(st,r.rows.length+' matching operations');}catch(e){if(n===rev)message(st,e.message,'error');}}
  for(const i of Object.values(inputs))i.addEventListener('input',()=>{rev++;out.replaceChildren();message(st,'Apply filters to refresh.');});
  f.append(button('Apply filters',load,'primary'));p.append(f,out);load();
  const session=panel('Admin Session Audit'),sessionOut=$('div'),sessionStatus=feedback(session);main.append(session);
  session.append($('p','Records app sign-in authorization and explicit sign-out requests, not all Firebase authentication attempts or token revocation. Session audit is separate from inventory backup.','notice'));
  session.append(button('Load session audit',async()=>{sessionOut.replaceChildren();try{const r=await client.call('sessionAudit');sessionOut.append(table(r.rows,[['postedAt','Recorded UTC'],['authAt','Authentication UTC'],['event','Event'],['actor','Admin UID'],['auditId','Event ID']]));exportLoaded(sessionOut,'admin-session-audit',r.rows,sessionStatus);message(sessionStatus,r.rows.length+' recorded events');}catch(e){message(sessionStatus,e.message,'error');}},'primary'),sessionOut);
 }
 function ledger(){
  title('Stock Ledger & Purchase History','Newest business date first; within a date, earliest posting first (missing posting times last). Backdated entries can differ from posting order. Historical rates retained.');
  const p=panel('Search transactions'),f=$('div',undefined,'toolbar'),out=$('div'),status=feedback(p);main.append(p);p.append(f,out);
  const defs=[['Search code / reference','search','text',{required:false}],['Movement type','type','select',{required:false,values:[['','All movements'],...LEDGER_TYPES]}],['From','from','date',{required:false}],['To','to','date',{required:false}],['Brand','brand','text',{required:false}],['Product group','category','select',{required:false,values:[['','All groups'],...PRODUCT_GROUPS]}],['Technician ID','technicianId','text',{required:false}],['Supplier ID','supplierId','text',{required:false}]];
  const inputs={};for(const [label,name,type,opts] of defs){const x=field(label,name,type,opts);f.append(x.l);inputs[name]=x.i;}let rev=0,applied=null,loaded=[];
  const exp=button('Export ledger CSV',()=>{if(!applied||!loaded.length)return;download('SSE-'+(demo?'demo-':'dev-')+'ledger.csv',recoveryReportCSV(loaded));});const xls=button('Export ledger Excel',()=>{if(!applied||!loaded.length)return;try{excelDownload('SSE-'+(demo?'demo-':'dev-')+'ledger.xlsx',loaded);}catch(e){message(status,e.message,'error');}});exp.disabled=xls.disabled=true;
  async function refresh(){const seq=++rev;applied=null;exp.disabled=xls.disabled=true;out.replaceChildren();message(status,'Loading…');try{const filters=values(inputs),r=await client.call('ledgerReport',{filters});if(seq!==rev)return;loaded=r.rows;applied=filters;exp.disabled=xls.disabled=!loaded.length;
    message(status,loaded.length+' matching transactions. Export uses these exact loaded rows.');
    out.replaceChildren(table(loaded,[['businessDate','Business date'],['postedAt','Posted UTC'],['type','Movement'],['sku','Part Code'],['currentDescription','Current description'],['currentBrand','Current brand'],['currentGroup','Current group'],['reference','Reference'],['invoiceDate','Invoice date'],['supplierId','Supplier'],['technicianId','Technician'],['disposition','Disposition'],['quantity','Movement qty'],['storeIn','Store IN'],['storeOut','Store OUT'],['beforeQty','Before'],['afterQty','After'],['knownValuePaise','Historical known value',amountText],['unknownRateQty','Unknown-rate qty'],['reason','Reason'],['remarks','Remarks'],['actor','Admin'],['operationId','Operation ID']]));
  }catch(e){if(seq===rev)message(status,e.message,'error');}}
  for(const i of Object.values(inputs))i.addEventListener('input',()=>{rev++;applied=null;loaded=[];exp.disabled=xls.disabled=true;out.replaceChildren();message(status,'Apply filters to refresh.');});
  f.append(button('Apply filters',refresh,'primary'),exp,xls);refresh();
 }

 go('dashboard');
 return Object.freeze({navigate:go});
}
