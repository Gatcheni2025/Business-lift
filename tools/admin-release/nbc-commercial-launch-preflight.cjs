'use strict';
// Read-only campaign preparation, not an activation tool. Firebase Auth account
// lookup is a read operation. No invitations, messages, charges or control writes.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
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
async function main(){
 must(process.argv.length===2,'Read-only preflight has no activation mode.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override: '+k);
 must(PROJECT==='business-lift-3c19c','Wrong project.');
 const api=journal('paid-listing-api-release-8e0a85c522d2/deployment.json'),final=journal('paid-listing-final-infrastructure-8e0a85c522d2/deployment.json'),prior=journal('nbc-voucher-autofill-release-f884017df9d4/deployment.json'),terms=journal('commercial-terms-release-3d3633e1b200/publication.json');
 must(api.status==='PAID_LISTING_API_DEPLOYED_DISABLED_VERIFIED'&&api.project===PROJECT&&api.sourceCommit===APP&&api.after?.revision==='teyzamobile-00071-yey'&&final.status==='PAID_LISTING_INFRASTRUCTURE_LIVE_DISABLED_VERIFIED'&&final.project===PROJECT&&final.sourceCommit===APP&&final.apiArchiveSha256===api.candidateArchiveSha256&&final.publicCampaignEnabled===false&&final.paidCheckoutEnabled===false&&prior.status==='NBC_VOUCHER_AUTOFILL_RELEASE_VERIFIED'&&terms.status==='COMMERCIAL_TERMS_PUBLISHED_VERIFIED','Verified release journals required.');
 const cli=await connect(),{Client}=require('firebase-tools/lib/apiv2');
 const req=(prefix,version,method,p,body,q)=>new Client({urlPrefix:prefix,apiVersion:version}).request({method,path:'/'+p,body,queryParams:q,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(r=>r.body);
 const get=(prefix,version,p,q)=>req(prefix,version,'GET',p,undefined,q);
 const fire=async p=>{try{return await get('https://firestore.googleapis.com','v1',DB+p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const read=async p=>value(await fire(p));
 const raw=async p=>{const u=new URL(p,'https://teyza.co.za');must(u.origin==='https://teyza.co.za','Unexpected public asset origin.');u.searchParams.set('launchReadback',String(Date.now()));const r=await fetch(u,{cache:'no-store',redirect:'follow',signal:AbortSignal.timeout(30000)});must(r.ok&&new URL(r.url).origin===u.origin,'Public asset unavailable: '+p);const b=Buffer.from(await r.arrayBuffer());must(b.length>0&&b.length<=32*1024*1024,'Unexpected asset size.');return b;};
 const f=await get('https://cloudfunctions.googleapis.com','v2',REGION+'/functions/teyzaMobile'),r=await get('https://run.googleapis.com','v2',f.serviceConfig.service);
 const backendMatches=currentRevision(r)===api.after.revision&&same(sourceIdentity(f,'teyzaMobile'),api.after.source)&&f.updateTime===api.after.updatedAt&&(r.invokerIamDisabled===true)===api.after.invokerIamDisabled;
 const rel=await get('https://firebaserules.googleapis.com','v1','projects/'+PROJECT+'/releases/cloud.firestore');
 const rulesMatch=rel.rulesetName===terms.after.rules&&sha(ruleBytes(await get('https://firebaserules.googleapis.com','v1',rel.rulesetName)))===RULE;
 const live=versionName((await cli.hosting('GET','/'+SITE+'/channels/live')).release?.version?.name);
 const [original,active,config]=await Promise.all([allFiles(cli,final.liveHosting),allFiles(cli,live),cli.hosting('GET','/'+live)]);
 let hostingMatches=live===final.liveHosting&&same([...original].sort(),[...active].sort());
 if(live!==final.liveHosting){
  const repair=journal('admin-shell-login-repair-8e0a85c522d2.json');
  const managed=new Set([...require('./hosting-patch.cjs').aliases,...require('./hosting-patch.cjs').assets]);
  const changed=repair.changes||[],paths=new Set(changed.map(x=>x.path));
  hostingMatches=repair.status==='ADMIN_SHELL_REPAIRED_AND_VERIFIED'&&repair.original===final.liveHosting&&repair.candidate===live&&repair.sourceCommit===APP&&changed.length>0&&paths.size===changed.length&&original.size===179&&active.size===179&&changed.every(x=>managed.has(x.path)&&isHash(x.hostingSha256)&&active.get(x.path)===x.hostingSha256)&&[...original].every(([p,h])=>paths.has(p)||active.get(p)===h);
 }
 hostingMatches=hostingMatches&&active.size===179&&digest(config.config||{})===terms.config;
 const assets=await Promise.all(require('../app-first-release/listing-offer-assets.json').files.map(async a=>{
  const expected=a.sha256||sha(git(BASE,a.source)),saved=prior.assets.find(x=>x.path===a.destination);
  return {path:a.destination,match:expected===saved?.expected&&sha(await raw(a.destination))===expected};
 }));
 const adminShellMatches=sha(await raw('/admin'))===sha(git(APP,'web/teyza-admin/public/admin.html'))&&sha(await raw('/js/teyza-app-admin.js'))===sha(git(APP,'web/teyza-admin/public/js/teyza-app-admin.js'))&&sha(await raw('/js/teyza-business-acquisition.js'))===prior.candidateAdminPlainSha256;
 const termsAndPortalMatch=sha(await raw('/business-listing.html'))===terms.termsSha256&&sha(await raw('/business-listing-pay.html'))===sha(git(APP,'web/app-first/public/business-listing-pay.html'))&&sha(await raw('/js/enhanced-listing-web.mjs'))===sha(git(APP,'web/app-first/public/js/enhanced-listing-web.mjs'));
 const controlPaths=[I.CONTROL,P.CONTROL,N.SENDER_CONTROL,'teyzaEnhancedListingControl/rollout'];
 const docs=await Promise.all(controlPaths.map(fire)),[offer,scope,senders,paid]=docs.map(value);
 const controlsMatch=digest(docs)===terms.after.controlDigest;
 const closed=!!offer&&offer.enabled!==true&&offer.listingOffer?.enabled!==true&&offer.listingOffer?.paidListingAvailable!==true&&paid?.enabled!==true&&paid?.workerEnabled!==true;
 must(P.hasTeam(scope)&&P.available(scope),'Permanent reviewed-province NBC team unavailable.');
 const ids=P.pilotIds(scope);must(ids?.length>0,'No operational NBCs approved.');
 const auth=await req('https://identitytoolkit.googleapis.com','v1','POST','projects/'+PROJECT+'/accounts:lookup',{localId:ids},{fields:'users(localId,disabled,emailVerified,customAttributes)'});
 const list=auth.users||[];
 must(list.length===ids.length&&new Set(list.map(u=>u.localId)).size===ids.length&&list.every(u=>ids.includes(u.localId)),'Approved account directory incomplete.');
 const accounts=await Promise.all(list.map(async u=>({user:{uid:u.localId,disabled:u.disabled===true,emailVerified:u.emailVerified===true,customClaims:JSON.parse(u.customAttributes||'{}')},profile:await read(P.ROOT+'/'+u.localId),provision:await read(P.PROVISION+'/'+u.localId)})));
 const eligible=accounts.filter(a=>!a.user.disabled&&a.user.emailVerified&&P.onboarding(a.user.customClaims)&&P.approved(a.user.uid,a.profile,a.provision,scope));
 const senderAssessment=assess(scope,senders,accounts),allocations={};
 for(const a of eligible)for(const p of a.profile.provinces)allocations[p]=(allocations[p]||0)+1;
 const team={approvedAccounts:ids.length,eligibleAccounts:eligible.length,invalidAccounts:ids.length-eligible.length,allocatedByProvince:allocations,authorisedWhatsAppSenders:senderAssessment.approvedSenders,invalidActiveSenders:senderAssessment.invalidActiveSenders,senderCoverageByProvince:senderAssessment.byProvince,manualSendersEnabled:senderAssessment.enabled,ready:eligible.length===ids.length&&senderAssessment.ready&&senderAssessment.enabled};
 let pilot={configured:false,claimVerified:false};
 const p=offer?.acceptancePilot;
 if(p&&isId(p.id)&&isId(p.ownerUid)&&isId(p.consultantUid)&&isHash(p.identity)&&['email','whatsapp'].includes(p.channel)){
  const lock=await read(I.ROOT+'/direct_'+p.identity),key=lock?.inviteId;
  const [inv,owner,loc,bill,intro]=await Promise.all([isHash(key)?read(I.ROOT+'/'+key):null,read('teyzaSellerAccounts/'+p.ownerUid),read('teyzaShopLocations/'+p.ownerUid),read('teyzaEnhancedListingBilling/'+p.ownerUid),read(I.ROOT+'/'+I.introductionId(p.identity,p.channel))]);
  pilot=inspectPilot(p,lock,inv,owner,loc,bill,intro,Date.now());
 }
 let durableTestAccepted=false;
 const testJournal=path.join(os.homedir(),'Teyza-Listing-Durable-Acceptance-20261203','session.json');
 try{durableTestAccepted=durablePassed(load(testJournal));}catch(e){if(e.code!=='ENOENT')throw e;}
 const readiness=backendMatches&&rulesMatch&&hostingMatches&&adminShellMatches&&termsAndPortalMatch&&assets.every(a=>a.match)&&controlsMatch&&closed&&team.ready;
 const result={status:readiness?'NBC_TEAM_READY_FOR_CAMPAIGN_ACCEPTANCE':'NBC_CAMPAIGN_REVIEW_REQUIRED',project:PROJECT,backendRevision:currentRevision(r),backendMatches,rulesMatch,hosting:live,hostingMatches,adminShellMatches,termsAndPortalMatch,assets,controlsMatchClosedRelease:controlsMatch&&closed,team,priorVoucherPilot:pilot,durableTestAccepted,storeRelease:'Operator screenshots: Android 1.0.54 (64) available; iOS 1.0.54 (64) submitted/waiting for review. Not an independent store API check.',publicCampaignEnabled:I.directReady(offer),paidEnrollmentEnabled:paid?.enabled===true,renewalWorkerEnabled:paid?.workerEnabled===true,commercialActivationAuthorized:false,next:['Confirm public Android installed-client voucher acceptance and later public iOS installed-client acceptance','Verify prior voucher credit evidence; if absent, reconcile the original pilot, not a duplicate send','Document applicable store billing-policy acceptance and approved actual listing catalog/terms','Only then prepare explicit allowlisted live paid pilot; keep vouchers non-billable','Review activation separately with evidence and write preconditions; no national scope expansion'],productionWrites:0,messagesSent:0,paymentsInitiated:0};
 console.log(JSON.stringify(result,null,2));
 if(!readiness)process.exitCode=2;
}
module.exports={durablePassed,inspectPilot};
if(require.main===module)main().catch(e=>{console.error('Campaign preflight stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.code||e.message));process.exitCode=1;});
