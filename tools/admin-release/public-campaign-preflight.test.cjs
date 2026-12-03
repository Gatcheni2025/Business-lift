'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {pilotEvidence}=require('./public-campaign-preflight.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite'),C=require('../../services/teyza-mobile-v39/listing-credit');
test('Only the exact original introduction, claim and approved twelve-month entitlement pass',()=>{
 const now=1796300000000,uid='owner_test',nbc='nbc_test',key='a'.repeat(64),channel='whatsapp',province='KwaZulu-Natal';
 const account={uid,shopName:'Synthetic shop',address:'Synthetic address',approvalStatus:'approved',nbcRegistrationInviteId:key,createdAt:now-4000};
 const identity=I.identity(account.shopName,account.address,province),recipientHash='b'.repeat(64),pilot={id:'test',ownerUid:uid,consultantUid:nbc,identity,province,channel,recipientHash};
 const intro={state:'sent',consultantUid:nbc,identity,channel,recipientHash,acceptancePilotId:pilot.id,sentAt:now-9000};
 const inv={acceptancePilotId:pilot.id,pilotOwnerUid:uid,consultantUid:nbc,identity,province,state:'claimed',ownerConfirmed:true,claimStage:'verified_setup',sellerUid:uid,issuedAt:now-5000,expiresAt:now+10000,claimedAt:now-3000,signupAt:account.createdAt,listingOfferClaim:{status:'approved',claimedAt:now-3000,startsAt:now-2000,endsAt:C.endAt(now-2000)},directChannels:{whatsapp:{recipientHash,sentBy:nbc,sentAt:now-4500,ownerReply:{recordedBy:nbc,recordedAt:now-5500,evidenceStatus:'staff_confirmed_unverified_reply'}}}};
 account.businessListingCredit=C.approved(uid,key,inv.claimedAt,now-2000,account);
 const args={pilot,account,location:{ownerUid:uid,province,address:account.address},inv,key,intro,now};
 assert(pilotEvidence(args).accepted);
 assert(!pilotEvidence({...args,inv:null}).accepted);
 assert(!pilotEvidence({...args,intro:null}).accepted);
 assert(!pilotEvidence({...args,account:{...account,approvalStatus:'pending'}}).accepted);
 assert(!pilotEvidence({...args,inv:{...inv,sellerUid:'different'}}).accepted);
 assert(!pilotEvidence({...args,inv:{...inv,listingOfferClaim:{...inv.listingOfferClaim,endsAt:now+100}}}).accepted);
});
