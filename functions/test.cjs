process.env.NODE_ENV="test";
const {send,pdf}=require("./index").testHooks,assert=require("node:assert/strict");
const b={invoiceNo:"0001",attendedBy:"GS",customerName:"சக்தி",address:"Thanjavur",mobile:"9000000000",product:"TV",brand:"Haier",displayDate:"01-01-2026",remarks:"Service",charges:{serviceCharges:500},grandTotal:500,paymentMode:"Cash",paymentStatus:"Pending"};
const s={name:"GS",open:true,at:{toMillis:()=>Date.now()}},staff={enabled:true,changed:{toMillis:()=>1}};
const rows={"sseStaff/GS":staff,"sseInvoices/INV_0001":b,"sseSessions/u":s,"ssePrivate/office":{phoneNumberId:"123",accessToken:"dummy"}};
const db={doc:path=>({path,update:async d=>Object.assign(rows[path],d)}),runTransaction:fn=>fn({get:r=>({data:()=>rows[r.path]}),set:(r,d)=>rows[r.path]=d})};
const req={auth:{uid:"u",token:{firebase:{sign_in_provider:"anonymous"}}},data:{invoiceNo:"0001"}};
let calls=0;
async function mock(url,{body}){
 calls++;
 if(url.endsWith("/media"))return {ok:true,json:()=>({id:"123"})};
 const msg=JSON.parse(body);assert.equal(msg.to,"91"+b.mobile);assert.equal(msg.template.components[1].parameters[4].text,"Cash ("+b.paymentStatus+")");
 return {ok:true,json:()=>({messages:[{id:"mock"}]})}
}
async function test(){
 const run=()=>send(req,db,async bill=>{
   const bytes=await pdf(bill);assert.equal(Buffer.from(bytes.slice(0,4)).toString(),"%PDF");
   require("node:fs").writeFileSync("/tmp/office-"+b.paymentStatus+".pdf",bytes);return bytes;
 },mock);
 for(const [obj,key,val] of [[b,"attendedBy","X"],[s,"open",false],[staff,"enabled",false],[b,"cancelled",true],[s,"at",{toMillis:()=>1}]]){
   const old=obj[key];obj[key]=val;await assert.rejects(run,{code:"permission-denied"});obj[key]=old;
 }
 req.data.to="other";await assert.rejects(run,{code:"failed-precondition"});delete req.data.to;
 assert.equal(calls,0);
 assert.deepEqual(await run(),{accepted:true});
 await assert.rejects(run,{code:"resource-exhausted"});
 delete rows["sseOfficeSends/INV_0001"];b.brand="Others";b.paymentStatus="Paid";
 await run();assert.equal(calls,4);console.log("PASS");
}
test().catch(e=>{console.error(e);process.exitCode=1});
