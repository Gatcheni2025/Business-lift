'use strict';
// Uncontacted Google Places search and bounded, owner-opt-in paid intake.
// Deploy with payment gate closed. Activate separately only on documented store-policy evidence.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process'),zlib=require('node:zlib');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath,archiveFiles}=require('./nbc-team-deployment-preview.cjs');
const {stableFunction,stableRun,stableHealth,currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {versionName,allFiles,preserved,aliases}=require('./hosting-patch.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {commercialControlChecks,NATIONAL_SENDERS,readWithRetry}=require('./nbc-commercial-launch-preflight.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite'),P=require('../../services/teyza-mobile-v39/nbc-pilot-access'),N=require('../../services/teyza-mobile-v39/nbc-management');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='services/teyza-mobile-v39/',BASE='d1c7cdd5d2f3ad99d8329a6b552fdce1d61ca478',CANDIDATE='98a2e838818f349ca5ac76cf3cd5d76bfca149c4';
const REGION='projects/'+PROJECT+'/locations/us-central1',DB='projects/'+PROJECT+'/databases/(default)/documents',FN=REGION+'/functions/teyzaMobile',HOST='sites/'+PROJECT+'/versions/031b424949aa71ce',RULE='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63',MAX=64*1024*1024;
const FOLDER=path.join(ROOT,'registration-ready-release-'+CANDIDATE.slice(0,12)),JOURNAL=path.join(FOLDER,'deployment.json'),HOST_JOURNAL=path.join(FOLDER,'publication.json'),PAID_JOURNAL=path.join(FOLDER,'paid-activation.json');
const E=require('../../services/teyza-mobile-v39/enhanced-listing-paystack'),L=require('../../services/teyza-mobile-v39/listing-payment-policy'),{durablePassed}=require('./nbc-commercial-launch-preflight.cjs');
const must=(ok,m)=>{if(!ok)throw Error(m);},sha=b=>crypto.createHash('sha256').update(b).digest('hex'),canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x),same=(a,b)=>canon(a)===canon(b),digest=v=>sha(canon(v));
const val=d=>d?decode({mapValue:{fields:d.fields}}):null;
const git=(...args)=>execFileSync('git',args,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const load=p=>JSON.parse(fs.readFileSync(path.isAbsolute(p)?p:path.join(ROOT,p),'utf8'));
const save=(file,record,first=false)=>fs.writeFileSync(file,JSON.stringify(record,null,2),{mode:0o600,...(first?{flag:'wx'}:{})});
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const email=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const sourceChanges=['enhanced-listing-paystack.js','enhanced-listing-paystack.test.js','seller-experience.js'].map(n=>SOURCE+n).sort();
function encode(v){
 if(typeof v==='boolean')return {booleanValue:v};
 if(typeof v==='string')return {stringValue:v};
 if(Number.isSafeInteger(v))return {integerValue:String(v)};
 if(Array.isArray(v))return {arrayValue:{values:v.map(encode)}};
 if(v&&typeof v==='object')return {mapValue:{fields:Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)]))}};
 throw Error('Unexpected acceptance value.');
}
function sourcePatch(storageSource){
 must(storageSource&&typeof storageSource.bucket==='string'&&/^[a-z0-9][a-z0-9._-]{2,222}$/.test(storageSource.bucket)&&typeof storageSource.object==='string'&&storageSource.object.length>0,'Invalid upload storage source.');
 return {name:FN,buildConfig:{source:{storageSource}}};
}
function entries(commit){
 const files=new Map();
 for(const row of git('ls-tree','-r','-z',commit,'--',SOURCE).toString().split('\0').filter(Boolean)){
  const m=/^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(row);must(m&&m[2].startsWith(SOURCE),'Unexpected source mode.');
  const n=m[2].slice(SOURCE.length);must(sourcePath(n)&&!files.has(n),'Unexpected source path.');files.set(n,git('cat-file','blob',m[1]));
 }
 return archiveFiles(files,'mobile');
}
async function pack(file,files){
 const a=require('archiver')('zip',{zlib:{level:9}}),out=fs.createWriteStream(file,{flags:'wx',mode:0o600});
 const done=new Promise((resolve,reject)=>{out.on('close',resolve);out.on('error',reject);a.on('error',reject);a.on('warning',reject);});a.pipe(out);
 for(const [n,b] of files)a.append(b,{name:n,date:new Date('2026-12-04T00:00:00Z'),mode:0o644});
 await a.finalize();await done;
 const tar=(...args)=>execFileSync('tar',args,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 const names=tar('-tf',file).toString().split(/\r?\n/).filter(Boolean);
 must(names.length===files.size&&new Set(names).size===names.length&&names.every(n=>files.has(n)),'Source archive inventory differs.');
 for(const n of names)must(tar('-xOf',file,n).equals(files.get(n)),'Source archive member differs: '+n);
}
function sameRuntime(a,b){
 const strip=({revision,source,updatedAt,...v})=>v;
 return same(strip(a),strip(b));
}
// Check only legacy/paid controls; the new independent complimentary gate
// is intentionally not part of commercialOfferUnavailable after activation.
function paidControlsClosed(offer,paid){
 const c=commercialControlChecks(offer,paid);
 return c.registrationControlPresent&&c.registrationInvitationsDisabled&&c.listingOfferMapValid&&c.nonClosedOfferFlags.length===0&&!I.offerTerms(offer)&&c.paidRolloutAbsent;
}
async function main(){
 const mode=process.argv[2];must(mode==='--deploy-ready'&&process.argv.length===3||mode==='--activate-paid'&&process.argv.length===4,'Use --deploy-ready or --activate-paid <documented-store-policy-review.json>.');
 must(PROJECT==='business-lift-3c19c','Wrong project.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected Firebase override: '+k);
 must(!git('status','--porcelain','--untracked-files=no').toString().trim(),'Tracked checkout changes present.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(git('merge-base',CANDIDATE,head).toString().trim()===CANDIDATE&&git('diff','--name-only',CANDIDATE,head).toString().split(/\r?\n/).filter(Boolean).every(n=>['tools/admin-release/registration-ready-release.cjs'].includes(n)),'Reviewed runtime changed.');
 must(same(git('diff','--name-only',BASE,CANDIDATE,'--',SOURCE).toString().split(/\r?\n/).filter(Boolean).sort(),sourceChanges),'Unexpected reviewed backend source changes.');
 const prior=load('sent-voucher-workspace-release-d1c7cdd5d2f3/deployment.json'),published=load('sent-voucher-workspace-release-d1c7cdd5d2f3/admin-publication.json'),activation=load('complimentary-listing-launch-9e48cb4dee3a/campaign-activation.json'),final=load('paid-listing-final-infrastructure-8e0a85c522d2/deployment.json'),terms=load('commercial-terms-release-3d3633e1b200/publication.json');
 must(prior.status==='SENT_VOUCHER_BACKEND_VERIFIED'&&prior.project===PROJECT&&prior.sourceCommit===BASE&&prior.after?.revision==='teyzamobile-00075-mos'&&published.status==='SENT_VOUCHER_ADMIN_VERIFIED'&&published.sourceCommit===BASE&&published.candidate===HOST&&activation.status==='COMPLIMENTARY_CAMPAIGN_ACTIVE'&&final.status==='PAID_LISTING_INFRASTRUCTURE_LIVE_DISABLED_VERIFIED'&&terms.status==='COMMERCIAL_TERMS_PUBLISHED_VERIFIED','Exact verified active-campaign release journals required.');
 let review=null;
 if(mode==='--activate-paid'){
  must(fs.existsSync(JOURNAL)&&fs.existsSync(HOST_JOURNAL)&&!fs.existsSync(PAID_JOURNAL),'Deploy readiness first, or reconcile the prior activation journal.');
  const file=path.resolve(process.argv[3]),raw=fs.readFileSync(file);
  must(raw.length>0&&raw.length<128*1024,'Invalid store-policy review record.');
  const r=JSON.parse(raw.toString('utf8'));
  const valid=v=>typeof v==='string'&&v.trim().length>=3&&v.length<=1000;
  // These are the operator's actual documented policy determinations, not a
  // claim inferred from publication, generic review success or test payments.
  must(r.project===PROJECT&&r.product===L.PLAN&&r.termsVersion===L.TERMS&&r.websiteCheckoutAndInAppEnhancedProfileReviewed===true&&r.accepted===true&&valid(r.reviewedBy)&&Number.isFinite(Date.parse(r.reviewedAt))&&Date.parse(r.reviewedAt)<=Date.now(),'Documented policy acceptance of the actual paid model required.');
  for(const platform of ['apple','google']){
   const p=r[platform];
   must(p?.accepted===true&&valid(p.reviewReference)&&valid(p.appVersion)&&valid(p.decision),'Actual applicable '+platform+' store-policy decision/reference required.');
  }
  review={sha256:sha(raw),reviewedAt:r.reviewedAt,reviewedBy:r.reviewedBy,apple:r.apple.reviewReference,google:r.google.reviewReference};
  const durable=load(path.join(require('node:os').homedir(),'Teyza-Listing-Durable-Acceptance-20261203','session.json'));
  must(durablePassed(durable),'Original completed durable TEST acceptance journal required. Do not repeat any Paystack transaction.');
 }
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const make=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fn=make('https://cloudfunctions.googleapis.com','v2'),run=make('https://run.googleapis.com','v2'),rules=make('https://firebaserules.googleapis.com'),fire=make('https://firestore.googleapis.com'),auth=make('https://identitytoolkit.googleapis.com'),scheduler=make('https://cloudscheduler.googleapis.com');
 const req=(client,method,p,body,queryParams)=>client.request({method,path:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const get=(c,p,q)=>q?.transaction?req(c,'GET',p,undefined,q):readWithRetry('Production metadata '+(p.startsWith(DB)?'Firestore':p.split('/').slice(-1)[0]),()=>req(c,'GET',p,undefined,q));
 const maybe=async(c,p,q)=>{try{return await get(c,p,q);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const read=(p,tx)=>maybe(fire,DB+'/'+p,tx?{transaction:tx}:undefined);
 const controls=[I.CONTROL,P.CONTROL,N.SENDER_CONTROL,'teyzaEnhancedListingControl/rollout'];
 let expectedHost=HOST;
 if(fs.existsSync(HOST_JOURNAL)){const saved=load(HOST_JOURNAL);must(saved.status==='REGISTRATION_READY_ADMIN_VERIFIED'&&saved.prior===HOST&&saved.sourceCommit===CANDIDATE,'Existing Admin publication is uncertain. Inspect its journal.');expectedHost=versionName(saved.candidate);}
 async function protectedState(){
  const [docs,rel,channel]=await Promise.all([Promise.all(controls.map(p=>read(p))),get(rules,'projects/'+PROJECT+'/releases/cloud.firestore'),cli.hosting('GET','/sites/'+PROJECT+'/channels/live')]);
  must(paidControlsClosed(val(docs[0]),val(docs[3])),'Legacy commercial or paid enrollment controls changed.');
  must(I.directReady(val(docs[0]))&&same(val(docs[0])?.complimentaryListing,activation.offer),'The existing complimentary campaign must remain active and unchanged.');
  must(P.hasTeam(val(docs[1]))&&P.available(val(docs[1])),'Reviewed NBC team unavailable.');
  must(rel.rulesetName===terms.after.rules&&sha(ruleBytes(await get(rules,rel.rulesetName)))===RULE,'Security rules changed.');
  must(versionName(channel.release?.version?.name)===expectedHost,'Live Hosting changed.');
  const job=await get(scheduler,final.scheduler.name);
  must(final.scheduler.status==='CLOSED_RUNTIME_VERIFIED'&&job.httpTarget?.oidcToken?.serviceAccountEmail,'Existing private payment scheduler differs.');
  // Exclude volatile scheduler run times/status. Keep schedule and target.
  return {controls:digest(docs),hosting:expectedHost,rules:rel.rulesetName,workerSchedule:digest({name:job.name,schedule:job.schedule,timeZone:job.timeZone,httpTarget:job.httpTarget,retryConfig:job.retryConfig,attemptDeadline:job.attemptDeadline,state:job.state})};
 }
 async function inventory(){
  let token,rows=[],pages=0;do{
   const r=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(token?{pageToken:token}:{})});
   must(!r.unreachable?.length&&Array.isArray(r.functions)&&++pages<=20,'Function inventory incomplete.');
   rows.push(...r.functions.map(f=>[f.name,f.updateTime,f.state]));token=r.nextPageToken;
  }while(token);
  must(rows.length===50&&new Set(rows.map(x=>x[0])).size===50,'Expected reviewed 50-function inventory.');
  return rows.sort((a,b)=>a[0].localeCompare(b[0]));
 }
 async function immutableBytes(s){
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));u.search=new URLSearchParams({alt:'media',generation:String(s.generation)});
  const res=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
  must(res.ok&&res.body,'Live immutable source unavailable.');
  let size=0,parts=[];for await(const b of res.body){size+=b.length;must(size<=MAX,'Archive exceeds limit.');parts.push(Buffer.from(b));}
  must(size>0,'Empty source archive.');return Buffer.concat(parts);
 }
 async function health(){
  const u='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile';
  const res=await fetch(u,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});must(res.ok,'Backend health failed.');
  const h=await res.json();must(h.ok===true&&h.version==='3.26.0'&&h.adminUsers===true&&h.adminAcquisitionOnlyUsers===true&&h.adminSessionRequired===true,'Backend readiness differs.');
  for(const action of ['ops_acquisition_list','ops_acquisition_listing_invitation','seller_account_read','enhanced_listing_checkout']){
   const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,data:{}}),redirect:'error',signal:AbortSignal.timeout(30000)});
   must(r.status===401,'Unauthenticated action not denied: '+action);
  }
  return digest(stableHealth(h));
 }
 async function snapshot(){
  const f=await get(fn,FN),source=sourceIdentity(f,'teyzaMobile'),service=f.serviceConfig.service;
  must(service===REGION+'/services/teyzamobile','Unexpected API service.');
  const r=await get(run,service),all=await inventory();
  return {revision:currentRevision(r),source,updatedAt:f.updateTime,config:digest(stableFunction(f)),runtime:digest(stableRun(r)),iam:digest(policySnapshot(await get(run,service+':getIamPolicy',{'options.requestedPolicyVersion':3}))),invokerIamDisabled:r.invokerIamDisabled===true,protected:await protectedState(),unrelatedFunctions:digest(all.filter(x=>x[0]!==FN)),health:await health()};
 }
 console.log('VERIFY active complimentary campaign and exact previous release');
 let record;
 if(fs.existsSync(JOURNAL)){
  record=load(JOURNAL);
  must(record.status==='REGISTRATION_READY_BACKEND_VERIFIED'&&record.sourceCommit===CANDIDATE&&record.project===PROJECT,'Existing deployment is uncertain. Inspect journal; never repeat source patch.');
  const live=await snapshot();
  for(const k of ['revision','source','updatedAt','config','runtime','iam','invokerIamDisabled','unrelatedFunctions'])must(same(live[k],record.after[k]),'Verified deployment changed: '+k);
  must(sha(await immutableBytes(live.source))===record.candidateArchiveSha256,'Deployed source archive differs.');
 }else{
  must(!fs.existsSync(FOLDER),'Release folder exists without a verified journal; inspect before retry.');
  const live=await snapshot();
  for(const k of ['revision','source','updatedAt','config','runtime','iam','invokerIamDisabled','unrelatedFunctions'])must(same(live[k],prior.after[k]),'Original API differs: '+k);
  must(live.protected.workerSchedule===prior.after.protected.workerSchedule,'Existing worker schedule changed.');
  const oldBytes=await immutableBytes(live.source);must(sha(oldBytes)===prior.candidateArchiveSha256,'Original API archive differs.');
  fs.mkdirSync(FOLDER);fs.writeFileSync(path.join(FOLDER,'rollback-mobile.zip'),oldBytes,{flag:'wx',mode:0o600});
  const target=path.join(FOLDER,'mobile.zip');await pack(target,entries(CANDIDATE));const bytes=fs.readFileSync(target);
  record={status:'REGISTRATION_READY_ARCHIVE_VERIFIED',project:PROJECT,sourceCommit:CANDIDATE,before:live,candidateArchiveSha256:sha(bytes),rollbackArchiveSha256:sha(oldBytes),messagesSent:0,paymentsInitiated:0};save(JOURNAL,record,true);
  console.log('UPLOAD exact reviewed source; teyzaMobile only');
  const upload=await req(fn,'POST',REGION+'/functions:generateUploadUrl',{environment:'GEN_2'}),u=new URL(upload.uploadUrl||'');
  must(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com')),'Unexpected upload destination.');
  must((await fetch(u,{method:'PUT',headers:{'Content-Type':'application/zip'},body:bytes,redirect:'error',signal:AbortSignal.timeout(180000)})).ok,'Source upload failed.');
  must(same(await snapshot(),live),'Production changed before source update.');
  record.status='REGISTRATION_READY_SOURCE_UPDATE_STARTED';save(JOURNAL,record);
  let op=await req(fn,'PATCH',FN,sourcePatch(upload.storageSource),{updateMask:'buildConfig.source'});
  must(typeof op.name==='string'&&op.name.startsWith(REGION+'/operations/'),'Unexpected source update operation.');
  record.operation=op.name;save(JOURNAL,record);const began=Date.now();
  while(!op.done){must(Date.now()-began<25*60*1000,'Operation pending; inspect journal.');await new Promise(r=>setTimeout(r,5000));op=await get(fn,op.name);}
  must(!op.error,'Source update failed; inspect journal.');
  const after=await snapshot();record.operationAfter=after;save(JOURNAL,record);
  must(after.revision!==live.revision&&!same(after.source,live.source)&&sameRuntime(live,after)&&sha(await immutableBytes(after.source))===record.candidateArchiveSha256,'Source or protected-state readback differs.');
  record.after=after;record.status='REGISTRATION_READY_BACKEND_VERIFIED';save(JOURNAL,record);
 }
 console.log(JSON.stringify({status:record.status,revision:record.after.revision,sourceCommit:CANDIDATE,otherFunctionsUnchanged:49,complimentaryCampaignActive:true,paidEnrollmentEnabled:false},null,2));
 const paths=[...aliases,'/js/teyza-app-admin.js','/js/teyza-operations.js','/js/teyza-business-acquisition.js','/js/teyza-combined-coverage.mjs','/business-listing.html','/business-listing-pay.html'];
 const managed=new Map(paths.map(p=>{
  const raw=git('show',CANDIDATE+':'+(p.startsWith('/business-listing')?'web/app-first/public/':'web/teyza-admin/public/')+(aliases.includes(p)?'admin.html':p.slice(1))),bytes=zlib.gzipSync(raw,{level:9});
  return [p,{bytes,hash:sha(bytes),plain:sha(raw)}];
 }));
 async function verifyPublic(){
  for(const p of ['/admin',...paths]){
   const u=new URL(p,'https://teyza.co.za'),f=managed.get(p==='/admin'?'/admin.html':p);
   u.searchParams.set('sentWhatsAppVerify',CANDIDATE.slice(0,12));
   const r=await fetch(u,{cache:'no-store',redirect:'follow',signal:AbortSignal.timeout(60000)});
   must(r.ok&&new URL(r.url).origin===u.origin&&sha(Buffer.from(await r.arrayBuffer()))===f.plain,'Published Admin file differs: '+p);
  }
 }
 if(fs.existsSync(HOST_JOURNAL)){
  const j=load(HOST_JOURNAL);
  must(j.status==='REGISTRATION_READY_ADMIN_VERIFIED'&&j.sourceCommit===CANDIDATE&&j.candidate===expectedHost,'Admin publication journal differs.');
  await verifyPublic();
 }else{
  const before=await snapshot(),old=await allFiles(cli,HOST),config=async v=>(await cli.hosting('GET','/'+v)).config||{},oldConfig=await config(HOST);
  must(old.size===179&&paths.every(p=>old.has(p)),'Expected original Admin Hosting inventory.');
  const j={status:'REGISTRATION_READY_ADMIN_CLONE_STARTED',project:PROJECT,sourceCommit:CANDIDATE,prior:HOST,files:paths};save(HOST_JOURNAL,j,true);
  console.log('PUBLISH uncontacted search and eligible paid-intake information only');
  let op=await cli.hosting('POST','/sites/'+PROJECT+'/versions:clone',{sourceVersion:HOST,finalize:false});
  must(op.name,'Hosting clone operation missing.');j.operation=op.name;save(HOST_JOURNAL,j);
  const began=Date.now();while(!op.done){must(Date.now()-began<300000,'Hosting clone pending; inspect journal.');await new Promise(r=>setTimeout(r,1000));op=await cli.hosting('GET','/'+op.name.replace(/^\/+/,''));}
  must(!op.error,'Hosting clone failed.');const candidate=versionName(op.response?.name);j.candidate=candidate;save(HOST_JOURNAL,j);
  const uploaded=await cli.hosting('POST','/'+candidate+':populateFiles',{files:Object.fromEntries([...managed].map(([p,f])=>[p,f.hash]))});
  for(const h of uploaded.uploadRequiredHashes||[]){const f=[...managed.values()].find(x=>x.hash===h);must(f,'Unexpected upload hash.');await cli.upload(uploaded.uploadUrl+'/'+h,f.bytes);}
  preserved(old,await allFiles(cli,candidate),managed);must(same(await config(candidate),oldConfig),'Hosting config changed.');
  await cli.hosting('PATCH','/'+candidate,{status:'FINALIZED'},{updateMask:'status'});
  preserved(old,await allFiles(cli,candidate),managed);must(same(await config(candidate),oldConfig),'Finalized Hosting config differs.');
  must(same(before,await snapshot()),'Production changed before Admin publication.');
  j.status='REGISTRATION_READY_ADMIN_PUBLICATION_STARTED';save(HOST_JOURNAL,j);
  await cli.hosting('POST','/sites/'+PROJECT+'/channels/live/releases',{message:'Hide confirmed WhatsApp contacts and prepare limited paid listing intake'},{versionName:candidate});
  expectedHost=candidate;
  const after=await snapshot();must(same(after,{...before,protected:{...before.protected,hosting:candidate}}),'Protected state changed during Admin publication.');
  await verifyPublic();j.status='REGISTRATION_READY_ADMIN_VERIFIED';save(HOST_JOURNAL,j);
 }
 console.log(JSON.stringify({status:'UNCONTACTED_SEARCH_AND_PAID_INTAKE_READY',revision:record.after.revision,sourceCommit:CANDIDATE,hosting:expectedHost,complimentaryCampaignActive:true,paidEnrollmentEnabled:false,otherFunctionsUnchanged:49,updatedHostingFiles:paths.length,unrelatedHostingFilesUnchanged:179-paths.length,productionControlWrites:0,paymentsInitiated:0},null,2));
 if(mode!=='--activate-paid')return;
 // Nothing is charged by this operation. Reuse the actual completed TEST
 // acceptance and reviewed production infrastructure; no provider calls.
 must(review&&!fs.existsSync(PAID_JOURNAL),'Reviewed paid activation required.');
 const live=await snapshot();
 for(const k of ['revision','source','updatedAt','config','runtime','iam','invokerIamDisabled','unrelatedFunctions'])must(same(live[k],record.after[k]),'Ready backend differs: '+k);
 must(live.protected.workerSchedule===prior.after.protected.workerSchedule,'Renewal scheduler configuration differs.');
 const worker=await get(fn,REGION+'/functions/teyzaEnhancedListingSweep'),proof=final.scheduler.runtimeProof,step=final.operations.find(o=>o.name==='teyzaEnhancedListingSweep');
 must(step?.status==='PRIVATE_WORKER_VERIFIED'&&same(sourceIdentity(worker,'teyzaEnhancedListingSweep'),step.source)&&worker.serviceConfig.service.split('/').at(-1)===proof?.service,'Original private worker source differs.');
 const workerRun=await get(run,worker.serviceConfig.service),workerPolicy=await get(run,worker.serviceConfig.service+':getIamPolicy',{'options.requestedPolicyVersion':3});
 must(currentRevision(workerRun)===proof.revision&&workerRun.invokerIamDisabled!==true&&!(workerPolicy.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'Original private worker runtime/access differs.');
 const existing=await Promise.all([get(fire,DB+'/'+E.ROOT,{pageSize:1}),get(fire,DB+'/'+E.REFS,{pageSize:1})]);
 must(existing.every(x=>!(x.documents||[]).length),'Existing listing billing records require reconciliation before first intake.');
 const before=await Promise.all(controls.map(p=>read(p)));
 must(paidControlsClosed(val(before[0]),val(before[3]))&&same(val(before[0])?.complimentaryListing,activation.offer),'Existing campaign or paid gate changed.');
 const now=Date.now(),paid={enabled:true,workerEnabled:true,selfEnrollmentEnabled:true,environment:'live',termsVersion:L.TERMS,catalogPublished:true,termsPublished:true,providerAccepted:true,storePolicyReviewed:true,enrollmentNotBefore:now,allowedUids:[],reviewEvidenceSha256:review.sha256};
 must(E.canSelfEnroll(paid,'eligible_future_owner','live',now)&&!E.scope(paid,'eligible_future_owner','live',now),'Initial bounded paid intake policy differs.');
 const tx=(await req(fire,'POST',DB+':beginTransaction',{options:{readWrite:{}}})).transaction;
 must(typeof tx==='string'&&tx.length>0,'Transaction unavailable.');
 let attempted=false;
 try{
  const fresh=await Promise.all(controls.map(p=>read(p,tx)));
  must(same(before,fresh)&&paidControlsClosed(val(fresh[0]),val(fresh[3])),'Campaign or existing paid gate changed.');
  const j={status:'PAID_INTAKE_ACTIVATION_PENDING',project:PROJECT,sourceCommit:CANDIDATE,revision:record.after.revision,hosting:expectedHost,review,acceptedTestStatus:'DURABLE_LISTING_TEST_ACCEPTANCE_VERIFIED',initialCapacity:20,paid};
  save(PAID_JOURNAL,j,true);attempted=true;
  await req(fire,'POST',DB+':commit',{transaction:tx,writes:[{update:{name:DB+'/'+E.CONTROL,fields:encode(paid).mapValue.fields},currentDocument:{exists:false}}]});
  const actual=val(await read(E.CONTROL)),withoutSlots=({allowedUids,...rest})=>rest;
  must(actual&&same(withoutSlots(actual),withoutSlots(paid))&&Array.isArray(actual.allowedUids)&&actual.allowedUids.length<=20&&new Set(actual.allowedUids).size===actual.allowedUids.length&&actual.allowedUids.every(id),'Paid activation readback differs; inspect journal.');
  must(same(val(await read(I.CONTROL)),val(before[0])),'Complimentary campaign changed during paid activation.');
  j.status='R99_PAID_LISTING_INTAKE_ACTIVE';save(PAID_JOURNAL,j);
  console.log(JSON.stringify({status:j.status,revision:record.after.revision,hosting:expectedHost,checkout:'https://teyza.co.za/business-listing-pay.html',monthlyCents:L.MONTHLY,refundableVerificationCents:L.VERIFY,initialCapacity:20,eligibleNewRegistrationsFrom:new Date(now).toISOString(),enrolledOwners:actual.allowedUids.length,publicComplimentaryCampaignEnabled:true,existingBusinessesAutomaticallyEnrolled:false,productionControlWrites:1,paymentsInitiatedByRelease:0},null,2));
 }catch(e){if(!attempted){try{await req(fire,'POST',DB+':rollback',{transaction:tx});}catch{}}throw e;}
}
if(require.main===module)main().catch(e=>{console.error('Registration release stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; inspect any release journal before retry.');process.exitCode=1;});
