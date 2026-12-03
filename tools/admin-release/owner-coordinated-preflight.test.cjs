'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assertScope,adminScope,campaignClosed,BACKEND_DELTA,ADMIN_DELTA}=require('./owner-coordinated-preflight.cjs');
test('only reviewed backend and Admin delta; no rules, geographic policy or unrelated services',()=>{
 const allowed=[...BACKEND_DELTA,...ADMIN_DELTA,'apps/teyza_shopper/pubspec.yaml','web/app-first/public/business-listing.html'];
 assert.equal(assertScope(allowed).length,9);
 for(const p of ['services/teyza-places-v34/index.js','services/teyza-mobile-v39/nbc-pilot-access.js','tools/seller-access/new.rules','firestore.indexes.json','web/teyza-admin/public/js/teyza-operations.js'])assert.throws(()=>assertScope([...allowed,p]));
 assert.throws(()=>assertScope(allowed.slice(1)));
});
test('Admin scope preserves independent aliases and unrelated files',()=>{
 const m=new Map([['/admin.html','same'],['/js/teyza-app-admin.js','script'],['/admin/index.html','same'],['/admin-review.html','different'],['/index.html','public']]);
 assert.deepEqual(adminScope(m),['/admin.html','/js/teyza-app-admin.js','/admin/index.html']);
 assert.throws(()=>adminScope(new Map()));
});
test('no open registration or listing offer gates',()=>{
 assert(campaignClosed(null));assert(campaignClosed({enabled:false,listingOffer:{enabled:false}}));
 assert(!campaignClosed({enabled:true}));assert(!campaignClosed({listingOffer:{enabled:true}}));assert(!campaignClosed({listingOffer:{directInvitationsEnabled:true}}));
});
