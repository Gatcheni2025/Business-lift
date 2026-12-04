'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),I=require('./nbc-registration-invite'),P=require('./nbc-pilot-access');
const now=1796200000000,uid='nbc1',seller='seller1',id='prospect1',province='KwaZulu-Natal';
function fixture(){
 const p={name:'Synthetic Shop',address:'12 Test Road',province,city:'Durban',area:'Test area',municipality:'eThekwini',assignedTo:uid,stage:'identified'};
 p.geographyPilotReview=P.reviewLocation(p,province,'admin1','Synthetic location evidence',now-100);
 const rows=new Map([[I.CONTROL,{enabled:true}],[P.ROOT+'/'+uid,{uid,active:true,provinces:[province]}],[P.PROVISION+'/'+uid,{ownerUid:uid,requestedRole:'acquisition_admin',registrationOnly:true,requiresNbcAllocation:true,invitationStatus:'sent'}],[P.CONTROL,{enforce:true,operationalTeam:{enabled:true,geographyPolicy:P.TEAM_POLICY,consultantUids:[uid]}}],['teyzaBusinessProspects/'+id,p]]);
 const db={doc:path=>({path})},tx={get:async ref=>({exists:rows.has(ref.path),data:()=>structuredClone(rows.get(ref.path))})};
 const authUser=async id=>id===uid?{uid,emailVerified:true,customClaims:{teyzaNbcOnboarding:true}}:null;
 const auth=P.adapt({uid,teyzaNbcOnboarding:true},true),account={shopName:p.name,address:p.address,createdAt:new Date(now)},location={address:p.address,province};
 const issue=(requireListingOffer=false)=>I.prepareIssue({db,tx,auth,p,id,clock:()=>now,getAuthUser:authUser,requireListingOffer});
 const save=i=>{rows.set(i.ref.path,i.record);p.registrationInviteId=i.key;rows.set('teyzaBusinessProspects/'+id,p);};
 const claim=(code,extra={},extraLocation={})=>I.prepareClaim({db,tx,auth:{uid:seller},data:{nbcInviteCode:code,nbcReferralConfirmed:true,...extra},account,location:{...location,...extraLocation},clock:()=>now,getAuthUser:authUser});
 return {p,rows,db,tx,account,location,issue,save,claim};
}
test('Owner confirmed code is optional, random, scope-bound, expiring and single use',async()=>{
 const f=fixture(),a=await f.issue();assert.match(a.code,/^[A-Za-z0-9_-]{22}$/);assert.notEqual(a.code,a.key);assert(!JSON.stringify(a.record).includes(a.code));f.save(a);
 const b=await f.issue();f.save(b);await assert.rejects(f.claim(a.code),e=>e.status===422);
 await assert.rejects(f.claim(b.code,{nbcReferralConfirmed:false}),e=>e.status===422);
 await assert.rejects(f.claim(b.code,{}, {province:'Gauteng'}),e=>e.status===422);
 assert.equal(await f.claim(''),null);
 const c=await f.claim(b.code);f.rows.set(c.ref.path,{...b.record,...c.patch});
 await assert.rejects(f.claim(b.code),e=>e.status===422);
 await assert.rejects(f.issue(),e=>e.status===409);
 const account={...f.account,nbcRegistrationInviteId:c.key};
 const verified=await I.verifiedClaim({db:f.db,tx:f.tx,account,location:f.location,uid:seller});assert.equal(verified.consultantUid,uid);assert.equal(verified.prospectId,id);
 assert.equal(await I.verifiedClaim({db:f.db,tx:f.tx,account,location:f.location,uid:'other'}),null);
 assert.equal(await I.verifiedClaim({db:f.db,tx:f.tx,account:{...account,address:'Different street'},location:f.location,uid:seller}),null);
});
test('Invitation flag stays closed and unreviewed business is ineligible',async()=>{
 const f=fixture();f.rows.set(I.CONTROL,{enabled:false});await assert.rejects(f.issue(),e=>e.status===503);
 f.rows.set(I.CONTROL,{enabled:true});delete f.p.geographyPilotReview;await assert.rejects(f.issue(),e=>e.status===409);
});


