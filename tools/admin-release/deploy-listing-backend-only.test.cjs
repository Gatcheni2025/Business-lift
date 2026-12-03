'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sourcePatch,campaignClosed,allowedBaseline}=require('./deploy-listing-backend-only.cjs');
test('source patch targets only the reviewed HTTPS endpoint and only its source',()=>{
 const storage={bucket:'gcf-test-source',object:'reviewed.zip',generation:'1'};
 const patch=sourcePatch(storage);
 assert.equal(patch.name,'projects/business-lift-3c19c/locations/us-central1/functions/teyzaMobile');
 assert.deepEqual(patch.buildConfig,{source:{storageSource:storage}});
 assert.deepEqual(Object.keys(patch).sort(),['buildConfig','name']);
 assert.throws(()=>sourcePatch({bucket:'x',object:''}));
});
test('unknown source and active offer fail closed',()=>{
 assert.equal(allowedBaseline('0'.repeat(64)),false);
 assert(allowedBaseline('6d347ceca39021c05b01eae7a9e894cda8e3c29a405897f0e518314becc06eaa'));
 assert(campaignClosed(null));assert(campaignClosed({enabled:true,listingOffer:{enabled:false}}));
 assert(!campaignClosed({listingOffer:{enabled:true}}));assert(!campaignClosed({listingOffer:{directInvitationsEnabled:true}}));
});
