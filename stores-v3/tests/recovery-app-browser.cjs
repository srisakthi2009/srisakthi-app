// Local synthetic UI browser tests. No Firebase or network except loopback.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path');
// Independent ZIP DEFLATE fixture writer, for Excel-style compressed workbooks.
function compressedZip(files,crc32){
 const zlib=require('node:zlib'),locals=[],directory=[];let offset=0;
 for(const [name,raw] of files){
  const n=Buffer.from(name),data=zlib.deflateRawSync(raw),crc=crc32(raw),h=Buffer.alloc(30),c=Buffer.alloc(46);
  h.writeUInt32LE(0x04034b50,0);h.writeUInt16LE(20,4);h.writeUInt16LE(8,8);h.writeUInt32LE(crc,14);h.writeUInt32LE(data.length,18);h.writeUInt32LE(raw.length,22);h.writeUInt16LE(n.length,26);
  c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(8,10);c.writeUInt32LE(crc,16);c.writeUInt32LE(data.length,20);c.writeUInt32LE(raw.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  locals.push(h,n,data);directory.push(c,n);offset+=h.length+n.length+data.length;
 }
 const d=Buffer.concat(directory),e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(files.size,8);e.writeUInt16LE(files.size,10);e.writeUInt32LE(d.length,12);e.writeUInt32LE(offset,16);return Buffer.concat([...locals,d,e]);
}
module.exports=async browser=>{
 const root=path.resolve(__dirname,'..');
 const {writeRecoveryXlsx,readRecoveryZip,crc32}=await import('../src/services/recovery-xlsx.mjs');
 const files=await readRecoveryZip(writeRecoveryXlsx([['sku','quantity'],['000123',2]]));
 const compressed=compressedZip(files,crc32),sheetPath='xl/worksheets/sheet1.xml',original=Buffer.from(files.get(sheetPath)).toString();
 files.set(sheetPath,Buffer.from(original.replace('<v>2</v>','<f>1+1</f><v>2</v>')));
 const formula=compressedZip(files,crc32);

 const allowed=new Set(['/recovery-app-dev.html','/src/ui/recovery-app.css','/src/ui/recovery-app.mjs','/src/ui/recovery-client.mjs','/src/ui/recovery-auth-session.mjs','/src/services/recovery-report-model.mjs','/src/services/recovery-report-demo.mjs','/src/services/part-model.mjs','/src/services/recovery-stock-model.mjs','/src/services/recovery-workflow-contract.mjs','/src/services/recovery-asset-report.mjs','/src/services/recovery-ledger-model.mjs','/src/services/recovery-xlsx.mjs','/src/services/part-import-model.mjs','/src/services/recovery-audit-model.mjs']);
 const server=http.createServer(async(req,res)=>{
  if(!allowed.has(req.url)){res.writeHead(404);return res.end();}
  try{const data=await fs.readFile(path.join(root,req.url.slice(1)));res.writeHead(200,{'Content-Type':req.url.endsWith('.html')?'text/html; charset=utf-8':req.url.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8'});res.end(data);}catch{res.writeHead(500);res.end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 try{
  for(const width of [1440,390]){
   const p=await browser.newPage({viewport:{width,height:900},acceptDownloads:true});const errors=[],external=[];p.on('pageerror',e=>errors.push(e.message));
   await p.route('**/*',r=>{if(r.request().url().startsWith(origin+'/'))return r.continue();external.push(r.request().url());return r.abort()});
   try{
    await p.goto(origin+'/recovery-app-dev.html');await p.getByRole('button',{name:/45\+ Days Available/}).waitFor();
    assert.equal(await p.locator('.metric').count(),8);await p.getByRole('button',{name:/45\+ Days Available/}).click();
    await p.getByText('2 matching rows',{exact:true}).waitFor();await p.locator('[name=search]').fill('0001');await p.getByRole('button',{name:'Apply filters'}).click();
    await p.getByText('1 matching rows',{exact:true}).waitFor();
    const dl=p.waitForEvent('download');await p.getByRole('button',{name:'Export filtered CSV'}).click();assert.equal((await dl).suggestedFilename(),'SSE-demo-available45.csv');
    const xd=p.waitForEvent('download');await p.getByRole('button',{name:'Export filtered Excel'}).click();const xfile=await xd;assert.equal(xfile.suggestedFilename(),'SSE-demo-available45.xlsx');
    const xbytes=await fs.readFile(await xfile.path());const matrix=await p.evaluate(async raw=>{const {readRecoveryXlsx}=await import('/src/services/recovery-xlsx.mjs');return readRecoveryXlsx(Uint8Array.from(raw));},Array.from(xbytes));
    const codeCol=matrix[0].indexOf('sku');assert.equal(matrix[1][codeCol],'0001');assert.equal(matrix.length,2);
    const roundtrip=await p.evaluate(async()=>{const {readRecoveryXlsx,writeRecoveryXlsx}=await import('/src/services/recovery-xlsx.mjs');return readRecoveryXlsx(writeRecoveryXlsx([['sku','qty','name'],['000123',2,'தமிழ் & <Part>'],['000124',1,'literal _x0041_']]));});
    assert.deepEqual(roundtrip,[['sku','qty','name'],['000123',2,'தமிழ் & <Part>'],['000124',1,'literal _x0041_']]);
    const parsed=await p.evaluate(async({compressed,formula})=>{
     const {readRecoveryXlsx}=await import('/src/services/recovery-xlsx.mjs');
     const rows=await readRecoveryXlsx(Uint8Array.from(compressed));let error='';
     try{await readRecoveryXlsx(Uint8Array.from(formula))}catch(e){error=e.message}
     return {rows,error};
    },{compressed:Array.from(compressed),formula:Array.from(formula)});
    assert.deepEqual(parsed.rows,[['sku','quantity'],['000123',2]]);assert.match(parsed.error,/Formulas/);

    await p.locator('[data-module=purchase]').click();await p.locator('[name=supplierId]').fill('S1');await p.locator('[name=invoiceNo]').fill('INV-1');
    await p.locator('[name=sku]').fill('0001');await p.getByRole('button',{name:'Find Part'}).click();await p.getByText(/Demo drain pump · Haier/).waitFor();
    await p.locator('[name=qty]').fill('2');await p.getByRole('button',{name:'Add line'}).click();
    await p.getByRole('button',{name:'Review entry'}).click();await p.getByText('Entry review',{exact:true}).waitFor();
    assert.equal(await p.getByRole('button',{name:'Confirm & save'}).isDisabled(),true);assert.match(await p.locator('.review pre').innerText(),/"sku": "0001"/);
    assert.match(await p.locator('.review pre').innerText(),/"lineValuePaise": "48000"/);
    await p.getByRole('button',{name:'Cancel review'}).click();assert.equal(await p.locator('[name=sku]').isEnabled(),true);
    await p.locator('[data-module=purchaseHistory]').click();await p.getByText('1 matching invoices · 1 lines',{exact:true}).waitFor();
    await p.locator('[name=search]').fill('no match');await p.getByRole('button',{name:'Apply filters'}).click();await p.getByText('0 matching invoices · 0 lines',{exact:true}).waitFor();
    await p.locator('[name=search]').fill('0001');await p.getByRole('button',{name:'Apply filters'}).click();await p.getByText('1 matching invoices · 1 lines',{exact:true}).waitFor();
    const invoiceDl=p.waitForEvent('download');await p.getByRole('button',{name:'Export purchase-invoices Excel'}).click();assert.equal((await invoiceDl).suggestedFilename(),'SSE-demo-purchase-invoices.xlsx');
    await p.locator('[data-module=masters]').click();await p.locator('[name=sku]').fill('00003/A');await p.locator('[name=brand]').fill('Haier');await p.locator('[name=name]').fill('Cover');await p.locator('[name=rate]').fill('25.50');
    assert.equal(await p.locator('[name=category] option').count(),13);await p.getByRole('button',{name:'Review entry'}).click();assert.match(await p.locator('.review pre').innerText(),/"fixedRatePaise": 2550/);
    assert.equal(await p.getByRole('button',{name:'Confirm & save'}).isDisabled(),true);
    await p.locator('[data-module=technicians]').click();await p.getByRole('button',{name:'Return / consumption',exact:true}).click();await p.locator('[name=lineId]').selectOption('TL1');await p.locator('[name=disposition]').selectOption('Used / Consumed');await p.getByRole('button',{name:'Review entry'}).click();assert.match(await p.locator('.review pre').innerText(),/"slipId": "DEMO-SLIP-1"/);assert(await p.getByRole('button',{name:'Confirm & save'}).isDisabled());
    await p.locator('[data-module=defective]').click();await p.locator('[name=consumptionId]').selectOption('DEMO-USED');await p.locator('[name=sku]').fill('OLD/0001');await p.getByRole('button',{name:'Find Part'}).click();await p.getByText(/Inactive master · defective intake only/).waitFor();
    await p.getByRole('button',{name:'Claim timeline',exact:true}).click();await p.locator('[name=timelineClaim]').selectOption('D1');await p.getByRole('button',{name:'Load claim history'}).click();await p.getByText('6 history records',{exact:true}).waitFor();
    const claimDl=p.waitForEvent('download');await p.getByRole('button',{name:'Export claim-timeline Excel'}).click();assert.equal((await claimDl).suggestedFilename(),'SSE-demo-claim-timeline.xlsx');
    await p.getByRole('button',{name:'Update claim / CN'}).click();await p.locator('[name=claimId]').selectOption('D1');await p.locator('[name=to]').selectOption('Ready for Dispatch');await p.locator('[name=boxNumber]').fill('DEMO-BOX');await p.getByRole('button',{name:'Review entry'}).click();assert.match(await p.locator('.review pre').innerText(),/"boxNumber": "DEMO-BOX"/);assert(await p.getByRole('button',{name:'Confirm & save'}).isDisabled());
    await p.locator('[data-module=adjustment]').click();await p.locator('[name=sku]').fill('0001');await p.getByRole('button',{name:'Find Part'}).click();await p.getByText(/Demo drain pump · Haier/).waitFor();await p.locator('[name=physicalQuantity]').fill('7');await p.locator('[name=evidence]').fill('DEMO-COUNT');await p.locator('[name=remarks]').fill('Demo difference');await p.getByRole('button',{name:'Review entry'}).click();assert.match(await p.locator('.review pre').innerText(),/"expectedQuantity": 8/);assert(await p.getByRole('button',{name:'Confirm & save'}).isDisabled());
    await p.locator('[data-module=assets]').click();await p.getByRole('button',{name:'Return / damage / loss'}).click();await p.locator('[name=assignmentId]').selectOption('DEMO-ASSIGN');await p.locator('[name=disposition]').selectOption('damaged');assert.equal(await p.locator('[name=condition]').inputValue(),'Damaged');assert.equal(await p.locator('[name=remarks]').getAttribute('required'),'');await p.locator('[name=reference]').fill('DEMO-ASSET');await p.locator('[name=remarks]').fill('Demo damage');await p.getByRole('button',{name:'Review entry'}).click();assert.match(await p.locator('.review pre').innerText(),/"disposition": "damaged"/);assert(await p.getByRole('button',{name:'Confirm & save'}).isDisabled());
    await p.locator('[data-module=backup]').click();await p.getByText('Writes available.',{exact:true}).waitFor();assert(await p.getByRole('button',{name:'Pause development writes'}).isDisabled());assert(await p.getByRole('button',{name:'Resume development writes'}).isDisabled());assert(await p.getByRole('button',{name:'Record daily verification'}).isDisabled());
    await p.locator('[data-module=masterMaintenance]').click();await p.locator('[name=masterKey]').selectOption('0001');await p.getByRole('button',{name:'Edit selected master'}).click();assert(await p.locator('[name=sku]').evaluate(e=>e.readOnly));await p.locator('[name=rate]').fill('250.75');await p.locator('[name=reason]').fill('DEMO rate correction');await p.getByRole('button',{name:'Review entry'}).click();assert.match(await p.locator('.review pre').innerText(),/"fixedRatePaise": 25075/);assert(await p.getByRole('button',{name:'Confirm & save'}).isDisabled());
    await p.locator('[data-module=ledger]').click();await p.getByText(/1 matching transactions/).waitFor();await p.locator('[name=search]').fill('0001');await p.getByRole('button',{name:'Apply filters'}).click();await p.getByText(/1 matching transactions/).waitFor();const ledgerDl=p.waitForEvent('download');await p.getByRole('button',{name:'Export ledger CSV'}).click();assert.equal((await ledgerDl).suggestedFilename(),'SSE-demo-ledger.csv');
    await p.locator('[data-module=audit]').click();await p.getByText('1 matching operations',{exact:true}).waitFor();await p.locator('[name=search]').fill('DEMO-OP1');await p.getByRole('button',{name:'Apply filters'}).click();await p.getByText('1 matching operations',{exact:true}).waitFor();
    const auditDl=p.waitForEvent('download');await p.getByRole('button',{name:'Export operations CSV'}).click();assert.equal((await auditDl).suggestedFilename(),'SSE-demo-operations.csv');
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'No viewport overflow');
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log('PASS recovery app preview '+width+'px: dashboard, report, lookup, purchase review, master review');
   }finally{await p.close();}
  }
  const p=await browser.newPage({viewport:{width:1024,height:768}});try{
   await p.goto(origin+'/recovery-app-dev.html');
   await p.evaluate(async()=>{
    const {mountRecoveryApp}=await import('/src/ui/recovery-app.mjs'),{createDemoClient}=await import('/src/ui/recovery-client.mjs');
    const demo=createDemoClient();window.mockCalls=[];window.claimCalls=[];let claim={claimId:'MOCK-CLAIM',oldSku:'0001',status:'SR Number Updated',revision:3};
    mountRecoveryApp(document.querySelector('#app'),{mode:'development',async call(action,input){if(action==='importTemplate')return {csv:'sku,brand,name,category,location,minStock,maxStock,reorderLevel,fixedRatePaise\r\n'};
     if(action==='importPreview'){window.importSource=structuredClone(input.source);return {ok:true,rowCount:1,errors:[],commands:[{rows:[2],command:{sku:input.source[1][0]}}],digest:'mock-digest'};}
     if(action==='importExecute'){window.importExecution=structuredClone(input);return {status:'completed',completed:[{}],failed:null,pending:[]};}
     if(action==='workflowRows'&&input.kind==='claims')return {rows:[{...claim}]};
     if(action==='defectiveStatus'){window.claimCalls.push(structuredClone(input));claim={...claim,status:input.to,revision:claim.revision+1};return {claimId:claim.claimId,status:claim.status,revision:claim.revision};}
     if(action==='stockOut'){window.mockCalls.push(structuredClone(input));if(window.mockCalls.length===1)throw Error('Mock network failure');return {replayed:true};}return demo.call(action,input);}});
   });
   await p.locator('[data-module=stockOut]').click();await p.locator('[name=sku]').fill('0001');await p.getByRole('button',{name:'Find Part'}).click();await p.getByText(/Demo drain pump · Haier/).waitFor();
   await p.locator('[name=reference]').fill('TEST-REF');await p.getByRole('button',{name:'Review entry'}).click();await p.getByRole('button',{name:'Confirm & save'}).click();
   await p.getByText(/Outcome may be uncertain/).waitFor();await p.getByRole('button',{name:'Confirm & save'}).click();await p.getByText(/Existing operation confirmed/).waitFor();
   await p.locator('[data-module=defective]').click();await p.getByRole('button',{name:'Update claim / CN'}).click();
   await p.locator('[name=claimId]').selectOption('MOCK-CLAIM');
   await p.locator('[name=to]').selectOption('DPR Created');
   await p.locator('[name=dprNumber]').fill('DEV-DPR-MOCK');
   await p.locator('[name=dprDate]').fill('2026-12-29');
   await p.getByRole('button',{name:'Review entry'}).click();await p.getByRole('button',{name:'Confirm & save'}).click();
   await p.getByText('Current records refreshed.',{exact:true}).waitFor();
   assert.equal(await p.locator('[name=claimId]').inputValue(),'MOCK-CLAIM');
   assert.notEqual(await p.locator('[name=eventDate]').inputValue(),'');
   await p.locator('[name=to]').selectOption('Pending Packing');await p.getByRole('button',{name:'Review entry'}).click();
   await p.getByRole('button',{name:'Confirm & save'}).click();await p.getByText('Current records refreshed.',{exact:true}).waitFor();
   assert.deepEqual((await p.evaluate(()=>window.claimCalls)).map(c=>[c.expectedRevision,c.to]),[[3,'DPR Created'],[4,'Pending Packing']]);
   console.log('PASS claim refresh keeps selection, reloads revision, advances next status');
   await p.locator('[data-module=import]').click();
   const td=p.waitForEvent('download');await p.getByRole('button',{name:'Download Excel template'}).click();assert.equal((await td).suggestedFilename(),'SSE-masters-template.xlsx');
   const buffer=await p.evaluate(async()=>Array.from((await import('/src/services/recovery-xlsx.mjs')).writeRecoveryXlsx([['sku','brand','name','category','location','minStock','maxStock','reorderLevel','fixedRatePaise'],['000123','Haier','Cover','TV','A1',1,3,1,2500]])));
   await p.locator('[name=file]').setInputFiles({name:'parts.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(buffer)});
   await p.getByRole('button',{name:'Validate & preview'}).click();await p.getByText(/1 rows valid/).waitFor();
   const source=await p.evaluate(()=>window.importSource);assert.equal(source[1][0],'000123');assert.equal(source[1][5],1);
   await p.getByRole('button',{name:'Confirm import'}).click();await p.getByText(/Import status: completed/).waitFor();assert.deepEqual((await p.evaluate(()=>window.importExecution)).source,source);
   const calls=await p.evaluate(()=>window.mockCalls);assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(calls[0].sku,'0001');console.log('PASS mocked development review and stable operation retry');
  }finally{await p.close();}
  const login=await browser.newPage({viewport:{width:390,height:844}});
  try{
   await login.goto(origin+'/recovery-app-dev.html');await login.evaluate(async()=>{
    const {mountRecoverySession}=await import('/src/ui/recovery-auth-session.mjs');
    const auth={currentUser:null};window.signoutCount=0;
    mountRecoverySession(document.querySelector('#app'),{auth,projectId:'demo-stores-v3',emulatorOnly:true,
     signIn:async(a,email,password)=>{if(password!=='demo-only')throw Error('Wrong password');a.currentUser={uid:email.startsWith('denied')?'denied':'admin',getIdToken:async()=> 'demo-token'};return {user:a.currentUser};},
     signOut:async a=>{a.currentUser=null;window.signoutCount++;},
     fetchImpl:async(_url,req)=>{const action=JSON.parse(req.body).action;return new Response(JSON.stringify(auth.currentUser?.uid==='admin'&&['sessionStart','sessionEnd'].includes(action)?{ok:true,result:{uid:'admin',projectId:'demo-stores-v3',role:'admin'}}:{ok:false}),{status:auth.currentUser?.uid==='admin'&&['sessionStart','sessionEnd'].includes(action)?200:403});},
     mountApp:(root,client)=>{root.textContent='Mock app mounted';const b=document.createElement('button');b.textContent='Check expired session';b.onclick=()=>client.call('dashboard').catch(()=>{});root.append(b);}
    });
   });
   async function attempt(email,password){await login.locator('[name=email]').fill(email);await login.locator('[name=password]').fill(password);await login.getByRole('button',{name:'Admin sign in'}).click();}
   await attempt('admin@example.test','wrong');await login.getByText(/Sign-in failed/).waitFor();assert.equal(await login.locator('[name=password]').inputValue(),'');
   await attempt('denied@example.test','demo-only');await login.getByText(/Access denied or session ended/).waitFor();
   await attempt('admin@example.test','demo-only');await login.getByText('Mock app mounted',{exact:false}).waitFor();assert.equal(await login.locator('[name=password]').count(),0);
   await login.getByRole('button',{name:'Check expired session'}).click();await login.getByText(/Access denied or session ended/).waitFor();
   await attempt('admin@example.test','demo-only');await login.getByRole('button',{name:'Sign out'}).waitFor();login.once('dialog',d=>d.accept());await login.getByRole('button',{name:'Sign out'}).click();await login.getByText('Signed out.',{exact:true}).waitFor();
   assert.equal(await login.evaluate(()=>localStorage.length+sessionStorage.length),0);assert.equal(await login.evaluate(()=>window.signoutCount),4);
   console.log('PASS mocked admin auth: denied, session invalidation, sign-out and no storage');
  }finally{await login.close();}
 }finally{await new Promise(r=>server.close(r));}
};