test('Listing offer requires explicit published commercial plan, terms, and approved artwork',async()=>{
 const f=fixture(),policy={...I.OFFER,enabled:true,catalogPublished:true,termsPublished:true,artworkApproved:true,paidListingAvailable:true,claimLinkPublished:true,claimClientAccepted:true,termsVersion:'listing-v1',...I.MASTER_ARTWORK};
 assert.equal(I.offerTerms({enabled:true}),null);
 await assert.rejects(f.issue(true),e=>e.status===503);
 for(const flag of ['catalogPublished','termsPublished','artworkApproved','paidListingAvailable','claimLinkPublished','claimClientAccepted'])assert.equal(I.offerTerms({enabled:true,listingOffer:{...policy,[flag]:false}}),null);
 assert.equal(I.offerTerms({enabled:true,listingOffer:{...policy,valueCents:119800}}),null);
 assert.equal(I.offerTerms({enabled:true,listingOffer:{...policy,artworkSha256:'0'.repeat(64)}}),null);
 f.rows.set(I.CONTROL,{enabled:true,listingOffer:{...policy,paidListingAvailable:false}});
 await assert.rejects(f.issue(),e=>e.status===503);
 f.rows.set(I.CONTROL,{enabled:true,listingOffer:policy});
 const issued=await f.issue(true);assert.equal(issued.record.listingOffer.valueCents,118800);assert.equal(issued.record.listingOffer.months,12);
 const msg=issued.offerDraft.caption;assert(msg.includes(issued.code));assert(msg.includes('R1,188'));assert(msg.includes('12 months'));assert(msg.includes(I.STORE.android));assert(msg.includes(I.STORE.ios));assert(!/R99|R29|sell on teyza/i.test(msg));assert(msg.includes('https://teyza.co.za/claim.html#'+issued.code));
 assert(!JSON.stringify(issued.record).includes(issued.code));f.save(issued);
 const claimed=await f.claim('https://teyza.co.za/claim.html#'+issued.code,{whatsappConsent:true});assert.equal(claimed.patch.listingOfferClaim.status,'pending_verification');assert.equal(claimed.patch.signupAt,now);assert.equal(claimed.patch.signupWhatsAppOptIn.granted,true);
 f.rows.set(claimed.ref.path,{...issued.record,...claimed.patch});
 const account={...f.account,nbcRegistrationInviteId:claimed.key},location={...f.location,ownerUid:seller};
 const args={db:f.db,tx:f.tx,account,location,uid:seller};
 const pending=await I.verifiedClaim(args);assert.equal(pending.listingOffer.status,'pending_verification');
 const at=now+86400000;
 assert.equal(await I.prepareOfferApproval({...args,location:{...location,ownerUid:'other'},at}),null);
 const approval=await I.prepareOfferApproval({...args,at});assert.equal(approval.patch.listingOfferClaim.startsAt,at);assert.equal(approval.credit.valueCents,118800);assert.equal(approval.credit.endsAt,I.offerEnd(at));
 assert.equal(approval.patch.listingOfferClaim.endsAt,I.offerEnd(at));
 f.rows.set(claimed.ref.path,{...issued.record,...claimed.patch,...approval.patch});
 const verified=await I.verifiedClaim(args);assert.equal(verified.consultantUid,uid);assert.equal(verified.listingOffer.status,'approved');
 assert.equal(await I.prepareOfferApproval({...args,at:at+86400000}),null);
});
test('Listing term uses 12 calendar months, including leap day',()=>{
 const leap=Date.parse('2028-02-29T12:00:00+02:00');
 assert.equal(I.offerEnd(leap),Date.parse('2029-02-28T12:00:00+02:00'));
 assert.equal(I.offerEnd(Date.parse('2026-12-02T15:00:00+02:00')),Date.parse('2027-12-02T15:00:00+02:00'));
});

test('Listing claim and signup marketing permission are independent, and handoff requires live opt-in',async()=>{
 const f=fixture(),policy={...I.OFFER,enabled:true,catalogPublished:true,termsPublished:true,artworkApproved:true,paidListingAvailable:true,claimLinkPublished:true,claimClientAccepted:true,termsVersion:'listing-v1',...I.MASTER_ARTWORK};
 f.rows.set(I.CONTROL,{enabled:true,listingOffer:policy});const issued=await f.issue();f.save(issued);
 const c=await f.claim(issued.code);assert.equal(c.patch.signupWhatsAppOptIn.granted,false);
 f.p.phone='+27820000001';const args={db:f.db,tx:f.tx,auth:P.adapt({uid,teyzaNbcOnboarding:true},true),p:f.p,id,code:issued.code,sender:'+27820000002',at:now};
 await assert.rejects(I.prepareOfferHandoff(args),e=>e.status===409);
 f.p.permissions={whatsapp:{granted:true,recordedAt:now-10,recordedBy:uid}};
 const h=await I.prepareOfferHandoff(args);assert.equal(h.draft.artworkId,policy.artworkId);assert.equal(h.handoff.optIn.recordedAt,now-10);assert(!JSON.stringify(h.handoff).includes(issued.code));
 f.rows.set(issued.ref.path,{...issued.record,whatsappHandoff:h.handoff});await assert.rejects(f.issue(),e=>e.status===409);
 const confirmed=await I.prepareOfferHandoff({...args,code:undefined,confirm:true});assert.equal(confirmed.handoff.artworkId,policy.artworkId);
 assert.equal(I.tracking({...issued.record,...c.patch,whatsappHandoff:h.handoff}).consultantUid,uid);
 const N=require('./nbc-management');assert.deepEqual(N.metricFor('listing_claim_signup',{signupWhatsAppOptIn:true}),['listingClaimSignups','listingSignupWhatsAppOptIns']);assert.deepEqual(N.metricFor('listing_claim_signup',{signupWhatsAppOptIn:false}),['listingClaimSignups']);
});

