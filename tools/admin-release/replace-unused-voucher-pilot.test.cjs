'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {absencePaths,replacement}=require('./replace-unused-voucher-pilot.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite');
const now=Date.UTC(2026,11,4,7);
const p={enabled:true,id:'originalPilot',consultantUid:'staff1',ownerUid:'owner1',province:'KwaZulu-Natal',identity:'a'.repeat(64),recipientHash:'b'.repeat(64),channel:'whatsapp',startsAt:now-3600000,endsAt:now+3600000,ownerConsented:true,termsAccepted:true,termsVersion:I.PILOT_TERMS};
const control={acceptancePilot:p};
const activation={status:'RESTRICTED_VOUCHER_PILOT_ENABLED',pilotId:p.id,expiresAt:new Date(p.endsAt).toISOString(),publicCampaignEnabled:false,paidListingAvailable:false};
const target={ownerUid:'owner2',identity:'c'.repeat(64),recipientHash:'d'.repeat(64),confirmed:true};
test('Replacement keeps the original consultant, province, channel and expiry but binds a different owner and identity',()=>{
 const x=replacement(control,null,activation,target,now);
 assert.notEqual(x.id,p.id);
 assert.equal(x.ownerUid,target.ownerUid);assert.equal(x.identity,target.identity);assert.equal(x.recipientHash,target.recipientHash);
 for(const k of ['consultantUid','province','channel','endsAt','termsVersion'])assert.equal(x[k],p[k]);
 assert.equal(I.acceptancePilot({...control,acceptancePilot:x},now).id,x.id);
 assert.equal(control.acceptancePilot.id,p.id);
});
test('No replacement is prepared for expired, changed, unconfirmed, commercial, or wrong-recipient controls',()=>{
 for(const [c,paid,a,t,at] of [[control,null,activation,{...target,confirmed:false},now],[control,null,activation,{...target,recipientHash:p.recipientHash},now],[control,null,activation,{...target,identity:p.identity},now],[control,null,activation,{...target,ownerUid:p.consultantUid},now],[control,null,activation,target,p.endsAt],[control,null,{...activation,pilotId:'other'},target,now],[{...control,enabled:true},null,activation,target,now],[control,{enabled:false},activation,target,now]])assert.throws(()=>replacement(c,paid,a,t,at));
});
test('Absence checks cover old and new seller setup, deletion, billing, invitation lock and both introduction channels',()=>{
 const a=absencePaths(p);
 assert.equal(a.length,7);
 assert(a.includes(I.ROOT+'/direct_'+p.identity));
 assert(a.includes(I.ROOT+'/'+I.introductionId(p.identity,'whatsapp')));
 assert(a.includes(I.ROOT+'/'+I.introductionId(p.identity,'email')));
 for(const path of ['teyzaSellerAccounts','teyzaShopLocations','teyzaAccountDeletionRequests','teyzaEnhancedListingBilling'])assert(a.includes(path+'/'+p.ownerUid));
 assert.throws(()=>absencePaths({...p,identity:'invalid'}));
});
