import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32,writeRecoveryXlsx,readRecoveryZip,reportRecoveryXlsx} from '../src/services/recovery-xlsx.mjs';
test('standard CRC32 check',()=>assert.equal(crc32(new TextEncoder().encode('123456789')),0xcbf43926));
test('real workbook package preserves identifiers and formula-like strings as text',async()=>{
 const f=await readRecoveryZip(writeRecoveryXlsx([['sku','qty','name'],['000123',2,'=SUM(1,2)'],['000124',1,'தமிழ் & <Part>']],{template:true}));
 assert.equal(f.size,6);const sheet=new TextDecoder().decode(f.get('xl/worksheets/sheet1.xml'));
 assert.match(sheet,/t="inlineStr"><is><t xml:space="preserve">000123/);assert.match(sheet,/<c r="B2" s="1"><v>2<\/v>/);
 assert.match(sheet,/>=SUM\(1,2\)<\/t>/);assert.doesNotMatch(sheet,/<f[ >]/);assert.match(sheet,/தமிழ் &amp; &lt;Part&gt;/);assert.match(sheet,/<col min="1" max="3" width="22" customWidth="1" style="1"/);
});
test('export large exact integers as text, zero as numeric, null blank',async()=>{
 const f=await readRecoveryZip(reportRecoveryXlsx([{sku:'0001',valuePaise:'9007199254740993',qty:0,date:null}]));
 const x=new TextDecoder().decode(f.get('xl/worksheets/sheet1.xml'));
 assert.match(x,/>9007199254740993<\/t>/);assert.match(x,/<c r="C2"><v>0<\/v>/);
});
test('ZIP rejects damaged bytes, truncated archive, oversized file and invalid package',async()=>{
 const a=writeRecoveryXlsx([['sku'],['0001']]);const b=a.slice();b[55]^=1;
 await assert.rejects(readRecoveryZip(b),/checksum|mismatch|invalid/i);
 await assert.rejects(readRecoveryZip(a.slice(0,-5)),/archive/);
 await assert.rejects(readRecoveryZip(new Uint8Array(2*1024*1024+1)),/2 MB/);
});
test('export rejects inconsistent matrices, unsupported data and blank reports',()=>{
 assert.throws(()=>writeRecoveryXlsx([['a'],['a','b']]),/columns/);
 assert.throws(()=>writeRecoveryXlsx([['a'],[{}]]),/Unsupported/);
 assert.throws(()=>reportRecoveryXlsx([]),/No report/);
});
