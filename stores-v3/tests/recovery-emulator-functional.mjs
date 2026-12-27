// Actual authenticated HTTP + Admin SDK acceptance fixture. Synthetic data only.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRecoveryLocalHttp} from '../src/server/recovery-local-http.mjs';
import {createRecoveryClient} from '../src/ui/recovery-client.mjs';
import {createRecoveryServer} from '../src/services/recovery-server.mjs';
import {IMPORT_HEADERS} from '../src/services/recovery-import-model.mjs';
import {resolvePurchaseLine,PRODUCT_GROUPS} from '../src/services/recovery-stock-model.mjs';
import {REPORTS} from '../src/services/recovery-report-model.mjs';
import {writeRecoveryXlsx,readRecoveryZip} from '../src/services/recovery-xlsx.mjs';
import {rehearseEmulatorRestore} from '../src/server/recovery-emulator-restore.mjs';
import {ROOT} from '../src/services/recovery-posting.mjs';
import {partDocumentId} from '../src/services/part-model.mjs';

export async function exerciseRecoveryRequirements({config,db,auth,user,Timestamp,FieldValue,member}){
 const port=18788,origin='http://127.0.0.1:'+port;
 // Synthetic report date is deliberately 50 days after the December entries.
 const server=createRecoveryServer({auth,db,Timestamp,serverTimestamp:()=>FieldValue.serverTimestamp(),emulatorOnly:true,now:()=>new Date('2027-02-15T12:00:00Z')});
 const http=createRecoveryLocalHttp({config,server,port});http.listen(port,'127.0.0.1');await once(http,'listening');
 let revoked=0;const client=createRecoveryClient({projectId:config.projectId,emulatorOnly:true,tokenProvider:()=>user.getIdToken(),onUnauthorized:()=>{revoked++;},fetchImpl:(path,opts)=>fetch(origin+path,{...opts,headers:{...opts.headers,Origin:origin}})});
 const run=(action,input={})=>client.call(action,input);
 const sku='0001/A',sku2='0002',qty=async code=>(await db.doc(ROOT+'/balances/'+partDocumentId(code)).get()).data().quantity;
 try{
  const info=await run('sessionStart');assert.equal(info.uid,user.uid);assert.equal((await run('sessionStart')).replayed,true);assert.equal((await run('sessionAudit')).rows.filter(r=>r.event==='ADMIN_SIGN_IN').length,1);
  const noAuth=await fetch(origin+'/api/stores-recovery',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'dashboard',input:{}})});assert.equal(noAuth.status,401);
  await run('masterCreate',{operationId:'FUNC_SUP',kind:'suppliers',record:{id:'S1',name:'Demo supplier',phone:'',address:''}});
  await run('masterCreate',{operationId:'FUNC_TECH',kind:'technicians',record:{id:'TECH1',name:'Demo technician',phone:''}});
  const source=[IMPORT_HEADERS.masters,[sku2,'Haier','Old cover','TV','A1',0,20,5,2500]];
  const preview=await run('importPreview',{kind:'masters',source});assert(preview.ok);
  await assert.rejects(run('importExecute',{kind:'masters',source,expectedDigest:'bad',confirmed:true}));
  assert.equal((await run('importExecute',{kind:'masters',source,expectedDigest:preview.digest,confirmed:true})).status,'completed');
  const lookup=await run('masterLookup',{sku:sku2});assert.equal(lookup.part.sku,sku2);assert.equal(lookup.part.name,'Old cover');assert.equal(lookup.part.brand,'Haier');assert.equal(lookup.part.category,'TV');
  assert.equal(PRODUCT_GROUPS.length,13);
  await run('opening',{operationId:'FUNC_ZERO',sku:sku2,quantity:0,batches:[],source:'new-empty',verified:true,countDate:'2026-12-27',reference:'COUNT'});
  await assert.rejects(run('masterCreate',{operationId:'FUNC_DUP',kind:'masters',record:lookup.part}));
  const existing=(await run('masterLookup',{sku})).part;
  const change={sku,name:existing.name,brand:existing.brand,category:existing.category,location:existing.location,minStock:existing.minStock,maxStock:existing.maxStock,reorderLevel:existing.reorderLevel,fixedRatePaise:3500};
  // Race two edits with same version; only one may commit.
  const edits=await Promise.allSettled(['A','B'].map(n=>run('masterUpdate',{operationId:'FUNC_EDIT_'+n,kind:'masters',key:sku,record:change,active:true,expectedRevision:0,reason:'Synthetic rate correction'})));
  assert.equal(edits.filter(r=>r.status==='fulfilled').length,1);
  const master=(await run('masterLookup',{sku})).part;
  const lines=[{sku,quantity:5},{sku:sku2,quantity:2}];
  const purchase={operationId:'FUNC_PUR',supplierId:'S1',invoiceNo:'SYN-INV-1',invoiceDate:'2026-12-27',inwardDate:'2026-12-27',orderType:'Normal',taxPaise:null,remarks:'Synthetic',lines,reviewedLines:[resolvePurchaseLine(master,lines[0]),resolvePurchaseLine(lookup.part,lines[1])]};
  const receipt=await run('purchase',purchase);assert.equal(receipt.lineCount,2);assert.equal(receipt.totalFixedValuePaise,'22500');
  assert.equal((await run('purchase',purchase)).replayed,true);
  await assert.rejects(run('purchase',{...purchase,operationId:'FUNC_DUP_INV'}));
  assert.equal(await qty(sku),6);assert.equal(await qty(sku2),2);
  const movement=await run('technicianIssue',{operationId:'FUNC_TI',technicianId:'TECH1',issueDate:'2026-12-27',lines:[{sku,quantity:3}]});
  const ret={technicianId:'TECH1',slipId:movement.slipId,sku,quantity:1,returnDate:'2026-12-27'};
  await run('technicianReturn',{...ret,operationId:'FUNC_GOOD',disposition:'Good / Unused'});
  const used=await run('technicianReturn',{...ret,operationId:'FUNC_USED',disposition:'Used / Consumed'});
  assert.equal(await qty(sku),4);
  const claim=await run('defectiveIntake',{operationId:'FUNC_DEF',consumptionId:used.returnId,technicianId:'TECH1',source:'customer-replaced-old-part',oldSku:sku2,quantity:1,arrivalDate:'2026-12-27',warrantyType:'Warranty',condition:'Old defective',reference:'SYN-RET',expectedClaimPaise:1200});
  assert.equal(await qty(sku),4);assert.equal(await qty(sku2),2);
  const sumRows=rows=>rows.reduce((sum,r)=>sum+r.quantity,0);
  for(const [id,expected] of [['available45',6],['technician45',1],['defective45',1]]){
   const {rows}=await run('stockReport',{id});assert.equal(sumRows(rows),expected,id);
  }
  // Verify approved 15-step successful claim timeline with actual evidence.
  const stages=[['Pending Verification',{}],['Verified / Approved',{verificationReference:'V1'}],['SR Number Updated',{srNumber:'SR1'}],['DPR Created',{dprNumber:'DPR1',dprDate:'2026-12-27'}],['Pending Packing',{}],['Ready for Dispatch',{boxNumber:'BOX1'}],['Sent to Company',{courier:'Courier',awb:'AWB1'}],['Company Received',{companyReceiptReference:'REC1'}],['Under Company Inspection',{}],['Warranty Approved',{warrantyDecisionReference:'WA1'}],['Credit Note Pending',{}],['Credit Note Received',{cnNumber:'CN1',cnDate:'2026-12-27',receivedCreditPaise:1000}],['Credit Note Verified',{cnVerificationReference:'CHECK1'}],['Credit Note Adjusted',{cnAdjustmentReference:'ADJ1'}],['Closed',{disposition:'company retained',dispositionReference:'DOC1'}]];
  for(const [i,[to,details]] of stages.entries()){const r=await run('defectiveStatus',{claimId:claim.claimId,expectedRevision:i,to,details,operationId:'FUNC_CN_'+i,eventDate:'2026-12-27'});assert.equal(r.status,to);}
  const timeline=(await run('claimTimeline',{claimId:claim.claimId})).rows;assert.equal(timeline.length,16);assert.equal(timeline.at(-1).to,'Closed');assert.equal(timeline.find(r=>r.to==='Credit Note Received').receivedCreditPaise,1000);
  await run('adjustment',{operationId:'FUNC_ADJ',sku,expectedQuantity:4,physicalQuantity:3,reason:'Physical Stock Correction',countDate:'2026-12-27',evidence:'COUNT-2',remarks:'Synthetic adjustment'});
  await assert.rejects(run('adjustment',{operationId:'FUNC_STALE',sku,expectedQuantity:4,physicalQuantity:2,reason:'Physical Stock Correction',countDate:'2026-12-27',evidence:'COUNT-3',remarks:'Stale count'}));
  const balance=await qty(sku);assert.equal(balance,3);
  const asset={operationId:'FUNC_ASSET',code:'UN-01',name:'Demo uniform',category:'Uniform',serial:null,quantity:5,unitValuePaise:20000,depositPaise:5000,registeredDate:'2026-12-27',condition:'Good',reference:'SYN-ASSET'};
  await run('assetRegister',asset);const assignment=await run('assetIssue',{operationId:'FUNC_AI',code:asset.code,technicianId:'TECH1',quantity:2,issueDate:'2026-12-27',condition:'Good',reference:'SYN-ISSUE'});
  await run('assetReturn',{operationId:'FUNC_AR',assignmentId:assignment.assignmentId,technicianId:'TECH1',quantity:1,disposition:'returned',eventDate:'2026-12-27',condition:'Good',reference:'SYN-RETURN',remarks:'Verified'});
  const assets=await run('assetReport',{filters:{technicianId:'TECH1'}});assert.equal(assets.summary.available.quantity,4);assert.equal(assets.summary.assigned.quantity,1);assert.equal(await qty(sku),balance);
  const dashboard=await run('dashboard');assert.equal(dashboard.good.quantity,6);assert.equal(dashboard.cn.receivedCreditPaise,'1000');
  for(const [id] of REPORTS){const result=await run('stockReport',{id});assert(Array.isArray(result.rows));const csv=await run('stockReport',{id,csv:true});assert.equal(typeof csv.csv,'string');}
  const history=await run('purchaseHistory',{filters:{search:'SYN-INV-1'}});assert.equal(history.headers.length,1);assert.equal(history.lines.length,2);assert.equal(history.headers[0].totalFixedValuePaise,'22500');assert.equal(history.headers[0].actualTaxPaise,null);
  const ledger=(await run('ledgerReport',{filters:{search:sku}})).rows;assert(ledger.some(r=>r.type==='stockAdjustment'));assert(ledger.some(r=>r.type==='purchase'));
  const audit=(await run('masterAudit',{kind:'masters',key:sku})).rows;assert(audit.some(r=>r.before?.fixedRatePaise===2500&&r.after?.fixedRatePaise===3500));
  const xlsx=writeRecoveryXlsx([['sku','quantity'],[sku,balance]]);assert((await readRecoveryZip(xlsx)).has('xl/worksheets/sheet1.xml'));
  // Broader real restore includes claim timeline, asset and all linked histories.
  const pause={pauseId:'FUNC_BACKUP',confirmed:true};await run('backupPause',pause);
  const backup=await run('backupExport',pause),restored=await rehearseEmulatorRestore(backup.content,{confirmed:true,expectedChecksum:backup.checksum});
  assert.equal(restored.checksum,backup.checksum);assert.equal(restored.summary.good.quantity,6);assert.equal(restored.summary.assets.assigned.quantity,1);assert.equal(restored.summary.cn.receivedCreditPaise,'1000');
  const backupReceipt=await run('backupRecordVerification',{content:backup.content,confirmed:true});
  assert.equal(backupReceipt.replayed,false);assert.equal((await run('backupRecordVerification',{content:backup.content,confirmed:true})).replayed,true);
  assert.equal((await run('backupDailyStatus')).currentPauseVerified,true);assert.equal((await run('backupDailyStatus')).due,false);
  await run('backupResume',pause);assert.equal((await run('backupDailyStatus')).currentPauseVerified,false);
  assert.equal((await run('sessionEnd')).replayed,false);assert.equal((await run('sessionEnd')).replayed,true);assert.equal((await run('sessionAudit')).rows.length,2);
  // Verify actual token is no longer authorized after membership removal.
  await member.update({active:false});await assert.rejects(run('dashboard'),/session ended/i);assert.equal(revoked,1);
  await member.update({active:true});console.log('PASS actual emulator HTTP functional workflow: master/import, purchase, FIFO, custody, CN, adjustment, assets, aging, exports, restore and membership denial');
 }finally{http.closeAllConnections();await new Promise(resolve=>http.close(resolve));}
}
