'use strict';
// Stage A only: publish the exact CI-validated billing API, with all
// paid controls closed, no worker creation or Hosting changes. The prior
// reviewed archives and exact current function inventory are required.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath,archiveFiles}=require('./nbc-team-deployment-preview.cjs');
const {stableFunction,stableRun,stableHealth,currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {allFiles,versionName}=require('./hosting-patch.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='services/teyza-mobile-v39/',BASE='f884017df9d4d5594f9e702cb86cb1f7bc4cfebb',TERMS='3d3633e1b200f20337b1adc082da42561db3cd52',REV='teyzamobile-00070-neb',HOST='sites/'+PROJECT+'/versions/63120168b150cef2',ARCHIVE='a4808c543874f9f6070f89212a342544f8b7f9a3a23db761e8964983040c0447',RULE='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const CANDIDATE='8e0a85c522d2efc852bebf06bd7b4dacb5e76b9c',FN='projects/'+PROJECT+'/locations/us-central1/functions/teyzaMobile',API='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile';
const TARGETS=['teyzaMobile','teyzaCatalogueDraftChanged','teyzaCatalogueShopChanged','teyzaCatalogueApprovalChanged','teyzaSellerBillingChanged','teyzaPublicationRepair','teyzaShopLocationRefresh'],NEW='teyzaEnhancedListingSweep';
const DB='projects/'+PROJECT+'/databases/(default)/documents/',REGION='projects/'+PROJECT+'/locations/us-central1',MAX=64*1024*1024;
const must=(ok,m)=>{if(!ok)throw Error(m);},hash=b=>crypto.createHash('sha256').update(b).digest('hex'),canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x),digest=v=>hash(canon(v)),same=(a,b)=>canon(a)===canon(b);
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const val=d=>d?decode({mapValue:{fields:d.fields}}):null;
function entries(commit){
 const files=new Map();
 for(const row of git('ls-tree','-r','-z',commit,'--',SOURCE).toString().split('\0').filter(Boolean)){
  const m=/^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(row);must(m&&m[2].startsWith(SOURCE),'Unexpected source file mode.');
  const n=m[2].slice(SOURCE.length);must(sourcePath(n)&&!files.has(n),'Unexpected source path.');files.set(n,git('cat-file','blob',m[1]));
 }
 return archiveFiles(files,'mobile');
}
function verifyArchive(file,files){
 const tar=(...a)=>execFileSync('tar',a,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 const names=tar('-tf',file).toString().split(/\r?\n/).filter(Boolean);
 must(names.length===files.size&&new Set(names).size===names.length&&names.every(n=>files.has(n)),'Archive inventory differs.');
 for(const n of names)must(tar('-xOf',file,n).equals(files.get(n)),'Archive member differs: '+n);
}
async function pack(file,files){
 const arc=require('archiver')('zip',{zlib:{level:9}}),out=fs.createWriteStream(file,{flags:'wx',mode:0o600});
 const done=new Promise((resolve,reject)=>{out.on('close',resolve);out.on('error',reject);arc.on('error',reject);arc.on('warning',reject);});arc.pipe(out);
 for(const [n,b] of files)arc.append(b,{name:n,date:new Date('2026-12-03T00:00:00Z'),mode:0o644});
 await arc.finalize();await done;verifyArchive(file,files);
}
function unchanged(a,b){
 const strip=({revision,source,updatedAt,...v})=>v;
 must(same(strip(a),strip(b)),'API config, IAM, runtime, health, rules, Hosting, payment controls or unrelated functions changed.');
 must(a.revision!==b.revision&&!same(a.source,b.source),'No new immutable API source revision.');
}
// Cloud Functions can return identical Eventarc filters in a different
// order. Recover the original preflight hash using only a permutation of
// that exact array; all filter values and every other field remain strict.
// Never replace the original preflight fingerprint with a fresh baseline.
function compareFunctionConfig(fn,expected){
 const config=stableFunction(fn);
 if(digest(config)===expected)return 'exact';
 const filters=config.eventTrigger?.eventFilters;
 if(!Array.isArray(filters)||filters.length<2||filters.length>7)return 'different';
 const candidate=structuredClone(config);
 const ordered=[];
 const used=new Set();
 function find(){
  if(ordered.length===filters.length){
   candidate.eventTrigger.eventFilters=ordered;
   return digest(candidate)===expected;
  }
  for(let i=0;i<filters.length;i++){
   if(used.has(i))continue;
   used.add(i);ordered.push(filters[i]);
   if(find())return true;
   ordered.pop();used.delete(i);
  }
  return false;
 }
 return find()?'filter_order_only':'different';
}
function sourcePatch(storageSource){
 must(storageSource&&typeof storageSource.bucket==='string'&&/^[a-z0-9][a-z0-9._-]{2,222}$/.test(storageSource.bucket)&&typeof storageSource.object==='string'&&storageSource.object.length>0,'Invalid upload storage source.');
 return {name:FN,buildConfig:{source:{storageSource}}};
}
async function main(){
 const [mode,expected,confirmation]=process.argv.slice(2);
 must((mode==='--deploy-api'&&confirmation==='--confirm-closed-payment-api-only'||mode==='--rollback-api'&&confirmation==='--confirm-restore-original-api')&&process.argv.length===5&&expected===CANDIDATE,'Use --deploy-api '+CANDIDATE+' --confirm-closed-payment-api-only, or --rollback-api with --confirm-restore-original-api.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected Firebase environment override.');
 must(!git('status','--porcelain','--untracked-files=no').toString().trim(),'Use clean tracked source.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(git('diff','--name-only',CANDIDATE,head).toString().split(/\r?\n/).filter(Boolean).every(n=>['tools/admin-release/paid-listing-api-release.cjs','tools/admin-release/paid-listing-api-release.test.cjs'].includes(n)),'Reviewed runtime or other source changed.');
 const ci=JSON.parse(execFileSync('gh',['api','repos/Gatcheni2025/Business-lift/actions/runs/47129079684'],{cwd:ROOT,encoding:'utf8',maxBuffer:8*1024*1024}));
 must(ci.head_sha===CANDIDATE&&ci.name==='Teyza operations admin R319'&&ci.status==='completed'&&ci.conclusion==='success','Required exact runtime CI unavailable.');
 const preflightFolder=path.join(ROOT,'paid-listing-preflight-'+CANDIDATE.slice(0,12)),pre=JSON.parse(fs.readFileSync(path.join(preflightFolder,'preflight.json'),'utf8'));
 must(pre.status==='PAID_LISTING_DEPLOYMENT_PREFLIGHT_READ_ONLY'&&pre.sourceCommit===CANDIDATE&&pre.baseline===BASE&&pre.termsHosting===HOST&&pre.productionWrites===0&&pre.existingFunctions===49&&pre.unrelatedFunctions===42&&pre.newWorkerExists===false&&pre.targets.length===7&&TARGETS.every(n=>pre.targets.some(t=>t.entry===n)),'Original verified seven-function preflight required.');
 for(const t of pre.targets){
  must(/^prior-[A-Za-z0-9]+\.zip$/.test(t.rollbackArchive)&&hash(fs.readFileSync(path.join(preflightFolder,t.rollbackArchive)))===t.sourceSha256,'Original archive changed: '+t.entry);
 }
 const oldMobile=pre.targets.find(t=>t.entry==='teyzaMobile');
 must(oldMobile.sourceSha256===ARCHIVE&&oldMobile.revision===REV,'Original mobile archive differs.');
 const prior=JSON.parse(fs.readFileSync(path.join(ROOT,'nbc-voucher-autofill-release-f884017df9d4','deployment.json'),'utf8')),terms=JSON.parse(fs.readFileSync(path.join(ROOT,'commercial-terms-release-3d3633e1b200','publication.json'),'utf8'));
 must(prior.status==='NBC_VOUCHER_AUTOFILL_RELEASE_VERIFIED'&&prior.sourceCommit===BASE&&prior.candidateArchiveSha256===ARCHIVE&&prior.after?.revision===REV,'Verified autofill journal required.');
 must(terms.status==='COMMERCIAL_TERMS_PUBLISHED_VERIFIED'&&terms.sourceCommit===TERMS&&terms.after?.hosting===HOST&&terms.after.revision===REV&&same(terms.after.source,prior.after.source)&&terms.publicCampaignEnabled===false,'Verified terms publication journal required.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const make=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fn=make('https://cloudfunctions.googleapis.com','v2'),run=make('https://run.googleapis.com','v2'),rules=make('https://firebaserules.googleapis.com'),fire=make('https://firestore.googleapis.com'),scheduler=make('https://cloudscheduler.googleapis.com');
 const get=(client,p,q)=>client.request({method:'GET',path:'/'+p,queryParams:q,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const maybe=async(client,p)=>{try{return await get(client,p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const controlPaths=['teyzaNbcControl/registrationInvitations','teyzaNbcControl/scope','teyzaNbcControl/manualSenders','teyzaEnhancedListingControl/rollout'];
 async function protectedState(){
  const [docs,release,channel]=await Promise.all([Promise.all(controlPaths.map(p=>maybe(fire,DB+p))),get(rules,'projects/'+PROJECT+'/releases/cloud.firestore'),cli.hosting('GET','/sites/'+PROJECT+'/channels/live')]);
  const campaign=val(docs[0]),paid=val(docs[3]);
  must(campaign?.enabled!==true&&campaign?.listingOffer?.enabled!==true&&campaign?.listingOffer?.paidListingAvailable!==true&&paid?.enabled!==true&&paid?.workerEnabled!==true,'Campaign or payment rollout already enabled; no deployment prepared.');
  must(digest(docs)===terms.after.controlDigest,'Control documents changed since terms publication.');
  must(release.rulesetName===terms.after.rules&&hash(ruleBytes(await get(rules,release.rulesetName)))===RULE,'Reviewed rules changed.');
  must(versionName(channel.release?.version?.name)===HOST,'Live Hosting changed.');
  const [billing,refs]=await Promise.all([get(fire,DB+'teyzaEnhancedListingBilling',{pageSize:1}),get(fire,DB+'teyzaEnhancedListingReferences',{pageSize:1})]);
  must(!(billing.documents||[]).length&&!(refs.documents||[]).length,'Existing paid billing or payment references require separate reconciliation.');
  return {hosting:HOST,rules:release.rulesetName,controls:digest(docs),paidRecords:0,paymentReferences:0};
 }
 const protectedBefore=await protectedState(),hostFiles=await allFiles(cli,HOST),previous=await allFiles(cli,terms.prior);
 must(hostFiles.size===177&&previous.size===176&&digest([...previous].sort())===terms.priorManifest,'Unexpected Hosting inventory.');
 for(const [n,h] of previous)must(hostFiles.get(n)===h,'Prior website file changed: '+n);
 must(hostFiles.get('/business-listing.html')===terms.termsGzipSha256,'Published terms manifest differs.');
 const hc=(await cli.hosting('GET','/'+HOST)).config||{};must(digest(hc)===terms.config,'Hosting configuration changed.');
 for(const a of [...prior.assets,{path:'/js/teyza-business-acquisition.js',expected:prior.candidateAdminPlainSha256},{path:'/business-listing.html',expected:terms.termsSha256}]){
  const response=await fetch('https://teyza.co.za'+a.path,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
  must(response.ok&&hash(Buffer.from(await response.arrayBuffer()))===a.expected,'Published asset differs: '+a.path);
 }
 must(!await maybe(fn,REGION+'/functions/'+NEW),'New listing worker already exists; review before retry.');
 must(!await maybe(scheduler,REGION+'/jobs/firebase-schedule-'+NEW+'-us-central1'),'Listing scheduler already exists; review before retry.');
 const folder=path.join(ROOT,'paid-listing-api-release-'+CANDIDATE.slice(0,12)),target=path.join(folder,'mobile.zip'),journal=path.join(folder,'deployment.json');
 const req=(client,method,p,body,queryParams)=>client.request({method,path:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 async function inventory(){
  let token,rows=[],pages=0;do{
   const r=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(token?{pageToken:token}:{})});
   must(!r.unreachable?.length&&Array.isArray(r.functions)&&++pages<=20,'Function inventory incomplete.');
   rows.push(...r.functions.map(f=>[f.name,f.updateTime,f.state]));token=r.nextPageToken;
  }while(token);
  return rows.sort((a,b)=>a[0].localeCompare(b[0]));
 }
 async function immutableHash(s){
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));u.search=new URLSearchParams({alt:'media',generation:String(s.generation)});
  const res=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
  must(res.ok&&res.body,'Live immutable source unavailable.');
  let size=0;const digest=crypto.createHash('sha256');for await(const b of res.body){size+=b.length;must(size<=MAX,'Archive exceeds audit limit.');digest.update(b);}
  must(size>0,'Empty live source archive.');return digest.digest('hex');
 }
 async function health(){
  const res=await fetch(API,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});must(res.ok,'Backend health failed.');
  const h=await res.json();must(h.ok===true&&h.version==='3.26.0'&&h.adminUsers===true&&h.adminAcquisitionOnlyUsers===true&&h.adminSessionRequired===true,'Backend readiness differs.');
  for(const action of ['ops_acquisition_list','seller_account_read','account_directory_read','ops_acquisition_listing_invitation','enhanced_listing_status','enhanced_listing_checkout','enhanced_listing_refresh','enhanced_listing_cancel']){
   const r=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,data:{}}),redirect:'error',signal:AbortSignal.timeout(30000)});
   must(r.status===401,'Unauthenticated owner/API action not denied: '+action);
  }
  return digest(stableHealth(h));
 }
 async function snapshot(){
  const f=await get(fn,FN),source=sourceIdentity(f,'teyzaMobile'),service=f.serviceConfig.service,r=await get(run,service);
  must(service===REGION+'/services/teyzamobile','Unexpected API service.');
  const all=await inventory();must(all.length===49,'Function inventory changed.');
  must(!await maybe(fn,REGION+'/functions/'+NEW)&&!await maybe(scheduler,REGION+'/jobs/firebase-schedule-'+NEW+'-us-central1'),'Payment worker appeared.');
  const current=await protectedState();must(same(current,pre.protectedBefore),'Original closed controls changed.');
  return {revision:currentRevision(r),source,updatedAt:f.updateTime,config:digest(stableFunction(f)),runtime:digest(stableRun(r)),iam:digest(policySnapshot(await get(run,service+':getIamPolicy',{'options.requestedPolicyVersion':3}))),invokerIamDisabled:r.invokerIamDisabled===true,protected:current,unrelatedFunctions:digest(all.filter(x=>x[0]!==FN)),health:await health()};
 }
 const save=(record,first=false)=>fs.writeFileSync(journal,JSON.stringify(record,null,2),{mode:0o600,...(first?{flag:'wx'}:{})});
 const live=await snapshot();
 async function update(bytes,baseline,record,rollback=false){
  const upload=await req(fn,'POST',REGION+'/functions:generateUploadUrl',{environment:'GEN_2'}),u=new URL(upload.uploadUrl||'');
  must(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com')),'Unexpected source upload destination.');
  must((await fetch(u,{method:'PUT',headers:{'Content-Type':'application/zip'},body:bytes,redirect:'error',signal:AbortSignal.timeout(180000)})).ok,'Source upload failed.');
  must(same(await snapshot(),baseline),'Production changed before source patch.');
  record.status=rollback?'API_ROLLBACK_STARTED':'API_SOURCE_UPDATE_STARTED';save(record);
  let op=await req(fn,'PATCH',FN,sourcePatch(upload.storageSource),{updateMask:'buildConfig.source'});
  must(typeof op.name==='string'&&/^projects\/[^/]+\/locations\/us-central1\/operations\/[^/]+$/.test(op.name),'Unexpected source operation. Inspect journal.');
  record.operation=op.name;save(record);
  const began=Date.now();while(!op.done){must(Date.now()-began<25*60*1000,'Operation pending. Inspect journal; never retry uncertain update.');await new Promise(r=>setTimeout(r,5000));op=await get(fn,op.name);}
  must(!op.error,'Source update failed. Inspect journal.');
  const after=await snapshot();record.operationAfter=after;save(record);unchanged(baseline,after);
  must(await immutableHash(after.source)===hash(bytes),'Deployed source archive differs.');
  record.status=rollback?'PAID_LISTING_API_ROLLED_BACK':'PAID_LISTING_API_DEPLOYED_DISABLED_VERIFIED';record.after=after;save(record);
  return after;
 }
 if(mode==='--rollback-api'){
  const record=JSON.parse(fs.readFileSync(journal,'utf8'));
  must(record.status==='PAID_LISTING_API_DEPLOYED_DISABLED_VERIFIED'&&record.sourceCommit===CANDIDATE&&same(live,record.after)&&await immutableHash(live.source)===record.candidateArchiveSha256,'Exact verified staged API required for rollback.');
  const bytes=fs.readFileSync(path.join(preflightFolder,oldMobile.rollbackArchive));must(hash(bytes)===ARCHIVE,'Rollback archive differs.');
  await update(bytes,live,record,true);console.log(JSON.stringify({status:record.status,revision:record.after.revision,paidCheckoutEnabled:false,otherFunctionsUnchanged:true},null,2));return;
 }
 must(live.revision===REV&&same(live.source,oldMobile.source)&&live.config===oldMobile.config&&live.runtime===oldMobile.runtime&&live.iam===oldMobile.iam&&await immutableHash(live.source)===ARCHIVE,'API differs from verified source preflight.');
 must(digest(await inventory())===pre.inventoryDigest,'Original function inventory changed.');
 // Confirm all seven exact existing configurations before stage A; none of
 // the six older publication/refresh workers are changed by this command.
 for(const t of pre.targets){
  const f=await get(fn,REGION+'/functions/'+t.entry),s=sourceIdentity(f,t.entry),r=await get(run,f.serviceConfig.service);
  const configMatch=compareFunctionConfig(f,t.config);
  const checks={source:same(s,t.source),revision:currentRevision(r)===t.revision,config:configMatch!=='different',runtime:digest(stableRun(r))===t.runtime,iam:digest(policySnapshot(await get(run,f.serviceConfig.service+':getIamPolicy',{'options.requestedPolicyVersion':3})))===t.iam};
  console.log(JSON.stringify({function:t.entry,checks,configMatch,valuesRedacted:true}));
  const changed=Object.keys(checks).filter(k=>!checks[k]);
  must(changed.length===0,'Reviewed function changed: '+t.entry+' ('+changed.join(', ')+')');
 }
 must(!fs.existsSync(folder),'Existing API release folder: inspect journal, do not repeat.');
 fs.mkdirSync(folder);await pack(target,entries(CANDIDATE));
 const bytes=fs.readFileSync(target),record={status:'API_ARCHIVE_VERIFIED',sourceCommit:CANDIDATE,project:PROJECT,before:live,candidateArchiveSha256:hash(bytes),priorArchiveSha256:ARCHIVE,preflight:preflightFolder,checkoutPublished:false,publicCampaignEnabled:false,workerCreated:false,messagesSent:0,paymentsInitiated:0};
 save(record,true);const after=await update(bytes,live,record);
 console.log(JSON.stringify({status:record.status,sourceCommit:CANDIDATE,revision:after.revision,otherFunctionsUnchanged:48,hosting:HOST,rulesUnchanged:true,pilotAndPaymentControlsUnchanged:true,checkoutPublished:false,paidCheckoutEnabled:false,publicCampaignEnabled:false,workerCreated:false,paymentsInitiated:0,messagesSent:0,journal},null,2));
}
module.exports={unchanged,sourcePatch,compareFunctionConfig};
if(require.main===module)main().catch(e=>{console.error('Paid listing API release stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; inspect any release journal before retrying.');process.exitCode=1;});
