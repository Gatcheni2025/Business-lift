'use strict';
// Personalise initial NBC introductions. Only teyzaMobile and Admin assets.
// Preserve national billing worker, modern checkout and all commercial controls.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process'),zlib=require('node:zlib');
const {connect,PROJECT,errorInfo,retryable}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath,archiveFiles}=require('./nbc-team-deployment-preview.cjs');
const {stableFunction,stableRun,stableHealth,currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {versionName,allFiles,preserved,aliases}=require('./hosting-patch.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {commercialControlChecks,NATIONAL_SENDERS,readWithRetry}=require('./nbc-commercial-launch-preflight.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite'),P=require('../../services/teyza-mobile-v39/nbc-pilot-access'),N=require('../../services/teyza-mobile-v39/nbc-management');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='services/teyza-mobile-v39/',BASE='62bd21a5607fe43ff9002ade25b3e593158fb1cb',CANDIDATE='7fcabca3d0de5fa8d09807643e0b1bb5a004677a';
const REGION='projects/'+PROJECT+'/locations/us-central1',DB='projects/'+PROJECT+'/databases/(default)/documents',FN=REGION+'/functions/teyzaMobile',WORKER=REGION+'/functions/teyzaEnhancedListingSweep',HOST='sites/'+PROJECT+'/versions/46c2db37ba3259d1',RULE='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63',MAX=64*1024*1024;
const FOLDER=path.join(ROOT,'locality-introduction-release-'+CANDIDATE.slice(0,12)),JOURNAL=path.join(FOLDER,'deployment.json'),HOST_JOURNAL=path.join(FOLDER,'publication.json'),PAID_JOURNAL=path.join(FOLDER,'paid-activation.json');
const E=require('../../services/teyza-mobile-v39/enhanced-listing-paystack'),L=require('../../services/teyza-mobile-v39/listing-payment-policy'),{durablePassed}=require('./nbc-commercial-launch-preflight.cjs');
const must=(ok,m)=>{if(!ok)throw Error(m);},sha=b=>crypto.createHash('sha256').update(b).digest('hex'),canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x),same=(a,b)=>canon(a)===canon(b),digest=v=>sha(canon(v));
const val=d=>d?decode({mapValue:{fields:d.fields}}):null;
const git=(...args)=>execFileSync('git',args,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const load=p=>JSON.parse(fs.readFileSync(path.isAbsolute(p)?p:path.join(ROOT,p),'utf8'));
const save=(file,record,first=false)=>fs.writeFileSync(file,JSON.stringify(record,null,2),{mode:0o600,...(first?{flag:'wx'}:{})});
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const email=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const sourceChanges=['nbc-registration-invite.js','nbc-registration-invite.test.js'].map(n=>SOURCE+n).sort();
function encode(v){
 if(typeof v==='boolean')return {booleanValue:v};
 if(typeof v==='string')return {stringValue:v};
 if(Number.isSafeInteger(v))return {integerValue:String(v)};
 if(Array.isArray(v))return {arrayValue:{values:v.map(encode)}};
 if(v&&typeof v==='object')return {mapValue:{fields:Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)]))}};
 throw Error('Unexpected acceptance value.');
}
function sourcePatch(storageSource,name=FN){
 must(name===FN,'Unexpected deployment target.');
 must(storageSource&&typeof storageSource.bucket==='string'&&/^[a-z0-9][a-z0-9._-]{2,222}$/.test(storageSource.bucket)&&typeof storageSource.object==='string'&&storageSource.object.length>0,'Invalid upload storage source.');
 return {name,buildConfig:{source:{storageSource}}};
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
 verifyArchive(file,files);
}
function verifyArchive(file,files){
 const tar=(...args)=>execFileSync('tar',args,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 const names=tar('-tf',file).toString().split(/\r?\n/).filter(Boolean);
 must(names.length===files.size&&new Set(names).size===names.length&&names.every(n=>files.has(n)),'Source archive inventory differs.');
 for(const n of names)must(tar('-xOf',file,n).equals(files.get(n)),'Source archive member differs: '+n);
}
// Only unused upload reservations and uploads may be retried. Never retry PATCH.
function checkpointCanResume(record){
 return record?.status==='LOCALITY_ARCHIVE_VERIFIED'&&record.sourceCommit===CANDIDATE&&record.project===PROJECT&&record.before&&typeof record.before==='object'&&/^[a-f0-9]{64}$/.test(record.candidateArchiveSha256||'')&&/^[a-f0-9]{64}$/.test(record.rollbackArchiveSha256||'')&&!Object.hasOwn(record,'operation')&&!Object.hasOwn(record,'operationAfter')&&!Object.hasOwn(record,'after')&&record.messagesSent===0&&record.paymentsInitiated===0;
}
async function prepareUpload(request,send,bytes,{wait=ms=>new Promise(r=>setTimeout(r,ms)),log=console.log}={}){
 for(let attempt=1;attempt<=4;attempt++){
  try{
   const upload=await request(),u=new URL(upload.uploadUrl||'');
   must(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com')),'Unexpected upload destination.');
   sourcePatch(upload.storageSource);
   const r=await send(u,bytes);
   if(!r.ok){
    const e=Error('Source archive upload returned HTTP '+r.status);e.context={response:{statusCode:r.status}};throw e;
   }
   return upload.storageSource;
  }catch(e){
   const info=errorInfo(e);
   const transient=retryable(info)||info.http===null&&(e?.name==='TimeoutError'||e?.name==='AbortError'||e?.message==='fetch failed');
   const detail=info.http!==null?'HTTP '+info.http:info.code||(transient?'network request interrupted':null);
   if(!transient||attempt===4){
    throw Error(detail?'Source preparation stopped ('+detail+'). The source update has not started; the archive checkpoint is retained.':e.message,{cause:e});
   }
   log('SOURCE UPLOAD RETRY '+(attempt+1)+'/4 ('+detail+'); no source update started.');
   await wait(1000*2**(attempt-1));
  }
 }
}
// Read failures may be retried; no mutation is replayed by this wrapper.
// This also covers the Hosting file inventory and operation polling.
function retryRead(label,fn,options={}){
 return readWithRetry(label,fn,{attempts:4,...options});
}
function withHostingReadRetries(client,options={}){
 return {...client,hosting(method,p,body,queryParams){
  const request=()=>client.hosting(method,p,body,queryParams);
  if(method!=='GET')return request();
  const label=p.endsWith('/channels/live')?'live channel':p.endsWith('/files')?'file inventory':p.includes('/operations/')?'operation status':'version metadata';
  return retryRead('Firebase Hosting '+label,request,options);
 }};
}
function expectResponse(r,status,label){
 if(r.status===status||(status===null&&r.ok))return r;
 const e=Error(label+' returned HTTP '+r.status);
 e.readHttpStatus=r.status;throw e;
}
async function verifiedPublicFile(p,expected,query='localityVerify'){
 return retryRead('Public file '+p,async()=>{
  const u=new URL(p,'https://teyza.co.za');u.searchParams.set(query,expected.slice(0,12));
  const r=expectResponse(await fetch(u,{cache:'no-store',redirect:'follow',signal:AbortSignal.timeout(60000)}),null,'Public file');
  must(new URL(r.url).origin===u.origin&&sha(Buffer.from(await r.arrayBuffer()))===expected,'Published source differs: '+p);
 });
}
async function verifyModernBaseline(cli,modern,j){
 // Repeat the same exact journal, inventory, ServingConfig and public-byte
 // checks as verifyLiveModern, but with individual safe read retries.
 const files=modern.bundle(ROOT);
 must(versionName((await cli.hosting('GET','/sites/'+PROJECT+'/channels/live')).release?.version?.name)===j.candidate,'Modern checkout no longer matches live Hosting.');
 const before=await allFiles(cli,j.prior),after=await allFiles(cli,j.candidate);
 must(before.size===179&&[...files.keys()].every(p=>before.has(p)),'Unexpected original Hosting inventory.');
 preserved(before,after,files);
 const config=async v=>(await cli.hosting('GET','/'+v)).config||{};
 must(same(await config(j.prior),await config(j.candidate)),'Modern checkout changed ServingConfig.');
 for(const p of ['/pay','/ads/',...files.keys()]){
  const f=files.get(p==='/pay'?'/pay.html':p==='/ads/'?'/ads/index.html':p);
  await verifiedPublicFile(p,f.plain,'checkoutDesignVerify');
 }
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
 must(process.argv.length===3&&process.argv[2]==='--publish-locality','Use --publish-locality.');
 must(PROJECT==='business-lift-3c19c','Wrong project.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected Firebase override: '+k);
 must(!git('status','--porcelain','--untracked-files=no').toString().trim(),'Tracked checkout changes present.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(git('merge-base',CANDIDATE,head).toString().trim()===CANDIDATE&&git('diff','--name-only',CANDIDATE,head).toString().split(/\r?\n/).filter(Boolean).every(n=>n==='tools/admin-release/locality-introduction-release.cjs'),'Exact reviewed locality source required.');
 must(same(git('diff','--name-only',BASE,CANDIDATE,'--',SOURCE).toString().split(/\r?\n/).filter(Boolean).sort(),sourceChanges),'Unexpected reviewed backend source changes.');
 const prior=load('national-listing-release-62bd21a5607f/deployment.json'),published=load('national-listing-release-62bd21a5607f/publication.json'),activation=load('complimentary-listing-launch-9e48cb4dee3a/campaign-activation.json'),final=load('paid-listing-final-infrastructure-8e0a85c522d2/deployment.json'),terms=load('commercial-terms-release-3d3633e1b200/publication.json');
 must(prior.status==='NATIONAL_BACKENDS_VERIFIED'&&prior.project===PROJECT&&prior.sourceCommit===BASE&&prior.after?.revision==='teyzamobile-00077-may'&&prior.after?.worker?.revision==='teyzaenhancedlistingsweep-00002-gur'&&prior.workerRuntimeProof?.revision===prior.after.worker.revision&&published.status==='NATIONAL_TERMS_VERIFIED'&&published.sourceCommit===BASE&&published.candidate==='sites/'+PROJECT+'/versions/9f6755e96e3bb9ee'&&activation.status==='COMPLIMENTARY_CAMPAIGN_ACTIVE'&&final.status==='PAID_LISTING_INFRASTRUCTURE_LIVE_DISABLED_VERIFIED'&&terms.status==='COMMERCIAL_TERMS_PUBLISHED_VERIFIED','Exact verified national release journals required.');
 const cli=withHostingReadRetries(await connect()),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const make=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fn=make('https://cloudfunctions.googleapis.com','v2'),run=make('https://run.googleapis.com','v2'),rules=make('https://firebaserules.googleapis.com'),fire=make('https://firestore.googleapis.com'),auth=make('https://identitytoolkit.googleapis.com'),scheduler=make('https://cloudscheduler.googleapis.com'),logging=make('https://logging.googleapis.com','v2');
 const req=(client,method,p,body,queryParams)=>client.request({method,path:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const get=(c,p,q)=>q?.transaction?req(c,'GET',p,undefined,q):retryRead('Production metadata '+(p.startsWith(DB)?'Firestore':p.split('/').slice(-1)[0]),()=>req(c,'GET',p,undefined,q));
 const maybe=async(c,p,q)=>{try{return await get(c,p,q);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const read=(p,tx)=>maybe(fire,DB+'/'+p,tx?{transaction:tx}:undefined);
 const controls=[I.CONTROL,P.CONTROL,N.SENDER_CONTROL,'teyzaEnhancedListingControl/rollout'];
 let expectedHost=HOST;
 const modern=require('../app-first-release/modern-checkout-release.cjs'),modernJournal=modern.reviewedJournal(ROOT);
 must(modernJournal.candidate===HOST&&modernJournal.prior===published.candidate,'Modern checkout journal differs.');
 if(fs.existsSync(HOST_JOURNAL)){
  const saved=load(HOST_JOURNAL);must(saved.status==='LOCALITY_ADMIN_VERIFIED'&&saved.prior===HOST&&saved.sourceCommit===CANDIDATE,'Existing Admin publication is uncertain. Inspect journal.');
  expectedHost=versionName(saved.candidate);
 }else{
  console.log('VERIFY live modern checkout Hosting baseline (read-only)');
  await verifyModernBaseline(cli,modern,modernJournal);
 }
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
  return retryRead('Immutable deployed source archive',async()=>{
   const res=expectResponse(await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)}),null,'Immutable source');
   must(res.body,'Live immutable source unavailable.');
   let size=0,parts=[];for await(const b of res.body){size+=b.length;must(size<=MAX,'Archive exceeds limit.');parts.push(Buffer.from(b));}
   must(size>0,'Empty source archive.');return Buffer.concat(parts);
  });
 }
 async function health(){
  const u='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile';
  const h=await retryRead('Backend health',async()=>{
   const res=expectResponse(await fetch(u,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)}),null,'Backend health');
   return res.json();
  });must(h.ok===true&&h.version==='3.26.0'&&h.adminUsers===true&&h.adminAcquisitionOnlyUsers===true&&h.adminSessionRequired===true,'Backend readiness differs.');
  for(const action of ['ops_acquisition_list','ops_acquisition_listing_invitation','seller_account_read','enhanced_listing_checkout']){
   // These deliberately unauthenticated probes cannot authorise a write.
   await retryRead('Unauthenticated denial '+action,async()=>{
    const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,data:{}}),redirect:'error',signal:AbortSignal.timeout(30000)});
    expectResponse(r,401,'Unauthenticated action denial: '+action);
   });
  }
  return digest(stableHealth(h));
 }
 async function workerSnapshot(){
  const f=await get(fn,WORKER),source=sourceIdentity(f,'teyzaEnhancedListingSweep'),service=f.serviceConfig.service,r=await get(run,service),policy=await get(run,service+':getIamPolicy',{'options.requestedPolicyVersion':3});
  must(r.invokerIamDisabled!==true&&!(policy.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'Renewal worker must remain private.');
  must(f.buildConfig.entryPoint==='teyzaEnhancedListingSweep'&&f.serviceConfig.timeoutSeconds===540&&f.serviceConfig.maxInstanceCount===1&&f.serviceConfig.maxInstanceRequestConcurrency===1,'Renewal worker configuration changed.');
  return {revision:currentRevision(r),source,service,updatedAt:f.updateTime,config:digest(stableFunction(f)),runtime:digest(stableRun(r)),iam:digest(policySnapshot(policy)),invokerIamDisabled:r.invokerIamDisabled===true};
 }
 async function noBillingRecords(){
  const existing=await Promise.all([get(fire,DB+'/'+E.ROOT,{pageSize:1}),get(fire,DB+'/'+E.REFS,{pageSize:1})]);
  must(existing.every(x=>!(x.documents||[]).length),'Existing paid records require reconciliation before this first national rollout.');
 }
 async function snapshot(){
  const f=await get(fn,FN),source=sourceIdentity(f,'teyzaMobile'),service=f.serviceConfig.service;
  must(service===REGION+'/services/teyzamobile','Unexpected API service.');
  const r=await get(run,service),all=await inventory();
  return {revision:currentRevision(r),source,updatedAt:f.updateTime,config:digest(stableFunction(f)),runtime:digest(stableRun(r)),iam:digest(policySnapshot(await get(run,service+':getIamPolicy',{'options.requestedPolicyVersion':3}))),invokerIamDisabled:r.invokerIamDisabled===true,protected:await protectedState(),unrelatedFunctions:digest(all.filter(x=>x[0]!==FN)),otherFunctions:digest(all.filter(x=>x[0]!==FN&&x[0]!==WORKER)),worker:await workerSnapshot(),health:await health()};
 }
 console.log('VERIFY active complimentary campaign, modern checkout and national billing worker');
 await noBillingRecords();
 let record;
 if(fs.existsSync(JOURNAL)){
  record=load(JOURNAL);
  if(checkpointCanResume(record)){
   must(!fs.existsSync(HOST_JOURNAL),'Unexpected Admin publication journal; inspect before resuming.');
   const live=await snapshot();
   must(same(live,record.before),'Production changed since the verified archive checkpoint. No retry performed.');
   must(live.revision===prior.after.revision&&same(live.worker,prior.after.worker)&&live.protected.workerSchedule===prior.after.protected.workerSchedule,'Original national backend or worker differs.');
   const target=path.join(FOLDER,'mobile.zip'),rollback=path.join(FOLDER,'rollback-mobile.zip');
   must(sha(fs.readFileSync(target))===record.candidateArchiveSha256,'Saved candidate archive differs.');
   must(sha(fs.readFileSync(rollback))===record.rollbackArchiveSha256&&record.rollbackArchiveSha256===prior.candidateArchiveSha256&&sha(await immutableBytes(live.source))===record.rollbackArchiveSha256,'Saved rollback or deployed original archive differs.');
   must(sha(await immutableBytes(live.worker.source))===prior.workerArchiveSha256,'National worker archive differs.');
   verifyArchive(target,entries(CANDIDATE));
   console.log('RESUME LOCALITY_ARCHIVE_VERIFIED - original backend, archives, Hosting and payment controls unchanged');
  }else{
   must(record.status==='LOCALITY_BACKEND_VERIFIED'&&record.sourceCommit===CANDIDATE&&record.project===PROJECT,'Existing deployment is uncertain. Inspect journal; never repeat source patch.');
   const live=await snapshot();
   for(const k of ['revision','source','updatedAt','config','runtime','iam','invokerIamDisabled','unrelatedFunctions','otherFunctions','worker'])must(same(live[k],record.after[k]),'Verified deployment changed: '+k);
   must(sha(await immutableBytes(live.source))===record.candidateArchiveSha256,'Deployed source archive differs.');
  }
 }else{
  must(!fs.existsSync(FOLDER),'Release folder exists without a verified journal; inspect before retry.');
  const live=await snapshot();
  for(const k of ['revision','source','updatedAt','config','runtime','iam','invokerIamDisabled','unrelatedFunctions'])must(same(live[k],prior.after[k]),'Original API differs: '+k);
  must(live.protected.workerSchedule===prior.after.protected.workerSchedule,'Existing worker schedule changed.');
  must(same(live.worker,prior.after.worker)&&sha(await immutableBytes(live.worker.source))===prior.workerArchiveSha256,'National private worker differs.');
  const oldBytes=await immutableBytes(live.source);must(sha(oldBytes)===prior.candidateArchiveSha256,'Original API archive differs.');
  fs.mkdirSync(FOLDER);fs.writeFileSync(path.join(FOLDER,'rollback-mobile.zip'),oldBytes,{flag:'wx',mode:0o600});
  const target=path.join(FOLDER,'mobile.zip');await pack(target,entries(CANDIDATE));const bytes=fs.readFileSync(target);
  record={status:'LOCALITY_ARCHIVE_VERIFIED',project:PROJECT,sourceCommit:CANDIDATE,before:live,candidateArchiveSha256:sha(bytes),rollbackArchiveSha256:sha(oldBytes),messagesSent:0,paymentsInitiated:0};save(JOURNAL,record,true);
 }
 if(checkpointCanResume(record)){
  const live=record.before,bytes=fs.readFileSync(path.join(FOLDER,'mobile.zip'));
  must(sha(bytes)===record.candidateArchiveSha256,'Candidate archive changed.');
  must(same(await snapshot(),live),'Production changed before source preparation.');
  console.log('UPLOAD exact reviewed source; teyzaMobile only');
  const storageSource=await prepareUpload(
   ()=>req(fn,'POST',REGION+'/functions:generateUploadUrl',{environment:'GEN_2'}),
   (u,body)=>fetch(u,{method:'PUT',headers:{'Content-Type':'application/zip'},body,redirect:'error',signal:AbortSignal.timeout(180000)}),
   bytes);
  must(same(await snapshot(),live),'Production changed before source update.');
  record.status='LOCALITY_SOURCE_UPDATE_STARTED';save(JOURNAL,record);
  let op=await req(fn,'PATCH',FN,sourcePatch(storageSource),{updateMask:'buildConfig.source'});
  must(typeof op.name==='string'&&op.name.startsWith(REGION+'/operations/'),'Unexpected source update operation.');
  record.operation=op.name;save(JOURNAL,record);const began=Date.now();
  while(!op.done){must(Date.now()-began<25*60*1000,'Operation pending; inspect journal.');await new Promise(r=>setTimeout(r,5000));op=await get(fn,op.name);}
  must(!op.error,'Source update failed; inspect journal.');
  const after=await snapshot();record.operationAfter=after;save(JOURNAL,record);
  must(after.revision!==live.revision&&!same(after.source,live.source)&&sameRuntime(live,after)&&sha(await immutableBytes(after.source))===record.candidateArchiveSha256,'Source or protected-state readback differs.');
  record.after=after;record.status='LOCALITY_BACKEND_VERIFIED';save(JOURNAL,record);
 }
 must(record.status==='LOCALITY_BACKEND_VERIFIED'&&same(record.after.worker,prior.after.worker)&&sha(await immutableBytes(record.after.worker.source))===prior.workerArchiveSha256,'Preserve the verified national billing worker.');
 console.log(JSON.stringify({status:record.status,revision:record.after.revision,workerRevision:record.after.worker.revision,sourceCommit:CANDIDATE,otherFunctionsUnchanged:49,complimentaryCampaignActive:true,paidEnrollmentEnabled:false},null,2));
 const paths=[...aliases,'/js/teyza-app-admin.js','/js/teyza-operations.js','/js/teyza-business-acquisition.js','/js/teyza-combined-coverage.mjs'];
 const managed=new Map(paths.map(p=>{
  const raw=git('show',CANDIDATE+':'+'web/teyza-admin/public/'+(aliases.includes(p)?'admin.html':p.slice(1))),bytes=zlib.gzipSync(raw,{level:9});
  return [p,{bytes,hash:sha(bytes),plain:sha(raw)}];
 }));
 async function verifyPublic(){
  for(const p of ['/admin',...paths]){
   const f=managed.get(p==='/admin'?'/admin.html':p);
   await verifiedPublicFile(p,f.plain,'sentWhatsAppVerify');
  }
 }
 if(fs.existsSync(HOST_JOURNAL)){
  const j=load(HOST_JOURNAL);
  must(j.status==='LOCALITY_ADMIN_VERIFIED'&&j.sourceCommit===CANDIDATE&&j.candidate===expectedHost,'Admin publication journal differs.');
  await verifyPublic();
 }else{
  const before=await snapshot(),old=await allFiles(cli,HOST),config=async v=>(await cli.hosting('GET','/'+v)).config||{},oldConfig=await config(HOST);
  must(old.size===179&&paths.every(p=>old.has(p)),'Expected original Admin Hosting inventory.');
  const j={status:'LOCALITY_ADMIN_CLONE_STARTED',project:PROJECT,sourceCommit:CANDIDATE,prior:HOST,files:paths};save(HOST_JOURNAL,j,true);
  console.log('PUBLISH locality-personalised invitation Admin assets only');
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
  j.status='LOCALITY_ADMIN_PUBLICATION_STARTED';save(HOST_JOURNAL,j);
  await cli.hosting('POST','/sites/'+PROJECT+'/channels/live/releases',{message:'Personalise new NBC invitations with the confirmed business locality'},{versionName:candidate});
  expectedHost=candidate;
  const after=await snapshot();must(same(after,{...before,protected:{...before.protected,hosting:candidate}}),'Protected state changed during Admin publication.');
  await verifyPublic();j.status='LOCALITY_ADMIN_VERIFIED';save(HOST_JOURNAL,j);
 }
 console.log(JSON.stringify({status:'LOCALITY_INTRODUCTION_RELEASE_VERIFIED',revision:record.after.revision,workerRevision:record.after.worker.revision,sourceCommit:CANDIDATE,hosting:expectedHost,complimentaryCampaignActive:true,paidEnrollmentEnabled:false,otherFunctionsUnchanged:49,updatedHostingFiles:paths.length,unrelatedHostingFilesUnchanged:179-paths.length,productionControlWrites:0,messagesSent:0,paymentsInitiated:0},null,2));
}
if(require.main===module)main().catch(e=>{console.error('Locality introduction release stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; inspect any release journal before retry.');process.exitCode=1;});
