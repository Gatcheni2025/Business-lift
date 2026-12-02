'use strict';
// Planning only. No deploy, Cloud upload, secret payload read, account creation,
// IAM grant, configuration write, or message send exists in this tool.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {allFiles,versionName,BASE}=require('./hosting-patch.cjs');
const ROOT=path.resolve(__dirname,'../..');
const APP='0dd13d6c81ea4e944f583960381aed713a129b3d',BASE_COMMIT='4279d6c5fe3eb20d0dda901e7664c76efe072c0d';
const SOURCE='services/teyza-mobile-v39/',PARENT='projects/'+PROJECT+'/locations/us-central1',DB='projects/'+PROJECT+'/databases/(default)';
const OLD_HOST='sites/'+PROJECT+'/versions/c69a0316bec8e00a',RULE='projects/'+PROJECT+'/rulesets/d46d78e3-48fc-4ca7-ae0c-1158cd95ac1d';
const HASH_RULE='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const HASH_HOST='943d77baeffefe43c974b834a11ae8995416419f9161a5d87344ba21ccc85b25',HASH_HOST_CONFIG='27b3f0b5f367ae124b942cce3fa4b7d0c9e788318e25ac17d19e762cb171cdf4';
const HASH_MOBILE_SOURCE='d100ffd2bc516f8780e05957017fa289b7b7647fa5b152aee3ec742b960b4ebd';
const ASSETS=['/js/teyza-app-admin.js','/js/teyza-operations.js','/js/teyza-business-acquisition.js','/js/teyza-combined-coverage.mjs'];
const WORKERS=['teyzaNbcProspectWork','teyzaNbcSupportWork','teyzaNbcInterestWork','teyzaNbcWorkSweep','teyzaNbcWhatsAppReply'];
const WORKER_DOCUMENTS={teyzaNbcProspectWork:'teyzaBusinessProspects/{reference}',teyzaNbcSupportWork:'teyzaSupportTickets/{reference}',teyzaNbcInterestWork:'teyzaWhatsAppPilotActions/{reference}',teyzaNbcWhatsAppReply:'teyzaNbcWhatsAppOutbox/{jobId}'};
const EXISTING=['teyzaMobile','teyzaWhatsAppWebhook'],REFERENCES=['teyzaWhatsAppHumanReply','teyzaSellerMessageNotification','teyzaPublicationRepair'];
const SECRET='TEYZA_WHATSAPP_ACCESS_TOKEN',MAX=64*1024*1024;
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort()):x);
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const sourcePath=p=>/^[A-Za-z0-9_.\/-]+$/.test(p)&&!p.startsWith('/')&&!p.split('/').some(s=>s==='.'||s==='..'||s===''||s.startsWith('.env')||s==='node_modules')&&!/\.(pem|p12|pfx|key|jks)$/i.test(p);
const knownSA=s=>typeof s==='string'&&/^[A-Za-z0-9_.-]+@[A-Za-z0-9_.-]+\.gserviceaccount\.com$/.test(s);
function sourceIdentity(f,entry){
 const b=f?.buildConfig,s=b?.sourceProvenance?.resolvedStorageSource;
 must(f?.state==='ACTIVE'&&f.environment==='GEN_2'&&b?.runtime==='nodejs22'&&b.entryPoint===entry&&s&&typeof s.bucket==='string'&&/^[a-z0-9][a-z0-9._-]{2,222}$/.test(s.bucket)&&typeof s.object==='string'&&s.object&&/^\d+$/.test(String(s.generation)),'Live source identity unavailable: '+entry);
 return {bucket:s.bucket,object:s.object,generation:String(s.generation)};
}
function evidenceOk(p,r){
 return p?.project===PROJECT&&p.candidateCommit===APP&&p.baseCommit===BASE_COMMIT&&p.backendRevision==='teyzamobile-00062-jul'&&p.hostingVersion===OLD_HOST&&p.hostingFileCount===170&&p.hostingManifestSha256===HASH_HOST&&p.hostingConfigSha256===HASH_HOST_CONFIG&&p.sourceArchiveSha256===HASH_MOBILE_SOURCE&&p.oldSource?.generation==='1796144122350635'&&p.source?.archiveFiles===114&&p.source?.matched===114&&p.source?.pass===true&&p.firestoreRules?.ruleset===RULE&&p.firestoreRules?.sha256===HASH_RULE&&p.firestoreRules?.pass===true&&p.healthOk===true&&p.productionWrites===0&&Array.isArray(p.assets)&&p.assets.length===4&&ASSETS.every(a=>p.assets.some(x=>x.path===a&&x.pass===true))&&Array.isArray(p.functionInventory)&&p.functionInventory.length>0&&r?.project===PROJECT&&r.predeployGatePassed===true&&r.activationGatesClosed===true&&r.outbox?.clear===true&&r.indexReady===true&&r.rules?.activeRuleset===RULE&&r.rules?.hashMatches===true&&r.existingWhatsAppInfrastructureReady===true&&r.productionWrites===0&&r.messagesSent===0&&Array.isArray(r.errors)&&r.errors.length===0;
}
function sourceFiles(){
 const rows=git('ls-tree','-r','-z',APP,'--',SOURCE).toString('utf8').split('\0').filter(Boolean);
 const files=new Map();
 for(const row of rows){const m=/^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(row);must(m&&m[2].startsWith(SOURCE),'Unsafe tracked source entry.');const name=m[2].slice(SOURCE.length);must(sourcePath(name)&&!files.has(name),'Unsafe or duplicate source path.');files.set(name,git('cat-file','blob',m[1]));}
 must(files.has('index.js')&&files.has('index.admin-only.js')&&files.has('package.json')&&files.has('package-lock.json'),'Reviewed runtime source incomplete.');
 return files;
}
function wrapper(names){
 must(Array.isArray(names)&&names.length===new Set(names).size&&names.every(n=>[...WORKERS,'teyzaWhatsAppWebhook'].includes(n)),'Unexpected export selection.');
 return Buffer.from("'use strict';\nprocess.env.TEYZA_ADMIN_DEPLOY_ONLY='1';\nconst all=require('./index');\nfor(const name of "+JSON.stringify(names)+"){const fn=all[name];if(typeof fn!=='function'||fn.__endpoint?.platform!=='gcfv2')throw Error('Invalid reviewed function: '+name);exports[name]=fn;}\n");
}
function archiveFiles(original,kind){
 const files=new Map(original),m=JSON.parse(files.get('package.json').toString('utf8'));
 must(m.main==='index.js'&&m.engines?.node==='22','Unexpected reviewed package entrypoint or runtime.');
 if(kind==='mobile')m.main='index.admin-only.js';
 else if(kind==='workers'){m.main='index.nbc-team-only.js';must(!files.has(m.main),'Generated entrypoint conflicts with tracked source.');files.set(m.main,wrapper(['teyzaWhatsAppWebhook',...WORKERS]));}
 else throw Error('Unexpected package kind.');
 files.set('package.json',Buffer.from(JSON.stringify(m,null,2)+'\n'));
 return files;
}
async function writeArchive(files,target){
 const archiver=require('archiver'),a=archiver('zip',{zlib:{level:9}}),out=fs.createWriteStream(target,{flags:'wx',mode:0o600});
 const complete=new Promise((resolve,reject)=>{out.on('close',resolve);out.on('error',reject);a.on('error',reject);a.on('warning',reject);});a.pipe(out);
 for(const [name,bytes] of files)a.append(bytes,{name,date:new Date('2026-12-02T00:00:00Z'),mode:0o644});
 await a.finalize();await complete;
 must(fs.statSync(target).size<=MAX,'Archive exceeds size limit.');
 const tar=(...args)=>execFileSync('tar',args,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 const names=tar('-tf',target).toString('utf8').split(/\r?\n/).filter(Boolean);
 must(names.length===files.size&&new Set(names).size===names.length&&names.every(n=>files.has(n)),'Archive member list mismatch.');
 for(const n of names)must(tar('-xOf',target,n).equals(files.get(n)),'Archive byte verification failed.');
 return {filename:path.basename(target),files:files.size,sha256:digest(fs.readFileSync(target))};
}
function controlledData(scope,senders,work,inbox){
 return scope?.enforce!==true&&scope?.operationalPilot?.enabled!==true&&scope?.operationalTeam?.enabled!==true&&senders?.enabled!==true&&work?.enabled!==true&&inbox?.enabled!==true&&inbox?.introduction?.enabled!==true;
}
async function downloadHash(source,getAccessToken){
 const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(source.bucket)+'/o/'+encodeURIComponent(source.object));u.search=new URLSearchParams({alt:'media',generation:source.generation});
 const res=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(90000)});
 must(res.ok&&res.body,'Immutable source archive unavailable.');let size=0;const sha=crypto.createHash('sha256');for await(const b of res.body){size+=b.length;must(size<=MAX,'Immutable source archive exceeds audit limit.');sha.update(b);}must(size>0,'Empty immutable source archive.');return sha.digest('hex');
}
function iamChecks(identities,secretResource){
 const project='//cloudresourcemanager.googleapis.com/projects/'+PROJECT,db='//firestore.googleapis.com/'+DB;
 const runtime=[...new Set([identities.routingRuntime,identities.sweepRuntime,identities.replyRuntime,identities.webhookRuntime])];
 const requests=[];
 const add=(principal,fullResourceName,permission)=>requests.push({principal,fullResourceName,permission});
 for(const sa of runtime){must(knownSA(sa),'Proposed worker runtime identity missing.');for(const permission of ['datastore.databases.get','datastore.entities.get','datastore.entities.list','datastore.entities.create','datastore.entities.update'])add(sa,db,permission);add(sa,project,'firebaseauth.users.get');}
 for(const sa of new Set([identities.routingTrigger,identities.replyTrigger])){must(knownSA(sa),'Proposed Eventarc trigger identity missing.');add(sa,project,'eventarc.events.receiveEvent');}
 for(const sa of new Set([identities.replyRuntime,identities.webhookRuntime]))add(sa,secretResource,'secretmanager.versions.access');
 return requests;
}
const successState=s=>s==='CAN_ACCESS';
async function main(){
 must(process.argv.length===5&&process.argv[2]==='--plan-only','Use --plan-only <provenance.json> <readiness.json>. No deployment mode exists.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const head=git('rev-parse','HEAD').toString().trim();must(!git('status','--porcelain','--untracked-files=no').toString().trim()&&git('merge-base',APP,head).toString().trim()===APP,'Use clean preview checkout descending from the exact application commit.');
 const delta=git('diff','--name-only',APP,head).toString().split(/\r?\n/).filter(Boolean);must(delta.every(p=>['tools/admin-release/nbc-team-deployment-preview.cjs','tools/admin-release/nbc-team-deployment-preview.test.cjs','docs/TEYZA_NBC_TEAM_DEPLOYMENT_PREVIEW_20261202.md'].includes(p)),'Application source differs from validated commit.');
 const p=JSON.parse(fs.readFileSync(process.argv[3],'utf8')),r=JSON.parse(fs.readFileSync(process.argv[4],'utf8'));must(evidenceOk(p,r),'Previous production evidence does not match the validated release baseline.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const c=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fn=c('https://cloudfunctions.googleapis.com','v2'),run=c('https://run.googleapis.com','v2'),rules=c('https://firebaserules.googleapis.com'),fire=c('https://firestore.googleapis.com'),iam=c('https://policytroubleshooter.googleapis.com','v3'),sched=c('https://cloudscheduler.googleapis.com');
 const req=(client,method,path,body,queryParams)=>client.request({method,path,body,queryParams,timeout:45000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const get=(client,path,q)=>req(client,'GET',path,undefined,q);
 const maybe=async(client,path)=>{try{return await get(client,path);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 async function inventory(){let next,pages=0,out=[];do{const v=await get(fn,'/projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(next?{pageToken:next}:{})});must(!v.unreachable?.length&&Array.isArray(v.functions)&&++pages<=20,'Function inventory incomplete.');out.push(...v.functions.map(x=>({name:x.name,state:x.state,updatedAt:x.updateTime})));next=v.nextPageToken;}while(next);return out.sort((a,b)=>a.name.localeCompare(b.name));}
 async function baseline(){
  const list=await inventory();must(canonical(list)===canonical([...p.functionInventory].sort((a,b)=>a.name.localeCompare(b.name))),'Production function inventory changed; re-audit before planning.');
  const liveHost=versionName((await cli.hosting('GET','/'+BASE+'/channels/live')).release?.version?.name);must(liveHost===OLD_HOST,'Production Hosting changed.');
  const active=(await get(rules,'/projects/'+PROJECT+'/releases/cloud.firestore')).rulesetName;must(active===RULE,'Production ruleset changed.');
  const rule=await get(rules,'/'+RULE);must(Array.isArray(rule.source?.files)&&rule.source.files.length===1&&digest(Buffer.from(rule.source.files[0].content))===HASH_RULE,'Production rules source changed.');
  const doc=async n=>{const v=await maybe(fire,'/'+DB+'/documents/teyzaNbcControl/'+n);if(!v)return null;return require('./nbc-production-readiness.cjs').decode({mapValue:{fields:v.fields}});};
  const [scope,senders,work,inbox]=await Promise.all(['scope','manualSenders','workRouting','whatsappInbox'].map(doc));
  must(controlledData(scope,senders,work,inbox),'An operational control changed; stop and reconcile.');
  const q=require('./nbc-production-readiness.cjs').outboxProbe(),v=await req(fire,'POST',q.parent+':runQuery',q.body),rows=Array.isArray(v)?v:[v];
  must(rows.length>0&&rows.every(x=>x&&typeof x==='object'&&!x.document&&!x.error),'Outbox is not verified empty.');
  return list;
 }
 const before=await baseline();
 const live={};for(const name of [...EXISTING,...REFERENCES]){const v=await get(fn,'/'+PARENT+'/functions/'+name);must(v?.state==='ACTIVE'&&v?.name===PARENT+'/functions/'+name,'Expected reference function is not active: '+name);live[name]=v;}
 must(WORKERS.every(n=>!before.some(f=>f.name.endsWith('/'+n))),'A new worker already exists; reconcile release state first.');
 const hostFiles=await allFiles(cli,OLD_HOST),hostConfig=(await cli.hosting('GET','/'+OLD_HOST)).config??{};
 must(hostFiles.size===170&&digest(Buffer.from(JSON.stringify([...hostFiles].sort((a,b)=>a[0].localeCompare(b[0])))))===HASH_HOST&&digest(Buffer.from(canonical(hostConfig)))===HASH_HOST_CONFIG,'Live Hosting manifest/config differs.');
 const snapshots={};
 for(const name of EXISTING){const f=live[name],source=sourceIdentity(f,name),service=f.serviceConfig?.service;must(service===PARENT+'/services/'+name.toLowerCase(),'Unexpected Cloud Run service.');
  const serviceData=await get(run,'/'+service),traffic=(serviceData.trafficStatuses||[]).filter(t=>Number(t.percent)>0);
  must(traffic.length===1&&Number(traffic[0].percent)===100&&traffic[0].revision,'Unexpected live traffic allocation.');
  const archiveSha256=await downloadHash(source,getAccessToken),revision=traffic[0].revision.split('/').at(-1);
  const expectedRev=name==='teyzaMobile'?'teyzamobile-00062-jul':'teyzawhatsappwebhook-00014-xaz';
  must(revision===expectedRev,'Live function revision changed: '+name);
  if(name==='teyzaMobile')must(archiveSha256===HASH_MOBILE_SOURCE&&source.generation===p.oldSource.generation&&digest(Buffer.from(canonical(f)))===p.baselineFunctionConfigSha256,'Live mobile source or configuration changed.');
  snapshots[name]={source,archiveSha256,revision,functionConfigSha256:digest(Buffer.from(canonical(f))),runConfigSha256:digest(Buffer.from(canonical(serviceData))),serviceAccount:f.serviceConfig.serviceAccountEmail,secretBindingNames:(f.serviceConfig.secretEnvironmentVariables||[]).map(x=>x.key).sort(),updateMask:'buildConfig.source'};
 }
 const refRoute=live.teyzaSellerMessageNotification,refReply=live.teyzaWhatsAppHumanReply,refSweep=live.teyzaPublicationRepair;
 const identities={routingRuntime:refRoute.serviceConfig?.serviceAccountEmail,routingTrigger:refRoute.eventTrigger?.serviceAccountEmail,sweepRuntime:refSweep.serviceConfig?.serviceAccountEmail,replyRuntime:refReply.serviceConfig?.serviceAccountEmail,replyTrigger:refReply.eventTrigger?.serviceAccountEmail,webhookRuntime:live.teyzaWhatsAppWebhook.serviceConfig?.serviceAccountEmail};
 const sweepJob=await maybe(sched,'/'+PARENT+'/jobs/firebase-schedule-teyzaPublicationRepair-us-central1');identities.referenceSchedulerInvoker=sweepJob?.httpTarget?.oidcToken?.serviceAccountEmail||null;
 const bind=(refReply.serviceConfig?.secretEnvironmentVariables||[]).find(x=>x.key===SECRET&&x.secret===SECRET);
 const webhook=live.teyzaWhatsAppWebhook,webhookBind=(webhook.serviceConfig?.secretEnvironmentVariables||[]).find(x=>x.key===SECRET&&x.secret===SECRET),env=webhook.serviceConfig?.environmentVariables||{},replyEnv=refReply.serviceConfig?.environmentVariables||{};
 must(bind&&webhookBind&&/^\d{5,25}$/.test(env.TEYZA_WHATSAPP_PHONE_NUMBER_ID||'')&&replyEnv.TEYZA_WHATSAPP_PHONE_NUMBER_ID===env.TEYZA_WHATSAPP_PHONE_NUMBER_ID&&(bind.projectId||PROJECT)===(webhookBind.projectId||PROJECT),'WhatsApp reference configuration mismatch.');
 const secretResource='//secretmanager.googleapis.com/projects/'+(bind.projectId||PROJECT)+'/secrets/'+SECRET;
 const checks=[];
 for(const check of iamChecks(identities,secretResource)){try{const result=await req(iam,'POST','/iam:troubleshoot',{accessTuple:check});const state=result.overallAccessState||'UNKNOWN_INFO';checks.push({...check,state,pass:successState(state)});}catch(e){checks.push({...check,state:'UNVERIFIED',http:errorInfo(e).http,pass:false});}}
 const out=path.join(os.homedir(),'Teyza-NBC-Release-Evidence','deployment-preview-'+Date.now());fs.mkdirSync(out,{recursive:false,mode:0o700});
 const original=sourceFiles(),packages=[];
 packages.push(await writeArchive(archiveFiles(original,'mobile'),path.join(out,'teyzaMobile.zip')));
 packages.push(await writeArchive(archiveFiles(original,'workers'),path.join(out,'teyzaNbcWorkersAndWebhook.zip')));
 const files=[];
 for(const a of ASSETS){const plain=git('show',APP+':web/teyza-admin/public'+a),bytes=zlib.gzipSync(plain,{level:9});must(hostFiles.has(a),'Reviewed asset missing from baseline.');
  const file=path.basename(a)+'.gz';fs.writeFileSync(path.join(out,file),bytes,{flag:'wx',mode:0o600});files.push({path:a,filename:file,oldHash:hostFiles.get(a),newHash:digest(bytes),sourceSha256:digest(plain)});}
 await baseline();
 const report={project:PROJECT,applicationCommit:APP,toolCommit:head,scope:'LOCAL_PACKAGE_AND_READ_ONLY_CLOUD_PLAN',productionWrites:0,messagesSent:0,existingFunctionSnapshots:snapshots,packages,hosting:{baseline:OLD_HOST,manifestHash:HASH_HOST,configHash:HASH_HOST_CONFIG,totalFiles:170,unrelatedFilesPreserved:166,assets:files},newWorkers:WORKERS.map(name=>({name,region:'us-central1',...(WORKER_DOCUMENTS[name]?{document:WORKER_DOCUMENTS[name],event:name==='teyzaNbcWhatsAppReply'?'google.cloud.firestore.document.v1.created':'google.cloud.firestore.document.v1.written',retry:true}:{schedule:'every 1 minutes',timeZone:'Africa/Johannesburg'}),secretBindings:name==='teyzaNbcWhatsAppReply'?[SECRET]:[]})),candidateIdentities:identities,iamChecks:checks,iamChecksPass:checks.length>0&&checks.every(x=>x.pass)&&knownSA(identities.referenceSchedulerInvoker),newTargetInvokerPermissions:'REQUIRE_POST_CREATE_VERIFICATION',phoneIdMatchesExistingProvider:true,scopeControlProposal:{enforce:true,operationalTeam:{enabled:false,geographyPolicy:'admin-reviewed-provinces-v2',consultantUids:[]}},workRoutingProposal:{enabled:false,geographyPolicy:'admin-reviewed-provinces-v2'},deploymentAuthorized:false,liveAcceptanceVerified:false};
 fs.writeFileSync(path.join(out,'plan.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(report,null,2));console.log('LOCAL PREVIEW CREATED: '+out);
 if(!report.iamChecksPass){console.log('IAM review incomplete. Do not deploy or grant roles automatically.');process.exitCode=2;}
 else console.log('REFERENCE IAM CHECKS PASSED. Review exact identities, new target invoker bindings and controlled deployment before execution. No production writes.');
}
if(require.main===module)main().catch(e=>{const m=String(e.message||'');console.error('NBC preview stopped: '+(/^(Use |Unexpected |Previous |Application |Production |Live |Expected |A new |An operational |Outbox |Function |Unsafe |Reviewed |Generated |Archive |Immutable |Empty |Proposed |WhatsApp |Reference )/.test(m)&&m.length<180&&!/https?:|Bearer/i.test(m)?m:'local or API verification failed'));process.exitCode=1;});
module.exports={APP,ASSETS,WORKERS,WORKER_DOCUMENTS,evidenceOk,sourcePath,sourceIdentity,wrapper,archiveFiles,controlledData,iamChecks,successState};
