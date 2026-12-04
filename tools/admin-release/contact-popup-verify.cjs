'use strict';
// Read-only recovery after contact-workflow publication. Never deploy or roll back.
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
const transient=new Set([408,429,500,502,503,504]);
async function readRetry(label,fn){
 for(let attempt=1;attempt<=4;attempt++){
  try{return await fn();}
  catch(e){
   const code=e.readHttpStatus??errorInfo(e).http;
   if(attempt===4||!(transient.has(code)||['TimeoutError','AbortError'].includes(e.name)||e.message==='fetch failed'||errorInfo(e).network))throw e;
   console.log(label+' retry '+(attempt+1)+'/4 (read-only)');
   await wait(1000*2**(attempt-1));
  }
 }
}
function responseError(label,r){
 const error=Error(label+' returned HTTP '+r.status+'; content-type '+String(r.headers.get('content-type')||'unknown').slice(0,100));
 error.readHttpStatus=r.status;return error;
}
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
async function publicCheck(p,bytes){
 const url=new URL(p,'https://teyza.co.za');url.searchParams.set('contactPopupVerify',sha(bytes).slice(0,12));
 const res=await fetch(url,{redirect:'follow',cache:'no-store',signal:AbortSignal.timeout(60000)});
 must(res.ok&&new URL(res.url).origin===url.origin&&Buffer.from(await res.arrayBuffer()).equals(bytes),'Public file differs: '+p);
}

