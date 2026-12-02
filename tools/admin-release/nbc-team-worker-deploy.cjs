'use strict';
// First live stage: create exactly five new, inactive NBC workers.
// No existing function update, rule/index/Hosting change, IAM grant,
// business control write, user approval, customer record or message send.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {allFiles,versionName,BASE}=require('./hosting-patch.cjs');
const {APP,WORKERS,WORKER_DOCUMENTS,evidenceOk,sourceIdentity,controlledData}=require('./nbc-team-deployment-preview.cjs');
const {decode,outboxProbe}=require('./nbc-production-readiness.cjs');
const {stableFunction}=require('./nbc-registration-deploy.cjs');
const ROOT=path.resolve(__dirname,'../..'),PREVIEW='e4e4754028e4e10d5d9a5d72158f87d11fccd022';
const REGION='us-central1',PARENT='projects/'+PROJECT+'/locations/'+REGION,DB='projects/'+PROJECT+'/databases/(default)';
const NUMBER='983479810697',SA=NUMBER+'-compute@developer.gserviceaccount.com',SECRET='TEYZA_WHATSAPP_ACCESS_TOKEN';
const RULE='projects/'+PROJECT+'/rulesets/d46d78e3-48fc-4ca7-ae0c-1158cd95ac1d',RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const HOST='sites/'+PROJECT+'/versions/c69a0316bec8e00a',HOST_HASH='943d77baeffefe43c974b834a11ae8995416419f9161a5d87344ba21ccc85b25',HOST_CONFIG='27b3f0b5f367ae124b942cce3fa4b7d0c9e788318e25ac17d19e762cb171cdf4';
const ZIP='teyzaNbcWorkersAndWebhook.zip',ZIP_HASH='10bcfed92f867e1017eb3e8c6f3d8a6d3f824a07b8a775981664a05e53b762db',MOBILE_HASH='6d347ceca39021c05b01eae7a9e894cda8e3c29a405897f0e518314becc06eaa';
const NEW_NAMES=['teyzaNbcProspectWork','teyzaNbcSupportWork','teyzaNbcInterestWork','teyzaNbcWhatsAppReply','teyzaNbcWorkSweep'];
const JOB=PARENT+'/jobs/firebase-schedule-teyzaNbcWorkSweep-us-central1';
const EXISTING=['teyzaMobile','teyzaWhatsAppWebhook'],REFERENCE=['teyzaSellerMessageNotification','teyzaWhatsAppHumanReply','teyzaPublicationRepair'];
const MAX=64*1024*1024,hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort()):x);
const same=(a,b)=>canonical(a)===canonical(b);
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const fnPath=n=>PARENT+'/functions/'+n;
const servicePath=n=>PARENT+'/services/'+n.toLowerCase();
const sourceHash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const normalizeSource=s=>({bucket:s?.bucket,object:s?.object,generation:String(s?.generation??'')});
function assertPlan(p){
 must(p?.project===PROJECT&&p.applicationCommit===APP&&p.toolCommit===PREVIEW&&p.productionWrites===0&&p.messagesSent===0&&p.deploymentAuthorized===false&&p.scope==='LOCAL_PACKAGE_AND_READ_ONLY_CLOUD_PLAN','Unexpected deployment preview evidence.');
 must(p.phoneIdMatchesExistingProvider===true&&Object.keys(p.candidateIdentities||{}).length===7&&Object.values(p.candidateIdentities).every(x=>x===SA),'Reference worker identities changed or were not verified.');
 must(Array.isArray(p.packages)&&p.packages.length===2&&p.packages.some(x=>x.filename===ZIP&&x.files===123&&x.sha256===ZIP_HASH)&&p.packages.some(x=>x.filename==='teyzaMobile.zip'&&x.files===122&&x.sha256===MOBILE_HASH),'Deployment package evidence differs from reviewed preview.');
 must(p.hosting?.baseline===HOST&&p.hosting?.manifestHash===HOST_HASH&&p.hosting?.configHash===HOST_CONFIG&&p.hosting?.totalFiles===170,'Unexpected Hosting baseline.');
 must(Array.isArray(p.newWorkers)&&p.newWorkers.length===5&&NEW_NAMES.every(n=>p.newWorkers.some(w=>w.name===n&&w.region===REGION&&w.document===WORKER_DOCUMENTS[n])),'Unexpected worker list.');
 for(const [n,rev,gen,digest] of [['teyzaMobile','teyzamobile-00062-jul','1796144122350635','d100ffd2bc516f8780e05957017fa289b7b7647fa5b152aee3ec742b960b4ebd'],['teyzaWhatsAppWebhook','teyzawhatsappwebhook-00014-xaz','1795619530337582','3ea17218e03edbaa11262ab175b41d2a282ae8b41bc0e20cef5749cb321e1318']]){
  const s=p.existingFunctionSnapshots?.[n];must(s?.revision===rev&&s.source?.generation===gen&&s.archiveSha256===digest&&s.serviceAccount===SA&&sourceHash(s.functionConfigSha256)&&sourceHash(s.runConfigSha256),'Unexpected existing function snapshot.');
 }
}
function compareInventory(original,current,created=[]){
 const added=new Set(created);if(added.size!==created.length||created.some(n=>!NEW_NAMES.includes(n)))return false;
 const old=new Map(original.map(x=>[x.name,x])),now=new Map(current.map(x=>[x.name,x]));
 if(old.size!==original.length||now.size!==current.length||now.size!==old.size+added.size)return false;
 return [...old].every(([n,v])=>same(v,now.get(n)))&&[...added].every(n=>!old.has(fnPath(n))&&now.get(fnPath(n))?.state==='ACTIVE');
}
function exactEvent(ref,document,eventType){
 const e=ref?.eventTrigger;
 must(e?.serviceAccountEmail===SA&&typeof e.triggerRegion==='string'&&/^[a-z0-9-]{2,32}$/.test(e.triggerRegion)&&Array.isArray(e.eventFilters),'Reference Eventarc trigger is invalid.');
 const filters=e.eventFilters.filter(f=>f.attribute!=='document');
 must(filters.some(f=>f.attribute==='database'&&f.value==='(default)'&&!f.operator)&&filters.every(f=>['database','namespace'].includes(f.attribute)&&f.value==='(default)'&&!f.operator)&&new Set(filters.map(f=>f.attribute)).size===filters.length,'Reference Firestore event filters do not identify the default database.');
 return {triggerRegion:e.triggerRegion,eventType,eventFilters:[...filters.map(f=>({attribute:f.attribute,value:f.value})),{attribute:'document',value:document,operator:'match-path-pattern'}],serviceAccountEmail:SA,retryPolicy:'RETRY_POLICY_RETRY'};
}
function firebaseEnv(ref){
 const value=ref?.serviceConfig?.environmentVariables?.FIREBASE_CONFIG;
 if(value===undefined)return {};
 let c;try{c=JSON.parse(value);}catch{throw Error('Reference Firebase configuration is invalid.');}
 must(c?.projectId===PROJECT,'Reference Firebase configuration names another project.');
 return {FIREBASE_CONFIG:value};
}
function tokenBinding(ref){
 const b=(ref?.serviceConfig?.secretEnvironmentVariables||[]).filter(x=>x.key===SECRET&&x.secret===SECRET);
 must(b.length===1&&[PROJECT,NUMBER].includes(b[0].projectId||PROJECT)&&/^(latest|\d+)$/.test(b[0].version||''),'Reference WhatsApp secret binding invalid.');
 return {key:SECRET,secret:SECRET,projectId:b[0].projectId||PROJECT,version:b[0].version};
}
function buildSpec(n,storage,refs){
 must(NEW_NAMES.includes(n)&&storage?.bucket&&storage?.object,'Invalid new worker source or name.');
 const reply=n==='teyzaNbcWhatsAppReply',sweep=n==='teyzaNbcWorkSweep';
 const ref=reply?refs.teyzaWhatsAppHumanReply:sweep?refs.teyzaPublicationRepair:refs.teyzaSellerMessageNotification;
 must(ref?.serviceConfig?.serviceAccountEmail===SA,'Reference runtime identity mismatch.');
 const environmentVariables=firebaseEnv(ref);
 if(reply){
  const e=ref.serviceConfig.environmentVariables||{},w=refs.teyzaWhatsAppWebhook?.serviceConfig?.environmentVariables||{};
  must(/^\d{5,25}$/.test(e.TEYZA_WHATSAPP_PHONE_NUMBER_ID||'')&&e.TEYZA_WHATSAPP_PHONE_NUMBER_ID===w.TEYZA_WHATSAPP_PHONE_NUMBER_ID&&/^v\d+\.\d+$/.test(e.TEYZA_WHATSAPP_API_VERSION||'')&&e.TEYZA_WHATSAPP_API_VERSION===w.TEYZA_WHATSAPP_API_VERSION,'Reference WhatsApp environment mismatch.');
  environmentVariables.TEYZA_WHATSAPP_PHONE_NUMBER_ID=e.TEYZA_WHATSAPP_PHONE_NUMBER_ID;environmentVariables.TEYZA_WHATSAPP_API_VERSION=e.TEYZA_WHATSAPP_API_VERSION;
 }
 const serviceConfig={serviceAccountEmail:SA,availableMemory:'256Mi',availableCpu:'1',timeoutSeconds:sweep?120:60,maxInstanceCount:sweep?1:reply?2:5,maxInstanceRequestConcurrency:sweep?1:80,environmentVariables,ingressSettings:'ALLOW_ALL',...(reply?{secretEnvironmentVariables:[tokenBinding(ref)]}:{})};
 const spec={name:fnPath(n),environment:'GEN_2',buildConfig:{runtime:'nodejs22',entryPoint:n,source:{storageSource:storage}},serviceConfig,labels:{'teyza-release':'nbc-team-20261202'}};
 if(!sweep)spec.eventTrigger=exactEvent(ref,WORKER_DOCUMENTS[n],reply?'google.cloud.firestore.document.v1.created':'google.cloud.firestore.document.v1.written');
 return spec;
}
function verifySpec(actual,spec){
 const s=actual?.serviceConfig,b=actual?.buildConfig,x=spec.serviceConfig,n=spec.buildConfig.entryPoint;
 must(actual?.state==='ACTIVE'&&actual.name===spec.name&&actual.environment==='GEN_2'&&b?.runtime===spec.buildConfig.runtime&&b?.entryPoint===n&&s?.service===servicePath(n)&&s.serviceAccountEmail===SA,'New worker runtime configuration differs.');
 must(s.timeoutSeconds===x.timeoutSeconds&&s.maxInstanceCount===x.maxInstanceCount&&s.maxInstanceRequestConcurrency===x.maxInstanceRequestConcurrency&&['256Mi','256M','256MiB','268435456'].includes(s.availableMemory)&&Number(s.availableCpu)===1&&s.ingressSettings===x.ingressSettings,'New worker resource settings differ.');
 for(const [k,v] of Object.entries(x.environmentVariables))must(s.environmentVariables?.[k]===v,'New worker environment differs.');
 const sb=s.secretEnvironmentVariables||[],expected=x.secretEnvironmentVariables||[];
 must(sb.length===expected.length&&expected.every(q=>sb.some(v=>v.key===q.key&&v.secret===q.secret&&v.version===q.version&&[PROJECT,NUMBER].includes(v.projectId||PROJECT))),'New worker secret references differ.');
 if(spec.eventTrigger){const a=actual.eventTrigger,e=spec.eventTrigger;
  const filters=v=>(v||[]).map(f=>({attribute:f.attribute,value:f.value,operator:f.operator||''})).sort((a,b)=>a.attribute.localeCompare(b.attribute));
  must(a?.trigger&&a.triggerRegion===e.triggerRegion&&a.eventType===e.eventType&&a.serviceAccountEmail===SA&&a.retryPolicy===e.retryPolicy&&same(filters(a.eventFilters),filters(e.eventFilters)),'New worker Eventarc trigger differs.');
 }else must(!actual.eventTrigger,'Scheduled worker unexpectedly has an event trigger.');
 return true;
}
function firestorePolicyTuple(permission){
 must(['datastore.databases.get','datastore.entities.get','datastore.entities.list','datastore.entities.create','datastore.entities.update'].includes(permission),'Unexpected Firestore permission.');
 return {principal:SA,permission,fullResourceName:'//cloudresourcemanager.googleapis.com/projects/'+PROJECT,conditionContext:{resource:{service:'firestore.googleapis.com',type:'firestore.googleapis.com/Database',name:DB},request:{receiveTime:new Date().toISOString()}}};
}
function schedulerSpec(uri){
 const u=new URL(uri);must(u.protocol==='https:'&&u.hostname.endsWith('.run.app')&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&u.pathname==='/','Unexpected scheduled worker URI.');
 return {name:JOB,schedule:'* * * * *',timeZone:'Africa/Johannesburg',attemptDeadline:'180s',retryConfig:{retryCount:0},httpTarget:{uri,httpMethod:'POST',oidcToken:{serviceAccountEmail:SA,audience:uri}}};
}
function rootTarget(v){
 if(typeof v!=='string')return null;
 try{const u=new URL(v);return u.protocol==='https:'&&u.hostname.endsWith('.run.app')&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&u.pathname==='/'?u.origin:null;}catch{return null;}
}
function seconds(v){return typeof v==='string'&&/^\d+(?:\.\d+)?s$/.test(v)?Number(v.slice(0,-1)):NaN;}
function schedulerComparison(j,s){
 const h=j?.httpTarget||{},oidc=h.oidcToken||{},expected=s.httpTarget;
 const fields={name:j?.name===s.name,state:j?.state==='ENABLED',schedule:j?.schedule===s.schedule,timeZone:j?.timeZone===s.timeZone,uri:!!rootTarget(expected.uri)&&rootTarget(h.uri)===rootTarget(expected.uri),httpMethod:h.httpMethod==='POST',serviceAccountEmail:oidc.serviceAccountEmail===expected.oidcToken.serviceAccountEmail,audience:oidc.audience===expected.oidcToken.audience,authenticationType:!!h.oidcToken&&!h.oauthToken&&!j?.pubsubTarget&&!j?.appEngineHttpTarget,attemptDeadline:seconds(j?.attemptDeadline??'180s')===seconds(s.attemptDeadline),retryCount:Number(j?.retryConfig?.retryCount??0)===0,maxRetryDuration:seconds(j?.retryConfig?.maxRetryDuration??'0s')===0,emptyBody:!h.body,headers:Object.keys(h.headers||{}).every(k=>['user-agent','content-type','content-length'].includes(k.toLowerCase()))};
 return {pass:Object.values(fields).every(Boolean),fields,uriRootSlashOnly:h.uri!==expected.uri&&fields.uri,actual:{state:j?.state??null,schedule:j?.schedule??null,timeZone:j?.timeZone??null,attemptDeadline:j?.attemptDeadline??null,retryCount:j?.retryConfig?.retryCount??0,lastAttemptTime:j?.lastAttemptTime??null,lastStatusCode:j?.lastAttemptTime?(j?.status?.code??(j?.status?0:null)):null},valuesRedacted:true};
}
function verifyJob(j,s){return schedulerComparison(j,s).pass;}
function sameClosedControls(a,b){return same(a,b)&&controlledData(a[0],a[1],a[2],a[3])&&a[1]?.entries?.length===4&&a[1].entries.every(x=>x.active===false);}
// Recovery is limited to the exact first-worker checkpoint reported by the operator.
const RECOVERY_JOURNAL='worker-deployment-1796188015261.json',FIRST=NEW_NAMES[0];
function recoveryCheckpoint(j,plan){
 must(j?.project===PROJECT&&j.applicationCommit===APP&&j.workerArchiveSha256===ZIP_HASH&&j.mode==='--deploy-workers'&&j.status==='STOPPED_RECONCILIATION_REQUIRED'&&j.activation===false&&j.scheduler===null&&j.allControlsClosed===true&&j.existingFunctionsPreserved===true&&j.hostingAndRulesPreserved===true&&same(j.targets,NEW_NAMES)&&same(j.oldFunctionSnapshots,plan.existingFunctionSnapshots),'Recovery journal does not match the reviewed first-worker stop.');
 const s=j.steps;
 must(Array.isArray(s)&&s.length===3&&s.every(x=>x.name===FIRST)&&same(s.map(x=>x.status),['CREATE_STARTED','OPERATION_STARTED','CREATED_AND_SOURCE_VERIFIED']),'Recovery journal contains a different or uncertain deployment history.');
 const op=s[1].operation,done=s[2];
 must(typeof op==='string'&&/^projects\/[^/]+\/locations\/us-central1\/operations\/[^/]+$/.test(op)&&typeof done.revision==='string'&&/^teyzanbcprospectwork-[a-z0-9-]+$/.test(done.revision)&&done.sourceSha256===ZIP_HASH&&typeof done.source?.bucket==='string'&&typeof done.source?.object==='string'&&/^\d+$/.test(String(done.source?.generation))&&typeof done.trigger==='string'&&done.trigger.length>0,'Recovery checkpoint lacks verified operation, source or revision evidence.');
 return {name:FIRST,operation:op,revision:done.revision,source:normalizeSource(done.source),trigger:done.trigger};
}
const COMPLETE_JOURNAL='worker-deployment-1796188877948.json';
function completedWorkerCheckpoints(j,first,plan){
 must(j?.project===PROJECT&&j.applicationCommit===APP&&j.workerArchiveSha256===ZIP_HASH&&j.mode==='--resume-workers'&&j.status==='STOPPED_RECONCILIATION_REQUIRED'&&j.error==='New scheduler configuration differs.'&&j.previousJournal===RECOVERY_JOURNAL&&j.activation===false&&j.scheduler===null&&j.invocationPermissionsVerified===true&&j.allControlsClosed===true&&j.existingFunctionsPreserved===true&&j.hostingAndRulesPreserved===true&&same(j.targets,NEW_NAMES)&&same(j.alreadyVerified,[FIRST])&&same(j.remainingTargets,NEW_NAMES.slice(1))&&same(j.adoptedWorker,first)&&same(j.oldFunctionSnapshots,plan.existingFunctionSnapshots),'Recovery journal does not match the all-five-worker scheduler checkpoint.');
 const steps=j.steps;
 must(Array.isArray(steps)&&steps.length===18,'Recovery journal contains a different or uncertain scheduler deployment history.');
 const result=[first];
 for(let i=1;i<NEW_NAMES.length;i++){
  const name=NEW_NAMES[i],s=steps.slice((i-1)*3,i*3),op=s[1]?.operation,done=s[2];
  must(s.every(x=>x.name===name)&&same(s.map(x=>x.status),['CREATE_STARTED','OPERATION_STARTED','CREATED_AND_SOURCE_VERIFIED'])&&typeof op==='string'&&/^projects\/[^/]+\/locations\/us-central1\/operations\/[^/]+$/.test(op)&&typeof done.revision==='string'&&new RegExp('^'+name.toLowerCase()+'-[a-z0-9-]+
 return {config:stableFunction(f),source:sourceIdentity(f,f.buildConfig.entryPoint),revision:f.serviceConfig?.revision,state:f.state};
}
function normalizedSnapshot(snapshot){
 const copy=structuredClone(snapshot),e=copy.config.eventTrigger;
 // Eventarc filter criteria are a conjunction; their order cannot change the
 // matched event set. Preserve every attribute, operator, value and extra field.
 // Do not normalize arbitrary arrays or ignore any configuration values.
 if(Array.isArray(e?.eventFilters))e.eventFilters.sort((a,b)=>canonical(a).localeCompare(canonical(b)));
 return copy;
}
function stableWorkerFingerprint(f){
 return hash(Buffer.from(canonical(normalizedSnapshot(workerSnapshot(f)))));
}
function changedFieldPaths(a,b,prefix=''){
 if(same(a,b))return [];
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)||Array.isArray(b))return [prefix||'root'];
 // Never emit configuration values or user-defined environment variable names.
 if(/(?:^|\.)(environmentVariables|labels|secretEnvironmentVariables|secretVolumes)$/.test(prefix))return [prefix];
 return [...new Set([...Object.keys(a),...Object.keys(b)])].sort().flatMap(k=>{
  const field=/^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(k)?k:'[redacted-key]';
  return changedFieldPaths(a[k],b[k],prefix?prefix+'.'+field:field);
 });
}
function compareWorkerSnapshots(before,after){
 const rawChanges=changedFieldPaths(before,after),changes=changedFieldPaths(normalizedSnapshot(before),normalizedSnapshot(after));
 return {pass:changes.length===0,rawChanges,changes,orderOnly:rawChanges.length>0&&changes.length===0};
}
function inventoryDiff(original,current,created){
 const old=new Map(original.map(x=>[x.name,x])),now=new Map(current.map(x=>[x.name,x])),expected=new Set(created.map(fnPath));
 return {missing:[...old.keys()].filter(n=>!now.has(n)),changed:[...old].filter(([n,v])=>now.has(n)&&!same(v,now.get(n))).map(([name,v])=>({name,before:v,after:now.get(name)})),unexpected:[...now.keys()].filter(n=>!old.has(n)&&!expected.has(n)),expectedWorkers:[...expected].map(n=>({name:n,state:now.get(n)?.state||'NOT_LISTED'}))};
}
function safeFailure(e){
 const m=String(e?.message||'');const info=errorInfo(e);
 const known=/^(Use |Unexpected |Production |Application |Reviewed |Reference |Operator |Existing |Immutable |Empty |Live |Firestore |NBC |Function |Permission |Worker |New |Target |One or |Scheduled |Recovery |Verified |First |Invocation |Cannot )/.test(m)&&m.length<180&&!/https?:|Bearer|[\r\n]|access[_-]?token|password/i.test(m);
 return {message:known?m:'API or local verification failed',...(info.http?{http:info.http}:{}),...(info.code?{code:info.code}:{}),...(info.network?{network:true}:{})};
}
async function main(){
 const [mode,folder,prov,ready,extra,confirm]=process.argv.slice(2);
 const complete=mode==='--check-complete',recovery=complete||['--check-resume','--resume-workers'].includes(mode),checkOnly=complete||['--check','--check-resume'].includes(mode);
 must((mode==='--check'&&!extra&&process.argv.length===6||mode==='--deploy-workers'&&extra==='--confirm-five-new-workers-only'&&process.argv.length===7||mode==='--check-resume'&&extra===RECOVERY_JOURNAL&&!confirm&&process.argv.length===7||complete&&extra===COMPLETE_JOURNAL&&!confirm&&process.argv.length===7||mode==='--resume-workers'&&extra===RECOVERY_JOURNAL&&confirm==='--confirm-four-remaining-workers-only'&&process.argv.length===8)&&folder&&prov&&ready,'Use the reviewed check or explicit deployment mode; recovery requires the pinned first-worker journal.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const head=git('rev-parse','HEAD').toString().trim();must(!git('status','--porcelain','--untracked-files=no').toString().trim()&&git('merge-base',PREVIEW,head).toString().trim()===PREVIEW,'Use clean worker deployment checkout.');
 const delta=git('diff','--name-only',PREVIEW,head).toString().split(/\r?\n/).filter(Boolean);
 must(delta.every(x=>['tools/admin-release/nbc-team-worker-deploy.cjs','tools/admin-release/nbc-team-worker-deploy.test.cjs','docs/TEYZA_NBC_WORKER_DEPLOYMENT_20261202.md'].includes(x)),'Application or preview code changed.');
 const plan=JSON.parse(fs.readFileSync(path.join(folder,'plan.json'),'utf8')),p=JSON.parse(fs.readFileSync(prov,'utf8')),r=JSON.parse(fs.readFileSync(ready,'utf8'));
 assertPlan(plan);must(evidenceOk(p,r),'Production preflight evidence differs.');
 const previous=recovery?JSON.parse(fs.readFileSync(path.join(folder,RECOVERY_JOURNAL),'utf8')):null,checkpoint=previous?recoveryCheckpoint(previous,plan):null;
 const completedJournal=complete?JSON.parse(fs.readFileSync(path.join(folder,COMPLETE_JOURNAL),'utf8')):null;
 const checkpoints=complete?completedWorkerCheckpoints(completedJournal,checkpoint,plan):checkpoint?[checkpoint]:[];
 if(checkpoint)console.log(JSON.stringify({recoveryJournal:complete?COMPLETE_JOURNAL:RECOVERY_JOURNAL,previousStop:safeFailure({message:(completedJournal||previous).error}).message,adoptedCandidates:checkpoints.map(c=>c.name),productionWrites:0}));
 const archive=fs.readFileSync(path.join(folder,ZIP));must(archive.length>0&&archive.length<MAX&&hash(archive)===ZIP_HASH,'Reviewed worker ZIP hash mismatch.');
 const mobile=fs.readFileSync(path.join(folder,'teyzaMobile.zip'));must(hash(mobile)===MOBILE_HASH,'Reviewed mobile ZIP hash mismatch.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const c=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fn=c('https://cloudfunctions.googleapis.com','v2'),run=c('https://run.googleapis.com','v2'),rules=c('https://firebaserules.googleapis.com'),fire=c('https://firestore.googleapis.com'),sched=c('https://cloudscheduler.googleapis.com');
 const req=(client,method,path,body,queryParams)=>client.request({method,path,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(v=>v.body);
 const get=(client,path,q)=>req(client,'GET','/'+path,undefined,q);
 const maybe=async(client,path)=>{try{return await get(client,path);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const token=await getAccessToken();
 async function json(url,method='GET',body){
  const res=await fetch(url,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','x-goog-user-project':PROJECT},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(45000)});
  const value=await res.json();must(res.ok,'Permission or metadata API rejected (HTTP '+res.status+').');return value;
 }
 async function iam(tuple){const v=await json('https://policytroubleshooter.googleapis.com/v3/iam:troubleshoot','POST',{accessTuple:tuple});return v.overallAccessState||'UNKNOWN_INFO';}
 async function inventory(){let pageToken,pages=0,out=[];do{const v=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(pageToken?{pageToken}:{})});must(!v.unreachable?.length&&Array.isArray(v.functions)&&++pages<=20,'Function inventory incomplete.');out.push(...v.functions.map(x=>({name:x.name,state:x.state,updatedAt:x.updateTime})));pageToken=v.nextPageToken;}while(pageToken);return out;}
 async function archiveHash(source){
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(source.bucket)+'/o/'+encodeURIComponent(source.object));u.search=new URLSearchParams({alt:'media',generation:source.generation});
  const response=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
  must(response.ok&&response.body,'Immutable deployed archive unavailable.');let size=0;const h=crypto.createHash('sha256');for await(const v of response.body){size+=v.length;must(size<=MAX,'Immutable archive exceeds audit limit.');h.update(v);}must(size>0,'Empty immutable archive.');return h.digest('hex');
 }
 async function readControls(){return Promise.all(['scope','manualSenders','workRouting','whatsappInbox'].map(async n=>{const v=await maybe(fire,DB+'/documents/teyzaNbcControl/'+n);return v?decode({mapValue:{fields:v.fields}}):null;}));}
 const closed=await readControls();must(sameClosedControls(closed,closed),'NBC controls or sender reservations changed.');
 const created=checkpoints.map(c=>c.name),verified=new Map();
 async function baseline(){
  const currentInventory=await inventory();
  if(!compareInventory(p.functionInventory,currentInventory,created)){console.log(JSON.stringify({inventoryDifference:inventoryDiff(p.functionInventory,currentInventory,created)}));throw Error('Production function inventory differs; reconcile before continuing.');}
  must(versionName((await cli.hosting('GET','/'+BASE+'/channels/live')).release?.version?.name)===HOST,'Live Hosting changed.');
  const release=await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore');must(release.rulesetName===RULE,'Firestore ruleset changed.');
  const rr=await get(rules,RULE);must(Array.isArray(rr.source?.files)&&rr.source.files.length===1&&hash(Buffer.from(rr.source.files[0].content))===RULE_HASH,'Firestore rules bytes changed.');
  must(sameClosedControls(closed,await readControls()),'NBC controls or reservations changed.');
  const q=outboxProbe(),v=await req(fire,'POST',q.parent+':runQuery',q.body),rows=Array.isArray(v)?v:[v];must(rows.length>0&&rows.every(x=>x&&typeof x==='object'&&!x.document&&!x.error),'NBC outbox is not verified empty.');
  for(const n of EXISTING){
   const f=await get(fn,fnPath(n)),s=plan.existingFunctionSnapshots[n];must(hash(Buffer.from(canonical(f)))===s.functionConfigSha256&&same(sourceIdentity(f,n),s.source),'Existing function metadata changed: '+n);
   const cr=await get(run,servicePath(n));const traffic=(cr.trafficStatuses||[]).filter(x=>Number(x.percent)>0);must(traffic.length===1&&Number(traffic[0].percent)===100&&traffic[0].revision?.split('/').at(-1)===s.revision,'Existing function traffic changed: '+n);
  }
  for(const [n,expected] of verified){
   const f=await get(fn,fnPath(n)),comparison=compareWorkerSnapshots(expected.snapshot,workerSnapshot(f));
   if(comparison.rawChanges.length)console.log(JSON.stringify({worker:n,metadataComparison:comparison,valuesRedacted:true}));
   must(comparison.pass,'Verified new worker configuration changed: '+n);
   verifySpec(f,expected.spec);
   const cr=await get(run,servicePath(n)),traffic=(cr.trafficStatuses||[]).filter(x=>Number(x.percent)>0);
   must(traffic.length===1&&Number(traffic[0].percent)===100&&traffic[0].revision?.split('/').at(-1)===expected.revision,'Verified new worker traffic changed: '+n);
   const policy=await get(run,servicePath(n)+':getIamPolicy',{'options.requestedPolicyVersion':3});
   must(cr.invokerIamDisabled!==true&&!(policy.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'Verified worker unexpectedly permits public invocation: '+n);
  }
 }
 await baseline();
 const hostFiles=await allFiles(cli,HOST),hostConfig=(await cli.hosting('GET','/'+HOST)).config??{};
 must(hostFiles.size===170&&hash(Buffer.from(JSON.stringify([...hostFiles].sort((a,b)=>a[0].localeCompare(b[0])))))===HOST_HASH&&hash(Buffer.from(canonical(hostConfig)))===HOST_CONFIG,'Live Hosting manifest or configuration changed.');
 const existingScheduler=await maybe(sched,JOB);
 must(complete?!!existingScheduler:!existingScheduler,complete?'NBC scheduler not found after the creation request. Reconcile separately.':'NBC scheduler already exists; reconcile prior release.');
 for(const n of NEW_NAMES){const existing=await maybe(run,servicePath(n));must(created.includes(n)?!!existing:!existing,'Target Cloud Run service differs from the exact checkpoint: '+n);}
 for(const n of EXISTING)must(await archiveHash(plan.existingFunctionSnapshots[n].source)===plan.existingFunctionSnapshots[n].archiveSha256,'Existing immutable source differs: '+n);
 const refs={};for(const n of [...REFERENCE,'teyzaWhatsAppWebhook']){const f=await get(fn,fnPath(n));must(f.state==='ACTIVE'&&f.serviceConfig?.serviceAccountEmail===SA,'Reference function changed: '+n);refs[n]=f;}
 const refJob=await get(sched,PARENT+'/jobs/firebase-schedule-teyzaPublicationRepair-us-central1');must(refJob.httpTarget?.oidcToken?.serviceAccountEmail===SA,'Reference scheduler invocation identity changed.');
 const permissions=['datastore.databases.get','datastore.entities.get','datastore.entities.list','datastore.entities.create','datastore.entities.update'].map(firestorePolicyTuple);
 for(const permission of ['firebaseauth.users.get','eventarc.events.receiveEvent'])permissions.push({principal:SA,permission,fullResourceName:'//cloudresourcemanager.googleapis.com/projects/'+PROJECT});
 const versions=new Set();
 for(const n of ['teyzaWhatsAppHumanReply','teyzaWhatsAppWebhook']){
  const b=tokenBinding(refs[n]),m=await json('https://secretmanager.googleapis.com/v1/projects/'+NUMBER+'/secrets/'+SECRET+'/versions/'+b.version);
  const v=m.name?.split('/').at(-1);must(m.state==='ENABLED'&&/^\d+$/.test(v||''),'Reference secret version metadata is not enabled.');versions.add(v);
 }
 for(const v of versions)permissions.push({principal:SA,permission:'secretmanager.versions.access',fullResourceName:'//secretmanager.googleapis.com/projects/'+NUMBER+'/secrets/'+SECRET+'/versions/'+v});
 const checks=[];for(const t of permissions){const state=await iam(t);checks.push({permission:t.permission,state});must(state==='CAN_ACCESS','Reference IAM policy verification failed: '+t.permission);}
 const act=await json('https://iam.googleapis.com/v1/projects/-/serviceAccounts/'+encodeURIComponent(SA)+':testIamPermissions','POST',{permissions:['iam.serviceAccounts.actAs']});must(act.permissions?.includes('iam.serviceAccounts.actAs'),'Operator cannot use the verified worker identity.');
 const opPerms=['cloudfunctions.functions.create','cloudfunctions.functions.sourceCodeSet','cloudscheduler.jobs.create'];
 const op=await json('https://cloudresourcemanager.googleapis.com/v1/projects/'+PROJECT+':testIamPermissions','POST',{permissions:opPerms});must(opPerms.every(x=>op.permissions?.includes(x)),'Operator lacks a required named-resource deployment permission.');
 // Build every proposed request locally before any upload or creation.
 for(const n of NEW_NAMES)buildSpec(n,{bucket:'preview-only',object:'preview-only.zip'},refs);
 for(const adopted of checkpoints){
  const op=await get(fn,adopted.operation);must(op.done===true&&!op.error,'Recovery operation is not independently verified complete.');
  const n=adopted.name,actual=await get(fn,fnPath(n)),spec=buildSpec(n,adopted.source,refs);verifySpec(actual,spec);
  must(actual.labels?.['teyza-release']==='nbc-team-20261202'&&same(sourceIdentity(actual,n),adopted.source)&&(actual.eventTrigger?.trigger||null)===adopted.trigger&&await archiveHash(adopted.source)===ZIP_HASH,'Recovery worker source, release label or trigger differs from the journal: '+n);
  const cr=await get(run,servicePath(n)),traffic=(cr.trafficStatuses||[]).filter(t=>Number(t.percent)>0);
  must(traffic.length===1&&Number(traffic[0].percent)===100&&traffic[0].revision?.split('/').at(-1)===adopted.revision,'Recovery worker revision differs from the journal: '+n);
  const policy=await get(run,servicePath(n)+':getIamPolicy',{'options.requestedPolicyVersion':3});
  must(cr.invokerIamDisabled!==true&&!(policy.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'First worker unexpectedly permits public invocation.');
  const invokeState=await iam({principal:SA,permission:'run.routes.invoke',fullResourceName:'//run.googleapis.com/'+servicePath(n)});
  console.log(JSON.stringify({worker:n,sourceVerified:true,triggerVerified:true,revision:adopted.revision,invocationPolicyState:invokeState}));
  must(invokeState==='CAN_ACCESS','Recovery worker invocation policy requires targeted review: '+n);
  verified.set(n,{snapshot:workerSnapshot(actual),spec,revision:adopted.revision});
 }
 await baseline();
 const summary={project:PROJECT,applicationCommit:APP,workerArchiveSha256:ZIP_HASH,targets:NEW_NAMES,alreadyVerified:created.slice(),remainingTargets:NEW_NAMES.filter(n=>!created.includes(n)),referenceIamPolicyChecks:checks,operatorPermissionsVerified:true,allControlsClosed:true,existingFunctionsPreserved:true,hostingAndRulesPreserved:true,mode,productionWrites:0,messagesSent:0};
 console.log(JSON.stringify(summary,null,2));
 if(complete){
  const sweep=await get(fn,fnPath('teyzaNbcWorkSweep')),spec=schedulerSpec(sweep.serviceConfig.uri),j=await get(sched,JOB),comparison=schedulerComparison(j,spec);
  console.log(JSON.stringify({schedulerComparison:comparison},null,2));
  must(comparison.pass,'New scheduler configuration differs.');
  await baseline();
  const latest=await get(sched,JOB),finalComparison=schedulerComparison(latest,spec);
  must(finalComparison.pass,'New scheduler configuration changed during reconciliation.');
  const evidence={status:'FIVE_WORKERS_AND_SCHEDULER_RECONCILED',project:PROJECT,applicationCommit:APP,toolCommit:head,previousJournal:COMPLETE_JOURNAL,workers:checkpoints,invocationPermissionsVerified:true,scheduler:{name:JOB,...finalComparison.actual,configurationVerified:true},existingFunctionsPreserved:true,hostingAndRulesPreserved:true,allControlsClosed:true,productionWrites:0,messagesSent:0,runtimeAcceptanceVerified:false,checkedAt:new Date().toISOString()};
  const evidencePath=path.join(folder,'worker-stage-verified-'+Date.now()+'.json');
  fs.writeFileSync(evidencePath,JSON.stringify(evidence,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log(JSON.stringify({...evidence,evidencePath},null,2));
  console.log('NBC WORKER STAGE RECONCILED. No production changes made. Employee activation remains closed.');
  return;
 }
 if(checkOnly){console.log(recovery?'NBC RESUME PREFLIGHT PASSED. First worker retained; four remain. No production changes made.':'NBC WORKER EXECUTION PREFLIGHT PASSED. No production changes made.');return;}
 const journalPath=path.join(folder,'worker-deployment-'+Date.now()+'.json');
 const journal={...summary,startedAt:new Date().toISOString(),oldFunctionSnapshots:plan.existingFunctionSnapshots,previousJournal:checkpoint?RECOVERY_JOURNAL:null,adoptedWorker:checkpoint,steps:[],scheduler:null,activation:false};
 const save=()=>fs.writeFileSync(journalPath,JSON.stringify(journal,null,2)+'\n',{mode:0o600});
 fs.writeFileSync(journalPath,JSON.stringify(journal,null,2)+'\n',{mode:0o600,flag:'wx'});
 async function mark(name,status,details={}){journal.steps.push({name,status,at:new Date().toISOString(),...details});save();console.log(name+': '+status);}
 async function upload(){
  const u=await req(fn,'POST','/'+PARENT+'/functions:generateUploadUrl',{environment:'GEN_2'}),dest=new URL(u.uploadUrl||'');
  must(dest.protocol==='https:'&&!dest.username&&!dest.password&&!dest.port&&(dest.hostname==='storage.googleapis.com'||dest.hostname.endsWith('.storage.googleapis.com'))&&u.storageSource?.bucket&&u.storageSource?.object,'Unexpected signed source upload destination.');
  const response=await fetch(dest,{method:'PUT',headers:{'Content-Type':'application/zip'},body:archive,redirect:'error',signal:AbortSignal.timeout(180000)});must(response.ok,'Worker source upload failed.');
  return u.storageSource;
 }
 async function poll(v,n){must(typeof v.name==='string'&&/^projects\/[^/]+\/locations\/us-central1\/operations\/[^/]+$/.test(v.name),'Unexpected function operation identity.');await mark(n,'OPERATION_STARTED',{operation:v.name});
  const start=Date.now(),operation=v.name;while(!v.done){must(Date.now()-start<25*60*1000,'Function operation still pending; inspect journal before retry.');await sleep(5000);v=await get(fn,operation);}must(!v.error,'Function creation failed: '+n);
 }
 async function verifyInvoker(n){
  const s=await get(run,servicePath(n)),policy=await get(run,servicePath(n)+':getIamPolicy',{'options.requestedPolicyVersion':3});
  must(s.invokerIamDisabled!==true&&!(policy.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'New worker unexpectedly permits public invocation.');
  const state=await iam({principal:SA,permission:'run.routes.invoke',fullResourceName:'//run.googleapis.com/'+servicePath(n)});
  await mark(n,'INVOKER_POLICY_CHECK',{state});
  return state==='CAN_ACCESS';
 }
 try{
  // Creation is a separate phase from invocation review; all business gates
  // stay closed, even if a new target needs a narrowly scoped invoker binding.
  for(const n of NEW_NAMES.filter(n=>!created.includes(n))){
   await baseline();await mark(n,'CREATE_STARTED');
   const storage=await upload();await baseline();
   const spec=buildSpec(n,storage,refs);
   const op=await req(fn,'POST','/'+PARENT+'/functions',spec,{functionId:n});await poll(op,n);
   const actual=await get(fn,fnPath(n));verifySpec(actual,spec);
   const source=sourceIdentity(actual,n);must(await archiveHash(source)===ZIP_HASH,'New worker source hash differs: '+n);
   const runtime=await get(run,servicePath(n));const traffic=(runtime.trafficStatuses||[]).filter(t=>Number(t.percent)>0);
   must(traffic.length===1&&Number(traffic[0].percent)===100&&traffic[0].revision,'New worker traffic not verified.');
   created.push(n);verified.set(n,{snapshot:workerSnapshot(actual),spec,revision:traffic[0].revision.split('/').at(-1)});
   await mark(n,'CREATED_AND_SOURCE_VERIFIED',{revision:traffic[0].revision.split('/').at(-1),source,sourceSha256:ZIP_HASH,trigger:actual.eventTrigger?.trigger||null});
   await baseline();
  }
  let allInvokers=true;for(const n of NEW_NAMES){await baseline();if(!await verifyInvoker(n))allInvokers=false;}
  journal.invocationPermissionsVerified=allInvokers;save();
  must(allInvokers,'One or more new targets require invocation review. No IAM grants or scheduler creation performed.');
  await baseline();
  const sweep=await get(fn,fnPath('teyzaNbcWorkSweep')),jobSpec=schedulerSpec(sweep.serviceConfig.uri);
  must(!await maybe(sched,JOB),'NBC scheduler exists unexpectedly.');
  await mark('teyzaNbcWorkSweep','SCHEDULER_CREATE_STARTED');
  await req(sched,'POST','/'+PARENT+'/jobs',jobSpec);
  const j=await get(sched,JOB);must(verifyJob(j,jobSpec),'New scheduler configuration differs.');
  journal.scheduler={name:j.name,state:j.state,schedule:j.schedule,timeZone:j.timeZone};save();
  await baseline();journal.status='FIVE_WORKERS_AND_SCHEDULER_CREATED';journal.completedAt=new Date().toISOString();save();
  console.log(JSON.stringify({status:journal.status,workersVerified:created,workersCreated:created.filter(n=>n!==checkpoint?.name),retainedWorker:checkpoint?.name||null,invocationPermissionsVerified:true,scheduler:journal.scheduler,existingFunctionsChanged:0,hostingChanged:false,rulesChanged:false,applicationControlWrites:0,iamGrantsByRunner:0,messagesSent:0,runtimeAcceptanceVerified:false,journal:journalPath},null,2));
  console.log('WORKER STAGE COMPLETE. All NBC activation and sending controls remain closed.');
 }catch(e){journal.status='STOPPED_RECONCILIATION_REQUIRED';journal.error=safeFailure(e).message;journal.failureDetails=safeFailure(e);save();console.error('Worker deployment stopped. Journal: '+journalPath);throw e;}
}
if(require.main===module)main().catch(e=>{
 console.error('NBC worker release stopped: '+JSON.stringify(safeFailure(e)));
 console.error('Do not rerun after a partial creation, grant roles, or roll back blindly. Review the journal and live state.');process.exitCode=1;
});
module.exports={NEW_NAMES,SA,assertPlan,compareInventory,exactEvent,buildSpec,verifySpec,firestorePolicyTuple,schedulerSpec,verifyJob,sameClosedControls,recoveryCheckpoint,stableWorkerFingerprint,inventoryDiff,safeFailure,workerSnapshot,compareWorkerSnapshots,changedFieldPaths,schedulerComparison,completedWorkerCheckpoints};
).test(done.revision)&&done.sourceSha256===ZIP_HASH&&typeof done.source?.bucket==='string'&&typeof done.source?.object==='string'&&/^\d+$/.test(String(done.source?.generation))&&(name==='teyzaNbcWorkSweep'?done.trigger===null:typeof done.trigger==='string'&&done.trigger.length>0),'Recovery worker checkpoint lacks exact completed creation evidence.');
  result.push({name,operation:op,revision:done.revision,source:normalizeSource(done.source),trigger:done.trigger});
 }
 must(NEW_NAMES.every((n,i)=>steps[12+i]?.name===n&&steps[12+i].status==='INVOKER_POLICY_CHECK'&&steps[12+i].state==='CAN_ACCESS')&&steps[17]?.name==='teyzaNbcWorkSweep'&&steps[17].status==='SCHEDULER_CREATE_STARTED','Recovery scheduler checkpoint lacks all successful invoker checks.');
 return result;
}
function workerSnapshot(f){
 return {config:stableFunction(f),source:sourceIdentity(f,f.buildConfig.entryPoint),revision:f.serviceConfig?.revision,state:f.state};
}
function normalizedSnapshot(snapshot){
 const copy=structuredClone(snapshot),e=copy.config.eventTrigger;
 // Eventarc filter criteria are a conjunction; their order cannot change the
 // matched event set. Preserve every attribute, operator, value and extra field.
 // Do not normalize arbitrary arrays or ignore any configuration values.
 if(Array.isArray(e?.eventFilters))e.eventFilters.sort((a,b)=>canonical(a).localeCompare(canonical(b)));
 return copy;
}
function stableWorkerFingerprint(f){
 return hash(Buffer.from(canonical(normalizedSnapshot(workerSnapshot(f)))));
}
function changedFieldPaths(a,b,prefix=''){
 if(same(a,b))return [];
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)||Array.isArray(b))return [prefix||'root'];
 // Never emit configuration values or user-defined environment variable names.
 if(/(?:^|\.)(environmentVariables|labels|secretEnvironmentVariables|secretVolumes)$/.test(prefix))return [prefix];
 return [...new Set([...Object.keys(a),...Object.keys(b)])].sort().flatMap(k=>{
  const field=/^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(k)?k:'[redacted-key]';
  return changedFieldPaths(a[k],b[k],prefix?prefix+'.'+field:field);
 });
}
function compareWorkerSnapshots(before,after){
 const rawChanges=changedFieldPaths(before,after),changes=changedFieldPaths(normalizedSnapshot(before),normalizedSnapshot(after));
 return {pass:changes.length===0,rawChanges,changes,orderOnly:rawChanges.length>0&&changes.length===0};
}
function inventoryDiff(original,current,created){
 const old=new Map(original.map(x=>[x.name,x])),now=new Map(current.map(x=>[x.name,x])),expected=new Set(created.map(fnPath));
 return {missing:[...old.keys()].filter(n=>!now.has(n)),changed:[...old].filter(([n,v])=>now.has(n)&&!same(v,now.get(n))).map(([name,v])=>({name,before:v,after:now.get(name)})),unexpected:[...now.keys()].filter(n=>!old.has(n)&&!expected.has(n)),expectedWorkers:[...expected].map(n=>({name:n,state:now.get(n)?.state||'NOT_LISTED'}))};
}
function safeFailure(e){
 const m=String(e?.message||'');const info=errorInfo(e);
 const known=/^(Use |Unexpected |Production |Application |Reviewed |Reference |Operator |Existing |Immutable |Empty |Live |Firestore |NBC |Function |Permission |Worker |New |Target |One or |Scheduled |Recovery |Verified |First |Invocation |Cannot )/.test(m)&&m.length<180&&!/https?:|Bearer|[\r\n]|access[_-]?token|password/i.test(m);
 return {message:known?m:'API or local verification failed',...(info.http?{http:info.http}:{}),...(info.code?{code:info.code}:{}),...(info.network?{network:true}:{})};
}
async function main(){
 const [mode,folder,prov,ready,extra,confirm]=process.argv.slice(2);
 const complete=mode==='--check-complete',recovery=complete||['--check-resume','--resume-workers'].includes(mode),checkOnly=complete||['--check','--check-resume'].includes(mode);
 must((mode==='--check'&&!extra&&process.argv.length===6||mode==='--deploy-workers'&&extra==='--confirm-five-new-workers-only'&&process.argv.length===7||mode==='--check-resume'&&extra===RECOVERY_JOURNAL&&!confirm&&process.argv.length===7||complete&&extra===COMPLETE_JOURNAL&&!confirm&&process.argv.length===7||mode==='--resume-workers'&&extra===RECOVERY_JOURNAL&&confirm==='--confirm-four-remaining-workers-only'&&process.argv.length===8)&&folder&&prov&&ready,'Use the reviewed check or explicit deployment mode; recovery requires the pinned first-worker journal.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const head=git('rev-parse','HEAD').toString().trim();must(!git('status','--porcelain','--untracked-files=no').toString().trim()&&git('merge-base',PREVIEW,head).toString().trim()===PREVIEW,'Use clean worker deployment checkout.');
 const delta=git('diff','--name-only',PREVIEW,head).toString().split(/\r?\n/).filter(Boolean);
 must(delta.every(x=>['tools/admin-release/nbc-team-worker-deploy.cjs','tools/admin-release/nbc-team-worker-deploy.test.cjs','docs/TEYZA_NBC_WORKER_DEPLOYMENT_20261202.md'].includes(x)),'Application or preview code changed.');
 const plan=JSON.parse(fs.readFileSync(path.join(folder,'plan.json'),'utf8')),p=JSON.parse(fs.readFileSync(prov,'utf8')),r=JSON.parse(fs.readFileSync(ready,'utf8'));
 assertPlan(plan);must(evidenceOk(p,r),'Production preflight evidence differs.');
 const previous=recovery?JSON.parse(fs.readFileSync(path.join(folder,RECOVERY_JOURNAL),'utf8')):null,checkpoint=previous?recoveryCheckpoint(previous,plan):null;
 const completedJournal=complete?JSON.parse(fs.readFileSync(path.join(folder,COMPLETE_JOURNAL),'utf8')):null;
 const checkpoints=complete?completedWorkerCheckpoints(completedJournal,checkpoint,plan):checkpoint?[checkpoint]:[];
 if(checkpoint)console.log(JSON.stringify({recoveryJournal:complete?COMPLETE_JOURNAL:RECOVERY_JOURNAL,previousStop:safeFailure({message:(completedJournal||previous).error}).message,adoptedCandidates:checkpoints.map(c=>c.name),productionWrites:0}));
 const archive=fs.readFileSync(path.join(folder,ZIP));must(archive.length>0&&archive.length<MAX&&hash(archive)===ZIP_HASH,'Reviewed worker ZIP hash mismatch.');
 const mobile=fs.readFileSync(path.join(folder,'teyzaMobile.zip'));must(hash(mobile)===MOBILE_HASH,'Reviewed mobile ZIP hash mismatch.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const c=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fn=c('https://cloudfunctions.googleapis.com','v2'),run=c('https://run.googleapis.com','v2'),rules=c('https://firebaserules.googleapis.com'),fire=c('https://firestore.googleapis.com'),sched=c('https://cloudscheduler.googleapis.com');
 const req=(client,method,path,body,queryParams)=>client.request({method,path,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(v=>v.body);
 const get=(client,path,q)=>req(client,'GET','/'+path,undefined,q);
 const maybe=async(client,path)=>{try{return await get(client,path);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const token=await getAccessToken();
 async function json(url,method='GET',body){
  const res=await fetch(url,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','x-goog-user-project':PROJECT},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(45000)});
  const value=await res.json();must(res.ok,'Permission or metadata API rejected (HTTP '+res.status+').');return value;
 }
 async function iam(tuple){const v=await json('https://policytroubleshooter.googleapis.com/v3/iam:troubleshoot','POST',{accessTuple:tuple});return v.overallAccessState||'UNKNOWN_INFO';}
 async function inventory(){let pageToken,pages=0,out=[];do{const v=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(pageToken?{pageToken}:{})});must(!v.unreachable?.length&&Array.isArray(v.functions)&&++pages<=20,'Function inventory incomplete.');out.push(...v.functions.map(x=>({name:x.name,state:x.state,updatedAt:x.updateTime})));pageToken=v.nextPageToken;}while(pageToken);return out;}
 async function archiveHash(source){
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(source.bucket)+'/o/'+encodeURIComponent(source.object));u.search=new URLSearchParams({alt:'media',generation:source.generation});
  const response=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
  must(response.ok&&response.body,'Immutable deployed archive unavailable.');let size=0;const h=crypto.createHash('sha256');for await(const v of response.body){size+=v.length;must(size<=MAX,'Immutable archive exceeds audit limit.');h.update(v);}must(size>0,'Empty immutable archive.');return h.digest('hex');
 }
 async function readControls(){return Promise.all(['scope','manualSenders','workRouting','whatsappInbox'].map(async n=>{const v=await maybe(fire,DB+'/documents/teyzaNbcControl/'+n);return v?decode({mapValue:{fields:v.fields}}):null;}));}
 const closed=await readControls();must(sameClosedControls(closed,closed),'NBC controls or sender reservations changed.');
 const created=checkpoints.map(c=>c.name),verified=new Map();
 async function baseline(){
  const currentInventory=await inventory();
  if(!compareInventory(p.functionInventory,currentInventory,created)){console.log(JSON.stringify({inventoryDifference:inventoryDiff(p.functionInventory,currentInventory,created)}));throw Error('Production function inventory differs; reconcile before continuing.');}
  must(versionName((await cli.hosting('GET','/'+BASE+'/channels/live')).release?.version?.name)===HOST,'Live Hosting changed.');
  const release=await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore');must(release.rulesetName===RULE,'Firestore ruleset changed.');
  const rr=await get(rules,RULE);must(Array.isArray(rr.source?.files)&&rr.source.files.length===1&&hash(Buffer.from(rr.source.files[0].content))===RULE_HASH,'Firestore rules bytes changed.');
  must(sameClosedControls(closed,await readControls()),'NBC controls or reservations changed.');
  const q=outboxProbe(),v=await req(fire,'POST',q.parent+':runQuery',q.body),rows=Array.isArray(v)?v:[v];must(rows.length>0&&rows.every(x=>x&&typeof x==='object'&&!x.document&&!x.error),'NBC outbox is not verified empty.');
  for(const n of EXISTING){
   const f=await get(fn,fnPath(n)),s=plan.existingFunctionSnapshots[n];must(hash(Buffer.from(canonical(f)))===s.functionConfigSha256&&same(sourceIdentity(f,n),s.source),'Existing function metadata changed: '+n);
   const cr=await get(run,servicePath(n));const traffic=(cr.trafficStatuses||[]).filter(x=>Number(x.percent)>0);must(traffic.length===1&&Number(traffic[0].percent)===100&&traffic[0].revision?.split('/').at(-1)===s.revision,'Existing function traffic changed: '+n);
  }
  for(const [n,expected] of verified){
   const f=await get(fn,fnPath(n)),comparison=compareWorkerSnapshots(expected.snapshot,workerSnapshot(f));
   if(comparison.rawChanges.length)console.log(JSON.stringify({worker:n,metadataComparison:comparison,valuesRedacted:true}));
   must(comparison.pass,'Verified new worker configuration changed: '+n);
   verifySpec(f,expected.spec);
   const cr=await get(run,servicePath(n)),traffic=(cr.trafficStatuses||[]).filter(x=>Number(x.percent)>0);
   must(traffic.length===1&&Number(traffic[0].percent)===100&&traffic[0].revision?.split('/').at(-1)===expected.revision,'Verified new worker traffic changed: '+n);
   const policy=await get(run,servicePath(n)+':getIamPolicy',{'options.requestedPolicyVersion':3});
   must(cr.invokerIamDisabled!==true&&!(policy.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'Verified worker unexpectedly permits public invocation: '+n);
  }
 }
 await baseline();
 const hostFiles=await allFiles(cli,HOST),hostConfig=(await cli.hosting('GET','/'+HOST)).config??{};
 must(hostFiles.size===170&&hash(Buffer.from(JSON.stringify([...hostFiles].sort((a,b)=>a[0].localeCompare(b[0])))))===HOST_HASH&&hash(Buffer.from(canonical(hostConfig)))===HOST_CONFIG,'Live Hosting manifest or configuration changed.');
 const existingScheduler=await maybe(sched,JOB);
 must(complete?!!existingScheduler:!existingScheduler,complete?'NBC scheduler not found after the creation request. Reconcile separately.':'NBC scheduler already exists; reconcile prior release.');
 for(const n of NEW_NAMES){const existing=await maybe(run,servicePath(n));must(created.includes(n)?!!existing:!existing,'Target Cloud Run service differs from the exact checkpoint: '+n);}
 for(const n of EXISTING)must(await archiveHash(plan.existingFunctionSnapshots[n].source)===plan.existingFunctionSnapshots[n].archiveSha256,'Existing immutable source differs: '+n);
 const refs={};for(const n of [...REFERENCE,'teyzaWhatsAppWebhook']){const f=await get(fn,fnPath(n));must(f.state==='ACTIVE'&&f.serviceConfig?.serviceAccountEmail===SA,'Reference function changed: '+n);refs[n]=f;}
 const refJob=await get(sched,PARENT+'/jobs/firebase-schedule-teyzaPublicationRepair-us-central1');must(refJob.httpTarget?.oidcToken?.serviceAccountEmail===SA,'Reference scheduler invocation identity changed.');
 const permissions=['datastore.databases.get','datastore.entities.get','datastore.entities.list','datastore.entities.create','datastore.entities.update'].map(firestorePolicyTuple);
 for(const permission of ['firebaseauth.users.get','eventarc.events.receiveEvent'])permissions.push({principal:SA,permission,fullResourceName:'//cloudresourcemanager.googleapis.com/projects/'+PROJECT});
 const versions=new Set();
 for(const n of ['teyzaWhatsAppHumanReply','teyzaWhatsAppWebhook']){
  const b=tokenBinding(refs[n]),m=await json('https://secretmanager.googleapis.com/v1/projects/'+NUMBER+'/secrets/'+SECRET+'/versions/'+b.version);
  const v=m.name?.split('/').at(-1);must(m.state==='ENABLED'&&/^\d+$/.test(v||''),'Reference secret version metadata is not enabled.');versions.add(v);
 }
 for(const v of versions)permissions.push({principal:SA,permission:'secretmanager.versions.access',fullResourceName:'//secretmanager.googleapis.com/projects/'+NUMBER+'/secrets/'+SECRET+'/versions/'+v});
 const checks=[];for(const t of permissions){const state=await iam(t);checks.push({permission:t.permission,state});must(state==='CAN_ACCESS','Reference IAM policy verification failed: '+t.permission);}
 const act=await json('https://iam.googleapis.com/v1/projects/-/serviceAccounts/'+encodeURIComponent(SA)+':testIamPermissions','POST',{permissions:['iam.serviceAccounts.actAs']});must(act.permissions?.includes('iam.serviceAccounts.actAs'),'Operator cannot use the verified worker identity.');
 const opPerms=['cloudfunctions.functions.create','cloudfunctions.functions.sourceCodeSet','cloudscheduler.jobs.create'];
 const op=await json('https://cloudresourcemanager.googleapis.com/v1/projects/'+PROJECT+':testIamPermissions','POST',{permissions:opPerms});must(opPerms.every(x=>op.permissions?.includes(x)),'Operator lacks a required named-resource deployment permission.');
 // Build every proposed request locally before any upload or creation.
 for(const n of NEW_NAMES)buildSpec(n,{bucket:'preview-only',object:'preview-only.zip'},refs);
 for(const adopted of checkpoints){
  const op=await get(fn,adopted.operation);must(op.done===true&&!op.error,'Recovery operation is not independently verified complete.');
  const n=adopted.name,actual=await get(fn,fnPath(n)),spec=buildSpec(n,adopted.source,refs);verifySpec(actual,spec);
  must(actual.labels?.['teyza-release']==='nbc-team-20261202'&&same(sourceIdentity(actual,n),adopted.source)&&(actual.eventTrigger?.trigger||null)===adopted.trigger&&await archiveHash(adopted.source)===ZIP_HASH,'Recovery worker source, release label or trigger differs from the journal: '+n);
  const cr=await get(run,servicePath(n)),traffic=(cr.trafficStatuses||[]).filter(t=>Number(t.percent)>0);
  must(traffic.length===1&&Number(traffic[0].percent)===100&&traffic[0].revision?.split('/').at(-1)===adopted.revision,'Recovery worker revision differs from the journal: '+n);
  const policy=await get(run,servicePath(n)+':getIamPolicy',{'options.requestedPolicyVersion':3});
  must(cr.invokerIamDisabled!==true&&!(policy.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'First worker unexpectedly permits public invocation.');
  const invokeState=await iam({principal:SA,permission:'run.routes.invoke',fullResourceName:'//run.googleapis.com/'+servicePath(n)});
  console.log(JSON.stringify({worker:n,sourceVerified:true,triggerVerified:true,revision:adopted.revision,invocationPolicyState:invokeState}));
  must(invokeState==='CAN_ACCESS','Recovery worker invocation policy requires targeted review: '+n);
  verified.set(n,{snapshot:workerSnapshot(actual),spec,revision:adopted.revision});
 }
 await baseline();
 const summary={project:PROJECT,applicationCommit:APP,workerArchiveSha256:ZIP_HASH,targets:NEW_NAMES,alreadyVerified:created.slice(),remainingTargets:NEW_NAMES.filter(n=>!created.includes(n)),referenceIamPolicyChecks:checks,operatorPermissionsVerified:true,allControlsClosed:true,existingFunctionsPreserved:true,hostingAndRulesPreserved:true,mode,productionWrites:0,messagesSent:0};
 console.log(JSON.stringify(summary,null,2));
 if(complete){
  const sweep=await get(fn,fnPath('teyzaNbcWorkSweep')),spec=schedulerSpec(sweep.serviceConfig.uri),j=await get(sched,JOB),comparison=schedulerComparison(j,spec);
  console.log(JSON.stringify({schedulerComparison:comparison},null,2));
  must(comparison.pass,'New scheduler configuration differs.');
  await baseline();
  const latest=await get(sched,JOB),finalComparison=schedulerComparison(latest,spec);
  must(finalComparison.pass,'New scheduler configuration changed during reconciliation.');
  const evidence={status:'FIVE_WORKERS_AND_SCHEDULER_RECONCILED',project:PROJECT,applicationCommit:APP,toolCommit:head,previousJournal:COMPLETE_JOURNAL,workers:checkpoints,invocationPermissionsVerified:true,scheduler:{name:JOB,...finalComparison.actual,configurationVerified:true},existingFunctionsPreserved:true,hostingAndRulesPreserved:true,allControlsClosed:true,productionWrites:0,messagesSent:0,runtimeAcceptanceVerified:false,checkedAt:new Date().toISOString()};
  const evidencePath=path.join(folder,'worker-stage-verified-'+Date.now()+'.json');
  fs.writeFileSync(evidencePath,JSON.stringify(evidence,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log(JSON.stringify({...evidence,evidencePath},null,2));
  console.log('NBC WORKER STAGE RECONCILED. No production changes made. Employee activation remains closed.');
  return;
 }
 if(checkOnly){console.log(recovery?'NBC RESUME PREFLIGHT PASSED. First worker retained; four remain. No production changes made.':'NBC WORKER EXECUTION PREFLIGHT PASSED. No production changes made.');return;}
 const journalPath=path.join(folder,'worker-deployment-'+Date.now()+'.json');
 const journal={...summary,startedAt:new Date().toISOString(),oldFunctionSnapshots:plan.existingFunctionSnapshots,previousJournal:checkpoint?RECOVERY_JOURNAL:null,adoptedWorker:checkpoint,steps:[],scheduler:null,activation:false};
 const save=()=>fs.writeFileSync(journalPath,JSON.stringify(journal,null,2)+'\n',{mode:0o600});
 fs.writeFileSync(journalPath,JSON.stringify(journal,null,2)+'\n',{mode:0o600,flag:'wx'});
 async function mark(name,status,details={}){journal.steps.push({name,status,at:new Date().toISOString(),...details});save();console.log(name+': '+status);}
 async function upload(){
  const u=await req(fn,'POST','/'+PARENT+'/functions:generateUploadUrl',{environment:'GEN_2'}),dest=new URL(u.uploadUrl||'');
  must(dest.protocol==='https:'&&!dest.username&&!dest.password&&!dest.port&&(dest.hostname==='storage.googleapis.com'||dest.hostname.endsWith('.storage.googleapis.com'))&&u.storageSource?.bucket&&u.storageSource?.object,'Unexpected signed source upload destination.');
  const response=await fetch(dest,{method:'PUT',headers:{'Content-Type':'application/zip'},body:archive,redirect:'error',signal:AbortSignal.timeout(180000)});must(response.ok,'Worker source upload failed.');
  return u.storageSource;
 }
 async function poll(v,n){must(typeof v.name==='string'&&/^projects\/[^/]+\/locations\/us-central1\/operations\/[^/]+$/.test(v.name),'Unexpected function operation identity.');await mark(n,'OPERATION_STARTED',{operation:v.name});
  const start=Date.now(),operation=v.name;while(!v.done){must(Date.now()-start<25*60*1000,'Function operation still pending; inspect journal before retry.');await sleep(5000);v=await get(fn,operation);}must(!v.error,'Function creation failed: '+n);
 }
 async function verifyInvoker(n){
  const s=await get(run,servicePath(n)),policy=await get(run,servicePath(n)+':getIamPolicy',{'options.requestedPolicyVersion':3});
  must(s.invokerIamDisabled!==true&&!(policy.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'New worker unexpectedly permits public invocation.');
  const state=await iam({principal:SA,permission:'run.routes.invoke',fullResourceName:'//run.googleapis.com/'+servicePath(n)});
  await mark(n,'INVOKER_POLICY_CHECK',{state});
  return state==='CAN_ACCESS';
 }
 try{
  // Creation is a separate phase from invocation review; all business gates
  // stay closed, even if a new target needs a narrowly scoped invoker binding.
  for(const n of NEW_NAMES.filter(n=>!created.includes(n))){
   await baseline();await mark(n,'CREATE_STARTED');
   const storage=await upload();await baseline();
   const spec=buildSpec(n,storage,refs);
   const op=await req(fn,'POST','/'+PARENT+'/functions',spec,{functionId:n});await poll(op,n);
   const actual=await get(fn,fnPath(n));verifySpec(actual,spec);
   const source=sourceIdentity(actual,n);must(await archiveHash(source)===ZIP_HASH,'New worker source hash differs: '+n);
   const runtime=await get(run,servicePath(n));const traffic=(runtime.trafficStatuses||[]).filter(t=>Number(t.percent)>0);
   must(traffic.length===1&&Number(traffic[0].percent)===100&&traffic[0].revision,'New worker traffic not verified.');
   created.push(n);verified.set(n,{snapshot:workerSnapshot(actual),spec,revision:traffic[0].revision.split('/').at(-1)});
   await mark(n,'CREATED_AND_SOURCE_VERIFIED',{revision:traffic[0].revision.split('/').at(-1),source,sourceSha256:ZIP_HASH,trigger:actual.eventTrigger?.trigger||null});
   await baseline();
  }
  let allInvokers=true;for(const n of NEW_NAMES){await baseline();if(!await verifyInvoker(n))allInvokers=false;}
  journal.invocationPermissionsVerified=allInvokers;save();
  must(allInvokers,'One or more new targets require invocation review. No IAM grants or scheduler creation performed.');
  await baseline();
  const sweep=await get(fn,fnPath('teyzaNbcWorkSweep')),jobSpec=schedulerSpec(sweep.serviceConfig.uri);
  must(!await maybe(sched,JOB),'NBC scheduler exists unexpectedly.');
  await mark('teyzaNbcWorkSweep','SCHEDULER_CREATE_STARTED');
  await req(sched,'POST','/'+PARENT+'/jobs',jobSpec);
  const j=await get(sched,JOB);must(verifyJob(j,jobSpec),'New scheduler configuration differs.');
  journal.scheduler={name:j.name,state:j.state,schedule:j.schedule,timeZone:j.timeZone};save();
  await baseline();journal.status='FIVE_WORKERS_AND_SCHEDULER_CREATED';journal.completedAt=new Date().toISOString();save();
  console.log(JSON.stringify({status:journal.status,workersVerified:created,workersCreated:created.filter(n=>n!==checkpoint?.name),retainedWorker:checkpoint?.name||null,invocationPermissionsVerified:true,scheduler:journal.scheduler,existingFunctionsChanged:0,hostingChanged:false,rulesChanged:false,applicationControlWrites:0,iamGrantsByRunner:0,messagesSent:0,runtimeAcceptanceVerified:false,journal:journalPath},null,2));
  console.log('WORKER STAGE COMPLETE. All NBC activation and sending controls remain closed.');
 }catch(e){journal.status='STOPPED_RECONCILIATION_REQUIRED';journal.error=safeFailure(e).message;journal.failureDetails=safeFailure(e);save();console.error('Worker deployment stopped. Journal: '+journalPath);throw e;}
}
if(require.main===module)main().catch(e=>{
 console.error('NBC worker release stopped: '+JSON.stringify(safeFailure(e)));
 console.error('Do not rerun after a partial creation, grant roles, or roll back blindly. Review the journal and live state.');process.exitCode=1;
});
module.exports={NEW_NAMES,SA,assertPlan,compareInventory,exactEvent,buildSpec,verifySpec,firestorePolicyTuple,schedulerSpec,verifyJob,sameClosedControls,recoveryCheckpoint,stableWorkerFingerprint,inventoryDiff,safeFailure,workerSnapshot,compareWorkerSnapshots,changedFieldPaths,schedulerComparison,completedWorkerCheckpoints};
