'use strict';
// Coordinated 1.0.53 account-directory and NBC Admin repair. Keep live campaign and commercial controls closed.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath,archiveFiles}=require('./nbc-team-deployment-preview.cjs');
const {stableFunction,stableRun,stableHealth,currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {versionName,allFiles,preserved}=require('./hosting-patch.cjs');
const P=require('../../services/teyza-mobile-v39/nbc-pilot-access');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='services/teyza-mobile-v39/';
const APP='6304202cd91a667452b2df2067b38d9627ae17c0', PREP='2c9bbc59bedf7b667fbe5906c25c487493129b77', BASELINE='2825751e324a7d7359a291170f95fa13dba0bcaa';
const OLD_REV='teyzamobile-00066-jig',OLD_HOST='sites/'+PROJECT+'/versions/532779e0cee75a3f',OLD_GENERATION='1796284786235050';
const {assertScope,adminScope,campaignClosed,ADMIN_DELTA,verifyArchive}=require('./combined-release-preflight.cjs');
const ALIASES=['/admin-review.html','/admin-sellers.html','/admin-login.html','/admin-dashboard.html','/admin/index.html','/admin-payments.html','/admin-support.html','/admin-users.html'];
const OPS_DELTA=['tools/admin-release/combined-release-deploy.cjs','tools/admin-release/combined-release-deploy.test.cjs','tools/admin-release/package.json'];
const SIGNING_RUN=47079411428,ARTIFACTS={'teyza-android-apk-qa-signed':15706831674,'teyza-android-aab-qa-signed':15705049716,'teyza-ios-release-qa-signed':15706451987};
const RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const PARENT='projects/'+PROJECT+'/locations/us-central1',FN=PARENT+'/functions/teyzaMobile',RUN=PARENT+'/services/teyzamobile',RULE='projects/'+PROJECT+'/releases/cloud.firestore',DB='projects/'+PROJECT+'/databases/(default)/documents/';
const URL='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile',MAX=64*1024*1024;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const same=(a,b)=>canonical(a)===canonical(b),fingerprint=v=>hash(canonical(v));
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
function checkCheckout(){
 const head=git('rev-parse','HEAD').toString().trim();
 must(git('merge-base',PREP,head).toString().trim()===PREP&&!git('status','--porcelain','--untracked-files=no').toString().trim(),'Exact clean deployment-tool checkout required.');
 const diff=(a,b)=>git('diff','--name-only',a,b).toString().split(/\r?\n/).filter(Boolean);
 const ops=diff(PREP,head);
 must(ops.length===OPS_DELTA.length&&OPS_DELTA.every(n=>ops.includes(n)),'Unexpected change to the signed application or deployment tooling.');
 return {head,changed:assertScope(diff(BASELINE,APP))};
}
function keep({revision,source,updatedAt,hosting,...rest}){return rest;}
function verifyPackageRecord(p,changed){
 const hashOk=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 must(p?.status==='COMBINED_PREFLIGHT_VERIFIED'&&p.project===PROJECT&&p.sourceCommit===APP&&p.toolCommit===PREP&&p.baselineCommit===BASELINE&&p.version==='1.0.53+63'&&p.signedRun===SIGNING_RUN&&same(p.signedArtifactIds,ARTIFACTS)&&p.before?.revision===OLD_REV&&p.before.hosting===OLD_HOST&&p.before.source?.generation===OLD_GENERATION&&p.before.rules?.sha256===RULE_HASH&&hashOk(p.priorArchiveSha256)&&hashOk(p.candidateArchiveSha256)&&Number.isSafeInteger(p.candidateFiles)&&p.candidateFiles>0&&Number.isSafeInteger(p.priorFiles)&&p.priorFiles>0&&Number.isSafeInteger(p.hostingFileCount)&&p.hostingFileCount>=5&&hashOk(p.hostingManifestSha256)&&hashOk(p.hostingConfigSha256)&&same(p.reviewedDelta,changed)&&p.nationalGeographyCertified===false&&p.existingReviewedProvincePolicyPreserved===true&&p.productionWrites===0&&p.messagesSent===0&&p.campaignActivated===false&&p.storeReleaseAuthorized===false,'Preflight does not match signed combined release.');
 const managed=ADMIN_DELTA.map(n=>n.slice('web/teyza-admin/public'.length)),paths=p.managed?.map(x=>x.path);
 must(Array.isArray(paths)&&new Set(paths).size===paths.length&&managed.every(n=>paths.includes(n))&&paths.every(n=>managed.includes(n)||ALIASES.includes(n)),'Unexpected Admin publication paths.');
 must(Array.isArray(p.campaignAssets)&&p.campaignAssets.length===5&&new Set(p.campaignAssets.map(x=>x.path)).size===5&&p.campaignAssets.every(x=>x.http===200&&hashOk(x.expected)&&hashOk(x.actual)&&x.match===(x.expected===x.actual)),'Campaign baseline missing.');
}
function signedEvidence(run,artifacts){
 must(run?.id===SIGNING_RUN&&run.head_sha===APP&&run.event==='workflow_dispatch'&&run.status==='completed'&&run.conclusion==='success'&&run.path==='.github/workflows/teyza-mobile-release.yml','Exact signed QA workflow is not successful.');
 must(Array.isArray(artifacts)&&Object.entries(ARTIFACTS).every(([name,id])=>artifacts.some(a=>a.name===name&&a.id===id&&a.expired===false&&a.size_in_bytes>0)),'Expected signed APK, AAB or IPA unavailable.');
}
function sourcePatch(storage){
 must(typeof storage?.bucket==='string'&&/^[a-z0-9][a-z0-9._-]{2,222}$/.test(storage.bucket)&&typeof storage.object==='string'&&storage.object.length>0,'Invalid source storage destination.');
 return {name:FN,buildConfig:{source:{storageSource:storage}}};
}
function verifySnapshot(before,after,{sourceChanged=false,hostingChanged=false}={}){
 must(same(keep(before),keep(after)),'Preserved backend configuration, controls, rules, health or unrelated functions changed.');
 must(sourceChanged?after.revision!==before.revision&&after.source.generation!==before.source.generation:after.revision===before.revision&&same(after.source,before.source)&&after.updatedAt===before.updatedAt,'Unexpected backend revision or source change.');
 must(hostingChanged?after.hosting!==before.hosting:after.hosting===before.hosting,'Unexpected Hosting version change.');
}
function trackedFiles(commit){
 must([APP,BASELINE].includes(commit),'Unexpected source comparison commit.');
 const out=new Map();
 for(const row of git('ls-tree','-r','-z',commit,'--',SOURCE).toString().split('\0').filter(Boolean)){
  const m=/^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(row);
  must(m&&m[2].startsWith(SOURCE),'Unexpected source entry.');
  const n=m[2].slice(SOURCE.length);must(sourcePath(n)&&!out.has(n),'Unsafe source path.');
  out.set(n,git('cat-file','blob',m[1]));
 }
 must(['index.js','index.admin-only.js','package.json','package-lock.json','nbc-registration-invite.js','listing-credit.js'].every(n=>out.has(n)),'Incomplete reviewed source.');
 return out;
}
function files(commit=APP){return archiveFiles(trackedFiles(commit),'mobile');}
function checkedPackage(folder,p){
 const target=path.join(folder,'mobile.zip'),bytes=fs.readFileSync(target),entries=files();
 must(bytes.length>0&&bytes.length<=MAX&&hash(bytes)===p.candidateArchiveSha256,'Prepared backend archive checksum mismatch.');
 must(verifyArchive(target,entries)===p.candidateFiles,'Prepared archive count differs.');
 const backup=path.join(folder,'prior-mobile.zip'),prior=fs.readFileSync(backup);
 must(hash(prior)===p.priorArchiveSha256&&verifyArchive(backup,files(BASELINE))===p.priorFiles,'Saved rollback archive differs from baseline.');
 const managed=new Map();
 for(const row of p.managed){
  const dest=row.path,source='web/teyza-admin/public'+(ALIASES.includes(dest)?'/admin.html':dest);
  must(row.source===source,'Unexpected Admin source path.');
  const raw=git('show',APP+':'+source),prior=git('show',BASELINE+':'+source),gzip=fs.readFileSync(path.join(folder,'admin',dest.slice(1)+'.gz'));
  must(hash(raw)===row.candidatePlainSha256&&hash(prior)===row.priorPlainSha256&&hash(gzip)===row.candidateGzipSha256&&zlib.gunzipSync(gzip,{maxOutputLength:MAX}).equals(raw),'Prepared Admin bytes differ: '+dest);
  managed.set(dest,{hash:hash(gzip),bytes:gzip,plainHash:hash(raw),priorHash:hash(prior)});
 }
 return {bytes,managed,prior};
}
function gh(...args){return JSON.parse(execFileSync('gh',['api',...args],{cwd:ROOT,maxBuffer:8*1024*1024,encoding:'utf8',stdio:['ignore','pipe','pipe']}));}
function checkCi(head){
 const root='repos/Gatcheni2025/Business-lift/actions/';
 signedEvidence(gh(root+'runs/'+SIGNING_RUN),gh(root+'runs/'+SIGNING_RUN+'/artifacts').artifacts);
 const runs=gh('-X','GET',root+'runs','-f','head_sha='+head,'-f','event=pull_request','-f','per_page=50').workflow_runs||[];
 must(runs.some(r=>r.head_sha===head&&r.name==='Teyza operations admin R319'&&r.status==='completed'&&r.conclusion==='success'),'Deployment-tool Admin CI has not passed on the exact tool commit.');
 const appRuns=gh('-X','GET',root+'runs','-f','head_sha='+APP,'-f','event=pull_request','-f','per_page=50').workflow_runs||[];
 for(const id of [47074958032,47074958354,47074958085,47074958146,47074958068])must(appRuns.some(r=>r.id===id&&r.head_sha===APP&&r.status==='completed'&&r.conclusion==='success'),'A required signed-source application validation has not passed.');
}
async function main(){
 const [mode,folderArg,confirm]=process.argv.slice(2);
 must(mode==='--check'&&process.argv.length===4||mode==='--deploy'&&process.argv.length===5&&confirm==='--confirm-account-admin-only-no-national-expansion'||mode==='--rollback'&&process.argv.length===5&&confirm==='--confirm-restore-reviewed-baseline','Use --check <preflight folder>, --deploy <preflight folder> --confirm-account-admin-only-no-national-expansion, or --rollback <preflight folder> --confirm-restore-reviewed-baseline.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const {head,changed}=checkCheckout(),folder=path.resolve(folderArg),p=JSON.parse(fs.readFileSync(path.join(folder,'preflight.json'),'utf8'));
 verifyPackageRecord(p,changed);const candidate=checkedPackage(folder,p),OLD_ARCHIVE=p.priorArchiveSha256,CANDIDATE_ARCHIVE=p.candidateArchiveSha256;
 if(mode==='--deploy')checkCi(head);
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const c=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fn=c('https://cloudfunctions.googleapis.com','v2'),run=c('https://run.googleapis.com','v2'),rules=c('https://firebaserules.googleapis.com'),fire=c('https://firestore.googleapis.com');
 const req=(client,method,p,body,queryParams)=>client.request({method,path:p.startsWith('/')?p:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const get=(client,p,q)=>req(client,'GET',p,undefined,q);
 const maybe=async(client,p)=>{try{return await get(client,p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const host=async()=>versionName((await cli.hosting('GET','/sites/'+PROJECT+'/channels/live')).release?.version?.name);
 async function rule(){
  const name=(await get(rules,RULE)).rulesetName,sha256=hash(ruleBytes(await get(rules,name)));
  must(sha256===RULE_HASH,'Live Firestore rules differ from reviewed fingerprint.');
  return {name,sha256};
 }
 async function control(){
  const d=await maybe(fire,DB+'teyzaNbcControl/registrationInvitations');
  must(campaignClosed(d?decode({mapValue:{fields:d.fields}}):null),'Listing offer controls are not closed.');
  const rows=await Promise.all(['scope','manualSenders','workRouting','whatsappInbox'].map(n=>maybe(fire,DB+'teyzaNbcControl/'+n)));
  const scope=rows[0]?decode({mapValue:{fields:rows[0].fields}}):null;
  must(P.hasTeam(scope)&&P.available(scope)&&scope.operationalTeam.geographyPolicy===P.TEAM_POLICY,'Existing independently reviewed province policy is not active.');
  return fingerprint([d,...rows]);
 }
 async function inventory(){
  let pageToken,rows=[],pages=0;do{
   const r=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(pageToken?{pageToken}:{})});
   must(!r.unreachable?.length&&Array.isArray(r.functions)&&++pages<=20,'Function inventory incomplete.');
   rows.push(...r.functions.filter(f=>f.name!==FN).map(f=>[f.name,f.updateTime,f.state]));pageToken=r.nextPageToken;
  }while(pageToken);must(rows.length>0,'Unrelated function inventory empty.');return rows.sort((a,b)=>a[0].localeCompare(b[0]));
 }
 async function readArchive(s){
  const u=new globalThis.URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));
  u.search=new URLSearchParams({alt:'media',generation:s.generation});
  const res=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
  must(res.ok&&res.body,'Immutable source archive unavailable.');
  let count=0;const chunks=[];
  for await(const b of res.body){count+=b.length;must(count<=MAX,'Source archive exceeds audit limit.');chunks.push(Buffer.from(b));}
  must(count>0,'Empty deployed archive.');return Buffer.concat(chunks);
 }
 async function health(){
  const res=await fetch(URL,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});must(res.ok,'Backend health failed.');
  const h=await res.json();must(h.ok===true&&h.version==='3.26.0'&&h.adminUsers===true&&h.adminAcquisitionOnlyUsers===true&&h.adminSessionRequired===true,'Backend readiness flags missing.');
  const unauth=await fetch(URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'ops_acquisition_list',data:{}}),redirect:'error',signal:AbortSignal.timeout(30000)});
  must(unauth.status===401,'Unauthenticated acquisition request not denied.');
  for(const action of ['seller_account_read','account_directory_read','personal_owner_application']){const response=await fetch(URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,data:{}}),redirect:'error',signal:AbortSignal.timeout(30000)});must(response.status===401,'Unauthenticated account action not denied: '+action);}
  return fingerprint(stableHealth(h));
 }
 async function assets(){
  const manifest=require('../app-first-release/listing-offer-assets.json'),rows=[];
  for(const a of manifest.files){
   const expected=a.sha256||hash(git('show',APP+':'+a.source));
   const res=await fetch('https://teyza.co.za'+a.destination,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
   must(res.ok,'Existing campaign asset unavailable: '+a.destination);
   const actual=hash(Buffer.from(await res.arrayBuffer()));rows.push({path:a.destination,http:res.status,contentType:res.headers.get('content-type'),expected,actual,match:expected===actual});
  }
  must(same(rows,p.campaignAssets),'Existing claim/download/artwork assets changed; no overwrite.');
 }
 async function snapshot(){
  const f=await get(fn,FN),r=await get(run,RUN);
  must(f.serviceConfig?.service===RUN,'Unexpected Cloud Run service.');
  const source=sourceIdentity(f,'teyzaMobile'),revision=currentRevision(r);
  const config=fingerprint(stableFunction(f)),runtime=fingerprint(stableRun(r)),iam=fingerprint(policySnapshot(await get(run,RUN+':getIamPolicy',{'options.requestedPolicyVersion':3})));
  return {revision,source,updatedAt:f.updateTime,config,runtime,iam,invokerIamDisabled:r.invokerIamDisabled===true,hosting:await host(),rules:await rule(),controls:await control(),otherFunctions:fingerprint(await inventory()),health:await health()};
 }
 const SITE='sites/'+PROJECT,journal=path.join(folder,'coordinated-deployment.json'),backup=path.join(folder,'prior-mobile.zip');
 const save=(r,exclusive=false)=>fs.writeFileSync(journal,JSON.stringify(r,null,2),{mode:0o600,...(exclusive?{flag:'wx'}:{})});
 async function checkHost(version,old,managed=null){
  const config=await cli.hosting('GET','/'+version),map=await allFiles(cli,version);
  must(fingerprint(config.config??{})===p.hostingConfigSha256,'Hosting configuration differs.');
  if(managed)preserved(old,map,managed);
  else must(map.size===p.hostingFileCount&&fingerprint([...map].sort(([a],[b])=>a.localeCompare(b)))===p.hostingManifestSha256,'Hosting baseline inventory differs.');
  return map;
 }
 async function plainFiles(which){
  for(const [dest,file] of candidate.managed){
   const res=await fetch('https://teyza.co.za'+dest,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
   must(res.ok&&hash(Buffer.from(await res.arrayBuffer()))===(which==='old'?file.priorHash:file.plainHash),'Live Admin file mismatch: '+dest);
  }
 }
 async function stageHosting(before,record){
  let op=await cli.hosting('POST','/'+SITE+'/versions:clone',{sourceVersion:OLD_HOST,finalize:false});
  must(typeof op.name==='string'&&op.name.length>0,'Hosting clone operation missing.');
  record.hostOperation=op.name;save(record);
  const started=Date.now();while(!op.done){must(Date.now()-started<300000,'Hosting clone pending; inspect recorded operation.');await delay(1000);op=await cli.hosting('GET','/'+op.name.replace(/^\/+/,''));}
  must(!op.error,'Hosting clone failed.');
  const version=versionName(op.response?.name);record.hostCandidate=version;save(record);
  const pop=await cli.hosting('POST','/'+version+':populateFiles',{files:Object.fromEntries([...candidate.managed].map(([dest,f])=>[dest,f.hash]))});
  const byHash=new Map([...candidate.managed.values()].map(f=>[f.hash,f]));
  for(const h of pop.uploadRequiredHashes||[]){const f=byHash.get(h);must(f,'Unexpected Hosting upload.');await cli.upload(pop.uploadUrl+'/'+h,f.bytes);}
  await checkHost(version,before,candidate.managed);
  await cli.hosting('PATCH','/'+version,{status:'FINALIZED'},{updateMask:'status'});
  await checkHost(version,before,candidate.managed);
  record.status='HOSTING_STAGED_NOT_PUBLISHED';save(record);
  return version;
 }
 async function updateBackend(bytes,baseline,record,rollback=false){
  const upload=await req(fn,'POST',PARENT+'/functions:generateUploadUrl',{environment:'GEN_2'}),u=new globalThis.URL(upload.uploadUrl||'');
  must(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com')),'Unexpected source upload destination.');
  const patch=sourcePatch(upload.storageSource);
  must((await fetch(u,{method:'PUT',headers:{'Content-Type':'application/zip'},body:bytes,redirect:'error',signal:AbortSignal.timeout(180000)})).ok,'Source upload failed.');
  must(same(await snapshot(),baseline),'Production baseline changed before backend update.');
  record.status=rollback?'ROLLBACK_SOURCE_STARTED':'BACKEND_SOURCE_UPDATE_STARTED';save(record);
  let op=await req(fn,'PATCH',FN,patch,{updateMask:'buildConfig.source'});
  must(typeof op.name==='string'&&/^projects\/[^/]+\/locations\/us-central1\/operations\/[^/]+$/.test(op.name),'Unexpected backend operation identity.');
  if(rollback)record.rollbackOperation=op.name;else record.backendOperation=op.name;save(record);
  const started=Date.now();while(!op.done){must(Date.now()-started<25*60*1000,'Backend update pending; inspect recorded operation before retrying.');await delay(5000);op=await get(fn,op.name);}
  must(!op.error,'Backend source update failed.');
  const after=await snapshot(),actual=hash(await readArchive(after.source));
  if(rollback)record.restoredBackend=after;else record.backendAfter=after;save(record);
  verifySnapshot(baseline,after,{sourceChanged:true});
  must(actual===hash(bytes),'Backend immutable source checksum differs.');
  return after;
 }
 async function publish(version,baseline,record,rollback=false){
  must(same(await snapshot(),baseline),'Production changed before Admin publication.');
  record.status=rollback?'ROLLBACK_HOSTING_STARTED':'HOSTING_PUBLICATION_STARTED';save(record);
  const release=await cli.hosting('POST','/'+SITE+'/channels/live/releases',{message:rollback?'Restore reviewed combined-release baseline':'Teyza 1.0.53 account directory and NBC Admin; invitation campaign closed'},{versionName:version});
  if(rollback)record.rollbackHostingRelease=release.name;else record.hostRelease=release.name;save(record);
  const after=await snapshot();verifySnapshot(baseline,after,{hostingChanged:true});
  must(after.hosting===version,'Requested Hosting version is not live.');
  return after;
 }
 await assets();
 const live=await snapshot();
 if(mode==='--rollback'){
  const record=JSON.parse(fs.readFileSync(journal,'utf8')),bytes=fs.readFileSync(backup);
  must(record.project===PROJECT&&record.sourceCommit===APP&&record.toolCommit===head&&same(record.before,p.before)&&hash(bytes)===OLD_ARCHIVE,'Rollback evidence differs.');
  must(record.status!=='ROLLED_BACK'&&record.backendAfter&&live.revision===record.backendAfter.revision&&same(live.source,record.backendAfter.source)&&hash(await readArchive(live.source))===CANDIDATE_ARCHIVE,'Current live backend is not the recorded candidate; no rollback.');
  must(same(keep(live),keep(p.before))&&(live.hosting===OLD_HOST||live.hosting===record.hostCandidate),'Unexpected production changes; no rollback.');
  const baseline=await checkHost(OLD_HOST);
  if(live.hosting!==OLD_HOST)await checkHost(live.hosting,baseline,candidate.managed);
  const hostRestored=live.hosting===OLD_HOST?live:await publish(OLD_HOST,live,record,true);
  const restored=await updateBackend(bytes,hostRestored,record,true);
  await plainFiles('old');await checkHost(OLD_HOST);await assets();
  must(restored.hosting===OLD_HOST&&hash(await readArchive(restored.source))===OLD_ARCHIVE&&same(keep(restored),keep(p.before)),'Rollback verification failed.');
  record.status='ROLLED_BACK';record.restored=restored;save(record);
  console.log(JSON.stringify({status:record.status,revision:restored.revision,hosting:restored.hosting,campaignActivated:false,messagesSent:0,journal},null,2));return;
 }
 must(same(live,p.before),'Live baseline differs from the saved preflight. Stop; do not overwrite newer production.');
 const oldBytes=await readArchive(live.source);must(hash(oldBytes)===OLD_ARCHIVE&&oldBytes.equals(candidate.prior),'Old source archive differs.');
 const oldMap=await checkHost(OLD_HOST);must(same(adminScope(oldMap).sort(),[...candidate.managed.keys()].sort()),'Admin alias scope changed.');
 await plainFiles('old');
 const report={project:PROJECT,sourceCommit:APP,toolCommit:head,version:'1.0.53+63',before:live,candidateArchiveSha256:CANDIDATE_ARCHIVE,adminPaths:[...candidate.managed.keys()],signedRun:SIGNING_RUN,nationalGeographyCertified:false,existingReviewedProvincePolicyPreserved:true,productionWrites:0,messagesSent:0,campaignActivated:false,storeReleaseAuthorized:false};
 if(mode==='--check'){signedEvidence(gh('repos/Gatcheni2025/Business-lift/actions/runs/'+SIGNING_RUN),gh('repos/Gatcheni2025/Business-lift/actions/runs/'+SIGNING_RUN+'/artifacts').artifacts);console.log(JSON.stringify({...report,status:'COMBINED_DEPLOY_CHECK_PASSED'},null,2));return;}
 must(!fs.existsSync(journal)&&fs.existsSync(backup),'A deployment record exists or rollback archive missing. Inspect evidence; do not rerun blindly.');
 must(same(await snapshot(),live),'Production changed during check.');
 const record={...report,status:'PREPARED_WITH_ROLLBACK',approvalScope:'account_admin_only_no_national_expansion',productionWrites:'STAGING_AND_SCOPED_RELEASE'};save(record,true);
 const staged=await stageHosting(oldMap,record);
 const backend=await updateBackend(candidate.bytes,live,record);
 record.status='BACKEND_VERIFIED_ADMIN_PENDING';save(record);
 const after=await publish(staged,backend,record);
 await checkHost(staged,oldMap,candidate.managed);await plainFiles('new');await assets();
 must(hash(await readArchive(after.source))===CANDIDATE_ARCHIVE&&same(keep(after),keep(live)),'Final backend or protected state mismatch.');
 record.status='COMBINED_BACKEND_AND_ADMIN_VERIFIED';record.after=after;save(record);
 console.log(JSON.stringify({status:record.status,sourceCommit:APP,version:report.version,newRevision:after.revision,hosting:after.hosting,adminFiles:candidate.managed.size,unchangedHostingFiles:p.hostingFileCount-candidate.managed.size,rulesUnchanged:true,otherFunctionsUnchanged:true,configurationUnchanged:true,existingReviewedProvincePolicyPreserved:true,nationalGeographyCertified:false,campaignActivated:false,messagesSent:0,storeReleaseAuthorized:false,journal},null,2));
}
module.exports={verifyPackageRecord,signedEvidence,sourcePatch,verifySnapshot,keep};
if(require.main===module)main().catch(e=>{console.error('Coordinated release stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; inspect coordinated-deployment.json if created. Do not retry blindly.');process.exitCode=1;});