async function main(){
 must(process.argv.length===3,'Usage: node tools/admin-release/contact-popup-verify.cjs <release journal>');
 must(PROJECT==='business-lift-3c19c'&&!['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'].some(k=>process.env[k]),'Wrong project or emulator override.');
 must(!git('status','--porcelain','--untracked-files=no').toString().trim(),'Tracked checkout modifications present.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(git('merge-base',CANDIDATE,head).toString().trim()===CANDIDATE&&git('diff','--name-only',CANDIDATE,head).toString().split(/\r?\n/).filter(Boolean).every(p=>['tools/admin-release/contact-popup-release.cjs','tools/admin-release/contact-popup-verify.cjs'].includes(p)),'Unexpected candidate changes.');
 const journal=path.resolve(ROOT,process.argv[2]),folder=path.dirname(journal);
 must(path.dirname(folder)===ROOT&&/^contact-popup-release-[A-Za-z0-9_-]+$/.test(path.basename(folder))&&path.basename(journal)==='journal.json','Choose the exact local release journal.');
 const j=JSON.parse(fs.readFileSync(journal,'utf8'));
 must(j.project===PROJECT&&j.candidate===CANDIDATE&&['ADMIN_PUBLICATION_STARTED','CONTACT_POPUPS_LIVE_VERIFIED'].includes(j.status)&&j.before&&j.after&&/^[a-f0-9]{64}$/.test(j.candidateSha256)&&/^[a-f0-9]{64}$/.test(j.rollbackSha256),'This journal does not prove that the backend passed and Admin publication was attempted.');
 const host=versionName(j.hostingCandidate),prior=versionName(j.before.hosting);
 const expected={...j.after,hosting:host},strip=({revision,source,updatedAt,...rest})=>rest;
 must(j.after.hosting===prior&&j.after.revision!==j.before.revision&&same(strip(j.before),strip(j.after)),'Journal protected-state or backend checkpoint differs.');
 console.log(JSON.stringify({mode:'READ_ONLY',journalStatus:j.status,expectedBackendRevision:j.after.revision,expectedHosting:host,previousHosting:prior},null,2));
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const make=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fn=make('https://cloudfunctions.googleapis.com','v2'),run=make('https://run.googleapis.com','v2'),rules=make('https://firebaserules.googleapis.com'),fire=make('https://firestore.googleapis.com');
 const req=(c,method,p,body,queryParams)=>c.request({method,path:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const get=(c,p,q)=>readRetry('Production metadata',()=>req(c,'GET',p,undefined,q));
 let lastInventory=[];
 const current=async()=>versionName((await cli.hosting('GET','/'+SITE+'/channels/live')).release?.version?.name);
 const config=async v=>(await cli.hosting('GET','/'+v)).config||{};
 const controlPaths=[require('../../services/teyza-mobile-v39/nbc-registration-invite').CONTROL,require('../../services/teyza-mobile-v39/nbc-pilot-access').CONTROL,require('../../services/teyza-mobile-v39/nbc-management').SENDER_CONTROL,'teyzaEnhancedListingControl/rollout'];
 async function snapshot(){
  const f=await get(fn,FN),source=sourceIdentity(f,'teyzaMobile'),service=f.serviceConfig.service;
  must(service===REGION+'/services/teyzamobile','Unexpected API service.');
  const r=await get(run,service),other=[],inventory=[];let token,pages=0;
  do{const res=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(token?{pageToken:token}:{})});must(Array.isArray(res.functions)&&!res.unreachable?.length&&++pages<=20,'Incomplete function inventory.');inventory.push(...res.functions.map(x=>({name:x.name,updatedAt:x.updateTime||null,state:x.state||null})));other.push(...res.functions.filter(x=>x.name!==FN).map(x=>[x.name,x.updateTime,x.state]));token=res.nextPageToken;}while(token);
  const controls=await Promise.all(controlPaths.map(async p=>{try{return await get(fire,DB+'/'+p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}}));
  // Firestore readTime is volatile; fields and updateTime are not.
  const controlHash=hash(controls.map(d=>d?{name:d.name,fields:d.fields,updateTime:d.updateTime}:null));
  lastInventory=inventory.sort((a,b)=>a.name.localeCompare(b.name));
  return {source,revision:currentRevision(r),updatedAt:f.updateTime,configuration:hash(stableFunction(f)),runtime:hash(stableRun(r)),iam:hash(policySnapshot(await get(run,service+':getIamPolicy',{'options.requestedPolicyVersion':3}))),invokerIamDisabled:r.invokerIamDisabled===true,otherFunctions:hash(other.sort((a,b)=>a[0].localeCompare(b[0]))),rules:(await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore')).rulesetName,controls:controlHash,hosting:await current()};
 }
 async function sourceBytes(s){
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));u.search=new URLSearchParams({alt:'media',generation:s.generation});
  return readRetry('Immutable deployed source',async()=>{
   const r=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
   if(!r.ok)throw responseError('Immutable deployed source',r);
   must(r.body,'Immutable source has no body.');
   let size=0;const parts=[];for await(const b of r.body){size+=b.length;must(size<=MAX,'Source archive too large.');parts.push(Buffer.from(b));}
   return Buffer.concat(parts);
  });
 }

 const checks=[];
 async function check(name,fn){
  try{const result=await fn();checks.push({name,pass:true,...(result||{})});}
  catch(e){checks.push({name,pass:false,error:errorInfo(e).http?'HTTP '+errorInfo(e).http:String(e.message||'Check failed').slice(0,250)});}
 }
 const diff=(a,b)=>[...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>!same(a[k],b[k]));
 let first=null,last=null;
 await check('Initial production metadata',async()=>{first=await snapshot();return {revision:first.revision,hosting:first.hosting,differentFields:diff(expected,first)};});
 await check('Candidate archive and original backup match exact source',async()=>{
  for(const [name,commit,digest] of [['candidate.zip',CANDIDATE,j.candidateSha256],['rollback.zip',BASE,j.rollbackSha256]]){
   const file=path.join(folder,name);must(sha(fs.readFileSync(file))===digest,'Archive hash differs: '+name);verifyArchive(file,entries(commit));
  }
 });
 await check('Deployed backend archive matches candidate',async()=>{
  must(first,'Production metadata unavailable.');must(sha(await sourceBytes(first.source))===j.candidateSha256,'Live backend source hash differs from candidate.');
 });
 const managed=new Map(managedPaths.map(p=>{const raw=git('show',CANDIDATE+':'+targetPath(p)),bytes=zlib.gzipSync(raw,{level:9});return [p,{raw,bytes,hash:sha(bytes)}];}));
 await check('Hosting candidate finalized; unrelated files and configuration preserved',async()=>{
  const original=await allFiles(cli,prior),candidate=await allFiles(cli,host);
  preserved(original,candidate,managed);must(same(await config(prior),await config(host)),'Hosting configuration differs.');
  const info=await cli.hosting('GET','/'+host);must(info.status==='FINALIZED','Hosting version is not finalized.');
  return {managedFiles:managed.size,unrelatedFilesPreserved:original.size-managed.size};
 });
 await check('Live Hosting version equals exact candidate',async()=>{
  const live=await current();must(live===host,'Live Hosting is '+live+'; expected '+host);return {hosting:live};
 });
 for(const p of ['/admin',...managedPaths])await check('Public bytes: '+p,async()=>{await publicCheck(p,managed.get(p==='/admin'?'/admin.html':p).raw);});
 await check('Backend health and authenticated Admin requirements',async()=>{
  return readRetry('Public backend health',async()=>{
   const response=await fetch('https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
   if(!response.ok)throw responseError('Backend health',response);
   const contentType=response.headers.get('content-type')||'';
   must(/(?:application\/json|\+json)(?:\s*;|$)/i.test(contentType),'Backend health returned HTTP '+response.status+' with non-JSON content-type '+contentType.slice(0,100));
   const h=await response.json();
   must(h.ok===true&&h.adminUsers===true&&h.adminAcquisitionOnlyUsers===true&&h.adminSessionRequired===true,'Backend health differs.');
   return {httpStatus:response.status,version:h.version};
  });
 });
 await check('Final production metadata matches journal',async()=>{last=await snapshot();return {revision:last.revision,hosting:last.hosting,differentFields:diff(expected,last)};});
 const differentFields=last?diff(expected,last):['metadataUnavailable'];
 // Never treat metadata drift as a pass. Identify the live timestamps and recent
 // function records, then consult Admin Activity logs without dumping payloads.
 const drift={expectedUpdateTime:expected.updatedAt,observedUpdateTime:last?.updatedAt||null,expectedOtherFunctionsHash:expected.otherFunctions,observedOtherFunctionsHash:last?.otherFunctions||null,inventoryCount:lastInventory.length,recentFunctions:lastInventory.filter(x=>Date.parse(x.updatedAt)>=Date.parse(j.before.updatedAt)).map(x=>({name:x.name.split('/').at(-1),updatedAt:x.updatedAt,state:x.state})),audit:null};
 if(differentFields.includes('otherFunctions')||differentFields.includes('updatedAt')){
  try{
   const logging=make('https://logging.googleapis.com','v2');
   const start=new Date(Date.parse(j.after.updatedAt)-5*60000).toISOString();
   const filter=['log_id("cloudaudit.googleapis.com/activity")','(protoPayload.serviceName="cloudfunctions.googleapis.com" OR protoPayload.serviceName="run.googleapis.com")','timestamp>="'+start+'"'].join(' AND ');
   const rows=[];let pageToken,pages=0;
   do{
    const response=await readRetry('Cloud Audit Logs',()=>req(logging,'POST','entries:list',{resourceNames:['projects/'+PROJECT],filter,orderBy:'timestamp desc',pageSize:100,...(pageToken?{pageToken}:{})}));
    for(const entry of response.entries||[]){
     const p=entry.protoPayload||{};
     rows.push({timestamp:entry.timestamp,method:p.methodName||null,resource:p.resourceName||null,statusCode:p.status?.code||0});
    }
    pageToken=response.nextPageToken;
   }while(pageToken&&++pages<5);
   drift.audit={from:start,complete:!pageToken,entries:rows};
  }catch(e){drift.audit={error:errorInfo(e).http?'HTTP '+errorInfo(e).http:String(e.message||'Audit unavailable').slice(0,150)};}
 }
 const passed=checks.every(x=>x.pass)&&first&&last&&differentFields.length===0;
 console.log(JSON.stringify({status:passed?'CONTACT_POPUPS_LIVE_VERIFIED':'CONTACT_POPUPS_READBACK_REVIEW_REQUIRED',journalStatus:j.status,expectedHosting:host,observedHosting:last?.hosting||first?.hosting||null,expectedBackendRevision:j.after.revision,observedBackendRevision:last?.revision||first?.revision||null,differentFields,drift,checks,productionWrites:0,messagesSent:0,paymentsInitiated:0},null,2));
 if(!passed)process.exitCode=1;
}
if(require.main===module)main().catch(e=>{console.error('Read-only contact verification stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message));process.exitCode=1;});
