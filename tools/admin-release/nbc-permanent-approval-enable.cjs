'use strict';
// Enable the permanent approval directory, not any individual employee.
// Never change Auth claims, registrations, assignments, sender/inbox settings,
// routing controls, function deployments, scheduler, rules, or Hosting.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {allFiles,versionName,BASE}=require('./hosting-patch.cjs');
const {APP,evidenceOk,sourceIdentity}=require('./nbc-team-deployment-preview.cjs');
const W=require('./nbc-team-worker-deploy.cjs'),A=require('./nbc-team-final-admin-deploy.cjs');
const {decode,outboxProbe}=require('./nbc-production-readiness.cjs');
const {currentRevision}=require('./nbc-registration-deploy.cjs');
const Pilot=require('../../services/teyza-mobile-v39/nbc-pilot-access');
const ROOT=path.resolve(__dirname,'../..'),TOOL='cded15ac6035d6f21e1f0cb22cecd3c833956b3a';
const DB='projects/'+PROJECT+'/databases/(default)',DOC=DB+'/documents',PARENT='projects/'+PROJECT+'/locations/us-central1';
const HOST='sites/'+PROJECT+'/versions/36a1b17ec5878767',OLD_HOST='sites/'+PROJECT+'/versions/c69a0316bec8e00a';
const RULE='projects/'+PROJECT+'/rulesets/d46d78e3-48fc-4ca7-ae0c-1158cd95ac1d',RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const FINAL='final-admin-deployment-1796191669852.json',WORKER='worker-stage-verified-1796190519494.json',JOB=PARENT+'/jobs/firebase-schedule-teyzaNbcWorkSweep-us-central1';
const EXPECTED={
 teyzaWhatsAppWebhook:{revision:'teyzawhatsappwebhook-00015-xeq',generation:'1796191738687886',archiveSha256:'10bcfed92f867e1017eb3e8c6f3d8a6d3f824a07b8a775981664a05e53b762db'},
 teyzaMobile:{revision:'teyzamobile-00063-kug',generation:'1796191913806812',archiveSha256:'6d347ceca39021c05b01eae7a9e894cda8e3c29a405897f0e518314becc06eaa'}
};
const max=64*1024*1024,hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort()):x);
const same=(a,b)=>canonical(a)===canonical(b);
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:max,stdio:['ignore','pipe','pipe']});
const fnPath=n=>PARENT+'/functions/'+n,runPath=n=>PARENT+'/services/'+n.toLowerCase();
const parse=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const value=d=>d?decode({mapValue:{fields:d.fields}}):null;
function finalEvidence(j){
 return j?.project===PROJECT&&j.applicationCommit===APP&&j.toolCommit===TOOL&&j.mode==='--deploy'&&j.status==='TWO_FUNCTIONS_AND_FOUR_ADMIN_ASSETS_VERIFIED'&&j.newHosting===HOST&&j.oldHosting===OLD_HOST&&j.oldRuleset===RULE&&j.activation===false&&j.activationControlsClosed===true&&j.messagesSent===0&&j.updateMask==='buildConfig.source'&&same(j.sourceOnlyTargets,A.TARGETS)&&Object.keys(j.newFunctions||{}).length===2&&Object.entries(EXPECTED).every(([n,e])=>{const v=j.newFunctions[n];return v?.revision===e.revision&&v.source?.generation===e.generation&&v.archiveSha256===e.archiveSha256&&v.source.bucket==='gcf-v2-sources-983479810697-us-central1'&&v.source.object===n+'/function-source.zip';})&&Array.isArray(j.steps)&&A.TARGETS.every(n=>j.steps.some(s=>s.name===n&&s.status==='SOURCE_AND_CONFIGURATION_VERIFIED'))&&j.steps.at(-1)?.name==='ADMIN_HOSTING'&&j.steps.at(-1)?.status==='PUBLISHED_AND_VERIFIED';
}
function canInitialize(d){
 if(!d)return true;
 if(d.enforce===true||d.operationalPilot?.enabled===true)return false;
 return !Object.hasOwn(d,'operationalTeam')||same(d.operationalTeam,{enabled:false,geographyPolicy:Pilot.TEAM_POLICY,consultantUids:[]});
}
function approvalFields(){
 return {enforce:{booleanValue:true},operationalTeam:{mapValue:{fields:{enabled:{booleanValue:true},geographyPolicy:{stringValue:Pilot.TEAM_POLICY},consultantUids:{arrayValue:{values:[]}}}}}};
}
function scopeWrite(old){
 must(canInitialize(value(old)),'Existing scope must be independently reconciled; no approval list may be overwritten.');
 if(old)must(old.name===DOC+'/teyzaNbcControl/scope'&&typeof old.updateTime==='string','Unexpected scope document identity.');
 return {update:{name:DOC+'/teyzaNbcControl/scope',fields:approvalFields()},updateMask:{fieldPaths:['enforce','operationalTeam']},currentDocument:old?{updateTime:old.updateTime}:{exists:false}};
}
function readiness(rows){
 const counts={registeredNBCs:0,eligibleForIndividualApproval:0,emailUnverified:0,disabled:0,invalidRegistrationOrAllocation:0,legacyActive:0,legacyScopeBlockers:0,conflictingRoles:0};
 const provinceCounts=Object.create(null);
 for(const {user,profile,provision} of rows){
  const c=user.customClaims||{},uid=user.uid;
  if(Pilot.onboarding(c)){
   counts.registeredNBCs++;
   if(user.disabled===true)counts.disabled++;
   else if(!Pilot.validProfile(uid,profile)||!Pilot.validRegistration(uid,provision))counts.invalidRegistrationOrAllocation++;
   else if(user.emailVerified!==true)counts.emailUnverified++;
   else{counts.eligibleForIndividualApproval++;for(const p of profile.provinces)provinceCounts[p]=(provinceCounts[p]||0)+1;}
  }else if(Pilot.legacy(c)){if(!user.disabled){counts.legacyActive++;if(!Pilot.validProfile(uid,profile))counts.legacyScopeBlockers++;}}
  else if(c.teyzaNbcOnboarding===true||c.teyzaAcquisitionAdmin===true)counts.conflictingRoles++;
 }
 return {...counts,eligibleByProvince:provinceCounts,legacyScopeSafe:counts.legacyScopeBlockers===0&&counts.conflictingRoles===0};
}
async function main(){
 const [mode,folder,prov,ready,confirm]=process.argv.slice(2);
 must((mode==='--check'&&process.argv.length===6||mode==='--enable-approvals'&&confirm==='--confirm-empty-production-team-only'&&process.argv.length===7)&&folder&&prov&&ready,'Use --check or explicitly confirmed --enable-approvals.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const head=git('rev-parse','HEAD').toString().trim();must(!git('status','--porcelain','--untracked-files=no').toString().trim()&&git('merge-base',TOOL,head).toString().trim()===TOOL,'Use clean activation checkout.');
 const changes=git('diff','--name-only',TOOL,head).toString().split(/\r?\n/).filter(Boolean);
 must(changes.every(n=>['tools/admin-release/nbc-permanent-approval-enable.cjs','tools/admin-release/nbc-permanent-approval-enable.test.cjs','docs/TEYZA_NBC_PERMANENT_APPROVAL_ENABLE_20261202.md'].includes(n)),'Application or reviewed release code changed.');
 const plan=parse(path.join(folder,'plan.json')),p=parse(prov),r=parse(ready),j=parse(path.join(folder,FINAL));
 W.assertPlan(plan);must(evidenceOk(p,r)&&finalEvidence(j),'Production release evidence differs.');
 const first=W.recoveryCheckpoint(parse(path.join(folder,'worker-deployment-1796188015261.json')),plan),checkpoints=W.completedWorkerCheckpoints(parse(path.join(folder,'worker-deployment-1796188877948.json')),first,plan);
 must(A.checkWorkerEvidence(parse(path.join(folder,WORKER)),checkpoints),'Verified worker evidence differs.');
 const managed=A.checkAssets(plan,folder,a=>git('show',APP+':web/teyza-admin/public'+a));
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const c=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fn=c('https://cloudfunctions.googleapis.com','v2'),run=c('https://run.googleapis.com','v2'),rules=c('https://firebaserules.googleapis.com'),fire=c('https://firestore.googleapis.com'),sched=c('https://cloudscheduler.googleapis.com'),auth=c('https://identitytoolkit.googleapis.com');
 const req=(client,method,p,body,queryParams)=>client.request({method,path:p.startsWith('/')?p:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(v=>v.body);
 const get=(client,p,q)=>req(client,'GET',p,undefined,q);
 const maybe=async(client,p)=>{try{return await get(client,p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const doc=n=>maybe(fire,DOC+'/'+n);
 async function inventory(){let next,pages=0,out=[];do{const v=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(next?{pageToken:next}:{})});must(!v.unreachable?.length&&Array.isArray(v.functions)&&++pages<=20,'Function inventory incomplete.');out.push(...v.functions.map(x=>({name:x.name,state:x.state,updatedAt:x.updateTime})));next=v.nextPageToken;}while(next);return out.sort((a,b)=>a.name.localeCompare(b.name));}
 async function archiveHash(s){
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));u.search=new URLSearchParams({alt:'media',generation:s.generation});
  const res=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});must(res.ok&&res.body,'Immutable source archive unavailable.');
  const h=crypto.createHash('sha256');let count=0;for await(const b of res.body){count+=b.length;must(count<=max,'Source archive exceeds reviewed limit.');h.update(b);}must(count>0,'Empty deployed archive.');return h.digest('hex');
 }
 const getControls=()=>Promise.all(['scope','manualSenders','workRouting','whatsappInbox'].map(n=>doc('teyzaNbcControl/'+n)));
 const closed=await getControls(),decoded=closed.map(value);
 must(W.sameClosedControls(decoded,decoded)&&canInitialize(decoded[0]),'NBC activation or sender controls differ from the closed baseline.');
 const comm=await doc('teyzaBusinessCommunicationSettings/control');
 const oldHost=await allFiles(cli,OLD_HOST),newHost=await allFiles(cli,HOST),oldVersion=await cli.hosting('GET','/'+OLD_HOST),newVersion=await cli.hosting('GET','/'+HOST);
 A.verifyOverlay(oldHost,newHost,managed,oldVersion.config,newVersion.config);
 for(const [a,b] of managed){const res=await fetch('https://teyza.co.za'+a+'?nbc-activation='+APP.slice(0,12),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});must(res.ok&&Buffer.from(await res.arrayBuffer()).equals(b.plain),'Published Admin asset differs: '+a);}
 const mobile=await fetch('https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});must(mobile.ok,'Backend health unavailable.');const h=await mobile.json();must(h.ok===true&&h.version==='3.26.0'&&h.adminUsers===true&&h.adminSessionRequired===true,'Backend health flags missing.');
 const ref={};for(const n of ['teyzaSellerMessageNotification','teyzaWhatsAppHumanReply','teyzaPublicationRepair','teyzaWhatsAppWebhook'])ref[n]=await get(fn,fnPath(n));
 const targets=new Map(),workerStates=new Map(),updated=new Map();
 for(const [n,e] of Object.entries(EXPECTED)){const f=await get(fn,fnPath(n)),cr=await get(run,runPath(n)),source=sourceIdentity(f,n);must(same(source,j.newFunctions[n].source)&&currentRevision(cr)===e.revision&&await archiveHash(source)===e.archiveSha256,'Published function source or revision differs: '+n);targets.set(n,{f,revision:e.revision,source});updated.set(n,{name:fnPath(n),state:'ACTIVE',updatedAt:f.updateTime});}
 for(const cp of checkpoints){
  const f=await get(fn,fnPath(cp.name)),cr=await get(run,runPath(cp.name)),spec=W.buildSpec(cp.name,cp.source,ref);W.verifySpec(f,spec);
  must(same(sourceIdentity(f,cp.name),cp.source)&&(f.eventTrigger?.trigger||null)===cp.trigger&&currentRevision(cr)===cp.revision&&cr.invokerIamDisabled!==true&&f.labels?.['teyza-release']==='nbc-team-20261202','Verified worker differs: '+cp.name);
  const iam=await get(run,runPath(cp.name)+':getIamPolicy',{'options.requestedPolicyVersion':3});
  must(!(iam.bindings||[]).some(b=>(b.members||[]).some(m=>m==='allUsers'||m==='allAuthenticatedUsers')),'Verified worker unexpectedly permits public invocation.');
  workerStates.set(cp.name,{cp,spec,snapshot:W.workerSnapshot(f),iam:A.policySnapshot(iam),updatedAt:f.updateTime});
 }
 const sweep=await get(fn,fnPath('teyzaNbcWorkSweep')),jobSpec=W.schedulerSpec(sweep.serviceConfig.uri);
 const initialInventory=await inventory();must(A.expectedInventory(p.functionInventory,initialInventory,W.NEW_NAMES,updated),'Production function inventory differs.');
 async function baseline(expectScope){
  must(same(initialInventory,await inventory()),'Production function inventory changed.');
  must(versionName((await cli.hosting('GET','/'+BASE+'/channels/live')).release?.version?.name)===HOST,'Published Hosting version changed.');
  must((await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore')).rulesetName===RULE,'Active Firestore ruleset changed.');
  const rr=await get(rules,RULE);must(rr.source?.files?.length===1&&hash(Buffer.from(rr.source.files[0].content))===RULE_HASH,'Active rules source changed.');
  const now=await getControls();must(same(now[0],expectScope)&&same(now.slice(1),closed.slice(1))&&same(await doc('teyzaBusinessCommunicationSettings/control'),comm),'NBC or existing business communication controls changed.');
  const q=outboxProbe(),v=await req(fire,'POST',q.parent+':runQuery',q.body),rows=Array.isArray(v)?v:[v];must(rows.length>0&&rows.every(x=>x&&typeof x==='object'&&!x.document&&!x.error),'NBC outbox is not verified empty.');
  const jc=W.schedulerComparison(await get(sched,JOB),jobSpec);must(jc.pass&&jc.actual.lastStatusCode===0,'NBC scheduler not verified successful.');
  for(const [n,t] of targets){const f=await get(fn,fnPath(n)),cr=await get(run,runPath(n));must(f.updateTime===t.f.updateTime&&same(sourceIdentity(f,n),t.source)&&same(A.normalizedFunction(f),A.normalizedFunction(t.f))&&currentRevision(cr)===t.revision,'Published function changed: '+n);}
  for(const [n,w] of workerStates){const f=await get(fn,fnPath(n)),cr=await get(run,runPath(n));W.verifySpec(f,w.spec);must(W.compareWorkerSnapshots(w.snapshot,W.workerSnapshot(f)).pass&&f.updateTime===w.updatedAt&&currentRevision(cr)===w.cp.revision&&cr.invokerIamDisabled!==true&&same(A.policySnapshot(await get(run,runPath(n)+':getIamPolicy',{'options.requestedPolicyVersion':3})),w.iam),'Verified worker changed: '+n);}
 }
 async function restrictedAccounts(){
  // Fetch only account ID, role claims and verification/disabled state. No
  // emails, names, password hashes, reset links or customer records in output.
  let next,pages=0;const seen=new Set(),rows=[];
  do{
   const page=await get(auth,'projects/'+PROJECT+'/accounts:batchGet',{maxResults:1000,fields:'nextPageToken,users(localId,disabled,emailVerified,customAttributes)',...(next?{nextPageToken:next}:{})});
   must(page&&typeof page==='object'&&(page.users===undefined||Array.isArray(page.users))&&++pages<=100,'Auth directory inventory incomplete.');
   for(const u of page.users||[]){
    must(typeof u.localId==='string'&&!seen.has(u.localId),'Invalid or duplicate Auth directory entry.');seen.add(u.localId);
    let claims={};if(u.customAttributes!==undefined&&u.customAttributes!==''){claims=JSON.parse(u.customAttributes);must(claims&&typeof claims==='object'&&!Array.isArray(claims),'Invalid role claim metadata.');}
    if(claims.teyzaNbcOnboarding!==true&&claims.teyzaAcquisitionAdmin!==true)continue;
    must(/^[A-Za-z0-9_-]{1,128}$/.test(u.localId),'Invalid restricted account reference.');
    const [profile,provision]=await Promise.all([doc(Pilot.ROOT+'/'+u.localId),doc(Pilot.PROVISION+'/'+u.localId)]);
    rows.push({user:{uid:u.localId,disabled:u.disabled===true,emailVerified:u.emailVerified===true,customClaims:claims},profile:value(profile),provision:value(provision)});
   }
   next=page.nextPageToken;
  }while(next);
  return rows.sort((a,b)=>a.user.uid.localeCompare(b.user.uid));
 }
 const accounts=await restrictedAccounts(),counts=readiness(accounts);
 console.log(JSON.stringify({accountReadiness:counts,valuesRedacted:true},null,2));
 must(counts.legacyScopeSafe,'Existing legacy or conflicting acquisition accounts require individual review before enforcing scope.');
 await baseline(closed[0]);
 const summary={project:PROJECT,applicationCommit:APP,toolCommit:head,release:FINAL,mode,accountReadiness:counts,proposedScope:{enforce:true,operationalTeam:{enabled:true,geographyPolicy:Pilot.TEAM_POLICY,consultantUids:[]}},automaticRoutingEnabled:false,manualSendingEnabled:false,centralInboxEnabled:false,centralMarketingEnabled:false,individualApprovals:0,productionWrites:0,messagesSent:0,runtimeAcceptanceVerified:false};
 console.log(JSON.stringify(summary,null,2));
 if(mode==='--check'){console.log('NBC PERMANENT APPROVAL PREFLIGHT PASSED. No production changes made.');return;}
 // A fresh role census and preflight immediately precede the only commit.
 must(same(accounts,await restrictedAccounts()),'Restricted account inventory changed; review again.');await baseline(closed[0]);
 const auditId=crypto.randomUUID(),auditName=DOC+'/teyzaNbcAllocationAudit/'+auditId;
 const audit={update:{name:auditName,fields:{type:{stringValue:'operational_team_enabled'},actorSource:{stringValue:'authenticated_firebase_cli_operator'},applicationCommit:{stringValue:APP},geographyPolicy:{stringValue:Pilot.TEAM_POLICY},approvedCount:{integerValue:'0'},at:{integerValue:String(Date.now())},note:{stringValue:'Enable permanent individual Admin approval only; all routing and sending remain disabled.'}}},currentDocument:{exists:false}};
 const journal=path.join(folder,'permanent-approval-enable-'+Date.now()+'.json'),record={...summary,status:'COMMIT_PENDING',previousScope:closed[0],auditId};
 const save=()=>fs.writeFileSync(journal,JSON.stringify(record,null,2)+'\n',{mode:0o600});
 fs.writeFileSync(journal,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
 try{
  const result=await req(fire,'POST',DOC+':commit',{writes:[scopeWrite(closed[0]),audit]});
  must(result.writeResults?.length===2&&typeof result.commitTime==='string','Permanent approval commit response uncertain.');
  record.commitTime=result.commitTime;record.status='COMMITTED_READBACK_PENDING';save();
  const actual=await doc('teyzaNbcControl/scope'),scope=value(actual);
  must(Pilot.available(scope)&&Pilot.hasTeam(scope)&&same(Pilot.pilotIds(scope),[])&&scope.operationalPilot?.enabled!==true,'Permanent approval directory readback differs.');
  must((await doc('teyzaNbcAllocationAudit/'+auditId))?.fields?.type?.stringValue==='operational_team_enabled','Activation audit readback differs.');
  await baseline(actual);
  record.status='PERMANENT_APPROVALS_ENABLED_EMPTY_DIRECTORY';record.productionWrites=2;record.individualApprovals=0;record.scopeUpdateTime=actual.updateTime;save();
  console.log(JSON.stringify({status:record.status,individualApprovals:0,productionWrites:2,automaticRoutingEnabled:false,manualSendingEnabled:false,centralInboxEnabled:false,centralMarketingEnabled:false,messagesSent:0,runtimeAcceptanceVerified:false,journal},null,2));
  console.log('PERMANENT NBC APPROVALS ENABLED. Full Admin must approve each verified employee in Users & access.');
 }catch(e){record.status='STOPPED_RECONCILIATION_REQUIRED';record.failure=W.safeFailure(e);save();console.error('Activation requires reconciliation. Journal: '+journal);throw e;}
}
if(require.main===module)main().catch(e=>{console.error('Permanent approval activation stopped: '+JSON.stringify(W.safeFailure(e)));console.error('Do not repeat a possibly committed activation or bypass legacy/account checks.');process.exitCode=1;});
module.exports={finalEvidence,canInitialize,approvalFields,scopeWrite,readiness};
