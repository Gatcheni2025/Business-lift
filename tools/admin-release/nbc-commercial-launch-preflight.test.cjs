'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {durablePassed,inspectPilot,transientRead,readWithRetry}=require('./nbc-commercial-launch-preflight.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite'),C=require('../../services/teyza-mobile-v39/listing-credit');
const acceptance={status:'DURABLE_LISTING_TEST_ACCEPTANCE_VERIFIED',environment:'test',syntheticReview:true,verificationPersisted:true,refundProcessed:true,approvalPersisted:true,monthlyLeasePersisted:true,monthlyPaymentVerified:true,duplicateBlocked:true,cancellationVerified:true,noLiveEntitlement:true,providerPosts:3,productionWrites:0,livePayments:0,storePolicyAccepted:false,completedAt:'2026-12-03T16:43:19.214Z'};
test('Only the completed isolated billing evidence is accepted, not live or partial records',()=>{
 assert.equal(durablePassed({closed:true,acceptance}),true);
 for(const change of [{refundProcessed:false},{monthlyPaymentVerified:false},{duplicateBlocked:false},{livePayments:1},{productionWrites:1},{storePolicyAccepted:true},{providerPosts:4},{environment:'live'}])assert.equal(durablePassed({closed:true,acceptance:{...acceptance,...change}}),false);
 assert.equal(durablePassed({closed:false,acceptance}),false);
});
function fixture(){
 const now=Date.UTC(2026,11,4,5),at=now-10000,key='a'.repeat(64),province='KwaZulu-Natal';
 const owner={uid:'owner1',shopName:'Synthetic business',address:'Synthetic address',approvalStatus:'approved',nbcRegistrationInviteId:key};
 const p={id:'pilot1',ownerUid:owner.uid,consultantUid:'consultant1',identity:I.identity(owner.shopName,owner.address,province),province,channel:'whatsapp',recipientHash:'b'.repeat(64),startsAt:at-10000,endsAt:at+3000,enabled:false};
 const loc={ownerUid:owner.uid,address:owner.address,province};
 owner.businessListingCredit=C.approved(owner.uid,key,at,at+1000,owner);
 const inv={state:'claimed',acceptancePilotId:p.id,pilotOwnerUid:p.ownerUid,sellerUid:p.ownerUid,consultantUid:p.consultantUid,identity:p.identity,province,claimStage:'verified_setup',ownerConfirmed:true,issuedAt:at-5000,claimedAt:at,expiresAt:p.endsAt,listingOffer:{...I.OFFER,...I.MASTER_ARTWORK,termsVersion:I.PILOT_TERMS},listingOfferClaim:{status:'approved',claimedAt:at,startsAt:at+1000,endsAt:C.endAt(at+1000)},directChannels:{whatsapp:{recipientHash:p.recipientHash,optIn:{granted:true},ownerReply:{recordedBy:p.consultantUid},sentAt:at-1000,sentByName:'Synthetic NBC',evidenceStatus:'staff_confirmed_unverified_delivery'}}};
 const intro={state:'sent',consultantUid:p.consultantUid,identity:p.identity,recipientHash:p.recipientHash,acceptancePilotId:p.id,sentAt:at-7000};
 return {p,lock:{inviteId:key},inv,owner,loc,intro,now};
}
test('A completed historical pilot is recognized without reopening or sending anything',()=>{
 const x=fixture(),check=(inv=x.inv,owner=x.owner,billing=null,intro=x.intro)=>inspectPilot(x.p,x.lock,inv,owner,x.loc,billing,intro,x.now);
 assert.equal(check().actualVoucherAcceptanceVerified,true);
 assert.equal(check().closed,true);
 assert.equal(check({...x.inv,consultantUid:'different'}).actualVoucherAcceptanceVerified,false);
 assert.equal(check(x.inv,{...x.owner,approvalStatus:'pending'}).actualVoucherAcceptanceVerified,false);
 assert.equal(check(x.inv,x.owner,{status:'active'}).actualVoucherAcceptanceVerified,false);
 assert.equal(check(x.inv,x.owner,null,null).actualVoucherAcceptanceVerified,false);
 assert.equal(check({...x.inv,directChannels:{}}).actualVoucherAcceptanceVerified,false);
 assert.equal(inspectPilot(null,null,null,null,null,null,null,x.now).claimVerified,false);
});

test('Timeout code 23 is classified and a transient read recovers with bounded retries',async()=>{
 const timeout=new DOMException('private request details','TimeoutError');
 assert.equal(timeout.code,23);
 assert.equal(transientRead(timeout),true);
 let calls=0;const delays=[],logs=[];
 const result=await readWithRetry('public asset /claim.html',async()=>{
  if(++calls<3)throw timeout;
  return 'verified';
 },{wait:async n=>delays.push(n),log:s=>logs.push(s)});
 assert.equal(result,'verified');assert.equal(calls,3);assert.deepEqual(delays,[1000,2000]);
 assert.equal(logs.length,2);assert(logs.every(s=>s.includes('request timed out')&&!s.includes('private request details')));
});
test('Permanent read errors stop without retries and exhausted reads retain a safe label',async()=>{
 let count=0;
 await assert.rejects(readWithRetry('NBC directory',async()=>{count++;const e=Error('private payload');e.readHttpStatus=403;throw e;},{wait:async()=>{},log:()=>{}}),e=>e.readLabel==='NBC directory'&&e.readDetail==='HTTP 403'&&!e.message.includes('private payload'));
 assert.equal(count,1);count=0;
 await assert.rejects(readWithRetry('public asset /a.html',async()=>{count++;throw new DOMException('private details','TimeoutError');},{wait:async()=>{},log:()=>{}}),e=>e.readLabel==='public asset /a.html'&&e.readDetail==='request timed out');
 assert.equal(count,3);
});