test('Direct owner invitation is independent of a saved prospect, is sender-bound and shares one reference between consented channels',async()=>{
 const f=fixture(),policy={...I.OFFER,enabled:true,catalogPublished:true,termsPublished:true,artworkApproved:true,paidListingAvailable:true,claimLinkPublished:true,claimClientAccepted:true,directInvitationsEnabled:true,shortLinksPublished:true,termsVersion:'listing-v1',...I.MASTER_ARTWORK};
 f.rows.set(I.CONTROL,{enabled:true,listingOffer:policy});
 const args={db:f.db,tx:f.tx,auth:P.adapt({uid,teyzaNbcOnboarding:true},true),scope:{uid,reviewedProvinceOnly:true,provinces:[province]},channel:'whatsapp',recipient:'+27820000001',sender:'+27820000002',target:{name:f.p.name,address:f.p.address,province},note:'Synthetic owner permission and independent confirmation',ownerReply:{confirmed:true,actualResponseAt:now-1000,note:'Owner requested voucher in test reply'},clock:()=>now,getAuthUser:async id=>id===uid?{uid,emailVerified:true,customClaims:{teyzaNbcOnboarding:true}}:null};
 const intro=(await I.prepareIntroduction(args)).draft;
 assert.equal(intro.purpose,'listing_introduction');assert(!Object.hasOwn(intro,'code'));assert(!intro.text.includes('claim.html'));assert(!f.rows.has(I.ROOT+'/direct_'+I.identity(f.p.name,f.p.address,province)));
 assert.match(intro.text,/Local Exposure.*R1,188.*reply to this message/s);
 for(const ownerReply of [undefined,{confirmed:false,actualResponseAt:now-1000,note:'Declined'},{confirmed:true,actualResponseAt:now+1,note:'Future'},{confirmed:true,actualResponseAt:now-1000,note:''}])await assert.rejects(I.prepareDirect({...args,ownerReply}),e=>e.status===422);
 const a=await I.prepareDirect(args);assert.equal(a.record.directChannels.whatsapp.ownerReply.actualResponseAt,now-1000);assert.equal(a.record.directChannels.whatsapp.ownerReply.evidenceStatus,'staff_confirmed_unverified_reply');assert(a.newIssue);assert.equal(a.record.source,'direct_owner_invitation');assert(a.draft.text.includes(I.SHORT.android));assert(a.draft.text.includes(I.SHORT.ios));assert.match(a.draft.text,/Hi Synthetic Shop,.*Thank you for your interest.*R1,188/s);assert(!JSON.stringify(a.record).includes(a.draft.code));
 f.rows.set(a.ref.path,a.record);f.rows.set(a.lockRef.path,{inviteId:a.key});f.rows.delete('teyzaBusinessProspects/'+id);
 await assert.rejects(I.prepareDirect(args),e=>e.status===409);
 const b=await I.prepareDirect({...args,channel:'email',recipient:'owner@example.test',sender:'nbc@teyza.co.za',code:a.draft.code});
 assert.equal(b.draft.code,a.draft.code);assert.equal(b.record.consultantUid,uid);assert(!b.newIssue);f.rows.set(b.ref.path,b.record);
 const claimArgs={db:f.db,tx:f.tx,auth:{uid:seller,email_verified:true},data:{nbcInviteCode:a.draft.code,nbcReferralConfirmed:true,whatsappConsent:false},account:{...f.account,phone:'+27820000001',ownerEmail:'owner@example.test'},location:f.location,clock:()=>now,getAuthUser:args.getAuthUser};
 const claim=await I.prepareClaim(claimArgs);assert.equal(claim.consultantUid,uid);assert.equal(claim.credit.valueCents,118800);assert.equal(claim.patch.signupWhatsAppOptIn.granted,false);
 await assert.rejects(I.prepareClaim({...claimArgs,auth:{uid:seller},account:{...claimArgs.account,phone:'+27820000003'}}),e=>e.status===422);
 f.rows.set(a.ref.path,{...b.record,...claim.patch});await assert.rejects(I.prepareClaim(claimArgs),e=>e.status===422);
});

test('Verified setup claim preserves original signup time and consent, with separate actual claim timestamp',async()=>{
 const f=fixture(),policy={...I.OFFER,enabled:true,catalogPublished:true,termsPublished:true,artworkApproved:true,paidListingAvailable:true,claimLinkPublished:true,claimClientAccepted:true,termsVersion:'listing-v1',...I.MASTER_ARTWORK};
 f.rows.set(I.CONTROL,{enabled:true,listingOffer:policy});const issued=await f.issue(true);f.save(issued);
 const later=now+2*3600000,owner={...f.account,uid:seller,approvalStatus:'pending'};
 const verifiedSetup={signupWhatsAppOptIn:{granted:false,recordedAt:now,channel:'whatsapp',source:'seller_registration',consentVersion:'seller-approval-v1'}};
 const args={db:f.db,tx:f.tx,auth:{uid:seller},data:{nbcInviteCode:issued.code,nbcReferralConfirmed:true,whatsappConsent:true},account:owner,location:f.location,clock:()=>later,getAuthUser:async id=>id===uid?{uid,emailVerified:true,customClaims:{teyzaNbcOnboarding:true}}:null,verifiedSetup};
 await assert.rejects(I.prepareClaim({...args,account:{...owner,approvalStatus:'approved'}}),e=>e.status===422);
 const c=await I.prepareClaim(args);assert.equal(c.patch.signupAt,now);assert.equal(c.patch.claimedAt,later);assert.equal(c.patch.signupWhatsAppOptIn.granted,false);
 f.rows.set(c.ref.path,{...issued.record,...c.patch});
 const account={...owner,nbcRegistrationInviteId:c.key,businessListingCredit:c.credit};
 const result=await I.verifiedClaim({db:f.db,tx:f.tx,account,location:f.location,uid:seller});
 assert.equal(result.signupAt,now);assert.equal(result.confirmedAt,later);assert.equal(result.listingOffer.status,'pending_verification');
 assert.equal(await I.verifiedClaim({db:f.db,tx:f.tx,account:{...account,createdAt:new Date(now+1)},location:f.location,uid:seller}),null);
});

