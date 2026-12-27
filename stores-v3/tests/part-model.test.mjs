import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSku, partDocumentId, validatePart } from '../src/services/part-model.mjs';
const sample = { sku:' test-001 ', name:'Demo spare', brand:'Haier', category:'Washing machine', location:'R1', minStock:2 };
test('normalizes ASCII case and outer spaces', () => assert.equal(normalizeSku(sample.sku),'TEST-001'));
test('preserves leading zeroes', () => assert.equal(normalizeSku('00012'),'00012'));
test('same normalized SKU yields same document key', () => assert.equal(partDocumentId('abc-1'),partDocumentId(' ABC-1 ')));
test('rejects empty, control, non-ASCII or oversized codes', () => { for (const v of ['','  ','a\nb','a\tb','ß','x'.repeat(65),123]) assert.throws(()=>normalizeSku(v)); });
test('accepts Tamil description and optional rack', () => assert.equal(validatePart({...sample,name:'டெஸ்ட் பாகம்',location:''}).name,'டெஸ்ட் பாகம்'));
test('rejects invalid min stock', () => { for(const v of [-1,1.1,NaN,Infinity,'2',1000001]) assert.throws(()=>validatePart({...sample,minStock:v})); });
test('accepts zero minimum', () => assert.equal(validatePart({...sample,minStock:0}).minStock,0));
test('rejects empty or multiline description', () => { for(const v of ['  ','a\nb']) assert.throws(()=>validatePart({...sample,name:v})); });
test('rejects overlong fields', () => assert.throws(()=>validatePart({...sample,brand:'x'.repeat(81)})));
test('excludes arbitrary stock and access fields', () => { const d=validatePart({...sample,active:false,availableQty:100,role:'admin'}); assert.equal(d.active,true); assert.equal('availableQty' in d,false); assert.equal('role' in d,false); });

test('slash supported and safely encoded', () => assert.equal(partDocumentId('ha/0025'), 'P_HA%2F0025'));
test('percent is escaped first; no slash-escape collisions', () => assert.notEqual(partDocumentId('HA/0025'), partDocumentId('HA%2F0025')));
test('multiple slashes and literal percent preserved distinctly', () => assert.equal(partDocumentId('A/%/B'), 'P_A%2F%25%2FB'));
test('prefix prevents reserved document IDs', () => { for(const sku of ['.','..','__ID__']) assert.equal(partDocumentId(sku),'P_'+sku); });
test('supports punctuation and internal spaces', () => assert.equal(normalizeSku(' a + b.#(c) '),'A + B.#(C)'));
test('retains leading zeros in encoded slash codes', () => assert.equal(partDocumentId('000/001'),'P_000%2F001'));
test('document key contains no slash for all printable ASCII inputs', () => { const codes = Array.from({length:94},(_,i)=>String.fromCharCode(33+i)); const ids = codes.map(c=>partDocumentId(c)); assert(ids.every(id=>!id.includes('/'))); assert.equal(new Set(ids).size,68); });

// Include requirements-recovery foundation in existing development test workflow.
import './recovery-stock-model.test.mjs';

import './recovery-posting.test.mjs';

import './recovery-report-model.test.mjs';

import './recovery-host.test.mjs';

import './recovery-restore.test.mjs';
