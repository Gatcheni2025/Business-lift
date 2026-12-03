'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assertScope,campaignClosed,verifySnapshot,sourcePatch,validatePilot}=require('./nbc-two-stage-release.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite');
const allowed=['services/teyza-mobile-v39/nbc-registration-invite.js','services/teyza-mobile-v39/nbc-registration-invite.test.js','services/teyza-mobile-v39/business-acquisition.js','services/teyza-mobile-v39/nbc-management.js','services/teyza-mobile-v39/nbc-management.test.js','web/teyza-admin/public/js/teyza-business-acquisition.js','web/teyza-admin/operations.test.mjs','tools/admin-release/manual-voucher-hosting.cjs','docs/TEYZA_MANUAL_VOUCHER_PILOT_20261203.md','tools/admin-release/nbc-two-stage-release.cjs','tools/admin-release/nbc-two-stage-release.test.cjs','docs/TEYZA_NBC_TWO_STAGE_RELEASE_20261203.md'];
test('Exact scoped publication only changes invitation tracking, one Admin JS and review tools',()=>{
 assert.doesNotThrow(()=>assertScope(allowed));
 for(const unexpected of ['firestore.rules','services/teyza-mobile-v39/billing-paystack.js','apps/teyza_shopper/pubspec.yaml','web/teyza-admin/public/admin.html'])assert.throws(()=>assertScope([...allowed,unexpected]));
 assert.throws(()=>assertScope(allowed.slice(1)));
});
test('Only exact original active pilot can be preserved; public campaign, paid listing and national expansion are not opened',()=>{
 const now=1796200000000,pilot={enabled:true,id:'pilot1',consultantUid:'nbc1',ownerUid:'owner1',province:'KwaZulu-Natal',identity:'a'.repeat(64),channel:'whatsapp',recipientHash:'b'.repeat(64),startsAt:now-1000,endsAt:now+I.PILOT_MAX-1000,ownerConsented:true,termsAccepted:true,termsVersion:I.PILOT_TERMS};
 const control={acceptancePilot:pilot},activation={pilotId:pilot.id,expiresAt:new Date(pilot.endsAt).toISOString()};
 assert(campaignClosed(control));assert.doesNotThrow(()=>validatePilot(control,activation,now));
 assert.throws(()=>validatePilot({...control,enabled:true},activation,now));
 assert.throws(()=>validatePilot({...control,listingOffer:{paidListingAvailable:true}},activation,now));
 assert.throws(()=>validatePilot({...control,acceptancePilot:{...pilot,id:'different'}},activation,now));
 assert.throws(()=>validatePilot(control,activation,pilot.endsAt));
 assert.doesNotThrow(()=>validatePilot(control,activation,pilot.endsAt,true));
});
test('Backend patch and post-deployment snapshot preserve config, rules, hosting, pilot and other functions',()=>{
 const p=sourcePatch({bucket:'test-bucket',object:'test.zip'});assert.deepEqual(Object.keys(p).sort(),['buildConfig','name']);assert.deepEqual(Object.keys(p.buildConfig),['source']);
 const before={revision:'old',source:{generation:'1'},updatedAt:'old',hosting:'host',rules:{sha256:'rules'},config:'config',controls:'pilot',runtime:'runtime',iam:'iam',health:'health',otherFunctions:'other'};
 const after={...before,revision:'new',source:{generation:'2'},updatedAt:'new'};
 assert.doesNotThrow(()=>verifySnapshot(before,after));
 for(const k of ['hosting','rules','config','controls','runtime','iam','health','otherFunctions'])assert.throws(()=>verifySnapshot(before,{...after,[k]:'changed'}));
});
