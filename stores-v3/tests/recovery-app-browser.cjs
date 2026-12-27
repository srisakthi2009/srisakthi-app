// Local synthetic UI browser tests. No Firebase or network except loopback.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path');
module.exports=async browser=>{
 const root=path.resolve(__dirname,'..');
 const allowed=new Set(['/recovery-app-dev.html','/src/ui/recovery-app.css','/src/ui/recovery-app.mjs','/src/ui/recovery-client.mjs','/src/services/recovery-report-model.mjs','/src/services/recovery-report-demo.mjs','/src/services/part-model.mjs','/src/services/recovery-stock-model.mjs','/src/services/recovery-workflow-contract.mjs','/src/services/recovery-asset-report.mjs','/src/services/recovery-ledger-model.mjs']);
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
    await p.locator('[data-module=purchase]').click();await p.locator('[name=supplierId]').fill('S1');await p.locator('[name=invoiceNo]').fill('INV-1');
    await p.locator('[name=sku]').fill('0001');await p.getByRole('button',{name:'Find Part'}).click();await p.getByText(/Demo drain pump · Haier/).waitFor();
    await p.locator('[name=qty]').fill('2');await p.getByRole('button',{name:'Add line'}).click();
    await p.getByRole('button',{name:'Review entry'}).click();await p.getByText('Entry review',{exact:true}).waitFor();
    assert.equal(await p.getByRole('button',{name:'Confirm & save'}).isDisabled(),true);assert.match(await p.locator('.review pre').innerText(),/"sku": "0001"/);
    assert.match(await p.locator('.review pre').innerText(),/"lineValuePaise": "48000"/);
    await p.getByRole('button',{name:'Cancel review'}).click();assert.equal(await p.locator('[name=sku]').isEnabled(),true);
    await p.locator('[data-module=masters]').click();await p.locator('[name=sku]').fill('00003/A');await p.locator('[name=brand]').fill('Haier');await p.locator('[name=name]').fill('Cover');await p.locator('[name=rate]').fill('25.50');
    assert.equal(await p.locator('[name=category] option').count(),13);await p.getByRole('button',{name:'Review entry'}).click();assert.match(await p.locator('.review pre').innerText(),/"fixedRatePaise": 2550/);
    assert.equal(await p.getByRole('button',{name:'Confirm & save'}).isDisabled(),true);
    await p.locator('[data-module=technicians]').click();await p.getByRole('button',{name:'Return / consumption',exact:true}).click();await p.locator('[name=lineId]').selectOption('TL1');await p.locator('[name=disposition]').selectOption('Used / Consumed');await p.getByRole('button',{name:'Review entry'}).click();assert.match(await p.locator('.review pre').innerText(),/"slipId": "DEMO-SLIP-1"/);assert(await p.getByRole('button',{name:'Confirm & save'}).isDisabled());
    await p.locator('[data-module=defective]').click();await p.getByRole('button',{name:'Update claim / CN'}).click();await p.locator('[name=claimId]').selectOption('D1');await p.locator('[name=to]').selectOption('Ready for Dispatch');await p.locator('[name=boxNumber]').fill('DEMO-BOX');await p.getByRole('button',{name:'Review entry'}).click();assert.match(await p.locator('.review pre').innerText(),/"boxNumber": "DEMO-BOX"/);assert(await p.getByRole('button',{name:'Confirm & save'}).isDisabled());
    await p.locator('[data-module=adjustment]').click();await p.locator('[name=sku]').fill('0001');await p.getByRole('button',{name:'Find Part'}).click();await p.getByText(/Demo drain pump · Haier/).waitFor();await p.locator('[name=physicalQuantity]').fill('7');await p.locator('[name=evidence]').fill('DEMO-COUNT');await p.locator('[name=remarks]').fill('Demo difference');await p.getByRole('button',{name:'Review entry'}).click();assert.match(await p.locator('.review pre').innerText(),/"expectedQuantity": 8/);assert(await p.getByRole('button',{name:'Confirm & save'}).isDisabled());
    await p.locator('[data-module=assets]').click();await p.getByRole('button',{name:'Return / damage / loss'}).click();await p.locator('[name=assignmentId]').selectOption('DEMO-ASSIGN');await p.locator('[name=disposition]').selectOption('damaged');await p.locator('[name=condition]').fill('Damaged');await p.locator('[name=reference]').fill('DEMO-ASSET');await p.locator('[name=remarks]').fill('Demo damage');await p.getByRole('button',{name:'Review entry'}).click();assert.match(await p.locator('.review pre').innerText(),/"disposition": "damaged"/);assert(await p.getByRole('button',{name:'Confirm & save'}).isDisabled());
    await p.locator('[data-module=backup]').click();await p.getByText('Writes available.',{exact:true}).waitFor();assert(await p.getByRole('button',{name:'Pause development writes'}).isDisabled());assert(await p.getByRole('button',{name:'Resume development writes'}).isDisabled());
    await p.locator('[data-module=masterMaintenance]').click();await p.locator('[name=masterKey]').selectOption('0001');await p.getByRole('button',{name:'Edit selected master'}).click();assert(await p.locator('[name=sku]').evaluate(e=>e.readOnly));await p.locator('[name=rate]').fill('250.75');await p.locator('[name=reason]').fill('DEMO rate correction');await p.getByRole('button',{name:'Review entry'}).click();assert.match(await p.locator('.review pre').innerText(),/"fixedRatePaise": 25075/);assert(await p.getByRole('button',{name:'Confirm & save'}).isDisabled());
    await p.locator('[data-module=ledger]').click();await p.getByText(/1 matching transactions/).waitFor();await p.locator('[name=search]').fill('0001');await p.getByRole('button',{name:'Apply filters'}).click();await p.getByText(/1 matching transactions/).waitFor();const ledgerDl=p.waitForEvent('download');await p.getByRole('button',{name:'Export ledger CSV'}).click();assert.equal((await ledgerDl).suggestedFilename(),'SSE-demo-ledger.csv');
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'No viewport overflow');
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log('PASS recovery app preview '+width+'px: dashboard, report, lookup, purchase review, master review');
   }finally{await p.close();}
  }
  const p=await browser.newPage({viewport:{width:1024,height:768}});try{
   await p.goto(origin+'/recovery-app-dev.html');
   await p.evaluate(async()=>{
    const {mountRecoveryApp}=await import('/src/ui/recovery-app.mjs'),{createDemoClient}=await import('/src/ui/recovery-client.mjs');
    const demo=createDemoClient();window.mockCalls=[];
    mountRecoveryApp(document.querySelector('#app'),{mode:'development',async call(action,input){if(action==='stockOut'){window.mockCalls.push(structuredClone(input));if(window.mockCalls.length===1)throw Error('Mock network failure');return {replayed:true};}return demo.call(action,input);}});
   });
   await p.locator('[data-module=stockOut]').click();await p.locator('[name=sku]').fill('0001');await p.getByRole('button',{name:'Find Part'}).click();await p.getByText(/Demo drain pump · Haier/).waitFor();
   await p.locator('[name=reference]').fill('TEST-REF');await p.getByRole('button',{name:'Review entry'}).click();await p.getByRole('button',{name:'Confirm & save'}).click();
   await p.getByText(/Outcome may be uncertain/).waitFor();await p.getByRole('button',{name:'Confirm & save'}).click();await p.getByText(/Existing operation confirmed/).waitFor();
   const calls=await p.evaluate(()=>window.mockCalls);assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(calls[0].sku,'0001');console.log('PASS mocked development review and stable operation retry');
  }finally{await p.close();}
 }finally{await new Promise(r=>server.close(r));}
};
