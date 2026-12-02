'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),R=require('./nbc-connected-directory-preflight.cjs');
test('Exactly one mobile and four routing source updates; four Admin files, no WhatsApp release',()=>{
 assert.deepEqual(R.TARGETS,['teyzaMobile','teyzaNbcProspectWork','teyzaNbcSupportWork','teyzaNbcInterestWork','teyzaNbcWorkSweep']);
 assert.equal(R.ASSETS.length,4);
 const backend=R.BACKEND_DELTA.map(p=>R.SOURCE+p),web=R.ASSETS.map(p=>R.WEB+p);
 assert.doesNotThrow(()=>R.validateDelta(backend,web,[]));
 assert.throws(()=>R.validateDelta([...backend,R.SOURCE+'index.js'],web,[]));
 assert.throws(()=>R.validateDelta(backend,[...web,R.WEB+'/index.html'],[]));
 assert.throws(()=>R.validateDelta(backend,web,['firestore.rules']));
});
test('Read-only CLI refuses any write mode or extra confirmation argument',()=>{
 assert.equal(R.parseArgs(['--check','evidence']),'evidence');
 for(const args of [['--deploy','evidence'],['--check','evidence','--publish'],['--check'],['--check','--anything']])assert.throws(()=>R.parseArgs(args));
});
test('Permanent approved employees and active reviewed routing are preserved; all send and code gates must remain closed',()=>{
 const scope={enforce:true,operationalTeam:{enabled:true,geographyPolicy:'admin-reviewed-provinces-v2',consultantUids:['nbc1','nbc2']}},work={enabled:true,geographyPolicy:'admin-reviewed-provinces-v2',enabledAt:1};
 assert.equal(R.checkControls([scope,null,work,null,null,null]),2);
 assert.throws(()=>R.checkControls([scope,{enabled:true},work,null,null,null]));
 assert.throws(()=>R.checkControls([scope,null,work,{introduction:{enabled:true}},null,null]));
 assert.throws(()=>R.checkControls([scope,null,work,null,{enabled:true},null]));
 assert.throws(()=>R.checkControls([scope,null,{...work,enabled:false},null,null,null]));
});
test('Immutable source generation is never silently substituted',()=>{
 const a={bucket:'bucket',object:'object',generation:'123'};
 assert(R.sameSource(a,{...a,generation:123}));
 assert(!R.sameSource(a,{...a,generation:'124'}));
 assert(!R.sameSource(a,{...a,object:'other'}));
});

test('Real outbox query uses exactly one slash; all other resource paths are prefixed once',()=>{
 const {outboxProbe}=require('./nbc-production-readiness.cjs');
 const q=outboxProbe();
 assert.equal(q.parent,'/projects/business-lift-3c19c/databases/(default)/documents');
 assert.equal(R.requestPath(q.parent+':runQuery'),'/projects/business-lift-3c19c/databases/(default)/documents:runQuery');
 assert.equal(R.requestPath('projects/business-lift-3c19c/locations/-/functions'),'/projects/business-lift-3c19c/locations/-/functions');
 assert.equal(R.requestPath('/projects/business-lift-3c19c/releases/cloud.firestore'),'/projects/business-lift-3c19c/releases/cloud.firestore');
 for(const bad of ['','//projects/example','https://example.com','projects/example?secret=x','projects/example#frag'])assert.throws(()=>R.requestPath(bad));
});
test('JSON validation rejects HTML, HTTP errors and malformed JSON without exposing response bodies',async()=>{
 const valid=new Response('{"ok":true}',{headers:{'Content-Type':'application/json; charset=utf-8'}});
 assert.deepEqual(await R.jsonResponse(valid,'Synthetic check'),{ok:true});
 await assert.rejects(R.jsonResponse(new Response('<!DOCTYPE html>private body',{headers:{'Content-Type':'text/html'}}),'Synthetic check'),{message:'Synthetic check returned non-JSON content.'});
 await assert.rejects(R.jsonResponse(new Response('<html>private body</html>',{status:502,headers:{'Content-Type':'text/html'}}),'Synthetic check'),{message:'Synthetic check HTTP 502.'});
 await assert.rejects(R.jsonResponse(new Response('<html>private body</html>',{headers:{'Content-Type':'application/json'}}),'Synthetic check'),{message:'Synthetic check returned invalid JSON.'});
});