test('Restricted voucher acceptance permits only the selected consultant, business, channel, recipient and verified owner while public gates remain false',async()=>{
 const C=require('./listing-credit'),f=fixture(),profilePath=P.ROOT+'/'+uid;
 f.rows.set(profilePath,{...f.rows.get(profilePath),displayName:'Synthetic NBC'});
 const recipient='owner@example.test',target={name:f.p.name,address:f.p.address,province,area:'Test area',category:'spaza'};
 const pilot={enabled:true,id:'acceptance_1',consultantUid:uid,ownerUid:seller,province,identity:I.identity(target.name,target.address,province),channel:'email',recipientHash:I.directContact('email',recipient),startsAt:now-1000,endsAt:now+I.PILOT_MAX-1000,ownerConsented:true,termsAccepted:true,termsVersion:I.PILOT_TERMS};
 const control={enabled:false,listingOffer:{enabled:false,paidListingAvailable:false,claimClientAccepted:false},acceptancePilot:pilot};
 f.rows.set(I.CONTROL,control);
 const auth=P.adapt({uid,teyzaNbcOnboarding:true},true),scope={uid,reviewedProvinceOnly:true,provinces:[province]};
 const getAuthUser=async id=>id===uid?{uid,emailVerified:true,customClaims:{teyzaNbcOnboarding:true}}:null;
 const args={db:f.db,tx:f.tx,auth,scope,channel:'email',recipient,sender:'nbc@teyza.co.za',target,note:'Synthetic owner consent and independent confirmation',ownerReply:{confirmed:true,actualResponseAt:now-1000,note:'Owner requested voucher in test reply'},clock:()=>now,getAuthUser};
 assert.equal(I.directReady(control),false);assert.equal(I.offerTerms(control),null);assert(I.pilotReady(control,scope,now));
 assert(!I.pilotReady(control,{...scope,uid:'other'},now));assert(!I.pilotReady(control,scope,pilot.endsAt));
 assert(!I.pilotReady({...control,acceptancePilot:{...pilot,endsAt:pilot.endsAt+1}},scope,now));
 assert(!I.pilotReady({...control,acceptancePilot:{...pilot,ownerConsented:false}},scope,now));
 await assert.rejects(f.issue(true),e=>e.status===503);
 await assert.rejects(I.prepareDirect({...args,recipient:'other@example.test'}),e=>e.status===503);
 await assert.rejects(I.prepareDirect({...args,target:{...target,address:'Different Road'}}),e=>e.status===503);
 await assert.rejects(I.prepareDirect({...args,channel:'whatsapp',recipient:'+27820000001'}),e=>e.status===503);
 const initial=(await I.prepareIntroduction(args)).draft;assert(!Object.hasOwn(initial,'code'));assert(!initial.text.includes('claim.html'));assert(initial.text.includes('RESTRICTED TEYZA VOUCHER ACCEPTANCE TEST'));
 await assert.rejects(I.prepareIntroduction({...args,recipient:'other@example.test'}),e=>e.status===503);
 await assert.rejects(I.prepareDirect({...args,ownerReply:undefined}),e=>e.status===422);
 const issued=await I.prepareDirect(args),link=C.LINK+issued.draft.code;
 assert(issued.draft.acceptancePilot);assert(issued.draft.text.includes('RESTRICTED TEYZA VOUCHER ACCEPTANCE TEST'));assert(issued.draft.text.includes(link));
 assert.equal(issued.record.expiresAt,pilot.endsAt);assert.equal(issued.record.listingOffer.valueCents,118800);
 f.rows.set(issued.ref.path,issued.record);f.rows.set(issued.lockRef.path,{inviteId:issued.key});
 await assert.rejects(I.prepareDirect(args),e=>e.status===409);
 assert.equal((await I.prepareDirect({...args,code:issued.draft.code})).key,issued.key);
 const signupAt=now+1000,claimAt=now+2000,approvalAt=now+3000;
 const owner={...f.account,uid:seller,ownerEmail:recipient,category:'spaza',phone:'+27820000001',approvalStatus:'pending',createdAt:new Date(signupAt)};
 const location={...f.location,ownerUid:seller,area:'Test area',city:'Durban'};
 const verifiedSetup={signupWhatsAppOptIn:{granted:false,recordedAt:signupAt,channel:'whatsapp',source:'seller_registration',consentVersion:'seller-approval-v1'}};
 const claimArgs={db:f.db,tx:f.tx,auth:{uid:seller,email_verified:true},data:{nbcInviteCode:link,nbcReferralConfirmed:true},account:owner,location,clock:()=>claimAt,getAuthUser,verifiedSetup};
 await assert.rejects(I.prepareClaim({...claimArgs,verifiedSetup:null}),e=>e.status===422);
 await assert.rejects(I.prepareClaim({...claimArgs,auth:{uid:'other',email_verified:true}}),e=>e.status===422);
 await assert.rejects(I.prepareClaim({...claimArgs,account:{...owner,ownerEmail:'other@example.test'}}),e=>e.status===422);
 await assert.rejects(I.prepareClaim({...claimArgs,clock:()=>pilot.endsAt}),e=>e.status===422);
 f.rows.set(I.CONTROL,{...control,acceptancePilot:{...pilot,enabled:false}});
 await assert.rejects(I.prepareClaim(claimArgs),e=>e.status===422);
 f.rows.set(I.CONTROL,control);
 const c=await I.prepareClaim(claimArgs),pending={...owner,nbcRegistrationInviteId:c.key,businessListingCredit:c.credit};
 f.rows.set(c.ref.path,{...issued.record,...c.patch});assert.equal(C.state(seller,pending,claimAt).status,'pending_verification');assert.equal(c.signupReporting.consultantName,'Synthetic NBC');
 await assert.rejects(I.prepareClaim(claimArgs),e=>e.status===422);
 // Closing issuance cannot revoke the grant promised to a valid claimant.
 f.rows.set(I.CONTROL,{...control,acceptancePilot:{...pilot,enabled:false}});
 const approved=await I.prepareOfferApproval({db:f.db,tx:f.tx,account:pending,location,uid:seller,at:approvalAt});
 assert.equal(approved.credit.valueCents,118800);assert.equal(approved.credit.startsAt,approvalAt);assert.equal(approved.credit.endsAt,C.endAt(approvalAt));
 f.rows.set(c.ref.path,{...f.rows.get(c.ref.path),...approved.patch});
 const active={...pending,approvalStatus:'approved',businessListingCredit:approved.credit},state=C.state(seller,active,approvalAt);
 assert(state.active);assert.equal(state.remainingMonths,12);assert.equal(state.automaticRenewal,false);
 assert.equal(await I.prepareOfferApproval({db:f.db,tx:f.tx,account:active,location,uid:seller,at:approvalAt+1000}),null);
});

