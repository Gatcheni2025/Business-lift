'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {assetResult,hostingPreserved}=require('./listing-campaign-readiness.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
test('Immutable approved asset bytes pass despite Windows CRLF working copy',()=>{
 const raw=Buffer.from('line 1\nline 2\n'),local=Buffer.from('line 1\r\nline 2\r\n'),expected=sha(raw);
 assert.deepEqual(assetResult(expected,expected,local,raw,200,true),{http:200,match:true,workingCopyMatches:false,windowsLineEndingsExplained:true});
 assert.equal(assetResult(expected,expected,local,Buffer.from('unexpected\n'),200,true).match,false);
 assert.equal(assetResult(expected,expected,local,raw,404,true).match,false);
 assert.throws(()=>assetResult(expected,'a'.repeat(64),local,raw,200,true));
});
test('Hosting requires all 177 files preserved and exactly the two reviewed additions',()=>{
 const before=new Map(Array.from({length:177},(_,i)=>['/file'+i,'hash'+i]));
 const after=new Map([...before,['/business-listing-pay.html','portal'],['/js/enhanced-listing-web.mjs','script']]);
 assert(hostingPreserved(before,after));
 assert(!hostingPreserved(before,new Map([...after,['/file0','changed']])));
 const other=new Map(after);other.delete('/js/enhanced-listing-web.mjs');other.set('/unexpected.js','script');
 assert(!hostingPreserved(before,other));
 assert(!hostingPreserved(before,new Map([...after,['/extra','hash']])));
});
