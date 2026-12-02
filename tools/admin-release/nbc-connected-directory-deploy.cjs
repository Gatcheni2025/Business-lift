'use strict';
// Two confirmed stages, existing functions only, then four-file Hosting clone.
// Do not write Auth, Firestore, IAM, scheduler, secret or operational control data.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {BASE,allFiles,versionName,preserved}=require('./hosting-patch.cjs');
const {archiveFiles,sourcePath,sourceIdentity}=require('./nbc-team-deployment-preview.cjs');
const {stableRun,stableHealth,currentRevision}=require('./nbc-registration-deploy.cjs');
const {normalizedFunction,policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {decode,outboxProbe}=require('./nbc-production-readiness.cjs');
const W=require('./nbc-team-worker-deploy.cjs'),P=require('./nbc-connected-directory-preflight.cjs');
const ROOT=path.resolve(__dirname,'../..'),PREP='0eec447e85cb72f0a6f4d84c6efe0a2c29864650',APP=P.APP;
const LIVE='sites/'+PROJECT+'/versions/caf5cab4493744ba',RULE='projects/'+PROJECT+'/rulesets/d46d78e3-48fc-4ca7-ae0c-1158cd95ac1d',RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const PARENT='projects/'+PROJECT+'/locations/us-central1',DB='projects/'+PROJECT+'/databases/(default)/documents',JOB=PARENT+'/jobs/firebase-schedule-teyzaNbcWorkSweep-us-central1';
const ORDER=[...P.TARGETS.filter(n=>n!=='teyzaMobile'),'teyzaMobile'],PROTECTED=['teyzaWhatsAppWebhook','teyzaNbcWhatsAppReply'],NAMES=[...ORDER,...PROTECTED];
const CONTROLS=['teyzaNbcControl/scope','teyzaNbcControl/manualSenders','teyzaNbcControl/workRouting','teyzaNbcControl/whatsappInbox','teyzaNbcControl/registrationInvitations','teyzaBusinessCommunicationSettings/control'];
const PKGS={mobile:{filename:'teyzaMobile.zip',files:124,sha256:'6911011ea037f83dadf0ea0b33cc07ae256804937f86e9fbe1b6ba5b1057a9ab'},routing:{filename:'teyzaNbcRouting.zip',files:125,sha256:'ce2a5936256c8753fa37268a592bc4b175c86e3188512b33dd575202192ddf1f'}};
const FOLDER='nbc-connected-directory-preview-BAKb8Y',JOURNAL='connected-directory-deployment.json';
const TOOL_FILES=['tools/admin-release/nbc-connected-directory-deploy.cjs','tools/admin-release/nbc-connected-directory-deploy.test.cjs','docs/TEYZA_NBC_CONNECTED_DIRECTORY_DEPLOY_20261202.md'];
const MAX=64*1024*1024,hash=b=>crypto.createHash('sha256').update(b).digest('hex'),validHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const canonical=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort()):x);
const same=(a,b)=>canonical(a)===canonical(b),digest=v=>hash(Buffer.from(canonical(v))),must=(ok,msg)=>{if(!ok)throw Error(msg);};
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']}),delay=ms=>new Promise(r=>setTimeout(r,ms));
const json=p=>JSON.parse(fs.readFileSync(p,'utf8')),fnName=n=>PARENT+'/functions/'+n,runName=n=>PARENT+'/services/'+n.toLowerCase(),kind=n=>n==='teyzaMobile'?'mobile':'routing';
function parseArgs(a){
 const [mode,folder,confirm]=a;
 must(typeof folder==='string'&&folder.trim()&&!folder.startsWith('--')&&((['--check','--check-hosting'].includes(mode)&&a.length===2)||(mode==='--deploy-backend'&&a.length===3&&confirm==='--confirm-five-source-updates-only')||(mode==='--publish-admin'&&a.length===3&&confirm==='--confirm-four-admin-files-only')),'Use --check, --check-hosting, or explicitly confirmed scoped deployment modes.');
 return {mode,folder};
}
function approvedPatch(n,storage){
 must(ORDER.includes(n)&&typeof storage?.bucket==='string'&&/^[a-z0-9][a-z0-9._-]{2,222}$/.test(storage.bucket)&&typeof storage?.object==='string'&&storage.object.length>0,'Unexpected existing-function update target or source.');
 return {name:fnName(n),buildConfig:{source:{storageSource:storage}}};
}
function validatePlan(plan){
 must(plan?.status==='CONNECTED_DIRECTORY_READ_ONLY_PREFLIGHT_VERIFIED'&&plan.project===PROJECT&&plan.applicationCommit===APP&&plan.toolCommit===PREP&&same(plan.targets,P.TARGETS)&&same(plan.preservedWhatsAppFunctions,PROTECTED)&&plan.sourceUpdateMask==='buildConfig.source'&&plan.ruleset===RULE&&plan.rulesSha256===RULE_HASH,'Reviewed preflight plan identity differs.');
 must(plan.productionWrites===0&&plan.messagesSent===0&&plan.reviewedRoutingEnabled===true&&plan.registrationInvitationsEnabled===false&&plan.manualSendingEnabled===false&&plan.centralInboxEnabled===false&&plan.centralMarketingEnabled===false&&plan.schedulerVerified===true&&plan.operatorSourcePermissionsVerified===true&&plan.outboxClear===true&&plan.approvedConsultantCount===4,'Reviewed preflight operational gates differ.');
 must(same(plan.packages,PKGS)&&plan.hosting?.baseline===LIVE&&plan.hosting.unrelatedFiles===166&&validHash(plan.hosting.manifestSha256)&&validHash(plan.hosting.configSha256)&&validHash(plan.controlsSha256)&&validHash(plan.healthSha256),'Reviewed source package or Hosting evidence differs.');
 must(Array.isArray(plan.hosting.assets)&&same(plan.hosting.assets.map(a=>a.path).sort(),[...P.ASSETS].sort())&&plan.hosting.assets.every(a=>a.filename===path.basename(a.path)+'.gz'&&[a.oldHash,a.newHash,a.sourceSha256].every(validHash)),'Unexpected managed Admin asset evidence.');
 must(same(Object.keys(plan.functions||{}).sort(),[...NAMES].sort())&&Array.isArray(plan.functionInventory)&&new Set(plan.functionInventory.map(x=>x.name)).size===plan.functionInventory.length,'Unexpected function inventory.');
 for(const n of NAMES){
  const v=plan.functions[n];
  must(v.name===n&&v.source?.bucket&&v.source?.object&&/^\d+$/.test(String(v.source.generation))&&typeof v.revision==='string'&&typeof v.updatedAt==='string'&&[v.configSha256,v.runtimeSha256,v.policySha256,v.archiveSha256].every(validHash)&&plan.functionInventory.some(x=>x.name===fnName(n)&&x.state==='ACTIVE'&&x.updatedAt===v.updatedAt),'Unexpected prior function evidence: '+n);
 }
 return plan;
}
function inventoryMatches(old,live,updated){
 const by=new Map(live.map(v=>[v.name,v]));
 if(by.size!==live.length||by.size!==old.length||Object.keys(updated).some(n=>!ORDER.includes(n)))return false;
 return old.every(v=>{const n=v.name.split('/').at(-1),u=updated[n];return same(by.get(v.name),u&&v.name===fnName(n)?{name:v.name,state:'ACTIVE',updatedAt:u.updatedAt}:v);});
}
function verifyUpdated(n,old,next,pkgHash){
 must(ORDER.includes(n)&&next.name===n&&next.revision!==old.revision&&!P.sameSource(next.source,old.source)&&next.archiveSha256===pkgHash&&typeof next.updatedAt==='string','New immutable source or revision differs: '+n);
 for(const k of ['configSha256','runtimeSha256','policySha256','invokerIamDisabled'])must(next[k]===old[k],'Existing function configuration changed: '+n+' '+k);
}
function verifyOverlay(before,after,managed,oldConfig,newConfig){
 must(before.size===170&&managed.size===4&&P.ASSETS.every(p=>before.has(p)&&managed.has(p)),'Unexpected four-file Hosting scope.');
 preserved(before,after,managed);must(same(oldConfig,newConfig),'Hosting configuration changed.');
}
function validateBackendJournal(j,plan,planHash){
 must(j?.status==='FIVE_BACKEND_SOURCE_UPDATES_VERIFIED'&&j.project===PROJECT&&j.applicationCommit===APP&&j.planSha256===planHash&&same(j.order,ORDER)&&same(Object.keys(j.newFunctions||{}),ORDER)&&j.newHosting===null&&j.applicationControlWrites===0&&j.iamGrantsByRunner===0&&j.messagesSentByRunner===0&&validHash(j.schedulerSha256),'Existing backend checkpoint differs; do not publish.');
 for(const n of ORDER)verifyUpdated(n,plan.functions[n],j.newFunctions[n],PKGS[kind(n)].sha256);
}
function auditPackages(folder){
 const rows=git('ls-tree','-r','-z',APP,'--',P.SOURCE).toString('utf8').split('\0').filter(Boolean),original=new Map();
 for(const row of rows){const m=/^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(row);must(m&&m[2].startsWith(P.SOURCE),'Unexpected source entry.');const n=m[2].slice(P.SOURCE.length);must(sourcePath(n)&&!original.has(n),'Unsafe source path.');original.set(n,git('cat-file','blob',m[1]));}
 const packages={};
 for(const [k,v] of Object.entries(PKGS)){
  const filename=path.join(folder,v.filename),bytes=fs.readFileSync(filename);must(bytes.length>0&&bytes.length<MAX&&hash(bytes)===v.sha256,'Reviewed ZIP hash differs: '+k);
  const expected=archiveFiles(original,k==='mobile'?'mobile':'workers'),tar=(...a)=>execFileSync('tar',a,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
  const names=tar('-tf',filename).toString().split(/\r?\n/).filter(Boolean);
  must(expected.size===v.files&&names.length===expected.size&&new Set(names).size===names.length&&names.every(n=>expected.has(n)),'Reviewed ZIP member list differs: '+k);
  for(const n of names)must(tar('-xOf',filename,n).equals(expected.get(n)),'Reviewed ZIP member differs: '+n);
  packages[k]={...v,bytes};
 }
 return packages;
}
async function main(){
 const {mode,folder}=parseArgs(process.argv.slice(2)),hostingStage=['--check-hosting','--publish-admin'].includes(mode);
 must(path.basename(path.resolve(folder))===FOLDER,'Use the exact verified local package directory.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(!git('status','--porcelain','--untracked-files=no').toString().trim()&&git('merge-base',PREP,head).toString().trim()===PREP,'Use a clean reviewed deployment checkout.');
 must(git('diff','--name-only',PREP,head).toString().split(/\r?\n/).filter(Boolean).every(p=>TOOL_FILES.includes(p)),'Unexpected application changes.');
 const planBytes=fs.readFileSync(path.join(folder,'plan.json')),plan=validatePlan(JSON.parse(planBytes)),planHash=hash(planBytes),journal=path.join(folder,JOURNAL);
 let record,updated={};
 if(hostingStage){record=json(journal);validateBackendJournal(record,plan,planHash);updated=record.newFunctions;}
 else must(!fs.existsSync(journal),'Existing deployment journal requires reconciliation. Do not start the backend again.');
 const root=path.dirname(path.resolve(folder)),prev=path.join(root,'deployment-preview-1796186955250');
 const old=P.verifyPriorEvidence(json(path.join(prev,'worker-stage-verified-1796190519494.json')),json(path.join(prev,'final-admin-deployment-1796191669852.json')),json(path.join(root,'nbc-management-hosting-1796200222032.json')));
 for(const n of NAMES){const a=old.get(n),b=plan.functions[n];must(a&&P.sameSource(a.source,b.source)&&a.revision===b.revision&&a.archiveSha256===b.archiveSha256,'Reviewed original function evidence differs: '+n);}
 console.log('CHECK: Pinned source archives and exact Git members');
 const packages=auditPackages(folder),managed=new Map();
 for(const a of plan.hosting.assets){
  const bytes=fs.readFileSync(path.join(folder,a.filename)),plain=git('show',APP+':'+P.WEB+a.path);
  must(hash(bytes)===a.newHash&&hash(plain)===a.sourceSha256&&zlib.gunzipSync(bytes,{maxOutputLength:MAX}).equals(plain),'Reviewed Admin asset bytes differ: '+a.path);
  managed.set(a.path,{hash:a.newHash,oldHash:a.oldHash,bytes,plain});
 }
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const c=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fn=c('https://cloudfunctions.googleapis.com','v2'),run=c('https://run.googleapis.com','v2'),fire=c('https://firestore.googleapis.com'),rules=c('https://firebaserules.googleapis.com'),sched=c('https://cloudscheduler.googleapis.com');
 const req=(client,method,p,body,queryParams)=>client.request({method,path:P.requestPath(p),body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const get=(client,p,q)=>req(client,'GET',p,undefined,q),maybe=async(client,p)=>{try{return await get(client,p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const host=async()=>versionName((await cli.hosting('GET','/'+BASE+'/channels/live')).release?.version?.name);
 async function inventory(){let next,pages=0,out=[];do{const v=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(next?{pageToken:next}:{})});must(!v.unreachable?.length&&Array.isArray(v.functions)&&++pages<=20,'Production function inventory incomplete.');out.push(...v.functions.map(x=>({name:x.name,state:x.state,updatedAt:x.updateTime})));next=v.nextPageToken;}while(next);return out;}
 async function controls(){return Promise.all(CONTROLS.map(async p=>{const v=await maybe(fire,DB+'/'+p);return v?decode({mapValue:{fields:v.fields}}):null;}));}
 async function archiveHash(s){
  const url=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));url.search=new URLSearchParams({alt:'media',generation:String(s.generation)});
  const r=await fetch(url,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});must(r.ok&&r.body,'Immutable source archive unavailable.');
  let count=0;const h=crypto.createHash('sha256');for await(const b of r.body){count+=b.length;must(count<=MAX,'Immutable source archive too large.');h.update(b);}must(count>0,'Empty deployed source archive.');return h.digest('hex');
 }
 async function snapshot(n,readHash=false){
  const [f,r,iam]=await Promise.all([get(fn,fnName(n)),get(run,runName(n)),get(run,runName(n)+':getIamPolicy',{'options.requestedPolicyVersion':3})]);
  const v={name:n,source:sourceIdentity(f,n),revision:currentRevision(r),updatedAt:f.updateTime,configSha256:digest(normalizedFunction(f)),runtimeSha256:digest(stableRun(r)),policySha256:digest(policySnapshot(iam)),invokerIamDisabled:r.invokerIamDisabled===true};
  if(n!=='teyzaMobile'&&n!=='teyzaWhatsAppWebhook')must(!v.invokerIamDisabled&&!(iam.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'Worker invocation policy is unexpectedly public: '+n);
  if(readHash)v.archiveSha256=await archiveHash(v.source);
  return {value:v,uri:f.serviceConfig?.uri};
 }
 async function health(){
  const url='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile',r=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)}),h=await P.jsonResponse(r,'Mobile backend health');
  must(h.ok===true&&h.version==='3.26.0'&&h.adminUsers===true&&h.adminSessionRequired===true&&digest(stableHealth(h))===plan.healthSha256,'Live backend health differs from reviewed baseline.');
  const unauth=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'ops_acquisition_registered_list',data:{}}),redirect:'error',signal:AbortSignal.timeout(30000)});
  must(unauth.status===401,'Unauthenticated Admin request not denied.');
 }
 async function permission(url,permissions){
  const r=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+await getAccessToken(),'Content-Type':'application/json','x-goog-user-project':PROJECT},body:JSON.stringify({permissions}),redirect:'error',signal:AbortSignal.timeout(45000)}),v=await P.jsonResponse(r,'Operator permission check');
  must(permissions.every(p=>v.permissions?.includes(p)),'Operator permission changed.');
 }
 const before=await allFiles(cli,LIVE),original=await cli.hosting('GET','/'+LIVE);
 must(await host()===LIVE&&original.status==='FINALIZED'&&before.size===170&&digest([...before])===plan.hosting.manifestSha256&&digest(original.config??{})===plan.hosting.configSha256&&[...managed].every(([p,v])=>before.get(p)===v.oldHash),'Live Hosting baseline differs.');
 for(const p of P.ASSETS){const r=await fetch('https://teyza.co.za'+p+'?nbc-check='+crypto.randomUUID(),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});must(r.ok&&Buffer.from(await r.arrayBuffer()).equals(git('show',P.OLD_UI+':'+P.WEB+p)),'Live Admin baseline differs: '+p);}
 const domain=await cli.hosting('GET','/projects/'+PROJECT+'/sites/'+PROJECT+'/customDomains/teyza.co.za');must(domain.name?.endsWith('/customDomains/teyza.co.za'),'Live custom domain differs.');
 let expectedHost=LIVE,schedulerHash=hostingStage?record.schedulerSha256:null;
 function configOfJob(j){const {name,state,schedule,timeZone,httpTarget,retryConfig,attemptDeadline}=j;return {name,state,schedule,timeZone,httpTarget,retryConfig,attemptDeadline};}
 async function guard(full=false){
  must(await host()===expectedHost&&inventoryMatches(plan.functionInventory,await inventory(),updated),'Production Hosting or function inventory changed.');
  const rr=await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore'),r=await get(rules,RULE);
  must(rr.rulesetName===RULE&&r.source?.files?.length===1&&hash(Buffer.from(r.source.files[0].content))===RULE_HASH,'Firestore rules changed.');
  const ct=await controls();must(P.checkControls(ct)===plan.approvedConsultantCount&&digest(ct)===plan.controlsSha256,'NBC approvals or operational controls changed.');
  const q=outboxProbe(),v=await req(fire,'POST',q.parent+':runQuery',q.body),rows=Array.isArray(v)?v:[v];
  must(rows.length>0&&rows.every(x=>x&&typeof x==='object'&&!x.document&&!x.error),'NBC outbox is not verified clear.');
  let sweepURI;
  for(const n of NAMES){
   const expected=updated[n]||plan.functions[n],{value:actual,uri}=await snapshot(n,full),check={...expected};
   if(!full)delete check.archiveSha256;
   must(same(actual,check),'Live function configuration, revision or source differs: '+n);
   if(n==='teyzaNbcWorkSweep')sweepURI=uri;
  }
  const j=await get(sched,JOB),review=W.schedulerComparison(j,W.schedulerSpec(sweepURI)),h=digest(configOfJob(j));
  must(review.pass&&review.actual.lastStatusCode===0&&(!schedulerHash||schedulerHash===h),'Existing scheduler configuration or status differs.');
  schedulerHash=h;await health();
 }
 console.log('CHECK: Live functions, controls, immutable sources, scheduler and rules');
 await guard(true);
 if(!hostingStage){
  await permission('https://cloudresourcemanager.googleapis.com/v1/projects/'+PROJECT+':testIamPermissions',['cloudfunctions.functions.update','cloudfunctions.functions.sourceCodeSet']);
  await permission('https://iam.googleapis.com/v1/projects/-/serviceAccounts/'+encodeURIComponent(W.SA)+':testIamPermissions',['iam.serviceAccounts.actAs']);
 }
 console.log(JSON.stringify({mode,applicationCommit:APP,targets:ORDER,hostingAssets:P.ASSETS,approvedConsultants:plan.approvedConsultantCount,routingEnabled:true,invitationCodesEnabled:false,managedMessagingControlsPreserved:true,productionWritesByThisCheck:0,messagesSentByRunner:0,journal:hostingStage?journal:null},null,2));
 if(mode==='--check'||mode==='--check-hosting'){console.log(hostingStage?'NBC BACKEND CHECKPOINT VERIFIED. ADMIN HOSTING READY.':'NBC CONNECTED DIRECTORY DEPLOYMENT PREFLIGHT PASSED.');return;}
 const save=()=>fs.writeFileSync(journal,JSON.stringify(record,null,2)+'\n',{mode:0o600});
 function mark(name,status,detail={}){record.steps.push({name,status,at:new Date().toISOString(),...detail});save();console.log(name+': '+status);}
 async function upload(bytes){
  const x=await req(fn,'POST',PARENT+'/functions:generateUploadUrl',{environment:'GEN_2'}),u=new URL(x.uploadUrl||'');
  must(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com'))&&x.storageSource?.bucket&&x.storageSource?.object,'Unexpected source upload destination.');
  const r=await fetch(u,{method:'PUT',headers:{'Content-Type':'application/zip'},body:bytes,redirect:'error',signal:AbortSignal.timeout(180000)});
  must(r.ok,'Function source upload failed.');return x.storageSource;
 }
 async function poll(v,n){
  must(typeof v.name==='string'&&v.name.startsWith(PARENT+'/operations/'),'Unexpected function operation identity.');
  const op=v.name;mark(n,'OPERATION_STARTED',{operation:op});const started=Date.now();
  while(!v.done){must(Date.now()-started<25*60*1000,'Function update still pending; reconcile journal.');await delay(5000);v=await get(fn,op);}
  must(!v.error,'Function source-only update failed: '+n);
 }
 if(!hostingStage){
  record={status:'BACKEND_STARTED',project:PROJECT,applicationCommit:APP,toolCommit:head,planSha256:planHash,order:ORDER,oldFunctions:plan.functions,oldHosting:LIVE,oldRuleset:RULE,schedulerSha256:schedulerHash,approvedConsultantCount:plan.approvedConsultantCount,newFunctions:updated,newHosting:null,steps:[],applicationControlWrites:0,iamGrantsByRunner:0,messagesSentByRunner:0,runtimeAcceptanceVerified:false};
  fs.writeFileSync(journal,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
  try{
   for(const n of ORDER){
    await guard();mark(n,'SOURCE_UPLOAD_STARTED');
    const pkg=packages[kind(n)],storage=await upload(pkg.bytes);
    mark(n,'SOURCE_UPLOADED',{storageSource:storage});await guard();
    mark(n,'PATCH_STARTED',{updateMask:'buildConfig.source'});
    await poll(await req(fn,'PATCH',fnName(n),approvedPatch(n,storage),{updateMask:'buildConfig.source'}),n);
    const {value:next}=await snapshot(n,true);
    mark(n,'NEW_SOURCE_OBSERVED',{snapshot:next});verifyUpdated(n,plan.functions[n],next,pkg.sha256);
    updated[n]=next;save();await guard();mark(n,'SOURCE_AND_CONFIGURATION_VERIFIED',{revision:next.revision,archiveSha256:next.archiveSha256});
   }
   await guard(true);record.status='FIVE_BACKEND_SOURCE_UPDATES_VERIFIED';record.backendCompletedAt=new Date().toISOString();save();
   console.log(JSON.stringify({status:record.status,functions:Object.fromEntries(ORDER.map(n=>[n,updated[n].revision])),oldHosting:LIVE,approvedConsultants:plan.approvedConsultantCount,applicationControlWrites:0,iamGrantsByRunner:0,messagesSentByRunner:0,journal},null,2));
   console.log('NBC CONNECTED BACKEND VERIFIED. Admin Hosting not published.');return;
  }catch(e){record.status='BACKEND_STOPPED_RECONCILIATION_REQUIRED';record.failure=W.safeFailure(e);save();console.error('Review journal: '+journal);throw e;}
 }
 // Hosting requires the separately completed and re-verified backend journal.
 try{
  record.status='HOSTING_STARTED';save();await guard();mark('ADMIN_HOSTING','CLONE_STARTED');
  let op=await cli.hosting('POST','/'+BASE+'/versions:clone',{sourceVersion:LIVE,finalize:false});
  must(typeof op.name==='string'&&op.name,'Hosting clone operation missing.');const operation=op.name;mark('ADMIN_HOSTING','CLONE_OPERATION',{operation});
  const started=Date.now();while(!op.done){must(Date.now()-started<300000,'Hosting clone still pending.');await delay(1000);op=await cli.hosting('GET',P.requestPath(operation));}
  must(!op.error,'Hosting clone failed.');const version=versionName(op.response?.name);must(version!==LIVE,'Unexpected Hosting clone.');record.newHosting=version;save();
  const pop=await cli.hosting('POST','/'+version+':populateFiles',{files:Object.fromEntries([...managed].map(([p,v])=>[p,v.hash]))}),byHash=new Map([...managed.values()].map(v=>[v.hash,v]));
  for(const h of pop.uploadRequiredHashes||[]){must(byHash.has(h),'Unexpected Hosting upload hash.');await cli.upload(pop.uploadUrl+'/'+h,byHash.get(h).bytes);}
  verifyOverlay(before,await allFiles(cli,version),managed,original.config,(await cli.hosting('GET','/'+version)).config);
  await cli.hosting('PATCH','/'+version,{status:'FINALIZED'},{updateMask:'status'});mark('ADMIN_HOSTING','FOUR_FILES_VERIFIED_IN_CLONE');
  await guard(true);mark('ADMIN_HOSTING','PUBLISH_STARTED');
  await cli.hosting('POST','/'+BASE+'/channels/live/releases',{message:'Teyza connected NBC business directory — four reviewed Admin files'},{versionName:version});
  must(await host()===version,'Live Hosting release not confirmed.');expectedHost=version;
  verifyOverlay(before,await allFiles(cli,version),managed,original.config,(await cli.hosting('GET','/'+version)).config);
  for(const [p,v] of managed){const r=await fetch('https://teyza.co.za'+p+'?nbc-connected='+crypto.randomUUID(),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});must(r.ok&&Buffer.from(await r.arrayBuffer()).equals(v.plain),'Published Admin asset differs: '+p);}
  await guard(true);mark('ADMIN_HOSTING','PUBLISHED_AND_VERIFIED');
  record.status='CONNECTED_DIRECTORY_PRODUCTION_RELEASE_VERIFIED';record.completedAt=new Date().toISOString();save();
  console.log(JSON.stringify({status:record.status,newHosting:version,functionsUpdated:5,unrelatedFunctionsPreserved:true,unrelatedHostingFilesPreserved:166,approvedConsultants:plan.approvedConsultantCount,reviewedRoutingEnabled:true,invitationCodesEnabled:false,applicationControlWrites:0,iamGrantsByRunner:0,messagesSentByRunner:0,runtimeAcceptanceVerified:false,journal},null,2));
  console.log('CONNECTED BUSINESS DIRECTORY PUBLISHED AND VERIFIED. Live employee and business acceptance remains required.');
 }catch(e){record.status='HOSTING_STOPPED_RECONCILIATION_REQUIRED';record.failure=W.safeFailure(e);save();console.error('Review journal: '+journal);throw e;}
}
if(require.main===module)main().catch(e=>{console.error('NBC connected directory release stopped: '+JSON.stringify(W.safeFailure(e)));console.error('Do not rerun after a partial deployment or roll back blindly. Preserve the journal and reconcile live state.');process.exitCode=1;});
module.exports={ORDER,PKGS,parseArgs,approvedPatch,validatePlan,inventoryMatches,verifyUpdated,verifyOverlay,validateBackendJournal};
