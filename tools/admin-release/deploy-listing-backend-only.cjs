'use strict';
// Source-only update of the single existing HTTPS function, with a known
// immutable prior source and the exact CI-validated listing application.
// No rules, Hosting, worker, sender, billing or offer-control writes.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath,archiveFiles}=require('./nbc-team-deployment-preview.cjs');
const {parseArchiveEntries,verifyArchive}=require('./nbc-registration-provenance.cjs');
const {stableFunction,stableRun,stableHealth,currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {versionName}=require('./hosting-patch.cjs');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='services/teyza-mobile-v39/';
const REVIEWED='9be838e9e54140ffc604f5a27dc6faa1056b4dcf';
// PR #261 identifies PR #260's validated connected-business directory as its deployed baseline.
// This is a content comparison, never an approval of an observed archive checksum.
const DIRECTORY_PREDECESSOR='d4585fbe8466b7e036f70caf5c4a072571a2074f';
const KNOWN_PRIOR=new Set(['6d347ceca39021c05b01eae7a9e894cda8e3c29a405897f0e518314becc06eaa','d100ffd2bc516f8780e05957017fa289b7b7647fa5b152aee3ec742b960b4ebd']);
const RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const PARENT='projects/'+PROJECT+'/locations/us-central1',FN=PARENT+'/functions/teyzaMobile',RUN=PARENT+'/services/teyzamobile',RULE='projects/'+PROJECT+'/releases/cloud.firestore',DB='projects/'+PROJECT+'/databases/(default)/documents/';
const URL='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile',MAX=64*1024*1024;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const same=(a,b)=>canonical(a)===canonical(b),fingerprint=v=>hash(canonical(v));
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
function sourcePatch(storage){
 must(typeof storage?.bucket==='string'&&/^[a-z0-9][a-z0-9._-]{2,222}$/.test(storage.bucket)&&typeof storage.object==='string'&&storage.object.length>0,'Invalid storage source.');
 return {name:FN,buildConfig:{source:{storageSource:storage}}};
}
function campaignClosed(control){return control?.listingOffer?.enabled!==true&&control?.listingOffer?.directInvitationsEnabled!==true;}
function allowedBaseline(sha,audit=null){return KNOWN_PRIOR.has(sha)||audit?.commit===DIRECTORY_PREDECESSOR&&audit?.archiveSha256===sha&&audit?.pass===true&&audit?.archiveFiles>0&&audit?.matched===audit?.archiveFiles&&audit?.unexpectedFileCount===0&&audit?.missingRequired?.length===0&&audit?.differentTracked?.length===0;}
function checkCheckout(){
 const head=git('rev-parse','HEAD').toString().trim();
 must(!git('status','--porcelain','--untracked-files=no').toString().trim(),'Tracked checkout differs.');
 const delta=git('diff','--name-only',REVIEWED,head).toString().split(/\r?\n/).filter(Boolean);
 must(delta.every(n=>['tools/admin-release/deploy-listing-backend-only.cjs','tools/admin-release/deploy-listing-backend-only.test.cjs'].includes(n)),'Source differs from CI-validated commit.');
 return head;
}
function trackedFiles(commit){
 must([REVIEWED,DIRECTORY_PREDECESSOR].includes(commit),'Unexpected source comparison commit.');
 const out=new Map();
 for(const row of git('ls-tree','-r','-z',commit,'--',SOURCE).toString().split('\0').filter(Boolean)){
  const m=/^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(row);
  must(m&&m[2].startsWith(SOURCE),'Unexpected source entry.');
  const n=m[2].slice(SOURCE.length);must(sourcePath(n)&&!out.has(n),'Unsafe source path.');
  out.set(n,git('cat-file','blob',m[1]));
 }
 must(['index.js','index.admin-only.js','package.json','package-lock.json','nbc-registration-invite.js',...(commit===REVIEWED?['listing-credit.js']:[])].every(n=>out.has(n)),'Incomplete reviewed source.');
 return out;
}
function files(){return archiveFiles(trackedFiles(REVIEWED),'mobile');}
function auditDirectoryArchive(archive,expected,read){
 const entries=parseArchiveEntries(archive),result=verifyArchive(entries,new Set(expected.keys()),n=>expected.get(n),read);
 return {...result,commit:DIRECTORY_PREDECESSOR};
}
function auditDirectory(bytes,target){
 const expected=trackedFiles(DIRECTORY_PREDECESSOR);
 fs.writeFileSync(target,bytes,{flag:'wx',mode:0o600});
 const tar=(...args)=>execFileSync('tar',args,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 return {...auditDirectoryArchive(tar('-tf',target).toString('utf8'),expected,n=>tar('-xOf',target,n)),archiveSha256:hash(bytes)};
}
async function pack(target){
 const entries=files(),arc=require('archiver')('zip',{zlib:{level:9}}),out=fs.createWriteStream(target,{flags:'wx',mode:0o600});
 const done=new Promise((resolve,reject)=>{out.on('close',resolve);out.on('error',reject);arc.on('error',reject);arc.on('warning',reject);});arc.pipe(out);
 for(const [name,bytes] of entries)arc.append(bytes,{name,date:new Date('2026-12-03T00:00:00Z'),mode:0o644});
 await arc.finalize();await done;
 const tar=(...args)=>execFileSync('tar',args,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 const names=tar('-tf',target).toString().split(/\r?\n/).filter(Boolean);
 must(names.length===entries.size&&new Set(names).size===names.length&&names.every(n=>entries.has(n)),'Packaged archive inventory differs.');
 for(const n of names)must(tar('-xOf',target,n).equals(entries.get(n)),'Packaged archive member differs: '+n);
 const bytes=fs.readFileSync(target);must(bytes.length>0&&bytes.length<=MAX,'Invalid package size.');
 return {bytes,sha256:hash(bytes),files:entries.size};
}
async function main(){
 const mode=process.argv[2];
 must((mode==='--check'&&process.argv.length===3)||(mode==='--deploy'&&process.argv.length===5&&process.argv[4]==='--confirm-backend-only'),'Use --check or --deploy <preflight JSON> --confirm-backend-only.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const head=checkCheckout(),cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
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
  return fingerprint(stableHealth(h));
 }
 async function assets(){
  const manifest=require('../app-first-release/listing-offer-assets.json');
  for(const a of manifest.files){
   const expected=a.sha256||hash(fs.readFileSync(path.join(ROOT,a.source)));
   const res=await fetch('https://teyza.co.za'+a.destination,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
   must(res.ok&&hash(Buffer.from(await res.arrayBuffer()))===expected,'Published campaign asset mismatch: '+a.destination);
  }
 }
 async function snapshot(){
  const f=await get(fn,FN),r=await get(run,RUN);
  must(f.serviceConfig?.service===RUN,'Unexpected Cloud Run service.');
  const source=sourceIdentity(f,'teyzaMobile'),revision=currentRevision(r);
  const config=fingerprint(stableFunction(f)),runtime=fingerprint(stableRun(r)),iam=fingerprint(policySnapshot(await get(run,RUN+':getIamPolicy',{'options.requestedPolicyVersion':3})));
  return {revision,source,updatedAt:f.updateTime,config,runtime,iam,invokerIamDisabled:r.invokerIamDisabled===true,hosting:await host(),rules:await rule(),controls:await control(),otherFunctions:fingerprint(await inventory()),health:await health()};
 }
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'teyza-listing-'));
 try{
  const pkg=await pack(path.join(tmp,'mobile.zip'));await assets();
  const before=await snapshot(),oldBytes=await readArchive(before.source),oldSha=hash(oldBytes);
  const alreadyCurrent=oldSha===pkg.sha256;
  // The immutable archive from this actual live generation must independently match the reviewed predecessor.
  const priorSourceAudit=!alreadyCurrent&&!allowedBaseline(oldSha)?auditDirectory(oldBytes,path.join(tmp,'live-directory.zip')):null;
  const result={project:PROJECT,reviewedCommit:REVIEWED,toolCommit:head,before,priorArchiveSha256:oldSha,knownPriorSource:allowedBaseline(oldSha,priorSourceAudit),priorSourceAudit,candidateArchiveSha256:pkg.sha256,candidateFiles:pkg.files,alreadyCurrent,productionWrites:0,messagesSent:0,campaignActivated:false};
  console.log(JSON.stringify(result,null,2));
  must(alreadyCurrent||allowedBaseline(oldSha,priorSourceAudit),'Live source does not match an approved predecessor. Review missing, different or unexpected archive files; no deployment.');
  if(alreadyCurrent){console.log('BACKEND ALREADY VERIFIED. No production writes.');return;}
  if(mode==='--check'){
   const folder=path.join(ROOT,'listing-backend-preflight.json');fs.writeFileSync(folder,JSON.stringify(result,null,2),{mode:0o600,flag:'wx'});
   console.log('BACKEND PREFLIGHT VERIFIED: '+folder);return;
  }
  const approved=JSON.parse(fs.readFileSync(path.resolve(process.argv[3]),'utf8'));
  must(same(approved,result),'Live baseline or package differs from preflight. No deploy.');
  const journal=path.join(ROOT,'listing-backend-deploy-'+Date.now()+'.json'),record={...result,status:'SOURCE_UPDATE_PREPARED'};
  const save=()=>fs.writeFileSync(journal,JSON.stringify(record,null,2),{mode:0o600});
  save();
  const upload=await req(fn,'POST',PARENT+'/functions:generateUploadUrl',{environment:'GEN_2'}),u=new globalThis.URL(upload.uploadUrl||'');
  must(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com')),'Unexpected upload destination.');
  const patch=sourcePatch(upload.storageSource);
  must((await fetch(u,{method:'PUT',headers:{'Content-Type':'application/zip'},body:pkg.bytes,redirect:'error',signal:AbortSignal.timeout(180000)})).ok,'Source upload failed.');
  must(same(await snapshot(),before),'Production baseline changed before source update.');
  record.status='SOURCE_UPDATE_STARTED';save();
  let op=await req(fn,'PATCH',FN,patch,{updateMask:'buildConfig.source'});
  must(typeof op.name==='string'&&/^projects\/[^/]+\/locations\/us-central1\/operations\/[^/]+$/.test(op.name),'Unexpected operation identity.');
  record.operation=op.name;save();
  const started=Date.now();while(!op.done){must(Date.now()-started<25*60*1000,'Update pending; inspect recorded operation before retrying.');await delay(5000);op=await get(fn,record.operation);}
  must(!op.error,'Source update failed.');
  const after=await snapshot(),deployedSha=hash(await readArchive(after.source));
  record.after=after;record.deployedArchiveSha256=deployedSha;record.status='POST_DEPLOY_CHECKS_PENDING';save();
  must(after.revision!==before.revision&&after.source.generation!==before.source.generation&&deployedSha===pkg.sha256,'New source archive/revision not verified.');
  const keep=({revision,source,updatedAt,...rest})=>rest;
  must(same(keep(after),keep(before)),'A preserved production configuration or health flag changed. Review journal; do not retry blindly.');
  record.status='BACKEND_SOURCE_VERIFIED';record.productionWrites='TEYZA_MOBILE_SOURCE_ONLY';save();
  console.log(JSON.stringify({status:record.status,newRevision:after.revision,sourceSha256:deployedSha,hostingUnchanged:true,rulesUnchanged:true,otherFunctionsUnchanged:true,configurationUnchanged:true,campaignActivated:false,messagesSent:0,journal},null,2));
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
module.exports={sourcePatch,campaignClosed,allowedBaseline,auditDirectoryArchive,DIRECTORY_PREDECESSOR};
if(require.main===module)main().catch(e=>{console.error('Backend-only release stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message));process.exitCode=1;});
