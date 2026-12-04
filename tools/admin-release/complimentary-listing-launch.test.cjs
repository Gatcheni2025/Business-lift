'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {paidControlsClosed,activationWrite,sourcePatch,sameRuntime}=require('./complimentary-listing-launch.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite');
const at=Date.UTC(2026,11,4,8);
const initial={updateTime:'2026-12-04T08:00:00Z',fields:{enabled:{booleanValue:false},acceptancePilot:{mapValue:{fields:{id:{stringValue:'original'}}}}}};
test('Complimentary campaign activation changes only one independent field and keeps paid gates closed',()=>{
 const {offer,write}=activationWrite(initial,null,at);
 assert.deepEqual(write.updateMask,{fieldPaths:['complimentaryListing']});
 assert.deepEqual(write.currentDocument,{updateTime:initial.updateTime});
 assert.deepEqual(Object.keys(write.update.fields),['complimentaryListing']);
 assert.deepEqual(decode(write.update.fields.complimentaryListing),offer);
 const old=decode({mapValue:{fields:initial.fields}}),next={...old,complimentaryListing:offer};
 assert(I.directReady(next));assert.equal(I.offerTerms(next),null);assert(paidControlsClosed(next,null));
 assert.equal(next.acceptancePilot.id,'original');assert.equal(next.enabled,false);
 assert.equal(offer.valueCents,118800);assert.equal(offer.months,12);assert.equal(offer.renewal,'explicit_opt_in_only');
 assert.equal(offer.termsVersion,I.COMPLIMENTARY_TERMS);assert.equal(offer.startsAt,at);
 assert.throws(()=>activationWrite(initial,{enabled:false},at));
 assert.throws(()=>activationWrite({...initial,fields:{...initial.fields,enabled:{booleanValue:true}}},null,at));
 assert.throws(()=>activationWrite({...initial,fields:{...initial.fields,complimentaryListing:write.update.fields.complimentaryListing}},null,at));
});
test('Launch preserves exact teyzaMobile source mask and rejects unrelated runtime differences',()=>{
 const storageSource={bucket:'gcf-test-source',object:'test.zip'};
 assert.deepEqual(sourcePatch(storageSource),{name:'projects/business-lift-3c19c/locations/us-central1/functions/teyzaMobile',buildConfig:{source:{storageSource}}});
 const before={revision:'a',source:'a',updatedAt:'a',config:'c',protected:{paid:false},unrelatedFunctions:'unchanged'};
 assert(sameRuntime(before,{...before,revision:'b',source:'b',updatedAt:'b'}));assert(!sameRuntime(before,{...before,protected:{paid:true}}));
});
