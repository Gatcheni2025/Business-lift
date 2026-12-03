'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assertScope,campaignClosed,verifySnapshot,sourcePatch}=require('./voucher-pilot-backend.cjs');
const {encode,pilotWrite}=require('./voucher-pilot-control.cjs');
const expected=['services/teyza-mobile-v39/nbc-registration-invite.js','services/teyza-mobile-v39/nbc-registration-invite.test.js','services/teyza-mobile-v39/business-acquisition.js','tools/admin-release/voucher-pilot-backend.cjs','tools/admin-release/voucher-pilot-control.cjs','tools/admin-release/voucher-pilot-backend.test.cjs','docs/TEYZA_RESTRICTED_VOUCHER_PILOT_20261203.md'];
test('Only pilot backend code and its local release tooling are allowed',()=>{
 assert.doesNotThrow(()=>assertScope(expected));
 for(const p of ['firestore.rules','apps/teyza_shopper/lib/seller_phone.dart','services/teyza-mobile-v39/billing-paystack.js','web/teyza-admin/public/admin.html'])assert.throws(()=>assertScope([...expected,p]));
 assert.throws(()=>assertScope(expected.slice(1)));
});
test('Source-only backend patch cannot change config and preserves all unrelated state',()=>{
 const p=sourcePatch({bucket:'test-bucket',object:'test.zip'});assert.deepEqual(Object.keys(p).sort(),['buildConfig','name']);assert.deepEqual(Object.keys(p.buildConfig),['source']);
 const before={revision:'old',source:{generation:'1'},updatedAt:'old',hosting:'host',rules:{sha256:'rules'},config:'config',controls:'controls',runtime:'runtime',iam:'iam',health:'health',otherFunctions:'other'};
 const after={...before,revision:'new',source:{generation:'2'},updatedAt:'new'};
 assert.doesNotThrow(()=>verifySnapshot(before,after));
 for(const k of ['hosting','rules','config','controls','runtime','iam','health','otherFunctions'])assert.throws(()=>verifySnapshot(before,{...after,[k]:'changed'}));
});
test('Pilot control write never opens commercial flags and has a create/update precondition',()=>{
 assert(campaignClosed(null));assert(!campaignClosed({enabled:true}));assert(!campaignClosed({listingOffer:{paidListingAvailable:true}}));
 const pilot={id:'pilot',enabled:true,startsAt:1};
 const create=pilotWrite(null,pilot);assert.deepEqual(create.updateMask.fieldPaths,['acceptancePilot']);assert.deepEqual(create.currentDocument,{exists:false});assert.deepEqual(create.update.fields,{acceptancePilot:encode(pilot)});
 const existing={updateTime:'prior',fields:{enabled:{booleanValue:false}}};
 assert.deepEqual(pilotWrite(existing,pilot).currentDocument,{updateTime:'prior'});
 assert.throws(()=>pilotWrite({fields:{enabled:{booleanValue:true}}},pilot));
 assert.throws(()=>pilotWrite({fields:{acceptancePilot:encode({...pilot,enabled:false})}},pilot));
});
