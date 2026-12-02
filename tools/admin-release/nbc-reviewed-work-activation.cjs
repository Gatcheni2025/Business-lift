'use strict';
// Initial permanent reviewed-work activation only. No marketing, sending,
// account changes, sender reservations, app deployment or manufactured tasks.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {BASE,versionName}=require('./hosting-patch.cjs');
const R=require('./nbc-production-readiness.cjs'),W=require('./nbc-team-worker-deploy.cjs');
const {currentRevision}=require('./nbc-registration-deploy.cjs');
const P=require('../../services/teyza-mobile-v39/nbc-pilot-access');
const N=require('../../services/teyza-mobile-v39/nbc-management');
const Q=require('../../services/teyza-mobile-v39/nbc-work-routing');
const G=require('../../services/teyza-mobile-v39/acquisition-geography');
const ROOT=path.resolve(__dirname,'../..'),BASE_TOOL='9cc1ad4318b536a16a3ffea5176b09cc382cb27d',APP='0dd13d6c81ea4e944f583960381aed713a129b3d',UI='3a49283a53e853f11dc4cc4c0a077386fdbcd77a';
const LIVE='sites/'+PROJECT+'/versions/caf5cab4493744ba',RULE='projects/'+PROJECT+'/rulesets/d46d78e3-48fc-4ca7-ae0c-1158cd95ac1d',RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const DB='projects/'+PROJECT+'/databases/(default)',DOC=DB+'/documents',PARENT='projects/'+PROJECT+'/locations/us-central1',JOB=PARENT+'/jobs/firebase-schedule-teyzaNbcWorkSweep-us-central1';
const CONTROL='teyzaNbcControl/workRouting',CONTROLS=[P.CONTROL,N.SENDER_CONTROL,CONTROL,'teyzaNbcControl/whatsappInbox','teyzaBusinessCommunicationSettings/control'];
const FILES=['tools/admin-release/nbc-reviewed-work-activation.cjs','tools/admin-release/nbc-reviewed-work-activation.test.cjs','docs/TEYZA_NBC_REVIEWED_WORK_ACTIVATION_20261202.md'];
const SAMPLE=500,MAX=64*1024*1024;
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const canonical=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort()):x);
const same=(a,b)=>canonical(a)===canonical(b);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const value=d=>d?R.decode({mapValue:{fields:d.fields}}):null;
const readJson=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const fname=n=>PARENT+'/functions/'+n,runname=n=>PARENT+'/services/'+n.toLowerCase();
function parseArgs(a){
 const [mode,folder,confirm]=a;
 must(typeof folder==='string'&&folder.trim()&&!folder.startsWith('--')&&((['--check','--check-live'].includes(mode)&&a.length===2)||(mode==='--enable-routing'&&a.length===3&&confirm==='--confirm-reviewed-work-only')),'Use --check, --check-live or explicitly confirmed --enable-routing.');
 return {mode,folder};
}
function checkedControls(d,live){
 const [scope,senders,routing,inbox]=d;
 must(P.hasTeam(scope)&&P.available(scope)&&P.pilotIds(scope).length>0,'At least one permanently approved consultant is required.');
 must(senders?.enabled!==true&&inbox?.enabled!==true&&inbox?.introduction?.enabled!==true,'Messaging controls must remain closed during initial work acceptance.');
 if(live)must(routing?.enabled===true&&routing.geographyPolicy===P.TEAM_POLICY&&Number.isSafeInteger(routing.enabledAt)&&routing.enabledAt>0,'Reviewed-work control is not enabled.');
 else must(routing?.enabled!==true&&(!routing||routing.enabled===false||routing.enabled===undefined)&&(!routing?.enabledAt),'Previously enabled or nonstandard routing control requires independent review.');
 return P.pilotIds(scope);
}
function approvedDirectory(scope,accounts){
 const ids=P.pilotIds(scope),byProvince=Object.create(null),map=new Map();
 must(ids&&ids.length>0&&accounts.length===ids.length,'Approved account directory is incomplete.');
 for(const a of accounts){
  const u=a.user,uid=u?.uid;
  must(ids.includes(uid)&&!map.has(uid)&&u.disabled!==true&&u.emailVerified===true&&P.onboarding(u.customClaims)&&P.approved(uid,a.profile,a.provision,scope),'An approved account is no longer eligible. Resolve it in Users & access.');
  map.set(uid,a.profile.provinces);
  for(const p of a.profile.provinces)byProvince[p]=(byProvince[p]||0)+1;
 }
 return {map,byProvince,count:map.size};
}
function workWrite(old,at){
 const v=value(old);
 must(v?.enabled!==true&&!v?.enabledAt&&Number.isSafeInteger(at)&&at>0,'Do not replace an existing active or previously activated routing control.');
 if(old)must(old.name===DOC+'/'+CONTROL&&typeof old.updateTime==='string','Unexpected routing control identity.');
 return {update:{name:DOC+'/'+CONTROL,fields:{enabled:{booleanValue:true},enabledAt:{integerValue:String(at)},geographyPolicy:{stringValue:P.TEAM_POLICY}}},updateMask:{fieldPaths:['enabled','enabledAt','geographyPolicy']},currentDocument:old?{updateTime:old.updateTime}:{exists:false}};
}
function summarizeProspects(rows,approved){
 const counts={scanned:rows.length,reviewed:0,unreviewed:0,reviewedWithPriorityWork:0,reviewedPortfolioOnly:0,reviewedNoEligibleProvince:0,reviewedPriorityTransferNeeded:0,reviewedPriorityExistingAssignee:0,byProvince:Object.create(null)};
 for(const p of rows){
  const province=G.projectedGeography(p).province;
  if(!P.locationReviewed(p,province)){counts.unreviewed++;continue;}
  counts.reviewed++;
  const b=counts.byProvince[province]??={reviewed:0,priority:0,portfolioOnly:0};b.reviewed++;
  const possible=[...approved.values()].some(ps=>ps.includes(province));
  if(!possible)counts.reviewedNoEligibleProvince++;
  if(!Q.prospectWork(p)){counts.reviewedPortfolioOnly++;b.portfolioOnly++;continue;}
  counts.reviewedWithPriorityWork++;b.priority++;
  if(approved.get(p.assignedTo)?.includes(province))counts.reviewedPriorityExistingAssignee++;
  else if(possible)counts.reviewedPriorityTransferNeeded++;
 }
 return counts;
}
function summarizeWork(rows,approved){
 const counts={scanned:rows.length,open:0,assignedToApprovedProvince:0,unassigned:0,assignmentRequiresReview:0,byKind:{prospect:0,support:0,interest:0}};
 for(const w of rows){
  if(w.status!=='open')continue;counts.open++;
  if(Object.hasOwn(counts.byKind,w.kind))counts.byKind[w.kind]++;
  if(!w.assignedTo)counts.unassigned++;
  else if(approved.get(w.assignedTo)?.includes(w.province))counts.assignedToApprovedProvince++;
  else counts.assignmentRequiresReview++;
 }return counts;
}
async function main(){
 const {mode,folder}=parseArgs(process.argv.slice(2)),live=mode==='--check-live';
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(!git('status','--porcelain','--untracked-files=no').toString().trim()&&git('merge-base',BASE_TOOL,head).toString().trim()===BASE_TOOL,'Use the reviewed clean tooling checkout.');
 must(git('diff','--name-only',BASE_TOOL,head).toString().trim().split(/\r?\n/).filter(Boolean).every(p=>FILES.includes(p)),'Unexpected application changes.');
 must(fs.statSync(folder).isDirectory(),'Evidence directory unavailable.');
 const ui=readJson(path.join(folder,'nbc-management-hosting-1796200222032.json'));
 must(ui.project===PROJECT&&ui.uiCommit===UI&&ui.status==='FIVE_UI_FILES_PUBLISHED_AND_VERIFIED'&&ui.newHosting===LIVE&&ui.applicationControlWrites===0&&ui.functionUpdates===0,'Published UI evidence differs.');
 const evidence=path.join(folder,'deployment-preview-1796186955250'),workers=readJson(path.join(evidence,'worker-stage-verified-1796190519494.json')),final=readJson(path.join(evidence,'final-admin-deployment-1796191669852.json'));
 must(workers.project===PROJECT&&workers.applicationCommit===APP&&workers.status==='FIVE_WORKERS_AND_SCHEDULER_RECONCILED'&&workers.invocationPermissionsVerified===true&&Array.isArray(workers.workers)&&same(workers.workers.map(w=>w.name),W.NEW_NAMES),'Worker stage evidence differs.');
 must(final.project===PROJECT&&final.applicationCommit===APP&&final.status==='TWO_FUNCTIONS_AND_FOUR_ADMIN_ASSETS_VERIFIED'&&final.newFunctions?.teyzaMobile?.revision==='teyzamobile-00063-kug'&&final.newFunctions?.teyzaWhatsAppWebhook?.revision==='teyzawhatsappwebhook-00015-xeq','Backend release evidence differs.');
 const cli=await connect(),{Client}=require('firebase-tools/lib/apiv2');
 const c=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fire=c('https://firestore.googleapis.com'),fn=c('https://cloudfunctions.googleapis.com','v2'),run=c('https://run.googleapis.com','v2'),sched=c('https://cloudscheduler.googleapis.com'),rules=c('https://firebaserules.googleapis.com'),auth=c('https://identitytoolkit.googleapis.com');
 const req=(client,method,p,body,queryParams)=>client.request({method,path:p.startsWith('/')?p:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(v=>v.body);
 const get=(client,p,q)=>req(client,'GET',p,undefined,q);
 const doc=async p=>{try{return await get(fire,DOC+'/'+p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const controls=()=>Promise.all(CONTROLS.map(doc));
 async function checkCloud(){
  must(versionName((await cli.hosting('GET','/'+BASE+'/channels/live')).release?.version?.name)===LIVE,'Live Hosting version differs.');
  must((await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore')).rulesetName===RULE,'Firestore rules changed.');
  const rs=await get(rules,RULE);must(rs.source?.files?.length===1&&hash(Buffer.from(rs.source.files[0].content))===RULE_HASH,'Rules source differs.');
  const reference={};
  for(const n of ['teyzaSellerMessageNotification','teyzaWhatsAppHumanReply','teyzaPublicationRepair','teyzaWhatsAppWebhook'])reference[n]=await get(fn,fname(n));
  for(const n of ['teyzaWhatsAppWebhook','teyzaMobile']){
   const f=n==='teyzaWhatsAppWebhook'?reference[n]:await get(fn,fname(n)),old=final.newFunctions[n],cr=await get(run,runname(n)),source=f.buildConfig?.sourceProvenance?.resolvedStorageSource;
   must(f.state==='ACTIVE'&&currentRevision(cr)===old.revision&&source?.bucket===old.source.bucket&&source.object===old.source.object&&String(source.generation)===String(old.source.generation),'Published backend differs: '+n);
  }
  let sweep;
  for(const w of workers.workers){
   const f=await get(fn,fname(w.name)),cr=await get(run,runname(w.name)),spec=W.buildSpec(w.name,w.source,reference),s=f.buildConfig?.sourceProvenance?.resolvedStorageSource;
   W.verifySpec(f,spec);
   must(f.labels?.['teyza-release']==='nbc-team-20261202'&&currentRevision(cr)===w.revision&&s?.bucket===w.source.bucket&&s.object===w.source.object&&String(s.generation)===String(w.source.generation)&&(f.eventTrigger?.trigger||null)===w.trigger&&cr.invokerIamDisabled!==true,'Worker source, revision or trigger differs: '+w.name);
   const policy=await get(run,runname(w.name)+':getIamPolicy',{'options.requestedPolicyVersion':3});
   must(!(policy.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'Worker invocation must be private.');
   if(w.name==='teyzaNbcWorkSweep')sweep=f;
  }
  const job=W.schedulerComparison(await get(sched,JOB),W.schedulerSpec(sweep.serviceConfig.uri));
  must(job.pass&&job.actual.lastStatusCode===0,'Scheduler configuration or latest attempt requires review.');
  const response=await fetch('https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
  must(response.ok,'Backend health unavailable.');const h=await response.json();
  must(h.ok===true&&h.version==='3.26.0'&&h.adminSessionRequired===true&&h.adminUsers===true,'Backend health flags differ.');
  return job.actual;
 }
 async function accountsFor(scope){
  const ids=P.pilotIds(scope),r=await req(auth,'POST','projects/'+PROJECT+'/accounts:lookup',{localId:ids},{fields:'users(localId,disabled,emailVerified,customAttributes)'});
  must(Array.isArray(r.users)&&r.users.length===ids.length,'Approved Firebase account lookup incomplete.');
  return Promise.all(r.users.map(async u=>{
   must(ids.includes(u.localId),'Unexpected account in restricted lookup.');
   const claims=JSON.parse(u.customAttributes||'{}');
   const [profile,provision]=await Promise.all([doc(P.ROOT+'/'+u.localId),doc(P.PROVISION+'/'+u.localId)]);
   return {user:{uid:u.localId,disabled:u.disabled===true,emailVerified:u.emailVerified===true,customClaims:claims},profile:value(profile),provision:value(provision)};
  }));
 }
 async function query(collection,fields,where,limit){
  const structuredQuery={from:[{collectionId:collection}],orderBy:[{field:{fieldPath:'__name__'},direction:'ASCENDING'}],limit,select:{fields:fields.map(fieldPath=>({fieldPath}))},...(where?{where}:{})};
  const r=await req(fire,'POST',DOC+':runQuery',{structuredQuery}),rows=Array.isArray(r)?r:[r];
  must(rows.length&&rows.every(x=>x&&typeof x==='object'&&!x.error),'Firestore query response incomplete.');
  return rows.filter(x=>x.document).map(x=>value(x.document));
 }
 const eq=(fieldPath,v)=>({fieldFilter:{field:{fieldPath},op:'EQUAL',value:{stringValue:v}}});
 async function reservationClear(){
  // This deployed routing version protects queued provider outreach but
  // does not yet have a permanent transfer guard for manual reservations.
  const reserved=await query('teyzaBusinessProspects',['manualIntroductionReservation.status'],eq('manualIntroductionReservation.status','reserved'),1);
  must(reserved.length===0,'An unresolved manual introduction reservation exists. Resolve it with full Admin before initial routing acceptance.');
 }
 async function outboxClear(){
  const q=R.outboxProbe(),r=await req(fire,'POST',q.parent+':runQuery',q.body),rows=Array.isArray(r)?r:[r];
  must(rows.length&&rows.every(x=>x&&typeof x==='object'&&!x.document&&!x.error),'NBC messaging outbox is not verified empty.');
 }
 const start=await controls(),state=start.map(value),ids=checkedControls(state,live),accountRows=await accountsFor(state[0]),approved=approvedDirectory(state[0],accountRows),job=await checkCloud();
 await reservationClear();await outboxClear();
 const prospects=await query('teyzaBusinessProspects',['name','address','province','municipality','township','area','localityId','geographyPilotReview','assignedTo','optedOut','stage','response','responseRecordedAt','help','downloadConfirmedAt','sellerUid','commercialInterest','nextFollowUpAt'],null,SAMPLE+1);
 const tasks=await query('teyzaNbcWorkItems',['kind','status','province','assignedTo'],eq('status','open'),SAMPLE+1);
 const support=await query('teyzaSupportTickets',['source','status','messageCount','adminUnread','growthTopic','revision','lastMessageAt','growthRequestedAt','whatsAppLastInboundAt'],null,SAMPLE+1);
 const sweep=value(await doc('teyzaNbcControl/workSweep'));
 const senderReady=ids.filter(id=>N.manualSenderView(state[1],id)?.active===true).length;
 const summary={project:PROJECT,mode,approvedConsultants:approved.count,approvedByProvince:approved.byProvince,workRoutingEnabled:state[2]?.enabled===true,manualSendingEnabled:false,centralInboxEnabled:false,centralMarketingEnabled:false,approvedConsultantsWithAuthorisedSender:senderReady,reservedIntroductionCheckClear:true,prospectSample:{...summarizeProspects(prospects.slice(0,SAMPLE),approved.map),sampleComplete:prospects.length<=SAMPLE},supportSample:{scanned:Math.min(support.length,SAMPLE),requestsRequiringSupport:support.slice(0,SAMPLE).filter(x=>Q.supportWork(x)).length,sampleComplete:support.length<=SAMPLE,linkedGeographyNotVerifiedBySample:true},workSample:{...summarizeWork(tasks.slice(0,SAMPLE),approved.map),sampleComplete:tasks.length<=SAMPLE},lastSchedulerAttempt:job.lastAttemptTime,schedulerStatus:job.lastStatusCode,sweepUpdatedAt:Number.isSafeInteger(sweep?.updatedAt)?new Date(sweep.updatedAt).toISOString():null,sweepAfterEnablement:live&&Number.isSafeInteger(sweep?.updatedAt)&&sweep.updatedAt>=state[2].enabledAt,runtimeAcceptanceVerified:false,productionWritesByRunner:0,messagesSentByRunner:0};
 console.log(JSON.stringify(summary,null,2));
 if(live){
  must(summary.sweepAfterEnablement,'No completed work sweep since activation is visible yet. Do not invoke a scheduler or manufacture work.');
  console.log('NBC ROUTING CONTROL AND POST-ACTIVATION SWEEP VERIFIED. Employee queue isolation and real task acceptance remain separate.');return;
 }
 if(mode==='--check'){console.log('NBC REVIEWED WORK PREFLIGHT PASSED. No production changes made.');return;}
 // No Admin changes, manual-introduction preparation or other releases may
 // run concurrently. The work document has an update-time precondition.
 must(same(start,await controls())&&same(accountRows.slice().sort((a,b)=>a.user.uid.localeCompare(b.user.uid)),(await accountsFor(state[0])).sort((a,b)=>a.user.uid.localeCompare(b.user.uid))),'Controls or approved accounts changed. Run review again.');
 await reservationClear();await outboxClear();
 const at=Date.now(),auditId=crypto.randomUUID(),journal=path.join(folder,'nbc-reviewed-work-activation-'+at+'.json');
 const audit={update:{name:DOC+'/teyzaNbcRoutingAudit/'+auditId,fields:{type:{stringValue:'permanent_reviewed_work_enabled'},actorSource:{stringValue:'authenticated_firebase_cli_operator'},geographyPolicy:{stringValue:P.TEAM_POLICY},approvedCount:{integerValue:String(approved.count)},createdAt:{integerValue:String(at)},note:{stringValue:'Reviewed enquiry and support allocation only. Messaging controls remain closed.'}}},currentDocument:{exists:false}};
 const record={...summary,status:'COMMIT_PENDING',previousRouting:start[2],auditId,enabledAt:at};
 const save=()=>fs.writeFileSync(journal,JSON.stringify(record,null,2)+'\n',{mode:0o600});
 fs.writeFileSync(journal,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
 try{
  const result=await req(fire,'POST',DOC+':commit',{writes:[workWrite(start[2],at),audit]});
  must(result.writeResults?.length===2&&typeof result.commitTime==='string','Commit response uncertain.');
  record.status='COMMITTED_READBACK_PENDING';record.commitTime=result.commitTime;save();
  const after=await controls(),v=after.map(value);checkedControls(v,true);
  must(v[2].enabledAt===at&&after.every((x,i)=>i===2||same(x,start[i])),'Routing or protected controls changed unexpectedly.');
  must((await doc('teyzaNbcRoutingAudit/'+auditId))?.fields?.type?.stringValue==='permanent_reviewed_work_enabled','Activation audit readback differs.');
  record.status='PERMANENT_REVIEWED_WORK_ROUTING_ENABLED';record.productionWritesByRunner=2;save();
  console.log(JSON.stringify({status:record.status,approvedConsultants:approved.count,workRoutingEnabled:true,manualSendingEnabled:false,centralInboxEnabled:false,centralMarketingEnabled:false,productionWritesByRunner:2,messagesSentByRunner:0,runtimeAcceptanceVerified:false,journal},null,2));
  console.log('NBC REVIEWED WORK ROUTING ENABLED. Keep manual introduction preparation closed pending the transfer safety update; check live queues after scheduled sweeps.');
 }catch(e){record.status='STOPPED_RECONCILIATION_REQUIRED';record.failure=W.safeFailure(e);save();console.error('Review activation journal: '+journal);throw e;}
}
if(require.main===module)main().catch(e=>{console.error('NBC reviewed-work activation stopped: '+JSON.stringify(W.safeFailure(e)));console.error('Do not repeat a possibly committed activation or bypass a failed check.');process.exitCode=1;});
module.exports={parseArgs,checkedControls,approvedDirectory,workWrite,summarizeProspects,summarizeWork};
