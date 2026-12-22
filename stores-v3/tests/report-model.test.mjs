import test from 'node:test';
import assert from 'node:assert/strict';
import {buildStockReport,summarizeStock,exportStockCsv,scanCompleteReport} from '../src/services/report-model.mjs';
const parts=[{id:'P_A',sku:'0001',name:'Part A',brand:'Haier',category:'Test',minStock:3,active:true},{id:'P_B',sku:'B',name:'Part B',brand:'Haier',category:'Test',minStock:2,active:true},{id:'P_C',sku:'C',name:'Part C',brand:'Candy',category:'Test',minStock:0,active:true}];
test('missing balance is unknown if scan partial',()=>assert.equal(buildStockReport(parts,[],{balancesComplete:false})[0].availableQty,null));
test('missing balance zero only after full scan',()=>assert.equal(buildStockReport(parts,[],{balancesComplete:true})[0].state,'Out of stock'));
test('threshold includes minimum; summary accurate',()=>{const r=buildStockReport(parts,[{id:'P_A',availableQty:3},{id:'P_B',availableQty:10}],{balancesComplete:true});assert.deepEqual(summarizeStock(r),{active:3,availableTotal:'13',low:1,out:1,unknown:0})});
test('invalid quantities rejected',()=>assert.throws(()=>buildStockReport(parts,[{id:'P_A',availableQty:-1}],{})));
test('summary tracks unknown and excludes inactive',()=>{const r=buildStockReport([{...parts[0],active:false},parts[1]],[],{});assert.deepEqual(summarizeStock(r),{active:1,availableTotal:'0',low:0,out:0,unknown:1})});
test('CSV retains zero prefixed SKU and escapes formulas and quotes',()=>{const csv=exportStockCsv([{...buildStockReport(parts,[],{balancesComplete:true})[0],name:'=1+1',brand:'A"B'}]);assert.ok(csv.startsWith('\ufeff'));assert.ok(csv.includes('"0001"'));assert.ok(csv.includes('"\'=1+1"'));assert.ok(csv.includes('"A""B"'))});

function syntheticPages(n){const limitCalls=[];const docs=Array.from({length:n},(_,i)=>({id:String(i).padStart(6,'0'),data:()=>({active:true})}));return {limitCalls,fetch:async(cursor,size)=>{limitCalls.push(size);const start=cursor?Number(cursor.id)+1:0;return docs.slice(start,start+size)}}}
test('complete scan crosses old 1000-record limit',async()=>{const p=syntheticPages(1001);const r=await scanCompleteReport(p.fetch);assert.equal(r.rows.length,1001);assert.equal(r.complete,true);assert.ok(p.limitCalls.every(n=>n<=100))});
test('exact 10000 records requires a one-document empty probe',async()=>{const p=syntheticPages(10000);const r=await scanCompleteReport(p.fetch);assert.equal(r.rows.length,10000);assert.equal(p.limitCalls.at(-1),1)});
test('overflow refuses partial totals',async()=>{const p=syntheticPages(10001);await assert.rejects(scanCompleteReport(p.fetch),/exceeds 10000/);assert.equal(p.limitCalls.at(-1),1)});
test('empty collection and exact page size are complete',async()=>{assert.equal((await scanCompleteReport(syntheticPages(0).fetch)).rows.length,0);assert.equal((await scanCompleteReport(syntheticPages(100).fetch)).rows.length,100)});
test('repeated cursor, oversized page and server failure reject',async()=>{const d={id:'same',data:()=>({})};await assert.rejects(scanCompleteReport(async()=>[d],{pageSize:1}),/Duplicate/);await assert.rejects(scanCompleteReport(async()=>[d,d],{pageSize:1}),/Invalid report page/);await assert.rejects(scanCompleteReport(async()=>{throw Error('network lost')}),/network lost/)});
test('browser report uses the tested scan helper',async()=>{const {readFile}=await import('node:fs/promises');const html=await readFile(new URL('../stage4-reports-dev.html',import.meta.url),'utf8');assert.ok(html.includes(scanCompleteReport.toString()));});
