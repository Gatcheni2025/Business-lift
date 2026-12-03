'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {unchanged,sourcePatch}=require('./paid-listing-api-release.cjs');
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
