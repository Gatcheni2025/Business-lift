'use strict';
// Local operator diagnostic only. Reads exact live release, control, pilot and
// NBC scope. No Firestore commit, auth mutation, deployment or messages.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {sourceIdentity}=require('./nbc-team-deployment-preview.cjs');
const {currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {versionName}=require('./hosting-patch.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite'),P=require('../../services/teyza-mobile-v39/nbc-pilot-access'),N=require('../../services/teyza-mobile-v39/nbc-management'),Credit=require('../../services/teyza-mobile-v39/listing-credit');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='f884017df9d4d5594f9e702cb86cb1f7bc4cfebb',REV='teyzamobile-00070-neb',HOST='sites/'+PROJECT+'/versions/c6d201fa65b94bdf',ARCHIVE='a4808c543874f9f6070f89212a342544f8b7f9a3a23db761e8964983040c0447',RULES='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const DB='projects/'+PROJECT+'/databases/(default)/documents/',REGION='projects/'+PROJECT+'/locations/us-central1';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),must=(v,m)=>{if(!v)throw Error(m);};
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x),same=(a,b)=>canonical(a)===canonical(b);
function decode(x){
 if(!x)return null;
 if('mapValue'in x)return Object.fromEntries(Object.entries(x.mapValue.fields||{}).map(([k,v])=>[k,decode(v)]));
 if('arrayValue'in x)return (x.arrayValue.values||[]).map(decode);
 if('timestampValue'in x)return Date.parse(x.timestampValue);
 if('integerValue'in x)return Number(x.integerValue);
 if('doubleValue'in x)return x.doubleValue;
 if('stringValue'in x)return x.stringValue;
 if('booleanValue'in x)return x.booleanValue;
 return null;
}
const val=d=>d?decode({mapValue:{fields:d.fields}}):null;
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function pilotEvidence({pilot,account,location,inv,key,intro,now}){
 const matches=!!pilot&&hex(key)&&inv?.acceptancePilotId===pilot.id&&inv.pilotOwnerUid===pilot.ownerUid&&inv.consultantUid===pilot.consultantUid&&inv.identity===pilot.identity&&inv.province===pilot.province&&inv.directChannels?.[pilot.channel]?.recipientHash===pilot.recipientHash;
 const firstSent=!!(intro?.state==='sent'&&intro.consultantUid===pilot?.consultantUid&&intro.identity===pilot?.identity&&intro.channel===pilot?.channel&&intro.recipientHash===pilot?.recipientHash&&intro.acceptancePilotId===pilot?.id&&Number.isSafeInteger(intro.sentAt));
 const entry=matches?inv.directChannels[pilot.channel]:null;
 const reply=!!(entry?.ownerReply?.recordedBy===pilot?.consultantUid&&entry?.ownerReply?.evidenceStatus==='staff_confirmed_unverified_reply'&&Number.isSafeInteger(entry?.ownerReply?.recordedAt));
 const followup=!!(entry?.sentBy===pilot?.consultantUid&&Number.isSafeInteger(entry?.sentAt));
 const claimed=!!(matches&&inv.state==='claimed'&&inv.ownerConfirmed===true&&inv.claimStage==='verified_setup'&&inv.sellerUid===pilot.ownerUid&&account?.uid===pilot.ownerUid&&account.nbcRegistrationInviteId===key&&location?.ownerUid===pilot.ownerUid&&location.province===pilot.province&&account.address===location.address&&I.identity(account.shopName,account.address,location.province)===pilot.identity&&Number.isSafeInteger(inv.claimedAt)&&inv.claimedAt>=inv.issuedAt&&inv.claimedAt<inv.expiresAt&&inv.claimedAt<=now&&inv.signupAt===account.createdAt&&account.createdAt>=inv.issuedAt&&account.createdAt<=inv.claimedAt&&inv.listingOfferClaim?.claimedAt===inv.claimedAt);
 const credit=claimed?Credit.state(pilot.ownerUid,account,now):null;
 const approved=!!(credit?.active&&credit.valueCents===118800&&credit.months===12&&credit.automaticRenewal===false&&inv.listingOfferClaim?.status==='approved'&&inv.listingOfferClaim.startsAt===credit.startsAt&&inv.listingOfferClaim.endsAt===credit.endsAt&&credit.endsAt===Credit.endAt(credit.startsAt));
 return {firstIntroductionSent:firstSent,positiveReplyRecorded:reply,voucherIssued:!!matches,voucherFollowupRecorded:followup,ownerClaimVerified:claimed,approvedCreditVerified:approved,creditStatus:credit?.status||null,creditStartsAt:approved?new Date(credit.startsAt).toISOString():null,creditEndsAt:approved?new Date(credit.endsAt).toISOString():null,accepted:firstSent&&reply&&followup&&claimed&&approved};
}
async function main(){
 must(process.argv.length===2,'Read-only check accepts no arguments.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const git=(...a)=>execFileSync('git',a,{cwd:ROOT,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 must(!git('status','--porcelain','--untracked-files=no'),'Use clean tracked source.');
 const changed=git('diff','--name-only',SOURCE,'HEAD').split(/\r?\n/).filter(Boolean);
 must(changed.every(p=>['tools/admin-release/public-campaign-preflight.cjs','tools/admin-release/public-campaign-preflight.test.cjs','tools/paystack/reconcile-existing-listing-test.cjs','tools/paystack/reconcile-existing-listing-test.test.cjs','docs/TEYZA_PUBLIC_CAMPAIGN_READINESS_20261203.md'].includes(p)),'Unexpected changes from deployed source.');
 const journal=JSON.parse(fs.readFileSync(path.join(ROOT,'nbc-voucher-autofill-release-f884017df9d4','deployment.json'),'utf8'));
 must(journal.status==='NBC_VOUCHER_AUTOFILL_RELEASE_VERIFIED'&&journal.project===PROJECT&&journal.sourceCommit===SOURCE&&journal.candidateArchiveSha256===ARCHIVE&&journal.after?.revision===REV&&journal.after.hosting===HOST,'Verified original autofill deployment journal required.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const client=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fire=client('https://firestore.googleapis.com'),auth=client('https://identitytoolkit.googleapis.com');
 const get=(c,p)=>c.request({method:'GET',path:'/'+p,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const read=async p=>{try{return val(await get(fire,DB+p));}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const f=await get(client('https://cloudfunctions.googleapis.com','v2'),REGION+'/functions/teyzaMobile'),run=await get(client('https://run.googleapis.com','v2'),REGION+'/services/teyzamobile'),source=sourceIdentity(f,'teyzaMobile');
 must(f.state==='ACTIVE'&&currentRevision(run)===REV&&same(source,journal.after.source),'Production backend changed.');
 const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(source.bucket)+'/o/'+encodeURIComponent(source.object));u.search=new URLSearchParams({alt:'media',generation:String(source.generation)});
 const res=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
 must(res.ok&&hash(Buffer.from(await res.arrayBuffer()))===ARCHIVE,'Live source archive differs.');
 must(versionName((await cli.hosting('GET','/sites/'+PROJECT+'/channels/live')).release?.version?.name)===HOST,'Hosting release changed.');
 const rules=client('https://firebaserules.googleapis.com'),rel=await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore');
 must(shaRules(await get(rules,rel.rulesetName))===RULES&&rel.rulesetName===journal.after.rules.name,'Firestore rules changed.');
 function shaRules(rs){return hash(ruleBytes(rs));}
 const assets=[...journal.assets.map(x=>({path:x.path,expected:x.expected})),{path:'/js/teyza-business-acquisition.js',expected:journal.candidateAdminPlainSha256}];
 for(const a of assets){
  const response=await fetch('https://teyza.co.za'+a.path,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
  must(response.ok&&hash(Buffer.from(await response.arrayBuffer()))===a.expected,'Live asset mismatch: '+a.path);
 }
 const [control,scope,senders]=await Promise.all([read(I.CONTROL),read(P.CONTROL),read(N.SENDER_CONTROL)]);
 must(P.hasTeam(scope)&&P.available(scope),'Reviewed NBC operating scope is unavailable.');
 must(control?.enabled!==true&&control?.listingOffer?.enabled!==true,'Public campaign already changed; no assumption of baseline.');
 const ids=P.pilotIds(scope),consultants=[];
 for(const uid of ids){
  const [profile,provision,u]=await Promise.all([read(P.ROOT+'/'+uid),read(P.PROVISION+'/'+uid),auth.request({method:'POST',path:'/projects/'+PROJECT+'/accounts:lookup',body:{localId:[uid]},timeout:30000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body.users?.[0])]);
  const approved=!!(u?.localId===uid&&!u.disabled&&u.emailVerified===true&&P.onboarding(JSON.parse(u.customAttributes||'{}'))&&P.approved(uid,profile,provision,scope)),sender=N.manualSenderView(senders,uid);
  consultants.push({name:profile?.displayName||'Unresolved consultant',provinces:profile?.provinces||[],approved,whatsappReady:approved&&sender?.active===true&&sender?.pilotEnabled===true,emailReady:approved&&String(u?.email||'').toLowerCase().endsWith('@teyza.co.za')});
 }
 const pilot=control?.acceptancePilot;
 must(pilot&&pilot.id&&pilot.ownerUid&&pilot.consultantUid&&hex(pilot.identity),'No identifiable original acceptance pilot.');
 const [lock,account,location,intro]=await Promise.all([read(I.ROOT+'/direct_'+pilot.identity),read('teyzaSellerAccounts/'+pilot.ownerUid),read('teyzaShopLocations/'+pilot.ownerUid),read(I.ROOT+'/'+I.introductionId(pilot.identity,pilot.channel))]);
 const inv=hex(lock?.inviteId)?await read(I.ROOT+'/'+lock.inviteId):null;
 const evidence=pilotEvidence({pilot,account,location,inv,key:lock?.inviteId,intro,now:Date.now()});
 const report={status:'PUBLIC_CAMPAIGN_PREFLIGHT_READ_ONLY',backendRevision:REV,hosting:HOST,liveAssetsVerified:assets.length,approvedConsultants:consultants.filter(x=>x.approved).length,whatsappReady:consultants.filter(x=>x.whatsappReady).length,consultants,pilotActive:!!I.acceptancePilot(control,Date.now()),pilot:evidence,publicCampaignEnabled:false,commercialFlags:{registrationInvitations:control?.enabled===true,...Object.fromEntries(['enabled','catalogPublished','termsPublished','artworkApproved','paidListingAvailable','claimLinkPublished','claimClientAccepted','directInvitationsEnabled','shortLinksPublished'].map(k=>[k,control?.listingOffer?.[k]===true]))},blockedUntil:['Genuine pilot acceptance, if not verified above','Paid listing production integration and successful reconciliation','Approved and published terms and catalogue','Actual public-store Android and iOS claim acceptance','Approved consultant sender coverage','National geography certification before nationwide expansion'],activationPermitted:false,productionWrites:0,messagesSent:0,paymentsInitiated:0};
 console.log(JSON.stringify(report,null,2));
}
module.exports={pilotEvidence};
if(require.main===module)main().catch(e=>{console.error('Public campaign preflight stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message));process.exitCode=1;});
