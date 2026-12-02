'use strict';
// Scoped Hosting release only. No Firestore, Auth, IAM, function or scheduler writes.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {BASE,allFiles,preserved,versionName}=require('./hosting-patch.cjs');
const {currentRevision}=require('./nbc-registration-deploy.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {checkAssets,verifyOverlay}=require('./nbc-team-final-admin-deploy.cjs');
const ROOT=path.resolve(__dirname,'../..'),UI='3a49283a53e853f11dc4cc4c0a077386fdbcd77a',OLD_APP='0dd13d6c81ea4e944f583960381aed713a129b3d';
const LIVE='sites/'+PROJECT+'/versions/36a1b17ec5878767',RULE='projects/'+PROJECT+'/rulesets/d46d78e3-48fc-4ca7-ae0c-1158cd95ac1d';
const PREVIOUS='sites/'+PROJECT+'/versions/c69a0316bec8e00a',PREVIOUS_MANIFEST='943d77baeffefe43c974b834a11ae8995416419f9161a5d87344ba21ccc85b25',PREVIOUS_CONFIG='27b3f0b5f367ae124b942cce3fa4b7d0c9e788318e25ac17d19e762cb171cdf4';
const PREVIEW='deployment-preview-1796186955250',INHERITED=new Set(['/admin.html','/assets/teyza-app-admin.css']);
const PREFIX='web/teyza-admin/public',TARGETS=['/admin.html','/assets/teyza-app-admin.css','/js/teyza-app-admin.js','/js/teyza-business-acquisition.js','/js/teyza-operations.js'];
const TOOL_FILES=['tools/admin-release/nbc-management-hosting.cjs','tools/admin-release/nbc-management-hosting.test.cjs','docs/TEYZA_NBC_MANAGEMENT_HOSTING_RELEASE_20261202.md'];
const DB='projects/'+PROJECT+'/databases/(default)/documents',PARENT='projects/'+PROJECT+'/locations/us-central1',JOB=PARENT+'/jobs/firebase-schedule-teyzaNbcWorkSweep-us-central1';
const MAX=64*1024*1024,hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort()):x);
const same=(a,b)=>canonical(a)===canonical(b);
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function verifyScope(before,after,files,oldConfig,newConfig){
 must(before.size===170&&files.size===5&&TARGETS.every(p=>before.has(p)&&files.has(p)),'Unexpected five-file Hosting scope.');
 must(TARGETS.every(p=>files.get(p).hash!==before.get(p)),'Expected all five interface files to change.');
 preserved(before,after,files);must(same(oldConfig,newConfig),'Hosting serving configuration changed.');
}
function validApprovalScope(s){
 const t=s?.operationalTeam,ids=t?.consultantUids;
 return s?.enforce===true&&s.operationalPilot?.enabled!==true&&t?.enabled===true&&t.geographyPolicy==='admin-reviewed-provinces-v2'&&Array.isArray(ids)&&ids.length<=50&&new Set(ids).size===ids.length&&ids.every(u=>typeof u==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(u));
}
function buildFiles(read){
 return new Map(TARGETS.map(p=>{
  const plain=read(p),bytes=zlib.gzipSync(plain,{level:9});must(Buffer.isBuffer(plain)&&plain.length>0,'Empty interface asset.');
  return [p,{plain,bytes,hash:hash(bytes)}];
 }));
}
function manifestHash(files){return hash(Buffer.from(JSON.stringify([...files].sort((a,b)=>a[0].localeCompare(b[0])))));}
function normalizeEol(bytes){
 const out=Buffer.alloc(bytes.length);let n=0;
 for(let i=0;i<bytes.length;i++){if(bytes[i]===13&&bytes[i+1]===10)continue;out[n++]=bytes[i];}
 return out.subarray(0,n);
}
function gitBlob(bytes){return crypto.createHash('sha1').update(Buffer.from('blob '+bytes.length+'\0')).update(bytes).digest('hex');}
function compareBaselineAsset(p,actual,expected){
 const exact=actual.equals(expected),a=normalizeEol(actual),b=normalizeEol(expected);
 const lineEndingsOnly=!exact&&a.equals(b);
 let i=0;while(i<Math.min(a.length,b.length)&&a[i]===b[i])i++;
 let firstDifferentLine=null;
 if(!a.equals(b)){firstDifferentLine=1;for(let j=0;j<i;j++)if(a[j]===10)firstDifferentLine++;}
 return {path:p,pass:exact||(INHERITED.has(p)&&lineEndingsOnly),exact,lineEndingsOnly,liveBytes:actual.length,expectedBytes:expected.length,liveSha256:hash(actual),expectedSha256:hash(expected),liveGitBlob:gitBlob(actual),normalizedLiveGitBlob:gitBlob(a),expectedGitBlob:gitBlob(expected),firstDifferentLine};
}
function verifyPriorRelease(prior,live,managed,priorConfig,liveConfig){
 must(prior.size===170&&manifestHash(prior)===PREVIOUS_MANIFEST&&hash(Buffer.from(canonical(priorConfig??{})))===PREVIOUS_CONFIG,'Previous reviewed Hosting manifest or configuration changed.');
 must([...managed].every(([p,v])=>prior.get(p)===v.oldHash),'Prior managed asset hashes differ from reviewed deployment plan.');
 verifyOverlay(prior,live,managed,priorConfig,liveConfig);
}
function parseArgs(args){
 const [mode,folder,confirm]=args;
 must(typeof folder==='string'&&folder.trim().length>0&&!folder.startsWith('--')&&(mode==='--check'&&args.length===2||mode==='--publish'&&args.length===3&&confirm==='--confirm-five-hosting-files-only'),'Use --check or explicitly confirmed --publish.');
 return {mode,folder};
}
async function main(){
 const {mode,folder}=parseArgs(process.argv.slice(2));
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(!git('status','--porcelain','--untracked-files=no').toString().trim()&&git('merge-base',UI,head).toString().trim()===UI,'Use clean reviewed release checkout.');
 const changes=git('diff','--name-only',UI,head).toString().trim().split(/\r?\n/).filter(Boolean);
 must(changes.every(p=>TOOL_FILES.includes(p)),'Release tooling contains unexpected application changes.');
 const web=git('diff','--name-only',OLD_APP,UI,'--',PREFIX).toString().trim().split(/\r?\n/).filter(Boolean).sort();
 must(same(web,TARGETS.map(p=>PREFIX+p).sort()),'Reviewed UI commit changes unexpected web files.');
 const files=buildFiles(p=>git('show',UI+':'+PREFIX+p)),cli=await connect();
 const {Client}=require('firebase-tools/lib/apiv2');
 const c=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fire=c('https://firestore.googleapis.com'),fn=c('https://cloudfunctions.googleapis.com','v2'),run=c('https://run.googleapis.com','v2'),sched=c('https://cloudscheduler.googleapis.com'),rules=c('https://firebaserules.googleapis.com');
 const get=async(client,p,queryParams)=>(await client.request({method:'GET',path:'/'+p,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}})).body;
 async function doc(p){try{return await get(fire,DB+'/'+p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}}
 const host=async()=>versionName((await cli.hosting('GET','/'+BASE+'/channels/live')).release?.version?.name);
 async function publicBytes(p){const r=await fetch('https://teyza.co.za'+p+'?nbc-ui='+crypto.randomUUID(),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});must(r.ok,'Public asset unavailable: '+p);return Buffer.from(await r.arrayBuffer());}
 async function inventory(){
  const rows=[];let next,pages=0;
  do{const v=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(next?{pageToken:next}:{})});must(!v.unreachable?.length&&Array.isArray(v.functions)&&++pages<=20,'Incomplete function inventory.');rows.push(...v.functions.map(f=>({name:f.name,state:f.state,updatedAt:f.updateTime})));next=v.nextPageToken;}while(next);
  return rows.sort((a,b)=>a.name.localeCompare(b.name));
 }
 async function safety(){
  const controls=await Promise.all(['teyzaNbcControl/scope','teyzaNbcControl/manualSenders','teyzaNbcControl/workRouting','teyzaNbcControl/whatsappInbox','teyzaBusinessCommunicationSettings/control'].map(doc));
  must(controls[0]?.fields&&validApprovalScope(decode({mapValue:{fields:controls[0].fields}})),'Permanent operational approval is not verified.');
  const scope=decode({mapValue:{fields:controls[0].fields}});
  const [functions,rr,job,webhook,mobile]=await Promise.all([inventory(),get(rules,'projects/'+PROJECT+'/releases/cloud.firestore'),get(sched,JOB),get(run,PARENT+'/services/teyzawhatsappwebhook'),get(run,PARENT+'/services/teyzamobile')]);
  must(rr.rulesetName===RULE,'Unexpected live Firestore rules.');
  must(currentRevision(webhook)==='teyzawhatsappwebhook-00015-xeq'&&currentRevision(mobile)==='teyzamobile-00063-kug','Live backend revision changed; independent review required.');
  for(const name of ['teyzaNbcProspectWork','teyzaNbcSupportWork','teyzaNbcInterestWork','teyzaNbcWhatsAppReply','teyzaNbcWorkSweep'])must(functions.some(f=>f.name===PARENT+'/functions/'+name&&f.state==='ACTIVE'),'Worker not verified: '+name);
  must(job.name===JOB&&job.state==='ENABLED'&&job.schedule==='* * * * *'&&job.timeZone==='Africa/Johannesburg','Scheduler differs from reviewed deployment.');
  const health=await fetch('https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
  must(health.ok,'Mobile backend health unavailable.');const h=await health.json();
  must(h.ok===true&&h.version==='3.26.0'&&h.adminUsers===true&&h.adminSessionRequired===true,'Expected backend health flags missing.');
  return {controls,functions,ruleset:rr.rulesetName,revisions:[currentRevision(webhook),currentRevision(mobile)],scheduler:{name:job.name,state:job.state,schedule:job.schedule,timeZone:job.timeZone,httpTarget:job.httpTarget,retryConfig:job.retryConfig,attemptDeadline:job.attemptDeadline},approvedCount:scope.operationalTeam.consultantUids.length};
 }
 must(await host()===LIVE,'Live Hosting is not the reviewed production version. Do not overwrite a newer release.');
 const original=await cli.hosting('GET','/'+LIVE),before=await allFiles(cli,LIVE);
 must(original.status==='FINALIZED'&&before.size===170&&TARGETS.every(p=>before.has(p))&&before.has('/index.html'),'Live Hosting baseline differs.');
 const domain=await cli.hosting('GET','/projects/'+PROJECT+'/sites/'+PROJECT+'/customDomains/teyza.co.za');
 must(domain.name?.endsWith('/customDomains/teyza.co.za'),'Domain not attached to expected site.');
 // The last backend/Admin release changed exactly four JS assets. Rebuild
 // its entire immutable manifest from the previous pinned version and the
 // original reviewed gzip packages; do not replace it with a fresh snapshot.
 const evidence=path.join(folder,PREVIEW),plan=JSON.parse(fs.readFileSync(path.join(evidence,'plan.json'),'utf8'));
 must(plan.project===PROJECT&&plan.applicationCommit===OLD_APP&&plan.hosting?.baseline===PREVIOUS&&plan.hosting.manifestHash===PREVIOUS_MANIFEST&&plan.hosting.configHash===PREVIOUS_CONFIG,'Previous release evidence differs.');
 const previous=await cli.hosting('GET','/'+PREVIOUS),previousFiles=await allFiles(cli,PREVIOUS);
 const previousAssets=checkAssets(plan,evidence,p=>git('show',OLD_APP+':'+PREFIX+p));
 verifyPriorRelease(previousFiles,before,previousAssets,previous.config,original.config);
 const baselineAssets=[],mismatches=[];
 for(const p of TARGETS){
  const actual=await publicBytes(p),expected=git('show',OLD_APP+':'+PREFIX+p);
  const row={...compareBaselineAsset(p,actual,expected),hostingHash:before.get(p)};
  baselineAssets.push(row);
  if(!row.pass)mismatches.push({p,actual,expected});
 }
 console.log(JSON.stringify({previousManifestReconstructed:true,hostingVersion:LIVE,baselineAssets,valuesRedacted:true},null,2));
 if(mismatches.length){
  const diag=fs.mkdtempSync(path.join(folder,'nbc-ui-baseline-diagnostic-'));
  for(const {p,actual,expected} of mismatches){
   const name=path.basename(p);
   fs.writeFileSync(path.join(diag,name+'.live'),actual,{flag:'wx'});
   fs.writeFileSync(path.join(diag,name+'.expected'),expected,{flag:'wx'});
  }
  fs.writeFileSync(path.join(diag,'report.json'),JSON.stringify({hostingVersion:LIVE,baselineAssets},null,2)+'\n',{flag:'wx'});
  console.log('READ-ONLY BASELINE DIAGNOSTIC: '+diag);
  throw Error('Current served assets contain differences beyond permitted inherited line endings: '+mismatches.map(x=>x.p).join(', '));
 }
 must(await host()===LIVE,'Live Hosting changed during baseline reconciliation.');
 const initial=await safety(),proposed=new Map(before);
 for(const [p,f] of files)proposed.set(p,f.hash);
 verifyScope(before,proposed,files,original.config,original.config);
 const summary={project:PROJECT,mode,uiCommit:UI,toolCommit:head,oldHosting:LIVE,previousManifestReconstructed:true,baselineAssets:baselineAssets.map(x=>({path:x.path,exact:x.exact,lineEndingsOnly:x.lineEndingsOnly})),managedAssets:TARGETS,unrelatedHostingFiles:165,permanentApprovalEnabled:true,approvedConsultantCount:initial.approvedCount,applicationControlWrites:0,functionUpdates:0,iamChanges:0,messagesSent:0};
 console.log(JSON.stringify(summary,null,2));
 if(mode==='--check'){console.log('NBC MANAGEMENT HOSTING PREFLIGHT PASSED. No production changes made.');return;}
 must(fs.statSync(folder).isDirectory(),'Evidence folder not found.');
 const journal=path.join(folder,'nbc-management-hosting-'+Date.now()+'.json');
 const record={...summary,status:'CLONE_PENDING',newHosting:null,oldConfigHash:hash(Buffer.from(canonical(original.config))),oldInventoryHash:hash(Buffer.from(canonical([...before].sort()))),protectedControlsHash:hash(Buffer.from(canonical(initial.controls)))};
 const save=()=>fs.writeFileSync(journal,JSON.stringify(record,null,2)+'\n',{mode:0o600});
 fs.writeFileSync(journal,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
 async function guard(expected){
  must(await host()===expected,'Live website changed during release.');
  must(same(initial,await safety()),'Operational controls, backend or scheduler changed during release.');
 }
 try{
  await guard(LIVE);
  let op=await cli.hosting('POST','/'+BASE+'/versions:clone',{sourceVersion:LIVE,finalize:false});
  must(typeof op.name==='string'&&op.name,'Missing clone operation.');record.cloneOperation=op.name;record.status='CLONE_STARTED';save();
  const started=Date.now();while(!op.done){must(Date.now()-started<300000,'Hosting clone still pending.');await sleep(1000);op=await cli.hosting('GET','/'+record.cloneOperation.replace(/^\//,''));}
  must(!op.error,'Hosting clone failed.');
  const version=versionName(op.response?.name);must(version!==LIVE,'Unexpected clone version.');record.newHosting=version;save();
  const pop=await cli.hosting('POST','/'+version+':populateFiles',{files:Object.fromEntries([...files].map(([p,v])=>[p,v.hash]))});
  const byHash=new Map([...files.values()].map(f=>[f.hash,f]));
  for(const h of pop.uploadRequiredHashes||[]){must(byHash.has(h),'Unexpected upload hash.');await cli.upload(pop.uploadUrl+'/'+h,byHash.get(h).bytes);}
  verifyScope(before,await allFiles(cli,version),files,original.config,(await cli.hosting('GET','/'+version)).config);
  await cli.hosting('PATCH','/'+version,{status:'FINALIZED'},{updateMask:'status'});record.status='FIVE_FILES_VERIFIED_IN_CLONE';save();
  await guard(LIVE);
  // All non-Hosting state is read-only. The clone preserves exact route/config metadata.
  record.status='PUBLISH_STARTED';save();
  await cli.hosting('POST','/'+BASE+'/channels/live/releases',{message:'Teyza NBC management directory UI — five reviewed files'},{versionName:version});
  must(await host()===version,'New live release not confirmed.');
  verifyScope(before,await allFiles(cli,version),files,original.config,(await cli.hosting('GET','/'+version)).config);
  for(const [p,v] of files)must((await publicBytes(p)).equals(v.plain),'Published asset differs: '+p);
  await guard(version);
  record.status='FIVE_UI_FILES_PUBLISHED_AND_VERIFIED';record.completedAt=new Date().toISOString();record.liveBrowserAcceptanceVerified=false;save();
  console.log(JSON.stringify({...summary,status:record.status,newHosting:version,unrelatedHostingFilesPreserved:165,approvedConsultantCount:initial.approvedCount,applicationControlsPreserved:true,liveBrowserAcceptanceVerified:false,journal},null,2));
  console.log('NBC MANAGEMENT UI PUBLISHED AND VERIFIED. Sign in to test the new directory.');
 }catch(e){record.status='STOPPED_RECONCILIATION_REQUIRED';record.failure=String(e.message||'Release failed').slice(0,250);save();console.error('Review release journal: '+journal);throw e;}
}
if(require.main===module)main().catch(e=>{console.error('NBC management Hosting release stopped:',String(e.message||'Unknown error').slice(0,250));console.error('Do not retry a possibly published release or use the older deployment runner.');process.exitCode=1;});
module.exports={TARGETS,verifyScope,validApprovalScope,buildFiles,parseArgs,compareBaselineAsset,normalizeEol,manifestHash,verifyPriorRelease};
