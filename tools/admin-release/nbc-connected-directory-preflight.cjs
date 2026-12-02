'use strict';
// Read-only production preflight and local source package preparation.
// No deploy, source upload, Hosting publish, role/grant/control mutation or sends.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {BASE,allFiles,versionName,preserved}=require('./hosting-patch.cjs');
const {archiveFiles,sourcePath,sourceIdentity}=require('./nbc-team-deployment-preview.cjs');
const {stableRun,stableHealth,currentRevision}=require('./nbc-registration-deploy.cjs');
const {normalizedFunction,policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {validApprovalScope}=require('./nbc-management-hosting.cjs');
const {outboxProbe,decode}=require('./nbc-production-readiness.cjs');
const W=require('./nbc-team-worker-deploy.cjs');
const ROOT=path.resolve(__dirname,'../..'),APP='d4585fbe8466b7e036f70caf5c4a072571a2074f',OLD_APP='0dd13d6c81ea4e944f583960381aed713a129b3d',OLD_UI='3a49283a53e853f11dc4cc4c0a077386fdbcd77a';
const SOURCE='services/teyza-mobile-v39/',WEB='web/teyza-admin/public';
const LIVE='sites/'+PROJECT+'/versions/caf5cab4493744ba',RULE='projects/'+PROJECT+'/rulesets/d46d78e3-48fc-4ca7-ae0c-1158cd95ac1d',RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const PARENT='projects/'+PROJECT+'/locations/us-central1',DB='projects/'+PROJECT+'/databases/(default)/documents',JOB=PARENT+'/jobs/firebase-schedule-teyzaNbcWorkSweep-us-central1';
const MOBILE='teyzaMobile',ROUTING=['teyzaNbcProspectWork','teyzaNbcSupportWork','teyzaNbcInterestWork','teyzaNbcWorkSweep'],TARGETS=[MOBILE,...ROUTING],PRESERVED=['teyzaWhatsAppWebhook','teyzaNbcWhatsAppReply'];
const ASSETS=['/admin.html','/js/teyza-app-admin.js','/js/teyza-operations.js','/js/teyza-business-acquisition.js'];
const BACKEND_DELTA=['admin-session.js','business-acquisition.js','nbc-management.js','nbc-management.test.js','nbc-registration-invite.js','nbc-registration-invite.test.js','nbc-work-routing.js','nbc-work-routing.test.js','operations.test.js','seller-experience.js'];
const TOOL_FILES=['tools/admin-release/nbc-connected-directory-preflight.cjs','tools/admin-release/nbc-connected-directory-preflight.test.cjs','docs/TEYZA_NBC_CONNECTED_DIRECTORY_PRODUCTION_20261202.md'];
const PREVIEW='deployment-preview-1796186955250',WORKERS_EVIDENCE='worker-stage-verified-1796190519494.json',FINAL_ADMIN='final-admin-deployment-1796191669852.json',UI_JOURNAL='nbc-management-hosting-1796200222032.json';
const MOBILE_HASH='6d347ceca39021c05b01eae7a9e894cda8e3c29a405897f0e518314becc06eaa',WORKER_HASH='10bcfed92f867e1017eb3e8c6f3d8a6d3f824a07b8a775981664a05e53b762db';
const CONTROLS=['teyzaNbcControl/scope','teyzaNbcControl/manualSenders','teyzaNbcControl/workRouting','teyzaNbcControl/whatsappInbox','teyzaNbcControl/registrationInvitations','teyzaBusinessCommunicationSettings/control'];
const MAX=64*1024*1024,hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort()):x);
const same=(a,b)=>canonical(a)===canonical(b);
const digest=v=>hash(Buffer.from(canonical(v)));
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const paths=(...a)=>git(...a).toString().split(/\r?\n/).filter(Boolean);
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const fnName=n=>PARENT+'/functions/'+n,runName=n=>PARENT+'/services/'+n.toLowerCase();
// Firestore query helpers already return /projects/... while the other
// callers use projects/.... Preserve exactly one leading slash.
function requestPath(p){
 must(typeof p==='string'&&p.length>0&&!p.startsWith('//')&&!/[\s?#\\]/.test(p)&&!p.includes('://'),'Invalid API resource path.');
 return p.startsWith('/')?p:'/'+p;
}
async function stage(label,work){
 console.log('CHECK: '+label);
 try{return await work();}
 catch(e){console.error('CHECK FAILED: '+label);throw e;}
}
async function jsonResponse(response,label){
 must(response.ok,label+' HTTP '+response.status+'.');
 const type=response.headers.get('content-type')||'';
 must(/^application\/(?:json|[a-z0-9.+-]+\+json)(?:\s*;|$)/i.test(type),label+' returned non-JSON content.');
 try{return await response.json();}catch{throw Error(label+' returned invalid JSON.');}
}
function parseArgs(a){
 const [mode,folder]=a;
 must(a.length===2&&mode==='--check'&&typeof folder==='string'&&folder.trim()&&!folder.startsWith('--'),'Use --check with the existing release-evidence directory.');
 return folder;
}
function validateDelta(backend,web,tools){
 const exact=(a,b)=>same([...a].sort(),[...b].sort());
 must(exact(backend,BACKEND_DELTA.map(n=>SOURCE+n)),'Unexpected backend delta from production application.');
 must(exact(web,ASSETS.map(p=>WEB+p)),'Unexpected Hosting delta from published management interface.');
 must(tools.every(p=>TOOL_FILES.includes(p)),'Unexpected changes beyond the tested application commit.');
}
function checkControls(d){
 const [scope,manual,work,inbox,invites]=d;
 must(validApprovalScope(scope)&&scope.operationalTeam.consultantUids.length>0,'Permanent consultant approvals are not verified.');
 must(work?.enabled===true&&work.geographyPolicy==='admin-reviewed-provinces-v2'&&Number.isSafeInteger(work.enabledAt)&&work.enabledAt>0,'Existing reviewed work routing is not verified.');
 must(manual?.enabled!==true&&inbox?.enabled!==true&&inbox?.introduction?.enabled!==true&&invites?.enabled!==true,'Messaging or registration invitation controls are not closed. Review without changing them.');
 return scope.operationalTeam.consultantUids.length;
}
function sourceSnapshot(n,f,r,iam){
 return {name:n,source:sourceIdentity(f,n),revision:currentRevision(r),updatedAt:f.updateTime,configSha256:digest(normalizedFunction(f)),runtimeSha256:digest(stableRun(r)),policySha256:digest(policySnapshot(iam)),invokerIamDisabled:r.invokerIamDisabled===true};
}
function sameSource(a,b){return !!a&&!!b&&a.bucket===b.bucket&&a.object===b.object&&String(a.generation)===String(b.generation);}
function verifyPriorEvidence(worker,admin,ui){
 must(worker?.status==='FIVE_WORKERS_AND_SCHEDULER_RECONCILED'&&worker.project===PROJECT&&worker.applicationCommit===OLD_APP&&worker.invocationPermissionsVerified===true&&worker.scheduler?.configurationVerified===true&&Array.isArray(worker.workers)&&worker.workers.length===5&&W.NEW_NAMES.every(n=>worker.workers.filter(w=>w.name===n).length===1),'Prior verified worker evidence is missing or differs.');
 must(admin?.status==='TWO_FUNCTIONS_AND_FOUR_ADMIN_ASSETS_VERIFIED'&&admin.project===PROJECT&&admin.applicationCommit===OLD_APP&&admin.newHosting==='sites/'+PROJECT+'/versions/36a1b17ec5878767'&&admin.newFunctions?.[MOBILE]?.revision==='teyzamobile-00063-kug'&&admin.newFunctions[MOBILE].archiveSha256===MOBILE_HASH&&admin.newFunctions?.teyzaWhatsAppWebhook?.revision==='teyzawhatsappwebhook-00015-xeq'&&admin.newFunctions.teyzaWhatsAppWebhook.archiveSha256===WORKER_HASH,'Prior final Admin release evidence differs.');
 must(ui?.status==='FIVE_UI_FILES_PUBLISHED_AND_VERIFIED'&&ui.project===PROJECT&&ui.uiCommit===OLD_UI&&ui.newHosting===LIVE&&ui.permanentApprovalEnabled===true,'Prior management Hosting publication evidence differs.');
 const old=new Map(worker.workers.map(w=>[w.name,{source:w.source,revision:w.revision,archiveSha256:WORKER_HASH}]));
 for(const n of [MOBILE,'teyzaWhatsAppWebhook'])old.set(n,admin.newFunctions[n]);return old;
}
function trackedSource(){
 const rows=git('ls-tree','-r','-z',APP,'--',SOURCE).toString('utf8').split('\0').filter(Boolean),out=new Map();
 for(const row of rows){const m=/^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(row);
  must(m&&m[2].startsWith(SOURCE),'Unexpected tracked source entry.');
  const name=m[2].slice(SOURCE.length);must(sourcePath(name)&&!out.has(name),'Unsafe or duplicate package path.');out.set(name,git('cat-file','blob',m[1]));
 }
 must(out.has('index.js')&&out.has('index.admin-only.js')&&out.has('package.json')&&out.has('package-lock.json')&&out.has('nbc-registration-invite.js'),'Reviewed application source incomplete.');
 return out;
}
async function writeZip(files,target){
 const archiver=require('archiver'),a=archiver('zip',{zlib:{level:9}}),stream=fs.createWriteStream(target,{flags:'wx',mode:0o600});
 const done=new Promise((resolve,reject)=>{stream.on('close',resolve);stream.on('error',reject);a.on('error',reject);a.on('warning',reject);});
 a.pipe(stream);for(const [name,bytes] of files)a.append(bytes,{name,date:new Date('2026-12-02T00:00:00Z'),mode:0o644});
 await a.finalize();await done;
 must(fs.statSync(target).size<=MAX,'Local source archive too large.');
 const tar=(...a)=>execFileSync('tar',a,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 const names=tar('-tf',target).toString().split(/\r?\n/).filter(Boolean);
 must(names.length===files.size&&new Set(names).size===names.length&&names.every(n=>files.has(n)),'Local archive member mismatch.');
 for(const n of names)must(tar('-xOf',target,n).equals(files.get(n)),'Local source archive bytes differ.');
 return {filename:path.basename(target),files:files.size,sha256:hash(fs.readFileSync(target))};
}
async function main(){
 const folder=parseArgs(process.argv.slice(2));
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 must(fs.statSync(folder).isDirectory(),'Release evidence directory not found.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(!git('status','--porcelain','--untracked-files=no').toString().trim()&&git('merge-base',APP,head).toString().trim()===APP,'Use a clean reviewed release checkout.');
 validateDelta(paths('diff','--name-only',OLD_APP,APP,'--',SOURCE),paths('diff','--name-only',OLD_UI,APP,'--',WEB),paths('diff','--name-only',APP,head));
 const old=verifyPriorEvidence(json(path.join(folder,PREVIEW,WORKERS_EVIDENCE)),json(path.join(folder,PREVIEW,FINAL_ADMIN)),json(path.join(folder,UI_JOURNAL)));
 const cli=await stage('Firebase CLI authentication',connect),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const c=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fn=c('https://cloudfunctions.googleapis.com','v2'),run=c('https://run.googleapis.com','v2'),fire=c('https://firestore.googleapis.com'),rules=c('https://firebaserules.googleapis.com'),sched=c('https://cloudscheduler.googleapis.com');
 const req=async(client,method,p,body,queryParams)=>{
  const resource=requestPath(p);
  try{return (await client.request({method,path:resource,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}})).body;}
  catch(e){
   // No request or response payloads, authorization headers or query values.
   // Missing optional control documents are handled by maybe(), not failures.
   if(errorInfo(e).http!==404)console.error('API REQUEST FAILED: '+method+' '+resource);
   throw e;
  }
 };
 const get=(client,p,q)=>req(client,'GET',p,undefined,q);
 const maybe=async(client,p)=>{try{return await get(client,p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const host=async()=>versionName((await cli.hosting('GET','/'+BASE+'/channels/live')).release?.version?.name);
 async function inventory(){
  let next,pages=0,out=[];do{const v=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(next?{pageToken:next}:{})});must(!v.unreachable?.length&&Array.isArray(v.functions)&&++pages<=20,'Function inventory incomplete.');out.push(...v.functions.map(x=>({name:x.name,state:x.state,updatedAt:x.updateTime})));next=v.nextPageToken;}while(next);
  must(new Set(out.map(x=>x.name)).size===out.length&&out.length>0,'Function inventory invalid.');
  return out.sort((a,b)=>a.name.localeCompare(b.name));
 }
 async function controls(){return Promise.all(CONTROLS.map(async p=>{const v=await maybe(fire,DB+'/'+p);return v?decode({mapValue:{fields:v.fields}}):null;}));}
 async function archiveHash(s){
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));u.search=new URLSearchParams({alt:'media',generation:String(s.generation)});
  const res=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});must(res.ok&&res.body,'Immutable live function archive unavailable.');
  let bytes=0;const h=crypto.createHash('sha256');for await(const b of res.body){bytes+=b.length;must(bytes<=MAX,'Live source archive exceeds audit bound.');h.update(b);}must(bytes>0,'Empty live function archive.');return h.digest('hex');
 }
 async function permission(url,permissions){
  const res=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+await getAccessToken(),'Content-Type':'application/json','x-goog-user-project':PROJECT},body:JSON.stringify({permissions}),redirect:'error',signal:AbortSignal.timeout(45000)});
  const v=await jsonResponse(res,'Operator permission check');must(permissions.every(p=>v.permissions?.includes(p)),'Operator lacks a reviewed source-update permission.');
 }
 const before=await stage('Cloud Functions inventory',inventory),initialControls=await stage('Permanent approvals and operational controls',controls),approved=checkControls(initialControls);
 must(await stage('Live Hosting channel',host)===LIVE,'Live Hosting changed since the reviewed management release.');
 const original=await stage('Published Hosting configuration',()=>cli.hosting('GET','/'+LIVE)),manifest=await stage('Published Hosting file inventory',()=>allFiles(cli,LIVE));
 must(original.status==='FINALIZED'&&manifest.size===170&&ASSETS.every(p=>manifest.has(p)),'Unexpected live website manifest.');
 const domain=await stage('Teyza custom domain',()=>cli.hosting('GET','/projects/'+PROJECT+'/sites/'+PROJECT+'/customDomains/teyza.co.za'));
 must(domain.name?.endsWith('/customDomains/teyza.co.za'),'Custom domain not verified.');
 const rr=await stage('Active Firestore ruleset',()=>get(rules,'projects/'+PROJECT+'/releases/cloud.firestore')),r=await stage('Verified Firestore rules source',()=>get(rules,RULE));
 must(rr.rulesetName===RULE&&r.source?.files?.length===1&&hash(Buffer.from(r.source.files[0].content))===RULE_HASH,'Live Firestore rules differ from verified baseline.');
 const outbox=outboxProbe(),q=await stage('NBC outbound queue read-only query',()=>req(fire,'POST',outbox.parent+':runQuery',outbox.body)),rows=Array.isArray(q)?q:[q];
 must(rows.length>0&&rows.every(x=>x&&typeof x==='object'&&!x.document&&!x.error),'NBC outbound queue is not verified clear.');
 console.log('NBC OUTBOUND QUEUE VERIFIED CLEAR');
 const snapshots={};let sweepSpec;
 for(const n of [...TARGETS,...PRESERVED]){
  const [f,cr,iam]=await stage(n+' live configuration and IAM',()=>Promise.all([get(fn,fnName(n)),get(run,runName(n)),get(run,runName(n)+':getIamPolicy',{'options.requestedPolicyVersion':3})])),snapshot=sourceSnapshot(n,f,cr,iam),expected=old.get(n);
  must(expected&&sameSource(snapshot.source,expected.source)&&snapshot.revision===expected.revision&&snapshot.updatedAt===before.find(x=>x.name===fnName(n))?.updatedAt,'Live function provenance changed: '+n);
  must(await stage(n+' immutable archive',()=>archiveHash(snapshot.source))===expected.archiveSha256,'Live immutable source hash differs: '+n);
  if(n!==MOBILE&&n!=='teyzaWhatsAppWebhook')must(!snapshot.invokerIamDisabled&&!(iam.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'Worker invocation policy is unexpectedly public: '+n);
  if(n==='teyzaNbcWorkSweep')sweepSpec=W.schedulerSpec(f.serviceConfig.uri);
  snapshots[n]={...snapshot,archiveSha256:expected.archiveSha256};
  console.log(n+': LIVE SOURCE AND REVISION VERIFIED');
 }
 const scheduler=await stage('Routing scheduler configuration',()=>get(sched,JOB)),sweep=W.schedulerComparison(scheduler,sweepSpec);
 must(sweep.pass&&sweep.actual.lastStatusCode===0,'Existing routing scheduler configuration or status differs.');
 const healthURL='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile';
 const health=await fetch(healthURL,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
 const h=await stage('Mobile backend JSON health',()=>jsonResponse(health,'Mobile backend health'));
 must(h.ok===true&&h.version==='3.26.0'&&h.adminUsers===true&&h.adminSessionRequired===true,'Expected mobile backend health flags missing.');
 const unauth=await fetch(healthURL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'ops_acquisition_registered_list',data:{}}),redirect:'error',signal:AbortSignal.timeout(30000)});
 must(unauth.status===401,'Unauthenticated Admin request not denied.');
 await stage('Operator source-update permissions',()=>permission('https://cloudresourcemanager.googleapis.com/v1/projects/'+PROJECT+':testIamPermissions',['cloudfunctions.functions.update','cloudfunctions.functions.sourceCodeSet']));
 await stage('Operator existing runtime identity permission',()=>permission('https://iam.googleapis.com/v1/projects/-/serviceAccounts/'+encodeURIComponent(W.SA)+':testIamPermissions',['iam.serviceAccounts.actAs']));
 const files=new Map();
 for(const p of ASSETS){
  console.log('CHECK: Published asset '+p);
  const res=await fetch('https://teyza.co.za'+p+'?nbc-connected-preflight='+crypto.randomUUID(),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
  must(res.ok,'Published baseline asset unavailable: '+p);
  const actual=Buffer.from(await res.arrayBuffer()),prior=git('show',OLD_UI+':'+WEB+p);
  must(actual.equals(prior),'Published baseline asset differs from reviewed management UI: '+p);
  const plain=git('show',APP+':'+WEB+p),bytes=zlib.gzipSync(plain,{level:9});
  must(!plain.equals(prior)&&plain.length>0,'Expected changed Admin asset: '+p);
  files.set(p,{plain,bytes,hash:hash(bytes),oldHash:manifest.get(p),sourceSha256:hash(plain)});
 }
 const proposed=new Map(manifest);for(const [p,v] of files)proposed.set(p,v.hash);preserved(manifest,proposed,files);
 // Guard against an independent production release during the read-only check.
 must(await host()===LIVE&&same(before,await inventory())&&same(initialControls,await controls())&&(await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore')).rulesetName===RULE,'Production changed during preflight; review the new state.');
 console.log('CHECK: Prepare and verify local source packages');
 const output=fs.mkdtempSync(path.join(folder,'nbc-connected-directory-preview-')),source=trackedSource();
 const packages={mobile:await writeZip(archiveFiles(source,'mobile'),path.join(output,'teyzaMobile.zip')),routing:await writeZip(archiveFiles(source,'workers'),path.join(output,'teyzaNbcRouting.zip'))};
 const assets=[];
 for(const [p,v] of files){const filename=path.basename(p)+'.gz';fs.writeFileSync(path.join(output,filename),v.bytes,{flag:'wx',mode:0o600});assets.push({path:p,filename,oldHash:v.oldHash,newHash:v.hash,sourceSha256:v.sourceSha256});}
 const plan={status:'CONNECTED_DIRECTORY_READ_ONLY_PREFLIGHT_VERIFIED',project:PROJECT,applicationCommit:APP,toolCommit:head,checkedAt:new Date().toISOString(),targets:TARGETS,sourceUpdateMask:'buildConfig.source',preservedWhatsAppFunctions:PRESERVED,packages,functions:snapshots,functionInventory:before,hosting:{baseline:LIVE,manifestSha256:digest([...manifest]),configSha256:digest(original.config??{}),assets,unrelatedFiles:166},ruleset:RULE,rulesSha256:RULE_HASH,controlsSha256:digest(initialControls),approvedConsultantCount:approved,reviewedRoutingEnabled:true,registrationInvitationsEnabled:false,manualSendingEnabled:false,centralInboxEnabled:false,centralMarketingEnabled:false,schedulerVerified:true,operatorSourcePermissionsVerified:true,outboxClear:true,healthSha256:digest(stableHealth(h)),productionWrites:0,messagesSent:0,runtimeAcceptanceVerified:false};
 fs.writeFileSync(path.join(output,'plan.json'),JSON.stringify(plan,null,2)+'\n',{flag:'wx',mode:0o600});
 console.log(JSON.stringify({status:plan.status,applicationCommit:APP,targets:TARGETS,managedAssets:ASSETS,unrelatedHostingFiles:166,approvedConsultants:approved,reviewedRoutingEnabled:true,invitationCodesEnabled:false,schedulerVerified:true,operatorSourcePermissionsVerified:true,packages,productionWrites:0,messagesSent:0,plan:path.join(output,'plan.json')},null,2));
 console.log('NBC CONNECTED DIRECTORY PREFLIGHT PASSED. Packages prepared locally; no production changes made.');
}
if(require.main===module)main().catch(e=>{const info=errorInfo(e);console.error('NBC connected directory preflight stopped:',info.http?'HTTP '+info.http:info.code||String(e.message||'Unknown error').slice(0,220));console.error('Read-only preflight: no production changes made. Do not use an older release runner.');process.exitCode=1;});
module.exports={APP,OLD_APP,OLD_UI,TARGETS,ASSETS,BACKEND_DELTA,SOURCE,WEB,parseArgs,validateDelta,checkControls,sameSource,verifyPriorEvidence,requestPath,jsonResponse};