test('First introduction is code-free, and voucher follow-up retains actual private reference and no-payment terms',()=>{
 const terms={...I.OFFER,...I.MASTER_ARTWORK,termsVersion:'listing-v1'},code='Abcdefghijklmnopqrstuv';
 const intro=I.introductionCaption('Synthetic Shop',true),text=I.offerCaption({terms,code,businessName:'Synthetic Shop',consultantName:'Synthetic NBC',shortLinks:true});
 assert.equal(code.length,22);assert(intro.startsWith('Hi Synthetic Shop,\n\n'));
 for(const phrase of ['reach more customers near you','where selling is enabled','future business finance opportunities where available','giving away *R1,188 in free credit*','reply to this message to receive your exclusive voucher','12 months of enhanced business listing after approval'])assert(intro.includes(phrase),phrase);
 assert(!intro.includes(code));assert(!/claim\.html|exclusive registration reference|Use ref \*/i.test(intro));
 assert(text.includes('Thank you for your interest'));assert(text.includes('12 months of complimentary enhanced listing after successful verification and approval'));
 assert(text.includes('Use ref *'+code+'* before your invitation expires.'));
 assert(text.split('\n').includes('Claim your free listing: https://teyza.co.za/claim.html#'+code));
 for(const caption of [intro,text]){
  assert(caption.includes('Android: '+I.SHORT.android)&&caption.includes('iPhone: '+I.SHORT.ios));assert(caption.includes('Reply STOP'));assert(!/R99|R29|thousands of people/i.test(caption));
 }
 assert(text.includes('Your Teyza consultant: Synthetic NBC'));assert(text.includes('No card payment or automatic renewal is required for this voucher.'));
 assert(text.includes('*Your benefits*'));assert(text.includes('*How to claim your voucher*'));assert(text.includes('phone OTP'));assert(text.includes('Select the voucher option'));assert(text.includes('Once approved, your 12 months of complimentary enhanced listing begins.'));
});


