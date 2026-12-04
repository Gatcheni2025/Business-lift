'use strict';
// Read-only campaign preparation, not an activation tool. Firebase Auth account
// lookup is a read operation. No invitations, messages, charges or control writes.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo,retryable}=require('./firebase-client.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {assess}=require('./enable-listing-manual-senders.cjs');
const {versionName,allFiles}=require('./hosting-patch.cjs');
const {currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {sourceIdentity}=require('./nbc-team-deployment-preview.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite'),P=require('../../services/teyza-mobile-v39/nbc-pilot-access'),N=require('../../services/teyza-mobile-v39/nbc-management'),Credit=require('../../services/teyza-mobile-v39/listing-credit');
const ROOT=path.resolve(__dirname,'../..'),REGION='projects/'+PROJECT+'/locations/us-central1',DB='projects/'+PROJECT+'/databases/(default)/documents/',SITE='sites/'+PROJECT;
const APP='8e0a85c522d2efc852bebf06bd7b4dacb5e76b9c',BASE='556d4008e30154ee9b76b2c5a8ba5a6d933d0a7d',RULE='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x),same=(a,b)=>canon(a)===canon(b),digest=v=>sha(canon(v)),must=(v,m)=>{if(!v)throw Error(m);};
const value=d=>d?decode({mapValue:{fields:d.fields}}):null;
const load=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const journal=p=>load(path.join(ROOT,p));
const git=(ref,p)=>execFileSync('git',['show',ref+':'+p],{cwd:ROOT,maxBuffer:64*1024*1024,stdio:['ignore','pipe','pipe']});
const isId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const isHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
// Operator-approved existing company numbers. Shared across provinces; this
// local readiness audit does not provision numbers or change runtime policy.
const NATIONAL_SENDERS=Object.freeze(['+27763063898','+27772636559']);
const OFFER_FLAGS=['enabled','catalogPublished','termsPublished','artworkApproved','paidListingAvailable','claimLinkPublished','claimClientAccepted','directInvitationsEnabled','shortLinksPublished'];
// The deployed gate treats absent flags as disabled. Accept only absent,
// null or explicit false; reject true and malformed flag values. The separate
// restricted acceptance pilot is not the public campaign.
function commercialControlChecks(offer,paid){
 const disabled=v=>v===undefined||v===null||v===false;
 const map=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
 return {registrationControlPresent:map(offer),
  registrationInvitationsDisabled:map(offer)&&disabled(offer.enabled),
  listingOfferMapValid:offer?.listingOffer==null||map(offer.listingOffer),
  nonClosedOfferFlags:OFFER_FLAGS.filter(k=>!disabled(offer?.listingOffer?.[k])),
  commercialOfferUnavailable:!I.offerTerms(offer)&&!I.directReady(offer),
  paidRolloutAbsent:paid===null};
}
function closedCommercialControls(offer,paid){
 const c=commercialControlChecks(offer,paid);
 return c.registrationControlPresent&&c.registrationInvitationsDisabled&&c.listingOfferMapValid&&c.nonClosedOfferFlags.length===0&&c.commercialOfferUnavailable&&c.paidRolloutAbsent;
}
function assessNationalTeam(scope,senders,accounts){
 const ids=P.pilotIds(scope);
 must(P.hasTeam(scope)&&P.available(scope)&&ids?.length>0,'Permanent reviewed-province NBC team unavailable.');
 const eligible=accounts.filter(a=>!a.user.disabled&&a.user.emailVerified&&P.onboarding(a.user.customClaims)&&P.approved(a.user.uid,a.profile,a.provision,scope));
 const assessment=assess(scope,senders,accounts),allocations={},eligibleIds=new Set(eligible.map(a=>a.user.uid));
 for(const a of eligible)for(const p of a.profile.provinces)allocations[p]=(allocations[p]||0)+1;
 const entries=senders?.entries||[],outsidePool=entries.filter(e=>!NATIONAL_SENDERS.includes(e.sender));
 const active=entries.filter(e=>e.active===true),valid=active.filter(e=>eligibleIds.has(e.uid)&&Number.isSafeInteger(e.updatedAt)&&e.updatedAt>0&&typeof e.updatedBy==='string'&&e.updatedBy&&NATIONAL_SENDERS.includes(e.sender));
 const covered=new Set(valid.map(e=>e.uid));
 const withoutSender=eligible.filter(a=>!covered.has(a.user.uid));
 const invalid=active.filter(e=>!valid.includes(e));
 return {approvedAccounts:ids.length,eligibleAccounts:eligible.length,invalidAccounts:ids.length-eligible.length,allocatedByProvince:allocations,
  authorisedWhatsAppSenders:valid.length,invalidActiveSenders:invalid.length,
  senderCoverageByProvince:Object.fromEntries(Object.keys(allocations).map(p=>[p,eligible.filter(a=>covered.has(a.user.uid)&&a.profile.provinces.includes(p)).length])),
  approvedCompanyNumberCount:NATIONAL_SENDERS.length,distinctNumbersInUse:new Set(valid.map(e=>e.sender)).size,numberPoolMatches:outsidePool.length===0,outsidePoolReservations:outsidePool.length,
  consultantsWithoutAuthorisedSender:withoutSender.map(a=>({consultant:a.profile.displayName||a.user.uid,provinces:a.profile.provinces})),
  invalidSenderAllocations:invalid.map(e=>({consultant:accounts.find(a=>a.user.uid===e.uid)?.profile?.displayName||e.uid,reason:!eligibleIds.has(e.uid)?'not an eligible approved consultant':!NATIONAL_SENDERS.includes(e.sender)?'outside existing company number pool':'missing sender authorisation audit'})),
  manualSendersEnabled:assessment.enabled,ready:eligible.length===ids.length&&assessment.ready&&assessment.enabled&&outsidePool.length===0&&withoutSender.length===0};
}
const testKeys=['verificationPersisted','refundProcessed','approvalPersisted','monthlyLeasePersisted','monthlyPaymentVerified','duplicateBlocked','cancellationVerified','noLiveEntitlement'];
function durablePassed(j){
 const a=j?.acceptance;
 return j?.closed===true&&a?.status==='DURABLE_LISTING_TEST_ACCEPTANCE_VERIFIED'&&a.environment==='test'&&a.syntheticReview===true&&testKeys.every(k=>a[k]===true)&&a.providerPosts===3&&a.productionWrites===0&&a.livePayments===0&&a.storePolicyAccepted===false&&Number.isFinite(Date.parse(a.completedAt));
}
function inspectPilot(p,lock,inv,owner,location,billing,intro,now){
 if(!p||!isId(p.id)||!isId(p.ownerUid)||!isId(p.consultantUid)||!isHash(p.identity)||!['email','whatsapp'].includes(p.channel))return {configured:false,claimVerified:false};
 const key=lock?.inviteId,term=inv?.listingOfferClaim,channel=inv?.directChannels?.[p.channel],credit=Credit.state(p.ownerUid,owner,now),g=owner?.businessListingCredit;
 const claim=!!(isHash(key)&&inv?.state==='claimed'&&inv.acceptancePilotId===p.id&&inv.pilotOwnerUid===p.ownerUid&&inv.sellerUid===p.ownerUid&&inv.consultantUid===p.consultantUid&&inv.identity===p.identity&&inv.province===p.province&&inv.claimStage==='verified_setup'&&inv.ownerConfirmed===true&&inv.listingOffer?.termsVersion===I.PILOT_TERMS&&inv.issuedAt>=p.startsAt&&inv.claimedAt>=inv.issuedAt&&inv.claimedAt<inv.expiresAt&&inv.claimedAt<p.endsAt&&owner?.nbcRegistrationInviteId===key&&location?.ownerUid===p.ownerUid&&location.address===owner.address&&location.province===p.province&&I.identity(owner.shopName,location.address,location.province)===p.identity&&channel?.recipientHash===p.recipientHash&&channel.optIn?.granted===true&&channel.ownerReply?.recordedBy===p.consultantUid);
 const introductionRecorded=!!(intro?.state==='sent'&&intro.consultantUid===p.consultantUid&&intro.identity===p.identity&&intro.recipientHash===p.recipientHash&&intro.acceptancePilotId===p.id&&Number.isSafeInteger(intro.sentAt));
 const voucherSendRecorded=!!I.sentEvidence(inv,p.channel);
 const grant=!!(claim&&credit?.status==='active'&&credit.active===true&&credit.automaticRenewal===false&&credit.cashRedeemable===false&&credit.valueCents===118800&&g.claimedAt===inv.claimedAt&&term?.status==='approved'&&term.claimedAt===inv.claimedAt&&term.startsAt===credit.startsAt&&term.endsAt===credit.endsAt&&term.endsAt===I.offerEnd(term.startsAt));
 return {configured:true,province:p.province,channel:p.channel,closed:p.enabled!==true||p.endsAt<=now,introductionRecorded,voucherSendRecorded,claimVerified:claim,creditActive:grant,paidBillingAbsent:!billing,actualVoucherAcceptanceVerified:claim&&introductionRecorded&&voucherSendRecorded&&grant&&!billing,recordedSendEvidence:'staff_confirmation_not_provider_delivery'};
}
// Only reads and the explicitly read-only Identity Toolkit accounts lookup
// may use this helper. Never use it for payment, publication or control writes.
function transientRead(e){
 const i=errorInfo(e),cause=e?.cause;
 return e?.name==='TimeoutError'||e?.name==='AbortError'||e?.code===23||
  retryable(i)||['ECONNRESET','ETIMEDOUT','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET'].includes(cause?.code)||
  [408,429,500,502,503,504].includes(e?.readHttpStatus);
}
function safeReadError(e){
 const i=errorInfo(e);
 if(e?.name==='TimeoutError'||e?.code===23)return 'request timed out';
 if(e?.name==='AbortError')return 'request aborted';
 if(i.http||e?.readHttpStatus)return 'HTTP '+(i.http||e.readHttpStatus);
 if(i.code)return i.code;
 if(e?.cause?.code&&/^[A-Z0-9_]{2,40}$/.test(e.cause.code))return e.cause.code;
 return 'read or validation failed';
}
async function readWithRetry(label,fn,{wait=ms=>new Promise(r=>setTimeout(r,ms)),log=console.log,attempts=3}={}){
 for(let attempt=1;attempt<=attempts;attempt++){
  try{return await fn();}
  catch(e){
   const detail=safeReadError(e);
   if(!transientRead(e)||attempt===attempts){
    // Retain the original error classification for 404 handling, without
    // exposing account IDs, API response bodies or authentication data.
    const failure=Error(label+': '+detail,{cause:e});
    failure.readLabel=label;failure.readDetail=detail;throw failure;
   }
   log('READ RETRY '+label+' ('+detail+') attempt '+(attempt+1)+'/'+attempts);
   await wait(1000*2**(attempt-1));
  }
 }
}
let stage='local release journals';
const step=s=>{stage=s;console.log('CHECK '+s);};
async function main(){
 must(process.argv.length===2,'Read-only preflight has no activation mode.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override: '+k);
 must(PROJECT==='business-lift-3c19c','Wrong project.');
 const api=journal('paid-listing-api-release-8e0a85c522d2/deployment.json'),final=journal('paid-listing-final-infrastructure-8e0a85c522d2/deployment.json'),prior=journal('nbc-voucher-autofill-release-f884017df9d4/deployment.json'),terms=journal('commercial-terms-release-3d3633e1b200/publication.json');
 must(api.status==='PAID_LISTING_API_DEPLOYED_DISABLED_VERIFIED'&&api.project===PROJECT&&api.sourceCommit===APP&&api.after?.revision==='teyzamobile-00071-yey'&&final.status==='PAID_LISTING_INFRASTRUCTURE_LIVE_DISABLED_VERIFIED'&&final.project===PROJECT&&final.sourceCommit===APP&&final.apiArchiveSha256===api.candidateArchiveSha256&&final.publicCampaignEnabled===false&&final.paidCheckoutEnabled===false&&prior.status==='NBC_VOUCHER_AUTOFILL_RELEASE_VERIFIED'&&terms.status==='COMMERCIAL_TERMS_PUBLISHED_VERIFIED','Verified release journals required.');
 step('Firebase authentication and API metadata');
 const cli=await connect(),{Client}=require('firebase-tools/lib/apiv2');
 const req=(prefix,version,method,p,body,q)=>{
  must(method==='GET'||(method==='POST'&&prefix==='https://identitytoolkit.googleapis.com'&&p==='projects/'+PROJECT+'/accounts:lookup'),'Unexpected request method in read-only tool.');
  const label=stage+' / '+new URL(prefix).hostname;
  return readWithRetry(label,()=>new Client({urlPrefix:prefix,apiVersion:version}).request({method,path:'/'+p,body,queryParams:q,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(r=>r.body));
 };
 const get=(prefix,version,p,q)=>req(prefix,version,'GET',p,undefined,q);
 const fire=async p=>{try{return await get('https://firestore.googleapis.com','v1',DB+p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const read=async p=>value(await fire(p));
 const raw=async p=>readWithRetry('public asset '+p,async()=>{
  const u=new URL(p,'https://teyza.co.za');must(u.origin==='https://teyza.co.za','Unexpected public asset origin.');
  // Use the same URL already proven by the final readiness run. A cache
  // miss from a new query string is not required to compare response bytes.
  const r=await fetch(u,{cache:'no-store',redirect:'follow',signal:AbortSignal.timeout(60000)});
  if(!r.ok){const e=Error('Public asset HTTP failure');e.readHttpStatus=r.status;throw e;}
  must(new URL(r.url).origin===u.origin,'Unexpected public asset redirect.');
  const b=Buffer.from(await r.arrayBuffer());must(b.length>0&&b.length<=32*1024*1024,'Unexpected asset size.');
  console.log('READ OK '+p);
  return b;
 });
 const f=await get('https://cloudfunctions.googleapis.com','v2',REGION+'/functions/teyzaMobile'),r=await get('https://run.googleapis.com','v2',f.serviceConfig.service);
 const backendMatches=currentRevision(r)===api.after.revision&&same(sourceIdentity(f,'teyzaMobile'),api.after.source)&&f.updateTime===api.after.updatedAt&&(r.invokerIamDisabled===true)===api.after.invokerIamDisabled;
 step('Firestore security rules');
 const rel=await get('https://firebaserules.googleapis.com','v1','projects/'+PROJECT+'/releases/cloud.firestore');
 const rulesMatch=rel.rulesetName===terms.after.rules&&sha(ruleBytes(await get('https://firebaserules.googleapis.com','v1',rel.rulesetName)))===RULE;
 step('Hosting version and inventory');
 const hostingRead={hosting:(method,p,b,q)=>{must(method==='GET','Unexpected Hosting write');return readWithRetry('Hosting metadata',()=>cli.hosting(method,p,b,q));}};
 const live=versionName((await hostingRead.hosting('GET','/'+SITE+'/channels/live')).release?.version?.name);
 const original=await allFiles(hostingRead,final.liveHosting),active=live===final.liveHosting?original:await allFiles(hostingRead,live),config=await hostingRead.hosting('GET','/'+live);
 let hostingMatches=live===final.liveHosting&&same([...original].sort(),[...active].sort());
 if(live!==final.liveHosting){
  const repair=journal('admin-shell-login-repair-8e0a85c522d2.json');
  const managed=new Set([...require('./hosting-patch.cjs').aliases,...require('./hosting-patch.cjs').assets]);
  const changed=repair.changes||[],paths=new Set(changed.map(x=>x.path));
  hostingMatches=repair.status==='ADMIN_SHELL_REPAIRED_AND_VERIFIED'&&repair.original===final.liveHosting&&repair.candidate===live&&repair.sourceCommit===APP&&changed.length>0&&paths.size===changed.length&&original.size===179&&active.size===179&&changed.every(x=>managed.has(x.path)&&isHash(x.hostingSha256)&&active.get(x.path)===x.hostingSha256)&&[...original].every(([p,h])=>paths.has(p)||active.get(p)===h);
 }
 hostingMatches=hostingMatches&&active.size===179&&digest(config.config||{})===terms.config;
 step('Campaign artwork and claim assets');
 const assets=[];
 for(const a of require('../app-first-release/listing-offer-assets.json').files){
  const expected=a.sha256||sha(git(BASE,a.source)),saved=prior.assets.find(x=>x.path===a.destination);
  assets.push({path:a.destination,match:expected===saved?.expected&&sha(await raw(a.destination))===expected});
 }
 step('Admin HTML and JavaScript');
 const adminShellMatches=sha(await raw('/admin'))===sha(git(APP,'web/teyza-admin/public/admin.html'))&&sha(await raw('/js/teyza-app-admin.js'))===sha(git(APP,'web/teyza-admin/public/js/teyza-app-admin.js'))&&sha(await raw('/js/teyza-business-acquisition.js'))===prior.candidateAdminPlainSha256;
 step('Terms and payment portal');
 const termsAndPortalMatch=sha(await raw('/business-listing.html'))===terms.termsSha256&&sha(await raw('/business-listing-pay.html'))===sha(git(APP,'web/app-first/public/business-listing-pay.html'))&&sha(await raw('/js/enhanced-listing-web.mjs'))===sha(git(APP,'web/app-first/public/js/enhanced-listing-web.mjs'));
 step('Campaign controls and operating scope');
 const controlPaths=[I.CONTROL,P.CONTROL,N.SENDER_CONTROL,'teyzaEnhancedListingControl/rollout'];
 const docs=await Promise.all(controlPaths.map(fire)),[offer,scope,senders,paid]=docs.map(value);
 // This historical digest includes mutable staff allocations. It is useful
 // audit information, not a freeze on legitimate roster/sender management.
 const originalControlFingerprintMatches=digest(docs)===terms.after.controlDigest;
 const closed=closedCommercialControls(offer,paid);
 must(P.hasTeam(scope)&&P.available(scope),'Permanent reviewed-province NBC team unavailable.');
 const ids=P.pilotIds(scope);must(ids?.length>0,'No operational NBCs approved.');
 step('Approved NBC accounts and authorised senders');
 const auth=await req('https://identitytoolkit.googleapis.com','v1','POST','projects/'+PROJECT+'/accounts:lookup',{localId:ids},{fields:'users(localId,disabled,emailVerified,customAttributes)'});
 const list=auth.users||[];
 must(list.length===ids.length&&new Set(list.map(u=>u.localId)).size===ids.length&&list.every(u=>ids.includes(u.localId)),'Approved account directory incomplete.');
 const accounts=await Promise.all(list.map(async u=>({user:{uid:u.localId,disabled:u.disabled===true,emailVerified:u.emailVerified===true,customClaims:JSON.parse(u.customAttributes||'{}')},profile:await read(P.ROOT+'/'+u.localId),provision:await read(P.PROVISION+'/'+u.localId)})));
 const team=assessNationalTeam(scope,senders,accounts);
 console.log('NBC ROSTER CHECK '+JSON.stringify(team));
 step('Prior voucher pilot evidence');
 let pilot={configured:false,claimVerified:false};
 const p=offer?.acceptancePilot;
 if(p&&isId(p.id)&&isId(p.ownerUid)&&isId(p.consultantUid)&&isHash(p.identity)&&['email','whatsapp'].includes(p.channel)){
  const lock=await read(I.ROOT+'/direct_'+p.identity),key=lock?.inviteId;
  const [inv,owner,loc,bill,intro]=await Promise.all([isHash(key)?read(I.ROOT+'/'+key):null,read('teyzaSellerAccounts/'+p.ownerUid),read('teyzaShopLocations/'+p.ownerUid),read('teyzaEnhancedListingBilling/'+p.ownerUid),read(I.ROOT+'/'+I.introductionId(p.identity,p.channel))]);
  pilot=inspectPilot(p,lock,inv,owner,loc,bill,intro,Date.now());
 }
 step('Completed local Paystack TEST journal');
 let durableTestAccepted=false;
 const testJournal=path.join(os.homedir(),'Teyza-Listing-Durable-Acceptance-20261203','session.json');
 try{durableTestAccepted=durablePassed(load(testJournal));}catch(e){if(e.code!=='ENOENT')throw e;}
 const readiness=backendMatches&&rulesMatch&&hostingMatches&&adminShellMatches&&termsAndPortalMatch&&assets.every(a=>a.match)&&closed&&team.ready;
 const result={status:readiness?'NBC_TEAM_READY_FOR_CAMPAIGN_ACCEPTANCE':'NBC_CAMPAIGN_REVIEW_REQUIRED',project:PROJECT,backendRevision:currentRevision(r),backendMatches,rulesMatch,hosting:live,hostingMatches,adminShellMatches,termsAndPortalMatch,assets,originalControlFingerprintMatches,currentCommercialControlsClosed:closed,commercialControlChecks:commercialControlChecks(offer,paid),staffAllocationsAreDynamic:true,team,priorVoucherPilot:pilot,durableTestAccepted,storeRelease:'Operator screenshots: Android 1.0.54 (64) available; iOS 1.0.54 (64) submitted/waiting for review. Not an independent store API check.',publicCampaignEnabled:I.directReady(offer),paidEnrollmentEnabled:paid?.enabled===true,renewalWorkerEnabled:paid?.workerEnabled===true,commercialActivationAuthorized:false,next:['Confirm public Android installed-client voucher acceptance and later public iOS installed-client acceptance','Verify prior voucher credit evidence; if absent, reconcile the original pilot, not a duplicate send','Document applicable store billing-policy acceptance and approved actual listing catalog/terms','Only then prepare explicit allowlisted live paid pilot; keep vouchers non-billable','Review activation separately with evidence and write preconditions; no national scope expansion'],productionWrites:0,messagesSent:0,paymentsInitiated:0};
 console.log(JSON.stringify(result,null,2));
 if(!readiness)process.exitCode=2;
}
module.exports={durablePassed,inspectPilot,transientRead,readWithRetry,assessNationalTeam,closedCommercialControls,commercialControlChecks,NATIONAL_SENDERS};
if(require.main===module)main().catch(e=>{const detail=e.readLabel?e.readLabel+': '+e.readDetail:(e.name==='TimeoutError'||e.code===23||e.code? safeReadError(e):e.message);console.error('Campaign preflight stopped at '+stage+': '+detail);console.error('No campaign controls, messages or payments changed.');process.exitCode=1;});
