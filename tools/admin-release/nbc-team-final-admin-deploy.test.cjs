'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const A=require('./nbc-team-final-admin-deploy.cjs'),W=require('./nbc-team-worker-deploy.cjs');
const parent='projects/business-lift-3c19c/locations/us-central1/functions/',source={bucket:'synthetic',object:'test.zip'};
test('Only the two existing HTTPS targets can receive a source-only patch',()=>{
 assert.deepEqual(A.TARGETS,['teyzaWhatsAppWebhook','teyzaMobile']);
 for(const n of A.TARGETS)assert.deepEqual(A.approvedPatch(n,source),{name:parent+n,buildConfig:{source:{storageSource:source}}});
 for(const n of [...W.NEW_NAMES,'teyzaBusinessEmail'])assert.throws(()=>A.approvedPatch(n,source));
 assert.throws(()=>A.approvedPatch('teyzaMobile',{}));
});
test('IAM policies ignore etag and member order only, preserving actual access and conditions',()=>{
 const p={version:3,etag:'a',bindings:[{role:'roles/run.invoker',members:['serviceAccount:a','serviceAccount:b']},{role:'roles/viewer',members:['serviceAccount:c'],condition:{expression:'true'}}]};
 const q={...p,etag:'b',bindings:[...p.bindings].reverse().map(b=>({...b,members:[...b.members].reverse()}))};
 assert.deepEqual(A.policySnapshot(p),A.policySnapshot(q));
 assert.notDeepEqual(A.policySnapshot(p),A.policySnapshot({...q,bindings:[...q.bindings,{role:'roles/run.invoker',members:['allUsers']}]}));
});
test('All original functions and all five workers must remain, with only two named update records',()=>{
 const old=A.TARGETS.concat(['unrelated']).map(n=>({name:parent+n,state:'ACTIVE',updatedAt:'old'})),newWorkers=W.NEW_NAMES.map(n=>({name:parent+n,state:'ACTIVE',updatedAt:'new'}));
 const replacement={name:parent+A.TARGETS[0],state:'ACTIVE',updatedAt:'updated'};
 const updated=new Map([[A.TARGETS[0],replacement]]),live=old.map(x=>x.name===replacement.name?replacement:x).concat(newWorkers);
 assert(A.expectedInventory(old,live,W.NEW_NAMES,updated));
 assert(!A.expectedInventory(old,live,W.NEW_NAMES,new Map()));
 assert(!A.expectedInventory(old,live.slice(0,-1),W.NEW_NAMES,updated));
 assert(!A.expectedInventory(old,live.map(x=>x.name===parent+'unrelated'?{...x,updatedAt:'wrong'}:x),W.NEW_NAMES,updated));
 assert(!A.expectedInventory(old,live,W.NEW_NAMES,new Map([['unrelated',replacement]])));
});
test('Hosting overlay preserves 166 unrelated hashes and existing configuration',()=>{
 const paths=require('./nbc-team-deployment-preview.cjs').ASSETS,managed=new Map(paths.map(p=>[p,{hash:'new'}])),before=new Map([...paths.map(p=>[p,'old']),...Array.from({length:166},(_,i)=>['/other'+i,'old'])]),after=new Map([...before,...paths.map(p=>[p,'new'])]);
 assert.doesNotThrow(()=>A.verifyOverlay(before,after,managed,{headers:[]},{headers:[]}));
 assert.throws(()=>A.verifyOverlay(before,new Map([...after,['/other0','changed']]),managed,{headers:[]},{headers:[]}));
 assert.throws(()=>A.verifyOverlay(before,after,managed,{headers:[]},{headers:[{}]}));
 assert.throws(()=>A.verifyOverlay(before,after,new Map([...managed].slice(1)),{},{}));
 assert(!A.checkWorkerEvidence({},[]));
});
