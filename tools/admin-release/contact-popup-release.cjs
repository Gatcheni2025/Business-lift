'use strict';
// Scoped contact-workflow release. Uses existing Firebase CLI auth, never secrets in GitHub.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath,archiveFiles}=require('./nbc-team-deployment-preview.cjs');
const {stableFunction,stableRun,currentRevision}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {aliases,allFiles,preserved,versionName}=require('./hosting-patch.cjs');
const ROOT=path.resolve(__dirname,'../..'),BASE='bc59ab1325927551e4280fb1b9595108ad79ad02',CANDIDATE='63ca7c4044d6757d714b2f6d37277c28e405b7fe';
const SOURCE='services/teyza-mobile-v39/',ADMIN='web/teyza-admin/public/',REGION='projects/'+PROJECT+'/locations/us-central1',FN=REGION+'/functions/teyzaMobile',SITE='sites/'+PROJECT;
const DB='projects/'+PROJECT+'/databases/(default)/documents',MAX=64*1024*1024;
const files=['/js/teyza-app-admin.js','/js/teyza-operations.js','/js/teyza-business-acquisition.js','/js/teyza-combined-coverage.mjs'],managedPaths=[...aliases,...files];
const must=(v,m)=>{if(!v)throw Error(m);},sha=b=>crypto.createHash('sha256').update(b).digest('hex'),canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x),same=(a,b)=>canon(a)===canon(b),hash=v=>sha(canon(v));
const git=(...args)=>execFileSync('git',args,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const wait=ms=>new Promise(r=>setTimeout(r,ms)),tar=(...args)=>execFileSync('tar',args,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const targetPath=p=>ADMIN+(aliases.includes(p)?'admin.html':p.slice(1));
function entries(commit){
 const rows=new Map();
 for(const row of git('ls-tree','-r','-z',commit,'--',SOURCE).toString().split('\0').filter(Boolean)){
  const m=/^100644 blob ([a-f0-9]{40})\t(.+)$/.exec(row);must(m&&m[2].startsWith(SOURCE),'Unexpected source mode.');
  const name=m[2].slice(SOURCE.length);must(sourcePath(name)&&!rows.has(name),'Unsafe source path.');rows.set(name,git('cat-file','blob',m[1]));
 }
 return archiveFiles(rows,'mobile');
}
function verifyArchive(file,expected){
 const names=tar('-tf',file).toString().split(/\r?\n/).filter(Boolean);
 must(names.length===expected.size&&new Set(names).size===names.length&&names.every(n=>expected.has(n)),'Unexpected source inventory.');
 for(const n of names)must(tar('-xOf',file,n).equals(expected.get(n)),'Unexpected deployed source member: '+n);
}
async function pack(file,rows){
 const a=require('archiver')('zip',{zlib:{level:9}}),out=fs.createWriteStream(file,{flags:'wx',mode:0o600});
 const done=new Promise((resolve,reject)=>{out.on('close',resolve);out.on('error',reject);a.on('error',reject);a.on('warning',reject);});a.pipe(out);
 for(const [name,bytes] of rows)a.append(bytes,{name,date:new Date('2026-12-04T00:00:00Z'),mode:0o644});
 await a.finalize();await done;verifyArchive(file,rows);
}
async function publicCheck(p,bytes){
 const url=new URL(p,'https://teyza.co.za');url.searchParams.set('contactPopupVerify',sha(bytes).slice(0,12));
 const res=await fetch(url,{redirect:'follow',cache:'no-store',signal:AbortSignal.timeout(60000)});
 must(res.ok&&new URL(res.url).origin===url.origin&&Buffer.from(await res.arrayBuffer()).equals(bytes),'Public file differs: '+p);
}
// Tests ran on this exact runtime and Admin candidate. Only this deployment
// helper may change after the tested checkout; the diff guard below enforces it.
const TESTED='d458482d67d59a4a466cfbd287e36790187646d9';
async function github(path){
 const r=await fetch('https://api.github.com/repos/Gatcheni2025/Business-lift'+path,{headers:{'User-Agent':'Teyza-scoped-release','Accept':'application/vnd.github+json'},signal:AbortSignal.timeout(30000)});
 must(r.ok,'GitHub checks could not be verified.');return r.json();
}
async function accepted(contactOnly){
 const data=await github('/actions/runs?head_sha='+TESTED+'&event=pull_request&per_page=50');
 const selected={};
 const find=name=>data.workflow_runs?.filter(x=>x.name===name&&x.head_sha===TESTED).sort((a,b)=>b.run_number-a.run_number)[0];
 for(const name of ['Teyza operations admin R319','Teyza field work and search readiness','Teyza app-first website checks and deployment kit']){
  const row=find(name);
  must(row?.status==='completed'&&row.conclusion==='success','Required validation is not green: '+name);
  selected[name]=row.id;
 }
 const name='Teyza national acquisition isolated validation',national=find(name);
 must(national?.status==='completed'&&Number.isSafeInteger(national.id),'National validation is incomplete.');
 selected[name]=national.id;
 if(national.conclusion==='success')return {testedCommit:TESTED,workflowRuns:selected,governmentReference:'passed'};
 must(contactOnly&&national.id===47340826258&&national.conclusion==='failure','National validation is not green. No release.');
 const response=await github('/actions/runs/'+national.id+'/jobs?per_page=100');
 const jobs=response.jobs||[],required=['firestore_emulator','province_pilot_reference','historical_reference_preview'];
 must(jobs.length===4&&required.every(n=>jobs.filter(j=>j.name===n&&j.status==='completed'&&j.conclusion==='success').length===1),'National emulator or province/reference validation failed.');
 const gov=jobs.find(j=>j.name==='government_reference');
 must(gov?.status==='completed'&&gov.conclusion==='failure'&&gov.steps?.filter(s=>s.conclusion==='failure').length===1&&gov.steps.some(s=>s.name==='Read public government metadata and round-trip nine province samples'&&s.conclusion==='failure'),'Unexpected national validation failure.');
 console.log('CONTACT-ONLY RELEASE: approved runtime/Admin checks passed. Government boundary audit failed separately; current boundary coverage is NOT certified. Geography source unchanged.');
 return {testedCommit:TESTED,workflowRuns:selected,governmentReference:'failed_external_reference_not_certified',governmentJob:gov.id,scope:'contact-only'};
}
async function main(){
 const mode=process.argv[2];must(process.argv.length===3&&['--preflight','--publish','--publish-contact-only'].includes(mode),'Use --preflight, --publish or --publish-contact-only.');
 must(PROJECT==='business-lift-3c19c'&&!['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'].some(k=>process.env[k]),'Wrong project or emulator override.');
 must(!git('status','--porcelain','--untracked-files=no').toString().trim(),'Tracked checkout modifications present.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(git('merge-base',CANDIDATE,head).toString().trim()===CANDIDATE,'Reviewed candidate is not checked out.');
 must(git('diff','--name-only',CANDIDATE,head).toString().split(/\r?\n/).filter(Boolean).every(p=>p==='tools/admin-release/contact-popup-release.cjs'),'Candidate source changed.');
 must(git('diff','--name-only',BASE,CANDIDATE,'--',SOURCE).toString().trim()===SOURCE+'business-acquisition.js','Unexpected backend change.');
 const oldRows=entries(BASE),newRows=entries(CANDIDATE);
 must(oldRows.size===newRows.size&&[...oldRows].every(([n,b])=>newRows.has(n)&&(n==='business-acquisition.js'||newRows.get(n).equals(b))),'Unexpected runtime source change.');
 must(git('merge-base',TESTED,head).toString().trim()===TESTED&&git('diff','--name-only',TESTED,head).toString().split(/\r?\n/).filter(Boolean).every(p=>p==='tools/admin-release/contact-popup-release.cjs'),'Tested runtime and Admin checkout required.');
 const validation=mode==='--preflight'?null:await accepted(mode==='--publish-contact-only');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const make=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fn=make('https://cloudfunctions.googleapis.com','v2'),run=make('https://run.googleapis.com','v2'),rules=make('https://firebaserules.googleapis.com'),fire=make('https://firestore.googleapis.com');
 const req=(c,method,p,body,queryParams)=>c.request({method,path:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const get=(c,p,q)=>req(c,'GET',p,undefined,q);
 const current=async()=>versionName((await cli.hosting('GET','/'+SITE+'/channels/live')).release?.version?.name);
 const config=async v=>(await cli.hosting('GET','/'+v)).config||{};
 const controlPaths=[require('../../services/teyza-mobile-v39/nbc-registration-invite').CONTROL,require('../../services/teyza-mobile-v39/nbc-pilot-access').CONTROL,require('../../services/teyza-mobile-v39/nbc-management').SENDER_CONTROL,'teyzaEnhancedListingControl/rollout'];
 async function snapshot(){
  const f=await get(fn,FN),source=sourceIdentity(f,'teyzaMobile'),service=f.serviceConfig.service;
  must(service===REGION+'/services/teyzamobile','Unexpected API service.');
  const r=await get(run,service),other=[];let token,pages=0;
  do{const res=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(token?{pageToken:token}:{})});must(Array.isArray(res.functions)&&!res.unreachable?.length&&++pages<=20,'Incomplete function inventory.');other.push(...res.functions.filter(x=>x.name!==FN).map(x=>[x.name,x.updateTime,x.state]));token=res.nextPageToken;}while(token);
  const controls=await Promise.all(controlPaths.map(async p=>{try{return await get(fire,DB+'/'+p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}}));
  // Firestore readTime is volatile; fields and updateTime are not.
  const controlHash=hash(controls.map(d=>d?{name:d.name,fields:d.fields,updateTime:d.updateTime}:null));
  return {source,revision:currentRevision(r),updatedAt:f.updateTime,configuration:hash(stableFunction(f)),runtime:hash(stableRun(r)),iam:hash(policySnapshot(await get(run,service+':getIamPolicy',{'options.requestedPolicyVersion':3}))),invokerIamDisabled:r.invokerIamDisabled===true,otherFunctions:hash(other.sort((a,b)=>a[0].localeCompare(b[0]))),rules:(await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore')).rulesetName,controls:controlHash,hosting:await current()};
 }
 async function sourceBytes(s){
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));u.search=new URLSearchParams({alt:'media',generation:s.generation});
  const r=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
  must(r.ok&&r.body,'Immutable deployed source unavailable.');
  let size=0;const parts=[];for await(const b of r.body){size+=b.length;must(size<=MAX,'Source archive too large.');parts.push(Buffer.from(b));}
  return Buffer.concat(parts);
 }
 const before=await snapshot(),old=await allFiles(cli,before.hosting),oldConfig=await config(before.hosting);
 must(managedPaths.every(p=>old.has(p)),'Expected live Admin assets missing.');
 for(const p of ['/admin',...files])await publicCheck(p,git('show',BASE+':'+targetPath(p==='/admin'?'/admin.html':p)));
 const folder=fs.mkdtempSync(path.join(ROOT,'contact-popup-release-')),journal=path.join(folder,'journal.json');
 const saved={project:PROJECT,candidate:CANDIDATE,before,validation,status:'PREFLIGHT_STARTED'};const save=()=>fs.writeFileSync(journal,JSON.stringify(saved,null,2),{mode:0o600});
 save();const oldFile=path.join(folder,'rollback.zip'),newFile=path.join(folder,'candidate.zip');
 fs.writeFileSync(oldFile,await sourceBytes(before.source),{flag:'wx',mode:0o600});verifyArchive(oldFile,oldRows);await pack(newFile,newRows);
 saved.rollbackSha256=sha(fs.readFileSync(oldFile));saved.candidateSha256=sha(fs.readFileSync(newFile));saved.status='PREFLIGHT_VERIFIED';save();
 console.log('PREFLIGHT VERIFIED: existing source, Admin assets, function configuration and protected state. Journal: '+journal);
 if(mode==='--preflight')return;
 // Prepare Hosting candidate before changing the API, without publishing.
 const managed=new Map(managedPaths.map(p=>{const raw=git('show',CANDIDATE+':'+targetPath(p)),bytes=zlib.gzipSync(raw,{level:9});return [p,{raw,bytes,hash:sha(bytes)}];}));
 must(same(before,await snapshot()),'Production changed before staging.');
 let op=await cli.hosting('POST','/'+SITE+'/versions:clone',{sourceVersion:before.hosting,finalize:false});must(op.name,'Clone operation missing.');
 const started=Date.now();while(!op.done){must(Date.now()-started<300000,'Hosting clone pending. Inspect journal.');await wait(1000);op=await cli.hosting('GET','/'+op.name.replace(/^\/+/,''));}
 must(!op.error,'Hosting clone failed.');const host=versionName(op.response?.name);saved.hostingCandidate=host;save();
 const populate=await cli.hosting('POST','/'+host+':populateFiles',{files:Object.fromEntries([...managed].map(([p,f])=>[p,f.hash]))});
 for(const h of populate.uploadRequiredHashes||[]){const f=[...managed.values()].find(v=>v.hash===h);must(f,'Unexpected file upload.');await cli.upload(populate.uploadUrl+'/'+h,f.bytes);}
 preserved(old,await allFiles(cli,host),managed);must(same(oldConfig,await config(host)),'Hosting configuration changed.');
 await cli.hosting('PATCH','/'+host,{status:'FINALIZED'},{updateMask:'status'});preserved(old,await allFiles(cli,host),managed);must(same(oldConfig,await config(host)),'Finalized Hosting configuration changed.');
 must(same(before,await snapshot()),'Production changed before backend upload.');
 const upload=await req(fn,'POST',REGION+'/functions:generateUploadUrl',{environment:'GEN_2'}),u=new URL(upload.uploadUrl||''),storageSource=upload.storageSource;
 must(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com'))&&storageSource&&/^[a-z0-9][a-z0-9._-]{2,222}$/.test(storageSource.bucket)&&typeof storageSource.object==='string'&&storageSource.object.length,'Unexpected source upload destination.');
 const uploaded=await fetch(u,{method:'PUT',headers:{'Content-Type':'application/zip'},body:fs.readFileSync(newFile),redirect:'error',signal:AbortSignal.timeout(180000)});must(uploaded.ok,'Backend archive upload failed.');
 must(same(before,await snapshot()),'Production changed before backend release.');
 saved.status='BACKEND_UPDATE_STARTED';save();
 op=await req(fn,'PATCH',FN,{name:FN,buildConfig:{source:{storageSource}}},{updateMask:'buildConfig.source'});
 must(op.name?.startsWith(REGION+'/operations/'),'Unexpected function update operation.');saved.operation=op.name;save();
 const since=Date.now();while(!op.done){must(Date.now()-since<25*60*1000,'Backend operation pending. Inspect journal; do not repeat.');await wait(5000);op=await get(fn,op.name);}
 must(!op.error,'Backend release failed. Inspect journal.');
 const after=await snapshot(),strip=({revision,source,updatedAt,...rest})=>rest;
 must(after.revision!==before.revision&&same(strip(before),strip(after))&&sha(await sourceBytes(after.source))===saved.candidateSha256,'Backend readback differs; do not publish Admin.');
 const health=await fetch('https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile',{cache:'no-store',signal:AbortSignal.timeout(30000)});const h=await health.json();
 must(health.ok&&h.ok===true&&h.adminUsers===true&&h.adminAcquisitionOnlyUsers===true&&h.adminSessionRequired===true,'Backend health failed.');
 saved.after=after;saved.status='BACKEND_VERIFIED';save();
 must(same(after,await snapshot()),'Production changed before Admin publication.');
 saved.status='ADMIN_PUBLICATION_STARTED';save();
 await cli.hosting('POST','/'+SITE+'/channels/live/releases',{message:'Scoped live contact popups and needs-contact queue'},{versionName:host});
 must(same({...after,hosting:host},await snapshot()),'Production readback changed unexpectedly.');
 for(const p of ['/admin',...managedPaths])await publicCheck(p,managed.get(p==='/admin'?'/admin.html':p).raw);
 saved.status='CONTACT_POPUPS_LIVE_VERIFIED';save();
 console.log(JSON.stringify({status:saved.status,sourceCommit:CANDIDATE,revision:after.revision,hosting:host,unrelatedFilesPreserved:old.size-managed.size,messagesSent:0,paymentsInitiated:0},null,2));
}
if(require.main===module)main().catch(e=>{console.error('Contact release stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'. Inspect any contact-popup-release journal before retry.');process.exitCode=1;});
