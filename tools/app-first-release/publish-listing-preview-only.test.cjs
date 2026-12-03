'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {scope,verify,verifyArtwork}=require('./publish-listing-preview-only.cjs');
const art='/assets/admin-benefits/teyza-listing-offer-multibusiness.png';
const before=new Map([['/admin.html','a'],['/admin/index.html','a'],['/admin-sellers.html','different'],['/js/teyza-app-admin.js','b'],['/js/teyza-operations.js','c'],['/js/teyza-business-acquisition.js','d'],['/js/teyza-combined-coverage.mjs','e'],['/pay/index.html','pay'],['/assets/admin-benefits/teyza-benefits-spaza-v1.png','old']]);
test('Preview release manages only exact Admin aliases, entry scripts, approved PNG and invitation pages',()=>{
 const wanted=scope(before);
 assert(wanted.includes('/admin/index.html'));assert(!wanted.includes('/admin-sellers.html'));assert(wanted.includes(art));
 assert(!wanted.includes('/pay/index.html'));for(const p of ['/claim.html','/js/listing-claim.mjs','/a.html','/i.html'])assert(wanted.includes(p));
 const managed=new Map(wanted.map(p=>[p,{hash:'new-'+p}]));
 const after=new Map(before);for(const [p,v] of managed)after.set(p,v.hash);
 assert.doesNotThrow(()=>verify(before,after,managed));
 assert.throws(()=>verify(before,new Map([...after,['/pay/index.html','tampered']]),managed));
 assert.throws(()=>verify(before,new Map([...after,[art,'wrong']]),managed));
 assert.throws(()=>verify(before,new Map([...after,['/claim.html','wrong']]),managed));
 assert.throws(()=>verifyArtwork(Buffer.from('not the approved image')));
});
