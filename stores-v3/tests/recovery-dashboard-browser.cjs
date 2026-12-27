// Called by existing browser CI using its installed Chromium. Only local synthetic data.
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
module.exports=async function(browser){
 const root=path.resolve(__dirname,'..');
 const paths=new Set(['/recovery-dashboard-preview.html','/src/services/recovery-report-model.mjs','/src/services/recovery-report-demo.mjs','/src/services/part-model.mjs','/src/services/recovery-stock-model.mjs']);
 const server=http.createServer(async(req,res)=>{
  if(!paths.has(req.url)){res.writeHead(404);return res.end()}
  try{const body=await fs.readFile(path.join(root,req.url.slice(1)));res.writeHead(200,{'Content-Type':req.url.endsWith('.html')?'text/html; charset=utf-8':'text/javascript; charset=utf-8'});res.end(body)}
  catch{res.writeHead(500);res.end()}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 const origin='http://127.0.0.1:'+server.address().port;
 try{
  for(const width of [1440,390]){
   const page=await browser.newPage({viewport:{width,height:900},acceptDownloads:true});
   const errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',route=>{if(route.request().url().startsWith(origin+'/'))return route.continue();external.push(route.request().url());return route.abort()});
   try{
    await page.goto(origin+'/recovery-dashboard-preview.html');
    await page.locator('#stock .metric').first().waitFor();
    assert.equal(await page.locator('#error').innerText(),'');
    assert.equal(await page.locator('#stock .metric').count(),4);
    assert.equal(await page.locator('#report option').count(),10);
    await page.getByRole('button',{name:/45\+ Available/}).click();
    assert.equal(await page.locator('#body tr').count(),2);
    await page.locator('#search').fill('0001');assert.equal(await page.locator('#body tr').count(),1);
    const dl=page.waitForEvent('download');await page.locator('#export').click();
    assert.equal((await dl).suggestedFilename(),'SSE-demo-available45.csv');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'No viewport overflow');
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log('PASS recovery dashboard preview '+width+'px: dashboard, 45+ drilldown, filter and CSV');
   }finally{await page.close()}
  }
 }finally{await new Promise(resolve=>server.close(resolve))}
};
