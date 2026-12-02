'use strict';
// Stage 2: existing function source-only updates, then four-file Admin overlay.
// No worker creates, scheduler changes, rules/index deploy, IAM grants,
// employee approvals, operating-control writes, or outbound test messages.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {allFiles,versionName,BASE,preserved}=require('./hosting-patch.cjs');
const {APP,ASSETS,evidenceOk,sourceIdentity}=require('./nbc-team-deployment-preview.cjs');
const W=require('./nbc-team-worker-deploy.cjs');
const {stableFunction,stableRun,stableHealth,currentRevision}=require('./nbc-registration-deploy.cjs');
const {decode,outboxProbe}=require('./nbc-production-readiness.cjs');
const ROOT=path.resolve(__dirname,'../..'),BASE_TOOL='146cc531221fee4338c4630585d9d0aeefa75a45';
const PARENT='projects/'+PROJECT+'/locations/us-central1',DB='projects/'+PROJECT+'/databases/(default)';
const RULE='projects/'+PROJECT+'/rulesets/d46d78e3-48fc-4ca7-ae0c-1158cd95ac1d',RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const HOST='sites/'+PROJECT+'/versions/c69a0316bec8e00a',HOST_HASH='943d77baeffefe43c974b834a11ae8995416419f9161a5d87344ba21ccc85b25',HOST_CONFIG='27b3f0b5f367ae124b942cce3fa4b7d0c9e788318e25ac17d19e762cb171cdf4';
const TARGETS=['teyzaWhatsAppWebhook','teyzaMobile'],ZIP_HASH='10bcfed92f867e1017eb3e8c6f3d8a6d3f824a07b8a775981664a05e53b762db',MOBILE_HASH='6d347ceca39021c05b01eae7a9e894cda8e3c29a405897f0e518314becc06eaa';
const WORKER_EVIDENCE='worker-stage-verified-1796190519494.json',FIRST_JOURNAL='worker-deployment-1796188015261.json',LAST_JOURNAL='worker-deployment-1796188877948.json',JOB=PARENT+'/jobs/firebase-schedule-teyzaNbcWorkSweep-us-central1';
const MAX=64*1024*1024,hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort()):x);
const same=(a,b)=>canonical(a)===canonical(b);
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const fnPath=n=>PARENT+'/functions/'+n,runPath=n=>PARENT+'/services/'+n.toLowerCase();
const readJson=p=>JSON.parse(fs.readFileSync(p,'utf8'));
function approvedPatch(n,storage){
 must(TARGETS.includes(n)&&typeof storage?.bucket==='string'&&storage.bucket&&typeof storage?.object==='string'&&storage.object,'Unexpected existing-function update target or source.');
 return {name:fnPath(n),buildConfig:{source:{storageSource:storage}}};
}
function policySnapshot(p){
 const out=structuredClone(p||{});delete out.etag;
 if(Array.isArray(out.bindings)){for(const b of out.bindings)if(Array.isArray(b.members))b.members.sort();out.bindings.sort((a,b)=>canonical(a).localeCompare(canonical(b)));}
 if(Array.isArray(out.auditConfigs))out.auditConfigs.sort((a,b)=>canonical(a).localeCompare(canonical(b)));
 return out;
}
function normalizedFunction(f){
 const c=structuredClone(stableFunction(f));
 if(Array.isArray(c.eventTrigger?.eventFilters))c.eventTrigger.eventFilters.sort((a,b)=>canonical(a).localeCompare(canonical(b)));
 return c;
}
function expectedInventory(original,live,workers,updated){
 const by=new Map(live.map(x=>[x.name,x])),old=new Map(original.map(x=>[x.name,x]));
 if(by.size!==live.length||old.size!==original.length||by.size!==old.size+workers.length||!same(workers,W.NEW_NAMES)||[...updated.keys()].some(n=>!TARGETS.includes(n)))return false;
 for(const [name,v] of old){const n=name.split('/').at(-1),replace=updated.get(n);if(replace&&name===fnPath(n)){if(!same(by.get(name),replace))return false;}else if(!same(v,by.get(name)))return false;}
 return workers.every(n=>!old.has(fnPath(n))&&by.get(fnPath(n))?.state==='ACTIVE');
}
function checkWorkerEvidence(e,checkpoints){
 return e?.status==='FIVE_WORKERS_AND_SCHEDULER_RECONCILED'&&e.project===PROJECT&&e.applicationCommit===APP&&e.toolCommit===BASE_TOOL&&e.previousJournal===LAST_JOURNAL&&same(e.workers,checkpoints)&&e.invocationPermissionsVerified===true&&e.scheduler?.name===JOB&&e.scheduler.configurationVerified===true&&e.scheduler.state==='ENABLED'&&e.scheduler.lastStatusCode===0&&typeof e.scheduler.lastAttemptTime==='string'&&e.existingFunctionsPreserved===true&&e.hostingAndRulesPreserved===true&&e.allControlsClosed===true&&e.productionWrites===0&&e.messagesSent===0;
}
function checkAssets(plan,folder,readSource){
 must(Array.isArray(plan.hosting?.assets)&&plan.hosting.assets.length===ASSETS.length&&new Set(plan.hosting.assets.map(x=>x.path)).size===ASSETS.length&&ASSETS.every(p=>plan.hosting.assets.some(x=>x.path===p)),'Unexpected managed Hosting asset list.');
 return new Map(plan.hosting.assets.map(a=>{
  must(a.filename===path.basename(a.path)+'.gz'&&/^[a-f0-9]{64}$/.test(a.newHash)&&/^[a-f0-9]{64}$/.test(a.oldHash)&&/^[a-f0-9]{64}$/.test(a.sourceSha256),'Unexpected managed asset evidence.');
  const bytes=fs.readFileSync(path.join(folder,a.filename)),plain=readSource(a.path);
  must(hash(bytes)===a.newHash&&hash(plain)===a.sourceSha256&&zlib.gunzipSync(bytes,{maxOutputLength:MAX}).equals(plain),'Reviewed Admin asset bytes differ: '+a.path);
  return [a.path,{hash:a.newHash,oldHash:a.oldHash,bytes,plain}];
 }));
}
function verifyOverlay(before,after,managed,oldConfig,newConfig){
 must(before.size===170&&managed.size===4&&ASSETS.every(a=>managed.has(a)&&before.has(a)),'Unexpected four-file Hosting scope.');
 preserved(before,after,managed);must(same(oldConfig,newConfig),'Hosting configuration changed.');
}
function safeDiff(label,a,b){
 if(same(a,b))return;
 const paths=W.changedFieldPaths(a,b);
 console.log(JSON.stringify({comparison:label,changedFieldPaths:paths,valuesRedacted:true}));
 throw Error('Existing function configuration changed: '+label);
}
async function main(){
 const [mode,folder,prov,ready,confirmation]=process.argv.slice(2);
 must((mode==='--check'&&process.argv.length===6||mode==='--deploy'&&confirmation==='--confirm-two-functions-four-assets-only'&&process.argv.length===7)&&folder&&prov&&ready,'Use --check or explicitly confirmed --deploy with the reviewed evidence folder.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(!git('status','--porcelain','--untracked-files=no').toString().trim()&&git('merge-base',BASE_TOOL,head).toString().trim()===BASE_TOOL,'Use clean release checkout.');
 const delta=git('diff','--name-only',BASE_TOOL,head).toString().split(/\r?\n/).filter(Boolean);
 must(delta.every(p=>['tools/admin-release/nbc-team-final-admin-deploy.cjs','tools/admin-release/nbc-team-final-admin-deploy.test.cjs','docs/TEYZA_NBC_FINAL_ADMIN_RELEASE_20261202.md'].includes(p)),'Application or verified worker code changed.');
 const plan=readJson(path.join(folder,'plan.json')),p=readJson(prov),r=readJson(ready);
 W.assertPlan(plan);must(evidenceOk(p,r),'Production preflight evidence differs.');
 const first=W.recoveryCheckpoint(readJson(path.join(folder,FIRST_JOURNAL)),plan);
 const checkpoints=W.completedWorkerCheckpoints(readJson(path.join(folder,LAST_JOURNAL)),first,plan);
 const workerEvidence=readJson(path.join(folder,WORKER_EVIDENCE));must(checkWorkerEvidence(workerEvidence,checkpoints),'Verified worker stage evidence differs.');
 const packages=new Map([['teyzaWhatsAppWebhook',{filename:'teyzaNbcWorkersAndWebhook.zip',hash:ZIP_HASH}],['teyzaMobile',{filename:'teyzaMobile.zip',hash:MOBILE_HASH}]]);
 for(const pkg of packages.values()){pkg.bytes=fs.readFileSync(path.join(folder,pkg.filename));must(pkg.bytes.length>0&&pkg.bytes.length<MAX&&hash(pkg.bytes)===pkg.hash,'Reviewed source package hash differs.');}
 const managed=checkAssets(plan,folder,a=>git('show',APP+':web/teyza-admin/public'+a));
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const c=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fn=c('https://cloudfunctions.googleapis.com','v2'),run=c('https://run.googleapis.com','v2'),rules=c('https://firebaserules.googleapis.com'),fire=c('https://firestore.googleapis.com'),sched=c('https://cloudscheduler.googleapis.com');
 const req=(client,method,p,body,queryParams)=>client.request({method,path:p.startsWith('/')?p:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const get=(client,p,q)=>req(client,'GET',p,undefined,q);
 const maybe=async(client,p)=>{try{return await get(client,p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 async function json(url,body){const response=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+await getAccessToken(),'Content-Type':'application/json','x-goog-user-project':PROJECT},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(45000)});must(response.ok,'Permission verification failed (HTTP '+response.status+').');return response.json();}
 async function inventory(){let next,pages=0,out=[];do{const v=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(next?{pageToken:next}:{})});must(!v.unreachable?.length&&Array.isArray(v.functions)&&++pages<=20,'Function inventory incomplete.');out.push(...v.functions.map(x=>({name:x.name,state:x.state,updatedAt:x.updateTime})));next=v.nextPageToken;}while(next);return out;}
 async function archiveHash(s){
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));u.search=new URLSearchParams({alt:'media',generation:s.generation});
  const res=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});must(res.ok&&res.body,'Immutable source archive unavailable.');
  const h=crypto.createHash('sha256');let count=0;for await(const b of res.body){count+=b.length;must(count<=MAX,'Source archive exceeds reviewed limit.');h.update(b);}must(count>0,'Empty deployed archive.');return h.digest('hex');
 }
 const policy=n=>get(run,runPath(n)+':getIamPolicy',{'options.requestedPolicyVersion':3}).then(policySnapshot);
 const host=async()=>versionName((await cli.hosting('GET','/'+BASE+'/channels/live')).release?.version?.name);
 async function readControls(){return Promise.all(['scope','manualSenders','workRouting','whatsappInbox'].map(async n=>{const v=await maybe(fire,DB+'/documents/teyzaNbcControl/'+n);return v?decode({mapValue:{fields:v.fields}}):null;}));}
 async function health(){
  const url='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile',res=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
  must(res.ok,'Backend health HTTP failure.');const h=await res.json();
  must(h.ok===true&&h.version==='3.26.0'&&h.adminUsers===true&&h.adminAcquisitionOnlyUsers===true&&h.adminSessionRequired===true&&h.adminNationalAcquisitionSchema===2&&h.adminNationalAcquisitionSummarySchema===1,'Backend health flags missing.');
  const unauth=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'ops_users',data:{}}),redirect:'error',signal:AbortSignal.timeout(30000)});
  must(unauth.status===401,'Backend unauthenticated Admin request was not denied.');
  return stableHealth(h);
 }
 async function signedWebhookGuard(){
  // Invalid HMAC must be rejected before processing; no recipient or messages.
  const res=await fetch('https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaWhatsAppWebhook',{method:'POST',headers:{'Content-Type':'application/json','X-Hub-Signature-256':'sha256='+'0'.repeat(64)},body:'{}',redirect:'error',signal:AbortSignal.timeout(30000)});
  must([401,403].includes(res.status),'Webhook invalid-signature request was not denied.');
  return res.status;
 }
 const before=await allFiles(cli,HOST),originalVersion=await cli.hosting('GET','/'+HOST);
 must(await host()===HOST&&before.size===170&&hash(Buffer.from(JSON.stringify([...before].sort((a,b)=>a[0].localeCompare(b[0])))))===HOST_HASH&&hash(Buffer.from(canonical(originalVersion.config??{})))===HOST_CONFIG,'Live Hosting baseline changed.');
 must([...managed].every(([a,b])=>before.get(a)===b.oldHash),'Live Admin asset baseline changed.');
 const closed=await readControls();must(W.sameClosedControls(closed,closed),'NBC controls or reservations are not closed.');
 const communication=await maybe(fire,DB+'/documents/teyzaBusinessCommunicationSettings/control');
 const commHash=hash(Buffer.from(canonical(communication??null)));
 const refs={};for(const n of ['teyzaSellerMessageNotification','teyzaWhatsAppHumanReply','teyzaPublicationRepair','teyzaWhatsAppWebhook'])refs[n]=await get(fn,fnPath(n));
 const old=new Map(),current=new Map(),workerState=new Map(),updated=new Map();
 for(const n of TARGETS){
  const f=await get(fn,fnPath(n)),cr=await get(run,runPath(n)),s=plan.existingFunctionSnapshots[n],source=sourceIdentity(f,n);
  must(hash(Buffer.from(canonical(f)))===s.functionConfigSha256&&same(source,s.source)&&currentRevision(cr)===s.revision&&await archiveHash(source)===s.archiveSha256,'Existing function baseline differs: '+n);
  const v={source,revision:s.revision,config:normalizedFunction(f),run:stableRun(cr),iam:await policy(n),invokerIamDisabled:cr.invokerIamDisabled===true,updatedAt:f.updateTime};
  old.set(n,v);current.set(n,v);
 }
 for(const cp of checkpoints){
  const op=await get(fn,cp.operation);must(op.done===true&&!op.error,'Verified worker operation no longer confirmed: '+cp.name);
  const f=await get(fn,fnPath(cp.name)),spec=W.buildSpec(cp.name,cp.source,refs),cr=await get(run,runPath(cp.name)),iam=await policy(cp.name);
  W.verifySpec(f,spec);must(f.labels?.['teyza-release']==='nbc-team-20261202'&&same(sourceIdentity(f,cp.name),cp.source)&&(f.eventTrigger?.trigger||null)===cp.trigger&&currentRevision(cr)===cp.revision&&await archiveHash(cp.source)===ZIP_HASH,'Verified worker source or revision changed: '+cp.name);
  must(cr.invokerIamDisabled!==true&&!(iam.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'Verified worker unexpectedly permits public invocation.');
  const a=await json('https://policytroubleshooter.googleapis.com/v3/iam:troubleshoot',{accessTuple:{principal:W.SA,permission:'run.routes.invoke',fullResourceName:'//run.googleapis.com/'+runPath(cp.name)}});must(a.overallAccessState==='CAN_ACCESS','Verified worker invocation policy changed: '+cp.name);
  workerState.set(cp.name,{cp,spec,snapshot:W.workerSnapshot(f),iam,updatedAt:f.updateTime});
 }
 const sweep=await get(fn,fnPath('teyzaNbcWorkSweep')),schedulerSpec=W.schedulerSpec(sweep.serviceConfig.uri);
 const beforeHealth=await health(),beforeGuard=await signedWebhookGuard();
 let expectedHost=HOST;
 async function baseline(){
  must(expectedInventory(p.functionInventory,await inventory(),W.NEW_NAMES,updated),'Production function inventory differs.');
  must(await host()===expectedHost,'Live Hosting changed concurrently.');
  must((await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore')).rulesetName===RULE,'Active ruleset changed.');
  const rr=await get(rules,RULE);must(rr.source?.files?.length===1&&hash(Buffer.from(rr.source.files[0].content))===RULE_HASH,'Active Firestore rules bytes changed.');
  must(W.sameClosedControls(closed,await readControls()),'NBC operating controls or reservations changed.');
  must(hash(Buffer.from(canonical(await maybe(fire,DB+'/documents/teyzaBusinessCommunicationSettings/control')??null)))===commHash,'Existing business communication control changed.');
  const q=outboxProbe(),v=await req(fire,'POST',q.parent+':runQuery',q.body),rows=Array.isArray(v)?v:[v];
  must(rows.length>0&&rows.every(x=>x&&typeof x==='object'&&!x.document&&!x.error),'NBC outbox no longer verified empty.');
  const j=W.schedulerComparison(await get(sched,JOB),schedulerSpec);
  must(j.pass&&j.actual.lastStatusCode===0,'NBC scheduler configuration or latest attempt status differs.');
  for(const [n,w] of workerState){
   const f=await get(fn,fnPath(n)),cr=await get(run,runPath(n));W.verifySpec(f,w.spec);
   must(W.compareWorkerSnapshots(w.snapshot,W.workerSnapshot(f)).pass&&f.updateTime===w.updatedAt&&currentRevision(cr)===w.cp.revision&&cr.invokerIamDisabled!==true&&same(await policy(n),w.iam),'Verified worker changed: '+n);
  }
  for(const [n,v] of current){
   const f=await get(fn,fnPath(n)),cr=await get(run,runPath(n));
   must(f.updateTime===v.updatedAt&&same(sourceIdentity(f,n),v.source)&&currentRevision(cr)===v.revision&&(cr.invokerIamDisabled===true)===v.invokerIamDisabled,'Existing function source or live revision changed: '+n);
   safeDiff(n+' function',v.config,normalizedFunction(f));safeDiff(n+' runtime',v.run,stableRun(cr));safeDiff(n+' IAM',v.iam,await policy(n));
  }
 }
 const permissions=['cloudfunctions.functions.update','cloudfunctions.functions.sourceCodeSet'];
 const op=await json('https://cloudresourcemanager.googleapis.com/v1/projects/'+PROJECT+':testIamPermissions',{permissions});
 must(permissions.every(x=>op.permissions?.includes(x)),'Operator lacks existing-function source update permission.');
 const act=await json('https://iam.googleapis.com/v1/projects/-/serviceAccounts/'+encodeURIComponent(W.SA)+':testIamPermissions',{permissions:['iam.serviceAccounts.actAs']});
 must(act.permissions?.includes('iam.serviceAccounts.actAs'),'Operator cannot use existing runtime identity.');
 const domain=await cli.hosting('GET','/projects/'+PROJECT+'/sites/'+PROJECT+'/customDomains/teyza.co.za');
 must(domain.name?.endsWith('/customDomains/teyza.co.za'),'Custom domain mismatch.');
 await baseline();
 const summary={project:PROJECT,applicationCommit:APP,toolCommit:head,mode,workersVerified:W.NEW_NAMES,schedulerVerified:true,sourceOnlyTargets:TARGETS,updateMask:'buildConfig.source',managedAssets:ASSETS,unrelatedHostingFiles:166,activationControlsClosed:true,existingBusinessCommunicationPreserved:true,oldFunctions:Object.fromEntries([...old].map(([n,v])=>[n,{source:v.source,revision:v.revision,archiveSha256:plan.existingFunctionSnapshots[n].archiveSha256}])),oldHosting:HOST,oldRuleset:RULE,productionWrites:0,messagesSent:0};
 console.log(JSON.stringify(summary,null,2));
 if(mode==='--check'){console.log('NBC FINAL ADMIN PREFLIGHT PASSED. No production changes made.');return;}
 const record={...summary,status:'STARTED',steps:[],newFunctions:{},newHosting:null,activation:false};
 const journal=path.join(folder,'final-admin-deployment-'+Date.now()+'.json');
 const save=()=>fs.writeFileSync(journal,JSON.stringify(record,null,2)+'\n',{mode:0o600});
 fs.writeFileSync(journal,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
 function mark(name,status,detail={}){record.steps.push({name,status,at:new Date().toISOString(),...detail});save();console.log(name+': '+status);}
 async function upload(bytes){
  const x=await req(fn,'POST',PARENT+'/functions:generateUploadUrl',{environment:'GEN_2'}),u=new URL(x.uploadUrl||'');
  must(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com'))&&x.storageSource?.bucket&&x.storageSource?.object,'Unexpected source upload destination.');
  const res=await fetch(u,{method:'PUT',headers:{'Content-Type':'application/zip'},body:bytes,redirect:'error',signal:AbortSignal.timeout(180000)});must(res.ok,'Function source upload failed.');
  return x.storageSource;
 }
 async function poll(v,name){
  must(typeof v.name==='string'&&/^projects\/[^/]+\/locations\/us-central1\/operations\/[^/]+$/.test(v.name),'Unexpected function operation identity.');
  const operation=v.name;mark(name,'OPERATION_STARTED',{operation});const start=Date.now();
  while(!v.done){must(Date.now()-start<25*60*1000,'Function update still pending; reconcile journal before retry.');await delay(5000);v=await get(fn,operation);}
  must(!v.error,'Function source-only update failed: '+name);
 }
 try{
  for(const n of TARGETS){
   await baseline();mark(n,'SOURCE_UPDATE_STARTED');
   const pkg=packages.get(n),storage=await upload(pkg.bytes);await baseline();
   await poll(await req(fn,'PATCH',fnPath(n),approvedPatch(n,storage),{updateMask:'buildConfig.source'}),n);
   const f=await get(fn,fnPath(n)),cr=await get(run,runPath(n)),prior=old.get(n),source=sourceIdentity(f,n),revision=currentRevision(cr);
   record.newFunctions[n]={source,revision,archiveSha256:null};save();
   must(revision!==prior.revision&&source.generation!==prior.source.generation&&await archiveHash(source)===pkg.hash,'New immutable source or revision differs: '+n);
   record.newFunctions[n].archiveSha256=pkg.hash;save();
   safeDiff(n+' function',prior.config,normalizedFunction(f));safeDiff(n+' runtime',prior.run,stableRun(cr));safeDiff(n+' IAM',prior.iam,await policy(n));
   must((cr.invokerIamDisabled===true)===prior.invokerIamDisabled,'Existing function invocation settings changed.');
   const v={...prior,source,revision,updatedAt:f.updateTime};current.set(n,v);updated.set(n,{name:fnPath(n),state:'ACTIVE',updatedAt:f.updateTime});
   safeDiff('teyzaMobile health',beforeHealth,await health());must(await signedWebhookGuard()===beforeGuard,'Existing webhook signature guard changed.');
   await baseline();mark(n,'SOURCE_AND_CONFIGURATION_VERIFIED',{revision,sourceSha256:pkg.hash});
  }
  await baseline();mark('ADMIN_HOSTING','CLONE_STARTED');
  let op=await cli.hosting('POST','/'+BASE+'/versions:clone',{sourceVersion:HOST,finalize:false});const operation=op.name;
  must(typeof operation==='string'&&operation,'Hosting clone operation missing.');mark('ADMIN_HOSTING','CLONE_OPERATION',{operation});
  const start=Date.now();while(!op.done){must(Date.now()-start<300000,'Hosting clone still pending.');await delay(1000);op=await cli.hosting('GET','/'+operation.replace(/^\//,''));}
  must(!op.error,'Hosting clone failed.');
  const version=versionName(op.response?.name);record.newHosting=version;save();
  const pop=await cli.hosting('POST','/'+version+':populateFiles',{files:Object.fromEntries([...managed].map(([a,v])=>[a,v.hash]))});
  const byHash=new Map([...managed.values()].map(v=>[v.hash,v]));
  for(const h of pop.uploadRequiredHashes||[]){must(byHash.has(h),'Hosting requested an unexpected file.');await cli.upload(pop.uploadUrl+'/'+h,byHash.get(h).bytes);}
  verifyOverlay(before,await allFiles(cli,version),managed,originalVersion.config,(await cli.hosting('GET','/'+version)).config);
  await cli.hosting('PATCH','/'+version,{status:'FINALIZED'},{updateMask:'status'});mark('ADMIN_HOSTING','FOUR_FILES_VERIFIED_IN_CLONE');
  await baseline();safeDiff('teyzaMobile health',beforeHealth,await health());must(await signedWebhookGuard()===beforeGuard,'Existing webhook signature guard changed.');
  mark('ADMIN_HOSTING','PUBLISH_STARTED');await cli.hosting('POST','/'+BASE+'/channels/live/releases',{message:'Teyza permanent NBC operational approval — four Admin assets'},{versionName:version});
  must(await host()===version,'Published Hosting version not confirmed.');expectedHost=version;
  verifyOverlay(before,await allFiles(cli,version),managed,originalVersion.config,(await cli.hosting('GET','/'+version)).config);
  for(const [a,v] of managed){const res=await fetch('https://teyza.co.za'+a+'?nbc-release='+APP.slice(0,12),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});must(res.ok&&Buffer.from(await res.arrayBuffer()).equals(v.plain),'Published Admin asset readback differs: '+a);}
  await baseline();safeDiff('teyzaMobile health',beforeHealth,await health());must(await signedWebhookGuard()===beforeGuard,'Existing webhook signature guard changed.');mark('ADMIN_HOSTING','PUBLISHED_AND_VERIFIED');
  record.status='TWO_FUNCTIONS_AND_FOUR_ADMIN_ASSETS_VERIFIED';record.completedAt=new Date().toISOString();record.productionWrites='TWO_SOURCE_UPDATES_AND_SCOPED_HOSTING_RELEASE';record.activationControlsClosed=true;record.runtimeAcceptanceVerified=false;save();
  console.log(JSON.stringify({status:record.status,newFunctions:record.newFunctions,newHosting:version,unrelatedFunctionsPreserved:true,unrelatedHostingFilesPreserved:166,workersPreserved:true,schedulerPreserved:true,rulesPreserved:true,activationControlsClosed:true,applicationControlWrites:0,iamGrantsByRunner:0,messagesSent:0,runtimeAcceptanceVerified:false,journal},null,2));
  console.log('NBC FINAL ADMIN RELEASE VERIFIED. Individual operational approval still requires controlled activation and live acceptance.');
 }catch(e){record.status='STOPPED_RECONCILIATION_REQUIRED';record.failure=W.safeFailure(e);save();console.error('Release stopped. Journal: '+journal);throw e;}
}
if(require.main===module)main().catch(e=>{console.error('NBC final Admin release stopped: '+JSON.stringify(W.safeFailure(e)));console.error('Do not retry or roll back blindly. Reconcile the live state and preserve all journals.');process.exitCode=1;});
module.exports={TARGETS,approvedPatch,policySnapshot,normalizedFunction,expectedInventory,checkWorkerEvidence,checkAssets,verifyOverlay};
