'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {assetResult,hostingPreserved,backendChecks}=require('./listing-campaign-readiness.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
test('Immutable approved asset bytes pass despite Windows CRLF working copy',()=>{
 const raw=Buffer.from('line 1\nline 2\n'),local=Buffer.from('line 1\r\nline 2\r\n'),expected=sha(raw);
 assert.deepEqual(assetResult(expected,expected,local,raw,200,true),{http:200,match:true,localFilePresent:true,workingCopyMatches:false,windowsLineEndingsExplained:true});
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

test('Live artwork requires approved digest even when generated local PNG is absent',()=>{
 const raw=Buffer.from('approved artwork'),expected=sha(raw);
 assert.deepEqual(assetResult(expected,expected,null,raw,200,false),{http:200,match:true,localFilePresent:false,workingCopyMatches:null,windowsLineEndingsExplained:false});
 assert.equal(assetResult(expected,expected,null,Buffer.from('changed artwork'),200,false).match,false);
 assert.equal(assetResult(expected,expected,null,raw,404,false).match,false);
 assert.throws(()=>assetResult(expected,'a'.repeat(64),null,raw,200,false));
});
test('Cloud Run omitted false boolean matches original normalized journal',()=>{
 const source={bucket:'b',object:'o',generation:'1'};
 const after={revision:'rev',source,updatedAt:'2026-12-03T14:53:59.306418908Z',invokerIamDisabled:false};
 const f={updateTime:after.updatedAt};
 assert.deepEqual(backendChecks(f,{},source,'rev',after),{revisionMatches:true,sourceMatches:true,updateTimeMatches:true,invokerSettingMatches:true,sourceAndRevisionMatch:true});
 assert.equal(backendChecks(f,{invokerIamDisabled:false},source,'rev',after).sourceAndRevisionMatch,true);
 assert.equal(backendChecks(f,{invokerIamDisabled:true},source,'rev',after).sourceAndRevisionMatch,false);
 assert.equal(backendChecks(f,{invokerIamDisabled:'false'},source,'rev',after).sourceAndRevisionMatch,false);
 assert.equal(backendChecks(f,{},source,'changed',after).sourceAndRevisionMatch,false);
 assert.equal(backendChecks(f,{},{...source,generation:'2'},'rev',after).sourceAndRevisionMatch,false);
 assert.equal(backendChecks({updateTime:'changed'},{},source,'rev',after).sourceAndRevisionMatch,false);
 assert.equal(backendChecks(f,{},source,'rev',{...after,invokerIamDisabled:undefined}).sourceAndRevisionMatch,false);
 assert.equal(backendChecks(f,{},source,'rev',{...after,invokerIamDisabled:true}).sourceAndRevisionMatch,false);
});
