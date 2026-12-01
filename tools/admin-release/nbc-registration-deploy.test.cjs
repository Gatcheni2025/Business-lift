'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {ordered,verifyHost,stableFunction,currentRevision,stableHealth,createZip,auditZip}=require('./nbc-registration-deploy.cjs');
test('Verified stages run in strict order and never continue after a failure',async()=>{
 const seen=[];
 await assert.rejects(ordered([['rules',async()=>seen.push('rules')],['backend',async()=>{seen.push('backend');throw Error('blocked');}],['hosting',async()=>seen.push('hosting')]],async(n,s)=>seen.push(n+':'+s)),/blocked/);
 assert.deepEqual(seen,['rules:STARTED','rules','rules:VERIFIED','backend:STARTED','backend']);
});
test('Hosting verifies exactly two files, all 168 other files and unchanged configuration',()=>{
 const a='/js/teyza-app-admin.js',b='/js/teyza-operations.js';
 const before=new Map([[a,'old-a'],[b,'old-b'],...Array.from({length:168},(_,i)=>['/other-'+i,'same'])]);
 const managed=new Map([[a,{hash:'new-a'}],[b,{hash:'new-b'}]]);
 const after=new Map(before);after.set(a,'new-a');after.set(b,'new-b');
 verifyHost(before,after,managed,{headers:[]},{headers:[]});
 assert.throws(()=>verifyHost(before,new Map([...after,['/unrelated','bad']]),managed,{},{}));
 const changed=new Map(after);changed.set('/other-0','changed');
 assert.throws(()=>verifyHost(before,changed,managed,{},{}));
 assert.throws(()=>verifyHost(before,after,managed,{headers:[]},{headers:[{}]}));
 assert.throws(()=>verifyHost(before,after,new Map([[a,{hash:'new-a'}]]),{},{}));
});
test('Only source and output metadata are excluded from function configuration comparison',()=>{
 const f={serviceConfig:{revision:'old',environmentVariables:{FLAG:'true'},secretEnvironmentVariables:[{key:'S',version:'1'}]},buildConfig:{runtime:'nodejs22',source:{x:1},build:'old'}};
 const n=structuredClone(f);n.serviceConfig.revision='new';n.buildConfig.source={x:2};n.buildConfig.build='new';
 assert.deepEqual(stableFunction(f),stableFunction(n));
 n.serviceConfig.environmentVariables.FLAG='false';assert.notDeepEqual(stableFunction(f),stableFunction(n));
 assert.throws(()=>currentRevision({trafficStatuses:[{percent:50,revision:'a'},{percent:50,revision:'b'}]}));
 assert.equal(currentRevision({trafficStatuses:[{percent:100,revision:'a'}]}),'a');
 assert.deepEqual(stableHealth({ok:true,membershipInitialChargeCents:1}),stableHealth({ok:true,membershipInitialChargeCents:2}));
});
test('Local ZIP contains every pinned reviewed file and only the isolated entrypoint change',async()=>{
 const bytes=await createZip();
 const report=auditZip(bytes);
 assert(report.pass);assert(report.matched>=113);assert.equal(report.unexpectedFileCount,0);
});
