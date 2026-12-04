'use strict';
// Final operational readiness only. No production writes, messages, charges,
// secret access or automatic commercial/store acceptance.
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {allFiles,versionName}=require('./hosting-patch.cjs');
const {currentRevision}=require('./nbc-registration-deploy.cjs');
const {sourceIdentity}=require('./nbc-team-deployment-preview.cjs');
const {jobSpec,checkJob}=require('./paid-listing-final-infrastructure.cjs');
const Invite=require('../../services/teyza-mobile-v39/nbc-registration-invite');
const ROOT=path.resolve(__dirname,'../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const digest=v=>sha(canon(v)),same=(a,b)=>canon(a)===canon(b),must=(v,m)=>{if(!v)throw Error(m);};
const knownRules='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const APPROVED_ASSETS='556d4008e30154ee9b76b2c5a8ba5a6d933d0a7d',CANDIDATE='8e0a85c522d2efc852bebf06bd7b4dacb5e76b9c',BASE='f884017df9d4d5594f9e702cb86cb1f7bc4cfebb';
const REGION='projects/'+PROJECT+'/locations/us-central1',DB='projects/'+PROJECT+'/databases/(default)/documents/';
const NEW='teyzaEnhancedListingSweep';
const flags=['enabled','catalogPublished','termsPublished','artworkApproved','paidListingAvailable','claimLinkPublished','claimClientAccepted','directInvitationsEnabled','shortLinksPublished'];
const controlPaths=[Invite.CONTROL,'teyzaNbcControl/scope','teyzaNbcControl/manualSenders','teyzaEnhancedListingControl/rollout'];
const git=(ref,p)=>execFileSync('git',['show',ref+':'+p],{cwd:ROOT,maxBuffer:64*1024*1024,stdio:['ignore','pipe','pipe']});
const load=p=>JSON.parse(fs.readFileSync(path.join(ROOT,p),'utf8'));
const value=d=>d?decode({mapValue:{fields:d.fields}}):null;
function assetResult(expected,accepted,local,actual,http,isText){
 must(/^[a-f0-9]{64}$/.test(expected)&&expected===accepted,'Approved asset source and journal differ.');
 const localFilePresent=Buffer.isBuffer(local);
 const workingCopyMatches=localFilePresent?sha(local)===expected:null;
 return {http,match:http===200&&sha(actual)===expected,localFilePresent,workingCopyMatches,windowsLineEndingsExplained:localFilePresent&&isText&&!workingCopyMatches&&sha(Buffer.from(local.toString('utf8').replace(/\r\n/g,'\n')))===expected};
}
// A missing generated artwork file is not a live checksum failure. The
// immutable approved digest and accepted deployment journal remain mandatory.
function localAsset(p){
 try{return fs.readFileSync(p);}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function backendChecks(f,x,source,revision,after){
 const checks={
  revisionMatches:typeof revision==='string'&&revision===after?.revision,
  sourceMatches:!!source&&!!after?.source&&same(source,after.source),
  updateTimeMatches:typeof f?.updateTime==='string'&&f.updateTime===after?.updatedAt,
  invokerSettingMatches:typeof after?.invokerIamDisabled==='boolean'&&(x?.invokerIamDisabled===undefined||typeof x.invokerIamDisabled==='boolean')&&(x?.invokerIamDisabled===true)===after.invokerIamDisabled
 };
 return {...checks,sourceAndRevisionMatch:Object.values(checks).every(v=>v===true)};
}
function hostingPreserved(before,after){
 return before.size===177&&after.size===179&&[...before].every(([p,h])=>after.get(p)===h)&&['/business-listing-pay.html','/js/enhanced-listing-web.mjs'].every(p=>!before.has(p)&&after.has(p));
}
async function main(){
 must(process.argv.length===2,'Read-only status has no activation mode.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override: '+k);
 const prior=load('nbc-voucher-autofill-release-f884017df9d4/deployment.json');
 const terms=load('commercial-terms-release-3d3633e1b200/publication.json');
 const api=load('paid-listing-api-release-8e0a85c522d2/deployment.json');
 const final=load('paid-listing-final-infrastructure-8e0a85c522d2/deployment.json');
 must(prior.status==='NBC_VOUCHER_AUTOFILL_RELEASE_VERIFIED'&&prior.project===PROJECT&&prior.sourceCommit===BASE&&prior.assets?.length===5,'Original accepted asset journal required.');
 must(terms.status==='COMMERCIAL_TERMS_PUBLISHED_VERIFIED'&&terms.sourceCommit==='3d3633e1b200f20337b1adc082da42561db3cd52'&&terms.after?.hosting===final.oldHosting,'Original terms publication journal required.');
 must(api.status==='PAID_LISTING_API_DEPLOYED_DISABLED_VERIFIED'&&api.project===PROJECT&&api.sourceCommit===CANDIDATE&&api.after?.revision==='teyzamobile-00071-yey','Original verified API journal required.');
 must(final.status==='PAID_LISTING_INFRASTRUCTURE_LIVE_DISABLED_VERIFIED'&&final.project===PROJECT&&final.sourceCommit===CANDIDATE&&final.apiRevision===api.after.revision&&final.apiArchiveSha256===api.candidateArchiveSha256&&final.checkoutPublished===true&&final.paidCheckoutEnabled===false&&final.publicCampaignEnabled===false&&final.paymentsInitiated===0&&final.messagesSent===0&&final.operations?.length===7&&final.workers?.length===6&&final.scheduler?.status==='CLOSED_RUNTIME_VERIFIED','Final verified infrastructure journal required.');
 const cli=await connect(),{Client}=require('firebase-tools/lib/apiv2');
 const get=(prefix,apiVersion,p,q)=>new Client({urlPrefix:prefix,apiVersion}).request({method:'GET',path:p,queryParams:q,timeout:90000,skipLog:{resBody:true,reqBody:true}}).then(r=>r.body);
 const fn=(n)=>get('https://cloudfunctions.googleapis.com','v2','/'+REGION+'/functions/'+n);
 const run=p=>get('https://run.googleapis.com','v2','/'+p);
 const fire=async p=>{try{return await get('https://firestore.googleapis.com','v1','/'+DB+p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const r={project:PROJECT,productionWrites:0,messagesSent:0,paymentsInitiated:0,errors:[]};
 async function probe(name,work){try{return await work();}catch(e){r.errors.push({check:name,http:errorInfo(e).http||null,code:errorInfo(e).code||null});return null;}}
 r.rules=await probe('Firestore rules',async()=>{
  const rel=await get('https://firebaserules.googleapis.com','v1','/projects/'+PROJECT+'/releases/cloud.firestore');
  const rs=await get('https://firebaserules.googleapis.com','v1','/'+rel.rulesetName),files=rs.source?.files;
  const hash=files?.length===1&&typeof files[0].content==='string'?sha(files[0].content):null;
  return {name:rel.rulesetName,sha256:hash,knownReviewedHash:hash===knownRules&&rel.rulesetName===terms.after.rules};
 });
 r.backend=await probe('teyzaMobile',async()=>{
  const f=await fn('teyzaMobile'),x=await run(f.serviceConfig.service),source=sourceIdentity(f,'teyzaMobile'),revision=currentRevision(x);
  return {state:f.state,revision,sourceGeneration:source.generation,...backendChecks(f,x,source,revision,api.after)};
 });
 r.hosting=await probe('Hosting provenance',async()=>{
  const channel=await cli.hosting('GET','/sites/'+PROJECT+'/channels/live'),live=versionName(channel.release?.version?.name);
  const [before,after,cfg]=await Promise.all([allFiles(cli,final.oldHosting),allFiles(cli,live),cli.hosting('GET','/'+live)]);
  return {version:live,expectedVersion:live===final.liveHosting,websiteFiles:after.size,existingFilesPreserved:hostingPreserved(before,after),configMatches:digest(cfg.config||{})===terms.config};
 });
 const docs=await probe('production controls',()=>Promise.all(controlPaths.map(fire)));
 if(docs){
  const [c,s,m,paid]=docs.map(value),p=c?.listingOffer;
  r.control={exists:!!docs[0],registrationInvitationsEnabled:c?.enabled===true,flags:Object.fromEntries(flags.map(k=>[k,p?.[k]===true])),termsVersion:p?.termsVersion||null,offerReady:!!Invite.offerTerms(c),directReady:Invite.directReady(c)};
  r.scope={operationalTeamEnabled:s?.operationalTeam?.enabled===true,manualSendersEnabled:m?.enabled===true,operationalPilotEnabled:s?.operationalPilot?.enabled===true};
  r.paidRollout={exists:!!docs[3],enabled:paid?.enabled===true,workerEnabled:paid?.workerEnabled===true,allowedCount:Array.isArray(paid?.allowedUids)?paid.allowedUids.length:0};
  r.controlsMatchClosedRelease=digest(docs)===terms.after.controlDigest&&c?.enabled!==true&&p?.enabled!==true&&p?.paidListingAvailable!==true&&paid?.enabled!==true&&paid?.workerEnabled!==true;
 }
 const assets=require('../app-first-release/listing-offer-assets.json').files;
 r.liveAssets=[];
 for(const a of assets){
  const result=await probe(a.destination,async()=>{
   const approved=prior.assets.find(x=>x.path===a.destination);
   const expected=a.sha256||sha(git(APPROVED_ASSETS,a.source));
   const res=await fetch('https://teyza.co.za'+a.destination,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
   return assetResult(expected,approved?.expected,localAsset(path.join(ROOT,a.source)),Buffer.from(await res.arrayBuffer()),res.status,!a.sha256);
  });
  r.liveAssets.push({path:a.destination,...result});
 }
 r.releasePages=[];
 for(const [p,expected] of [
  ['/js/teyza-business-acquisition.js',prior.candidateAdminPlainSha256],
  ['/business-listing.html',terms.termsSha256],
  ...['/business-listing-pay.html','/js/enhanced-listing-web.mjs'].map(p=>[p,sha(git(CANDIDATE,'web/app-first/public'+p))])
 ]){
  const result=await probe(p,async()=>{
   const res=await fetch('https://teyza.co.za'+p,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
   return {http:res.status,match:res.ok&&sha(Buffer.from(await res.arrayBuffer()))===expected};
  });
  r.releasePages.push({path:p,...result});
 }
 r.workers=await probe('seven deployed workers',async()=>{
  const names=[...final.workers.map(w=>w.name),NEW];
  must(new Set(names).size===7&&names.every(n=>/^[A-Za-z0-9]+$/.test(n)),'Unexpected deployment journal workers.');
  return Promise.all(names.map(async n=>{
   const step=final.operations.find(o=>o.name===n);
   const f=await fn(n),x=await run(f.serviceConfig.service),source=sourceIdentity(f,n),revision=currentRevision(x);
   return {name:n,state:f.state,revision,match:step?.status===(n===NEW?'PRIVATE_WORKER_VERIFIED':'SOURCE_VERIFIED')&&revision===step.revision&&same(source,step.source)};
  }));
 });
 r.scheduler=await probe('private renewal scheduler',async()=>{
  const f=await fn(NEW),x=await run(f.serviceConfig.service),policy=await get('https://run.googleapis.com','v2','/'+f.serviceConfig.service+':getIamPolicy',{'options.requestedPolicyVersion':3});
  const expected=jobSpec(f.serviceConfig.uri,f.serviceConfig.serviceAccountEmail);
  const actual=await get('https://cloudscheduler.googleapis.com','v1','/'+expected.name);
  return {configured:checkJob(actual,expected),private:x.invokerIamDisabled!==true&&!(policy.bindings||[]).some(b=>(b.members||[]).some(m=>['allUsers','allAuthenticatedUsers'].includes(m))),originalRuntimeProof:final.scheduler.runtimeProof?.revision===currentRevision(x)&&!!final.scheduler.runtimeProof?.timestamp};
 });
 r.billingEmpty=await probe('closed billing inventory',async()=>{
  const rows=await Promise.all(['teyzaEnhancedListingBilling','teyzaEnhancedListingReferences'].map(p=>get('https://firestore.googleapis.com','v1','/'+DB+p,{pageSize:1})));
  return rows.every(x=>!(x.documents||[]).length);
 });
 r.backendDeploymentVerified=r.backend?.sourceAndRevisionMatch===true&&r.rules?.knownReviewedHash===true&&r.workers?.length===7&&r.workers.every(w=>w.match)&&r.scheduler?.configured===true&&r.scheduler?.private===true&&r.scheduler?.originalRuntimeProof===true;
 r.campaignAssetsVerified=r.liveAssets.length===5&&r.liveAssets.every(x=>x.match===true)&&r.releasePages.length===4&&r.releasePages.every(x=>x.match===true);
 r.adminReleaseVerified=r.errors.length===0&&r.backendDeploymentVerified&&r.campaignAssetsVerified&&r.hosting?.expectedVersion===true&&r.hosting?.existingFilesPreserved===true&&r.hosting?.configMatches===true&&r.scope?.operationalTeamEnabled===true&&r.scope?.manualSendersEnabled===true&&r.controlsMatchClosedRelease===true&&r.billingEmpty===true;
 r.commercialAcceptanceVerified=false;
 r.commercialActivationBlockers=['Public-store distribution and actual installed-client acceptance not verified by this tool','Applicable Apple and Google digital-listing payment policy acceptance not verified','Live paid listing pilot and final commercial terms/offer activation not verified'];
 r.status=r.adminReleaseVerified?'ADMIN_RELEASE_VERIFIED_CAMPAIGN_CLOSED':'ADMIN_RELEASE_REVIEW_REQUIRED';
 r.note='Read-only reconciliation of accepted deployment journals and live metadata/bytes; no store, legal, or live-payment approval inferred. No production writes.';
 console.log(JSON.stringify(r,null,2));
 if(!r.adminReleaseVerified)process.exitCode=2;
}
module.exports={assetResult,hostingPreserved,backendChecks};
if(require.main===module)main().catch(e=>{console.error('Readiness stopped: '+(errorInfo(e).http||errorInfo(e).code||e.message));process.exitCode=1;});