test('First introduction is independently persisted, confirmed once, and precedes its voucher reply',async()=>{
 const f=fixture(),policy={...I.OFFER,...I.MASTER_ARTWORK,enabled:true,catalogPublished:true,termsPublished:true,artworkApproved:true,paidListingAvailable:true,claimLinkPublished:true,claimClientAccepted:true,directInvitationsEnabled:true,shortLinksPublished:true,termsVersion:'listing-v1'};
 f.rows.set(I.CONTROL,{enabled:true,listingOffer:policy});
 f.rows.set(P.ROOT+'/'+uid,{...f.rows.get(P.ROOT+'/'+uid),displayName:'Synthetic NBC'});
 let at=now;
 const args={db:f.db,tx:f.tx,auth:P.adapt({uid,teyzaNbcOnboarding:true},true),scope:{uid,reviewedProvinceOnly:true,provinces:[province]},channel:'whatsapp',recipient:'+27820000001',sender:'+27820000002',target:{name:f.p.name,address:f.p.address,province,area:'Test area',category:'spaza'},note:'Owner consented to this channel in test',clock:()=>at,getAuthUser:async id=>id===uid?{uid,emailVerified:true,customClaims:{teyzaNbcOnboarding:true}}:null};
 const prep=await I.prepareIntroduction(args);
 assert(prep.newPreparation);assert(prep.draft.introductionId.startsWith('intro_'));assert(!Object.hasOwn(prep.draft,'code'));assert(!prep.draft.text.includes('claim.html'));assert(!Object.hasOwn(prep.record,'sentAt'));
 assert.equal(prep.record.reporting.consultantName,'Synthetic NBC');assert.equal(prep.record.reporting.area,'Test area');
 assert.equal(prep.record.captionVersion,'area_v1');
 assert(prep.draft.text.includes('more clients in Test area.'));
 assert(prep.draft.text.includes('more customers in Test area.'));
 assert(!prep.draft.text.includes('near you'));
 f.rows.set(prep.ref.path,prep.record);assert(!f.rows.has(I.ROOT+'/direct_'+I.identity(f.p.name,f.p.address,province)));
 const again=await I.prepareIntroduction(args);assert(!again.newPreparation);assert.deepEqual(again.draft,prep.draft);
 const elsewhere=await I.prepareIntroduction({...args,target:{...args.target,area:'Different search area'}});
 assert.deepEqual(elsewhere.draft,prep.draft);
 const generic=await I.prepareIntroduction({...args,target:{...args.target,area:''},channel:'email',recipient:'legacy@example.test',sender:'nbc@teyza.co.za'});
 const legacy={...generic.record};delete legacy.captionVersion;
 f.rows.set(generic.ref.path,legacy);
 const replay=await I.prepareIntroduction({...args,channel:'email',recipient:'legacy@example.test',sender:'nbc@teyza.co.za'});
 assert.deepEqual(replay.draft,generic.draft);f.rows.delete(generic.ref.path);
 await assert.rejects(I.prepareIntroduction({...args,recipient:'+27820000003'}),e=>e.status===409);
 at+=120000;
 const reply={confirmed:true,actualResponseAt:at,note:'Please send my voucher'};
 await assert.rejects(I.prepareDirect({...args,ownerReply:reply}),e=>e.status===409);
 const data={introductionId:prep.draft.introductionId,captionHash:prep.draft.captionHash,actualSentAt:at-60000,sentConfirmed:true,imageConfirmed:true,artworkId:prep.draft.artworkId};
 for(const patch of [{sentConfirmed:false},{imageConfirmed:false},{captionHash:'different'},{actualSentAt:at+1},{introductionId:'different'}])await assert.rejects(I.confirmIntroduction({...args,data:{...data,...patch}}),e=>e.status===403||e.status===422);
 await assert.rejects(I.confirmIntroduction({...args,recipient:'+27820000003',data}),e=>e.status===403);
 const sent=await I.confirmIntroduction({...args,data});assert(sent.newSend);assert.equal(sent.confirmation.sentByName,'Synthetic NBC');assert.equal(sent.record.sentAt,data.actualSentAt);assert.equal(sent.record.evidenceStatus,'staff_confirmed_unverified_delivery');
 f.rows.set(sent.ref.path,sent.record);
 const retry=await I.confirmIntroduction({...args,data:{...data,actualSentAt:at}});assert(!retry.newSend);assert.equal(retry.confirmation.sentAt,data.actualSentAt);
 const recovered=await I.prepareIntroduction(args);assert(!recovered.newPreparation);assert(recovered.confirmation.recorded);assert(!Object.hasOwn(recovered,'draft'));
 await assert.rejects(I.prepareDirect({...args,ownerReply:{...reply,actualResponseAt:data.actualSentAt-1}}),e=>e.status===409);
 const issued=await I.prepareDirect({...args,ownerReply:reply});assert(issued.newIssue);assert.equal(issued.record.directChannels.whatsapp.ownerReply.source,'recorded_introduction');assert.equal(issued.record.directChannels.whatsapp.ownerReply.introductionId,prep.draft.introductionId);assert(issued.draft.text.includes('claim.html#'+issued.draft.code));
 // Email confirmation uses its own actual sent evidence and no image flag.
 const emailArgs={...args,channel:'email',recipient:'owner@example.test',sender:'nbc@teyza.co.za'};
 const em=await I.prepareIntroduction(emailArgs);f.rows.set(em.ref.path,em.record);assert.notEqual(em.ref.path,prep.ref.path);
 const emailData={introductionId:em.draft.introductionId,captionHash:em.draft.captionHash,actualSentAt:at,sentConfirmed:true};
 await assert.rejects(I.confirmIntroduction({...emailArgs,data:emailData}),e=>e.status===422);
 const emSent=await I.confirmIntroduction({...emailArgs,data:{...emailData,sentReference:'zoho-sent-qa'}});assert(emSent.newSend);assert.equal(emSent.record.sentReference,'zoho-sent-qa');
});


