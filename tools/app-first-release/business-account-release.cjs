'use strict';
// Independent owner-account portal: four ADDITIVE files only. No changes to
// existing app registration links, payment portals, Firebase functions,
// Firestore data/rules, campaign controls, or account entitlements.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('../admin-release/firebase-client.cjs');
const {versionName,allFiles,preserved}=require('../admin-release/hosting-patch.cjs');
const {readWithRetry}=require('../admin-release/nbc-commercial-launch-preflight.cjs');
const ROOT=path.resolve(__dirname,'../..'),SITE='sites/'+PROJECT,BASE=SITE+'/versions/d6be800b4be9797f';
const SOURCE='a52bf04d40af6dd98d23acf6584d1035e0080d38',DIR=path.join(ROOT,'business-account-portal-'+SOURCE.slice(0,12)),JOURNAL=path.join(DIR,'publication.json');
const FILES=['/business-register.html','/assets/business-account.css','/js/business-account-core.mjs','/js/business-account.mjs'];
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const same=(a,b)=>canon(a)===canon(b),must=(v,m)=>{if(!v)throw Error(m);};
const git=(...args)=>execFileSync('git',args,{cwd:ROOT,maxBuffer:32*1024*1024});
const readJson=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const save=(record,first=false)=>fs.writeFileSync(JOURNAL,JSON.stringify(record,null,2)+'\n',{mode:0o600,...(first?{flag:'wx'}:{})});
const retry=(label,fn)=>readWithRetry(label,fn,{attempts:4});
function readClient(c){return {...c,hosting(method,p,body,q){const request=()=>c.hosting(method,p,body,q);return method==='GET'?retry('Hosting read',request):request();}};}
function bundle(){
 const files=new Map();
 for(const p of FILES){const raw=git('show',SOURCE+':web/app-first/public'+p),bytes=zlib.gzipSync(raw,{level:9});files.set(p,{raw,bytes,hash:sha(bytes),plain:sha(raw)});}
 return files;
}
const manifest=files=>Object.fromEntries([...files].map(([p,f])=>[p,{plain:f.plain,hash:f.hash}]));
function sourceCheck(){
 must(PROJECT==='business-lift-3c19c','Wrong project.');
 must(!git('status','--porcelain','--untracked-files=no').toString().trim(),'Tracked checkout changes present.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(git('merge-base',SOURCE,head).toString().trim()===SOURCE&&git('diff','--name-only',SOURCE,head).toString().split(/\r?\n/).filter(Boolean).every(p=>p==='tools/app-first-release/business-account-release.cjs'||p==='docs/TEYZA_BUSINESS_ACCOUNT_PORTAL_20261204.md'),'Reviewed portal source changed.');
}
function retryHttp(r,status){
 if(r.status===status)return r;
 const e=Error('Unexpected HTTP '+r.status);e.readHttpStatus=r.status;throw e;
}
async function verifyPublic(files){
 for(const [p,f] of files)await retry('Public portal source '+p,async()=>{
  const u=new URL(p,'https://teyza.co.za');u.searchParams.set('portalVerify',f.plain.slice(0,12));
  const r=retryHttp(await fetch(u,{cache:'no-store',redirect:'follow',signal:AbortSignal.timeout(60000)}),200);
  must(new URL(r.url).origin===u.origin&&sha(Buffer.from(await r.arrayBuffer()))===f.plain,'Public portal source differs: '+p);
 });
}
async function main(){
 const mode=process.argv[2];must(process.argv.length===3&&['--check','--publish-portal'].includes(mode),'Use --check or --publish-portal.');
 sourceCheck();const files=bundle(),fingerprints=manifest(files);
 if(mode==='--check'){console.log(JSON.stringify({status:'BUSINESS_ACCOUNT_PORTAL_SOURCE_READY',sourceCommit:SOURCE,files:fingerprints,hostingWrites:0},null,2));return;}
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected Firebase override: '+k);
 const previous=path.join(ROOT,'locality-introduction-release-7fcabca3d0de'),dep=readJson(path.join(previous,'deployment.json')),pub=readJson(path.join(previous,'publication.json'));
 must(dep.status==='LOCALITY_BACKEND_VERIFIED'&&dep.project===PROJECT&&dep.sourceCommit==='7fcabca3d0de5fa8d09807643e0b1bb5a004677a'&&dep.after?.revision==='teyzamobile-00078-gun'&&dep.after?.worker?.revision==='teyzaenhancedlistingsweep-00002-gur'&&pub.status==='LOCALITY_ADMIN_VERIFIED'&&pub.candidate===BASE,'Exact verified locality release journals required.');
 const c=readClient(await connect()),live=async()=>versionName((await c.hosting('GET','/'+SITE+'/channels/live')).release?.version?.name),config=async v=>(await c.hosting('GET','/'+v)).config||{};
 // Check exact backend source and revision via read-only Cloud Functions/Run
 // metadata. Preserve the existing trusted release rather than deploy it.
 const {Client}=require('../admin-release/node_modules/firebase-tools/lib/apiv2'),{sourceIdentity}=require('../admin-release/nbc-team-deployment-preview.cjs'),{currentRevision}=require('../admin-release/nbc-registration-deploy.cjs');
 const fn=new Client({urlPrefix:'https://cloudfunctions.googleapis.com',apiVersion:'v2'}),run=new Client({urlPrefix:'https://run.googleapis.com',apiVersion:'v2'});
 const get=(client,p)=>retry('Backend metadata',()=>client.request({method:'GET',path:'/'+p,timeout:60000,skipLog:{resBody:true}}).then(x=>x.body));
 async function backend(){
  for(const [name,expected] of [['teyzaMobile',dep.after],['teyzaEnhancedListingSweep',dep.after.worker]]){
   const f=await get(fn,'projects/'+PROJECT+'/locations/us-central1/functions/'+name);
   must(f.state==='ACTIVE'&&f.updateTime===expected.updatedAt&&same(sourceIdentity(f,name),expected.source),'Verified '+name+' source changed.');
   must(currentRevision(await get(run,f.serviceConfig.service))===expected.revision,'Verified '+name+' revision changed.');
  }
 }
 await backend();
 const before=await allFiles(c,BASE),cfg=await config(BASE);
 must(before.size===179&&FILES.every(p=>!before.has(p)),'Portal is not an additive overlay of the verified 179 files.');
 const originalModern=require('./modern-checkout-release.cjs').reviewedJournal(ROOT);
 for(const [p,f] of Object.entries(originalModern.files))must(before.get(p)===f.hash,'Original verified payment page differs: '+p);
 for(const p of ['/assets/app/wordmark.svg','/assets/app/icon.svg','/support.html','/privacy.html','/terms.html','/business-listing-pay.html','/pay.html','/data-deletion.html'])must(before.has(p),'Portal dependency missing: '+p);
 let record=fs.existsSync(JOURNAL)?readJson(JOURNAL):null;
 if(record){
  must(record.project===PROJECT&&record.prior===BASE&&record.sourceCommit===SOURCE&&same(record.files,fingerprints),'Publication journal differs.');
  if(record.status==='BUSINESS_ACCOUNT_PORTAL_VERIFIED'||record.status==='BUSINESS_ACCOUNT_PUBLICATION_STARTED'){
   must(record.candidate&&await live()===record.candidate,'Publication outcome uncertain; inspect journal. Do not publish again.');
   preserved(before,await allFiles(c,record.candidate),files);must(same(cfg,await config(record.candidate)),'ServingConfig differs.');
   await verifyPublic(files);await backend();record.status='BUSINESS_ACCOUNT_PORTAL_VERIFIED';save(record);
   console.log(JSON.stringify({status:record.status,hosting:record.candidate,addedFiles:4,existingFilesUnchanged:179,backendDeployments:0,productionControlWrites:0,paymentsInitiated:0},null,2));return;
  }
  must(record.status==='BUSINESS_ACCOUNT_FINALIZED'&&record.candidate,'An earlier clone/upload was interrupted. Inspect the journal before any retry.');
  must(await live()===BASE,'Live Hosting changed.');preserved(before,await allFiles(c,record.candidate),files);must(same(cfg,await config(record.candidate)),'ServingConfig differs.');
 }else{
  must(await live()===BASE,'Live Hosting changed. Do not overwrite a newer release.');
  fs.mkdirSync(DIR,{recursive:true});
  record={status:'BUSINESS_ACCOUNT_CLONE_STARTED',project:PROJECT,prior:BASE,sourceCommit:SOURCE,files:fingerprints};save(record,true);
  let op=await c.hosting('POST','/'+SITE+'/versions:clone',{sourceVersion:BASE,finalize:false});
  must(op.name,'Missing clone operation.');record.operation=op.name;save(record);const began=Date.now();
  while(!op.done){must(Date.now()-began<300000,'Clone still pending. Inspect journal.');await new Promise(r=>setTimeout(r,1000));op=await c.hosting('GET','/'+op.name.replace(/^\/+/,''));}
  must(!op.error,'Hosting clone failed.');record.candidate=versionName(op.response?.name);save(record);
  const populate=await c.hosting('POST','/'+record.candidate+':populateFiles',{files:Object.fromEntries([...files].map(([p,f])=>[p,f.hash]))});
  for(const h of populate.uploadRequiredHashes||[]){const f=[...files.values()].find(x=>x.hash===h);must(f,'Unexpected upload hash.');await c.upload(populate.uploadUrl+'/'+h,f.bytes);}
  preserved(before,await allFiles(c,record.candidate),files);must(same(cfg,await config(record.candidate)),'ServingConfig differs.');
  await c.hosting('PATCH','/'+record.candidate,{status:'FINALIZED'},{updateMask:'status'});
  preserved(before,await allFiles(c,record.candidate),files);must(same(cfg,await config(record.candidate)),'Finalized ServingConfig differs.');
  record.status='BUSINESS_ACCOUNT_FINALIZED';save(record);
 }
 await backend();must(await live()===BASE,'Concurrent publication. Stop.');
 record.status='BUSINESS_ACCOUNT_PUBLICATION_STARTED';save(record);
 // One publication only. An interrupted response is resolved by readback.
 await c.hosting('POST','/'+SITE+'/channels/live/releases',{message:'Independent business account portal; preserve existing registration, app operations and payment controls'},{versionName:record.candidate});
 must(await live()===record.candidate,'Publication not verified. Inspect journal.');
 preserved(before,await allFiles(c,record.candidate),files);must(same(cfg,await config(record.candidate)),'Published ServingConfig differs.');
 await verifyPublic(files);await backend();record.status='BUSINESS_ACCOUNT_PORTAL_VERIFIED';save(record);
 console.log(JSON.stringify({status:record.status,hosting:record.candidate,addedFiles:4,existingFilesUnchanged:179,backendDeployments:0,productionControlWrites:0,paymentsInitiated:0},null,2));
}
if(require.main===module)main().catch(e=>{console.error('Business portal stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; inspect the publication journal before retrying.');process.exitCode=1;});
