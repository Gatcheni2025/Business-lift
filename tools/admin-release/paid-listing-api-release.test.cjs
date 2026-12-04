'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {unchanged,sourcePatch,compareFunctionConfig}=require('./paid-listing-api-release.cjs');
test('Only original API source can change',()=>{
 const source={bucket:'test-bucket',object:'new.zip',generation:'2'};
 const patch=sourcePatch(source);
 assert.equal(patch.name,'projects/business-lift-3c19c/locations/us-central1/functions/teyzaMobile');
 assert.deepEqual(Object.keys(patch).sort(),['buildConfig','name']);
 assert.deepEqual(patch.buildConfig,{source:{storageSource:source}});
 const before={revision:'old',source:{generation:'1'},updatedAt:'old',config:'config',runtime:'runtime',iam:'iam',protected:{controls:'closed'},unrelatedFunctions:'inventory',health:'health'};
 const after={...before,revision:'new',source,updatedAt:'new'};
 assert.doesNotThrow(()=>unchanged(before,after));
 for(const k of ['config','runtime','iam','protected','unrelatedFunctions','health'])assert.throws(()=>unchanged(before,{...after,[k]:'changed'}));
 assert.throws(()=>unchanged(before,{...after,revision:before.revision}));
});

test('Recover the original config digest only for identical Eventarc filter permutations',()=>{
 const crypto=require('node:crypto'),{stableFunction}=require('./nbc-registration-deploy.cjs');
 const hash=f=>crypto.createHash('sha256').update(JSON.stringify(stableFunction(f),(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v)).digest('hex');
 const a={attribute:'database',value:'(default)'},b={attribute:'document',value:'teyzaSellerAccounts/{uid}',operator:'match-path-pattern'},c={attribute:'namespace',value:'(default)'};
 const fn={environment:'GEN_2',serviceConfig:{serviceAccountEmail:'synthetic@example.test'},buildConfig:{runtime:'nodejs22'},eventTrigger:{eventType:'google.cloud.firestore.document.v1.written',eventFilters:[a,b,c]}};
 const expected=hash(fn);
 assert.equal(compareFunctionConfig(fn,expected),'exact');
 const reordered={...fn,eventTrigger:{...fn.eventTrigger,eventFilters:[c,a,b]}};
 assert.equal(compareFunctionConfig(reordered,expected),'filter_order_only');
 assert.equal(compareFunctionConfig({...reordered,eventTrigger:{...reordered.eventTrigger,eventFilters:[c,a,{...b,value:'another/{uid}'}]}},expected),'different');
 assert.equal(compareFunctionConfig({...reordered,serviceConfig:{serviceAccountEmail:'changed@example.test'}},expected),'different');
 assert.equal(compareFunctionConfig({...reordered,eventTrigger:{...reordered.eventTrigger,eventFilters:[a,b]}},expected),'different');
 assert.equal(compareFunctionConfig({...reordered,eventTrigger:{...reordered.eventTrigger,eventFilters:[a,b,c,a,b,c,a,b]}},expected),'different');
});