test('Pre-registration outreach acceptance binds only exact consented recipients and businesses and preserves closed public gates',()=>{
 const entry={id:'outreach_wa',consultantUid:uid,province,identity:I.identity('Synthetic Google shop','12 Test Road',province),recipientHash:I.directContact('whatsapp','+27820000001'),channel:'whatsapp',ownerConsented:true,termsAccepted:true,independentConfirmed:true};
 const p={enabled:true,termsVersion:I.OUTREACH_TERMS,startsAt:now-1000,endsAt:now+3600000,entries:[entry]};
 const c={outreachAcceptance:p};
 const scope={uid,reviewedProvinceOnly:true,provinces:[province]};
 assert.equal(I.directReady(c),false);assert.equal(I.offerTerms(c),null);assert(I.pilotReady(c,scope,now));assert.equal(I.outreachPilots(c,now)[0].ownerUid,null);
 for(const altered of [{...entry,ownerUid:seller},{...entry,ownerConsented:false},{...entry,independentConfirmed:false},{...entry,termsAccepted:false}]){
  assert.deepEqual(I.outreachPilots({outreachAcceptance:{...p,entries:[altered]}},now),[]);
 }
 assert.deepEqual(I.outreachPilots({...c,enabled:true},now),[]);
 assert.deepEqual(I.outreachPilots({...c,listingOffer:{paidListingAvailable:true}},now),[]);
 assert.deepEqual(I.outreachPilots({...c,acceptancePilot:{identity:entry.identity}},now),[]);
 assert.deepEqual(I.outreachPilots({outreachAcceptance:{...p,entries:[entry,{...entry,id:'outreach_duplicate',identity:'a'.repeat(64)}]}},now),[]);
 assert.deepEqual(I.outreachPilots(c,p.endsAt),[]);
 assert(!I.pilotReady(c,{...scope,uid:'other'},now));assert(!I.pilotReady(c,{...scope,provinces:['Gauteng']},now));
});
for(const channel of ['whatsapp','email'])test('Pre-registration outreach '+channel+' voucher claims only after actual send confirmation and verified new owner setup',async()=>{
 const f=fixture(),C=require('./listing-credit'),recipient=channel==='whatsapp'?'+27820000001':'owner@example.test',sender=channel==='whatsapp'?'+27820000002':'nbc@teyza.co.za',target={name:f.p.name,address:f.p.address,province,area:'Test area',category:'spaza'};
 const entry={id:'outreach_claim_'+channel,consultantUid:uid,province,identity:I.identity(target.name,target.address,province),recipientHash:I.directContact(channel,recipient),channel,ownerConsented:true,termsAccepted:true,independentConfirmed:true};
 const control={outreachAcceptance:{enabled:true,termsVersion:I.OUTREACH_TERMS,startsAt:now-1000,endsAt:now+3600000,entries:[entry]}};
 f.rows.set(I.CONTROL,control);
 const getAuthUser=async id=>id===uid?{uid,emailVerified:true,customClaims:{teyzaNbcOnboarding:true}}:null;
 const args={db:f.db,tx:f.tx,auth:P.adapt({uid,teyzaNbcOnboarding:true},true),scope:{uid,reviewedProvinceOnly:true,provinces:[province]},channel,recipient,sender,target,note:'Synthetic permitted contact',ownerReply:{confirmed:true,actualResponseAt:now-500,note:'Synthetic owner requested voucher'},clock:()=>now,getAuthUser};
 const issued=await I.prepareDirect(args);assert.equal(issued.record.pilotOwnerUid,null);assert.equal(issued.record.listingOffer.termsVersion,I.OUTREACH_TERMS);assert(issued.draft.acceptancePilot);
 f.rows.set(issued.ref.path,issued.record);f.rows.set(issued.lockRef.path,{inviteId:issued.key});
 const signupAt=now+1000,claimAt=now+2000;
 const owner={...f.account,uid:seller,phone:'+27820000001',ownerEmail:'owner@example.test',category:'spaza',approvalStatus:'pending',createdAt:signupAt};
 const location={...f.location,ownerUid:seller};
 const claim={db:f.db,tx:f.tx,auth:{uid:seller,email_verified:true},data:{nbcInviteCode:issued.draft.code,nbcReferralConfirmed:true},account:owner,location,clock:()=>claimAt,getAuthUser,verifiedSetup:{}};
 await assert.rejects(I.prepareClaim(claim),e=>e.status===422);
 f.rows.set(issued.ref.path,{...issued.record,directChannels:{[channel]:{...issued.record.directChannels[channel],sentAt:now+500,evidenceStatus:'staff_confirmed_unverified_delivery'}}});
 for(const change of [{verifiedSetup:null},{account:{...owner,phone:'+27820000009',ownerEmail:'other@example.test'}},{account:{...owner,approvalStatus:'approved'}},{auth:{...claim.auth,teyzaAdmin:true}},{auth:{...claim.auth,teyzaNbcOnboarding:true}},{clock:()=>control.outreachAcceptance.endsAt}]){
  await assert.rejects(I.prepareClaim({...claim,...change}),e=>e.status===422);
 }
 const result=await I.prepareClaim(claim),pending={...owner,nbcRegistrationInviteId:result.key,businessListingCredit:result.credit};
 f.rows.set(result.ref.path,{...f.rows.get(result.ref.path),...result.patch});
 assert.equal(C.state(seller,pending,claimAt).status,'pending_verification');await assert.rejects(I.prepareClaim(claim),e=>e.status===422);
 f.rows.set(I.CONTROL,{outreachAcceptance:{...control.outreachAcceptance,enabled:false}});
 const approvalAt=claimAt+1000,approved=await I.prepareOfferApproval({db:f.db,tx:f.tx,account:pending,location,uid:seller,at:approvalAt});
 assert.equal(approved.credit.valueCents,118800);assert.equal(approved.credit.endsAt,C.endAt(approvalAt));
 f.rows.set(result.ref.path,{...f.rows.get(result.ref.path),...approved.patch});
 const state=C.state(seller,{...pending,approvalStatus:'approved',businessListingCredit:approved.credit},approvalAt);
 assert(state.active);assert.equal(state.remainingMonths,12);assert.equal(state.automaticRenewal,false);
});


