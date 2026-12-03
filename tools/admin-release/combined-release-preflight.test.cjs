'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assertScope,adminScope,campaignClosed,BACKEND_DELTA,ADMIN_DELTA,ADMIN_TESTS,OTHER_DELTA}=require('./combined-release-preflight.cjs');
const allowed=[...BACKEND_DELTA,...ADMIN_DELTA,...ADMIN_TESTS,...OTHER_DELTA];
test('Only exact signed delta is permitted; unrelated hosting, functions, rules, and geography cannot change',()=>{
 assert.equal(assertScope(allowed).length,15);
 for(const p of ['services/teyza-places-v34/index.js','services/teyza-mobile-v39/nbc-pilot-access.js','tools/seller-access/new.rules','firestore.indexes.json','web/app-first/public/claim.html'])assert.throws(()=>assertScope([...allowed,p]));
 assert.throws(()=>assertScope(allowed.slice(1)));assert.throws(()=>assertScope([...allowed,allowed[0]]));
});
test('All five Admin paths must exist; only aliases with matching current entry hash are eligible',()=>{
 const managed=ADMIN_DELTA.map(p=>p.slice('web/teyza-admin/public'.length)),m=new Map(managed.map(p=>[p,p==='/admin.html'?'same':p]));
 m.set('/admin/index.html','same');m.set('/admin-review.html','different');m.set('/claim.html','claim');
 assert.deepEqual(adminScope(m),[...managed,'/admin/index.html']);m.delete('/js/teyza-operations.js');assert.throws(()=>adminScope(m));
});
test('Campaign must remain disabled, including when control does not yet exist',()=>{
 assert(campaignClosed(null));assert(campaignClosed({enabled:false,listingOffer:{enabled:false}}));assert(!campaignClosed({enabled:true}));assert(!campaignClosed({listingOffer:{enabled:true}}));assert(!campaignClosed({listingOffer:{directInvitationsEnabled:true}}));
});
