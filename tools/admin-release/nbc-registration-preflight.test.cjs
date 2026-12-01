'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {assessAsset}=require('./nbc-registration-preflight.cjs');
const compressed=b=>crypto.createHash('sha256').update(zlib.gzipSync(b,{level:9})).digest('hex');
const base=Buffer.from("const a = 1;\nconst b = 'Teyza';\n",'utf8');
test('Exact Git source and exact Windows CRLF equivalent pass with matching Hosting hashes',()=>{
 for(const live of [base,Buffer.from(base.toString().replace(/\n/g,'\r\n'))]){
  const r=assessAsset(base,live,compressed(live));assert.equal(r.pass,true);assert.equal(r.exactSourceEquivalent,true);assert.equal(r.hostingHashMatchesServedBytes,true);
 }
 const windows=Buffer.from(base.toString().replace(/\n/g,'\r\n')),r=assessAsset(base,windows,compressed(windows));
 assert.equal(r.liveBytesMatchBase,false);assert.equal(r.matchedRepresentation,'CRLF');
});
test('Changes in code, whitespace, BOM, mixed line endings or truncated content fail even with matching hash',()=>{
 for(const live of [Buffer.from(base.toString().replace('1;','2;')),Buffer.from(base.toString().replace(' = ','=')),Buffer.concat([Buffer.from([239,187,191]),base]),Buffer.from(base.toString().replace('\n','\r\n')),base.subarray(0,-1)]){
  const r=assessAsset(base,live,compressed(live));assert.equal(r.exactSourceEquivalent,false);assert.equal(r.pass,false);
 }
});
test('Correct source with missing or mismatched Hosting compressed hash fails closed',()=>{
 for(const hash of [null,'0'.repeat(64)]){const r=assessAsset(base,base,hash);assert.equal(r.exactSourceEquivalent,true);assert.equal(r.pass,false);}
});
test('Invalid UTF-8 and lone carriage returns are never normalized',()=>{
 for(const source of [Buffer.from([255,10]),Buffer.from('a\rb\n')]){
  const modified=Buffer.concat([source,Buffer.from('\r\n')]);assert.equal(assessAsset(source,modified,compressed(modified)).pass,false);
  assert.equal(assessAsset(source,source,compressed(source)).pass,true);
 }
});