test('Complimentary launch gate is independent of legacy referrals, paid enrollment and pilot readiness',()=>{
 const p={...I.OFFER,...I.MASTER_ARTWORK,enabled:true,termsPublished:true,artworkApproved:true,claimLinkPublished:true,shortLinksPublished:true,termsVersion:I.COMPLIMENTARY_TERMS,startsAt:now-1000};
 const control={enabled:false,listingOffer:{enabled:false,paidListingAvailable:false,claimClientAccepted:false},complimentaryListing:p};
 assert(I.directReady(control));assert(I.complimentaryTerms(control));assert.equal(I.offerTerms(control),null);
 assert(!I.pilotReady(control,{uid,reviewedProvinceOnly:true,provinces:[province]},now));
 for(const change of [{termsPublished:false},{artworkApproved:false},{claimLinkPublished:false},{shortLinksPublished:false},{startsAt:0},{termsVersion:'other'},{valueCents:119800},{artworkSha256:'a'.repeat(64)}]){
  assert(!I.directReady({...control,complimentaryListing:{...p,...change}}));
 }
 const paused={...control,complimentaryListing:{...p,enabled:false}};
 assert(!I.directReady(paused));assert(I.complimentaryTerms(paused,{issuing:false}));
});
for(const channel of ['whatsapp','email'])test('Complimentary launch '+channel+' voucher is contact-bound, sent, one-time and redeemable after issuance pause with paid controls closed',async()=>{
 const f=fixture(),C=require('./listing-credit'),recipient=channel==='whatsapp'?'+27820000001':'owner@example.test',sender=channel==='whatsapp'?'+27820000002':'nbc@teyza.co.za';
 const target={name:f.p.name,address:f.p.address,province,area:'Test area',category:'spaza'};
 const p={...I.OFFER,...I.MASTER_ARTWORK,enabled:true,termsPublished:true,artworkApproved:true,claimLinkPublished:true,shortLinksPublished:true,termsVersion:I.COMPLIMENTARY_TERMS,startsAt:now-1000};
 const control={enabled:false,listingOffer:{enabled:false,paidListingAvailable:false},complimentaryListing:p};
 f.rows.set(I.CONTROL,control);
 const getAuthUser=async id=>id===uid?{uid,emailVerified:true,customClaims:{teyzaNbcOnboarding:true}}:null;
 const args={db:f.db,tx:f.tx,auth:P.adapt({uid,teyzaNbcOnboarding:true},true),scope:{uid,reviewedProvinceOnly:true,provinces:[province]},channel,recipient,sender,target,note:'Synthetic permitted contact',ownerReply:{confirmed:true,actualResponseAt:now-500,note:'Synthetic owner requested voucher'},clock:()=>now,getAuthUser};
 const issued=await I.prepareDirect(args);assert(!issued.draft.acceptancePilot);assert.equal(issued.record.listingOffer.termsVersion,I.COMPLIMENTARY_TERMS);assert.equal(issued.record.expiresAt,now+I.TTL);
 f.rows.set(issued.ref.path,issued.record);f.rows.set(issued.lockRef.path,{inviteId:issued.key});
 const signupAt=now+1000,claimAt=now+2000;
 const owner={...f.account,uid:seller,phone:'+27820000001',ownerEmail:'owner@example.test',category:'spaza',approvalStatus:'pending',createdAt:signupAt};
 const location={...f.location,ownerUid:seller};
 const claim={db:f.db,tx:f.tx,auth:{uid:seller,email_verified:true},data:{nbcInviteCode:issued.draft.code,nbcReferralConfirmed:true},account:owner,location,clock:()=>claimAt,getAuthUser,verifiedSetup:{}};
 await assert.rejects(I.prepareClaim(claim),e=>e.status===422);
 f.rows.set(issued.ref.path,{...issued.record,directChannels:{[channel]:{...issued.record.directChannels[channel],sentAt:now+500,evidenceStatus:'staff_confirmed_unverified_delivery'}}});
 for(const change of [{verifiedSetup:null},{account:{...owner,phone:'+27820000009',ownerEmail:'other@example.test'}},{account:{...owner,approvalStatus:'approved'}},{auth:{...claim.auth,teyzaAdmin:true}},{auth:{...claim.auth,teyzaNbcOnboarding:true}},{clock:()=>issued.record.expiresAt}]){
  await assert.rejects(I.prepareClaim({...claim,...change}),e=>e.status===422);
 }
 f.rows.set(I.CONTROL,{...control,complimentaryListing:{...p,enabled:false}});
 await assert.rejects(I.prepareDirect({...args,code:issued.draft.code}),e=>e.status===503);
 const result=await I.prepareClaim(claim),pending={...owner,nbcRegistrationInviteId:result.key,businessListingCredit:result.credit};
 f.rows.set(result.ref.path,{...f.rows.get(result.ref.path),...result.patch});
 assert.equal(C.state(seller,pending,claimAt).status,'pending_verification');await assert.rejects(I.prepareClaim(claim),e=>e.status===422);
 const approvalAt=claimAt+1000,approved=await I.prepareOfferApproval({db:f.db,tx:f.tx,account:pending,location,uid:seller,at:approvalAt});
 assert.equal(approved.credit.valueCents,118800);assert.equal(approved.credit.endsAt,C.endAt(approvalAt));
 f.rows.set(result.ref.path,{...f.rows.get(result.ref.path),...approved.patch});
 const state=C.state(seller,{...pending,approvalStatus:'approved',businessListingCredit:approved.credit},approvalAt);
 assert(state.active);assert.equal(state.remainingMonths,12);assert.equal(state.automaticRenewal,false);
});

test('Area-personalised first introduction uses the confirmed locality twice and retains complimentary terms',()=>{
 const m=I.introductionCaption('SA Mini Market',true,'KwaMashu');
 assert(m.includes('more clients in KwaMashu.'));
 assert(m.includes('more customers in KwaMashu.'));
 assert(!m.includes('near you'));assert(!m.includes('your area'));assert(m.includes('R1,188'));assert(m.includes(I.SHORT.android));assert(m.includes(I.SHORT.ios));assert(m.includes('Reply STOP'));assert(!m.includes('claim.html'));
 for(const a of ['','Nearby','unknown','Service area — check coverage'])assert.equal(I.introductionCaption('Shop',true,a),I.introductionCaption('Shop',true));
});
