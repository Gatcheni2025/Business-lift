'use strict';
// Read-only deployment preparation. No function update, scheduler creation,
// Hosting upload, secret payload read, billing mutation or message send.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath}=require('./nbc-team-deployment-preview.cjs');
const {stableFunction,stableRun,currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {allFiles,versionName}=require('./hosting-patch.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='services/teyza-mobile-v39/',BASE='f884017df9d4d5594f9e702cb86cb1f7bc4cfebb',TERMS='3d3633e1b200f20337b1adc082da42561db3cd52',REV='teyzamobile-00070-neb',HOST='sites/'+PROJECT+'/versions/63120168b150cef2',ARCHIVE='a4808c543874f9f6070f89212a342544f8b7f9a3a23db761e8964983040c0447',RULE='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const TARGETS=['teyzaMobile','teyzaCatalogueDraftChanged','teyzaCatalogueShopChanged','teyzaCatalogueApprovalChanged','teyzaSellerBillingChanged','teyzaPublicationRepair','teyzaShopLocationRefresh'],NEW='teyzaEnhancedListingSweep';
const DB='projects/'+PROJECT+'/databases/(default)/documents/',REGION='projects/'+PROJECT+'/locations/us-central1',MAX=64*1024*1024;
const must=(ok,m)=>{if(!ok)throw Error(m);},hash=b=>crypto.createHash('sha256').update(b).digest('hex'),canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x),digest=v=>hash(canon(v)),same=(a,b)=>canon(a)===canon(b);
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const val=d=>d?decode({mapValue:{fields:d.fields}}):null;
function tree(ref){
 const map=new Map();
 for(const line of git('ls-tree','-r','-z',ref,'--',SOURCE).toString().split('\0').filter(Boolean)){
  const m=/^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(line);
  must(m&&m[2].startsWith(SOURCE),'Unexpected source file mode.');
  const n=m[2].slice(SOURCE.length);must(sourcePath(n)&&!map.has(n),'Unexpected source path.');
  map.set(n,hash(git('cat-file','blob',m[1])));
 }
 must(map.has('index.js')&&map.has('package-lock.json'),'Missing source tree.');
 return map;
}
function diff(before,after){
 const result={added:[],removed:[],changed:[]};
 for(const [n,h] of after){if(!before.has(n))result.added.push(n);else if(before.get(n)!==h)result.changed.push(n);}
 for(const n of before.keys())if(!after.has(n))result.removed.push(n);
 for(const k of Object.keys(result))result[k].sort();
 return result;
}
function archiveInventory(file){
 const tar=(...a)=>execFileSync('tar',a,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 const names=tar('-tf',file).toString().split(/\r?\n/).filter(Boolean).filter(n=>!n.endsWith('/'));
 const map=new Map();
 for(const raw of names){const n=raw.replace(/^\.\//,'');must(sourcePath(n)&&!map.has(n),'Unexpected or duplicate member in deployed source archive.');map.set(n,hash(tar('-xOf',file,raw)));}
 return map;
}
async function main(){
 const [mode,expected]=process.argv.slice(2);
 must(mode==='--check'&&process.argv.length===4&&/^[a-f0-9]{40}$/.test(expected||''),'Use --check <exact reviewed SHA>.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected Firebase environment override.');
 must(git('rev-parse','HEAD').toString().trim()===expected&&!git('status','--porcelain','--untracked-files=no').toString().trim(),'Use exact clean tracked source.');
 execFileSync('git',['merge-base','--is-ancestor',TERMS,expected],{cwd:ROOT,stdio:'ignore'});
 const prior=JSON.parse(fs.readFileSync(path.join(ROOT,'nbc-voucher-autofill-release-f884017df9d4','deployment.json'),'utf8')),terms=JSON.parse(fs.readFileSync(path.join(ROOT,'commercial-terms-release-3d3633e1b200','publication.json'),'utf8'));
 must(prior.status==='NBC_VOUCHER_AUTOFILL_RELEASE_VERIFIED'&&prior.sourceCommit===BASE&&prior.candidateArchiveSha256===ARCHIVE&&prior.after?.revision===REV,'Verified autofill journal required.');
 must(terms.status==='COMMERCIAL_TERMS_PUBLISHED_VERIFIED'&&terms.sourceCommit===TERMS&&terms.after?.hosting===HOST&&terms.after.revision===REV&&same(terms.after.source,prior.after.source)&&terms.publicCampaignEnabled===false,'Verified terms publication journal required.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const make=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fn=make('https://cloudfunctions.googleapis.com','v2'),run=make('https://run.googleapis.com','v2'),rules=make('https://firebaserules.googleapis.com'),fire=make('https://firestore.googleapis.com'),scheduler=make('https://cloudscheduler.googleapis.com');
 const get=(client,p,q)=>client.request({method:'GET',path:'/'+p,queryParams:q,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const maybe=async(client,p)=>{try{return await get(client,p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const controlPaths=['teyzaNbcControl/registrationInvitations','teyzaNbcControl/scope','teyzaNbcControl/manualSenders','teyzaEnhancedListingControl/rollout'];
 async function protectedState(){
  const [docs,release,channel]=await Promise.all([Promise.all(controlPaths.map(p=>maybe(fire,DB+p))),get(rules,'projects/'+PROJECT+'/releases/cloud.firestore'),cli.hosting('GET','/sites/'+PROJECT+'/channels/live')]);
  const campaign=val(docs[0]),paid=val(docs[3]);
  must(campaign?.enabled!==true&&campaign?.listingOffer?.enabled!==true&&campaign?.listingOffer?.paidListingAvailable!==true&&paid?.enabled!==true&&paid?.workerEnabled!==true,'Campaign or payment rollout already enabled; no deployment prepared.');
  must(digest(docs)===terms.after.controlDigest,'Control documents changed since terms publication.');
  must(release.rulesetName===terms.after.rules&&hash(ruleBytes(await get(rules,release.rulesetName)))===RULE,'Reviewed rules changed.');
  must(versionName(channel.release?.version?.name)===HOST,'Live Hosting changed.');
  const [billing,refs]=await Promise.all([get(fire,DB+'teyzaEnhancedListingBilling',{pageSize:1}),get(fire,DB+'teyzaEnhancedListingReferences',{pageSize:1})]);
  must(!(billing.documents||[]).length&&!(refs.documents||[]).length,'Existing paid billing or payment references require separate reconciliation.');
  return {hosting:HOST,rules:release.rulesetName,controls:digest(docs),paidRecords:0,paymentReferences:0};
 }
 const protectedBefore=await protectedState(),hostFiles=await allFiles(cli,HOST),previous=await allFiles(cli,terms.prior);
 must(hostFiles.size===177&&previous.size===176&&digest([...previous].sort())===terms.priorManifest,'Unexpected Hosting inventory.');
 for(const [n,h] of previous)must(hostFiles.get(n)===h,'Prior website file changed: '+n);
 must(hostFiles.get('/business-listing.html')===terms.termsGzipSha256,'Published terms manifest differs.');
 const hc=(await cli.hosting('GET','/'+HOST)).config||{};must(digest(hc)===terms.config,'Hosting configuration changed.');
 for(const a of [...prior.assets,{path:'/js/teyza-business-acquisition.js',expected:prior.candidateAdminPlainSha256},{path:'/business-listing.html',expected:terms.termsSha256}]){
  const response=await fetch('https://teyza.co.za'+a.path,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
  must(response.ok&&hash(Buffer.from(await response.arrayBuffer()))===a.expected,'Published asset differs: '+a.path);
 }
 must(!await maybe(fn,REGION+'/functions/'+NEW),'New listing worker already exists; review before retry.');
 must(!await maybe(scheduler,REGION+'/jobs/firebase-schedule-'+NEW+'-us-central1'),'Listing scheduler already exists; review before retry.');
 const folder=path.join(ROOT,'paid-listing-preflight-'+expected.slice(0,12));must(!fs.existsSync(folder),'Prior preflight folder exists; preserve its evidence.');
 fs.mkdirSync(folder);
 const baselineTree=tree(BASE),candidateTree=tree(expected),sourceDelta=diff(baselineTree,candidateTree),archives=new Map(),targets=[];
 async function inventory(){
  let token,rows=[],pages=0;do{
   const r=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(token?{pageToken:token}:{})});
   must(!r.unreachable?.length&&Array.isArray(r.functions)&&++pages<=20,'Function inventory incomplete.');
   rows.push(...r.functions.map(f=>[f.name,f.updateTime,f.state]));token=r.nextPageToken;
  }while(token);
  return rows.sort((a,b)=>a[0].localeCompare(b[0]));
 }
 const beforeInventory=await inventory();
 for(const entry of TARGETS){
  const f=await get(fn,REGION+'/functions/'+entry),source=sourceIdentity(f,entry);
  must(f.serviceConfig?.service?.startsWith(REGION+'/services/'),'Unexpected Cloud Run service.');
  const service=f.serviceConfig.service,r=await get(run,service),revision=currentRevision(r);
  const config=digest(stableFunction(f)),runtime=digest(stableRun(r)),iam=digest(policySnapshot(await get(run,service+':getIamPolicy',{'options.requestedPolicyVersion':3})));
  const key=canon(source);let archive=archives.get(key);
  if(!archive){
   const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(source.bucket)+'/o/'+encodeURIComponent(source.object));u.search=new URLSearchParams({alt:'media',generation:source.generation});
   const response=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
   must(response.ok&&response.body,'Immutable source unavailable for '+entry);
   const chunks=[];let size=0;for await(const b of response.body){size+=b.length;must(size<=MAX,'Archive exceeds audit bound.');chunks.push(Buffer.from(b));}
   const bytes=Buffer.concat(chunks);must(bytes.length>0,'Empty source archive.');
   const sha256=hash(bytes),name='prior-'+entry+'.zip',file=path.join(folder,name);fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});
   archive={sha256,name,inventory:archiveInventory(file)};archives.set(key,archive);
  }
  if(entry==='teyzaMobile')must(revision===REV&&archive.sha256===ARCHIVE&&same(source,prior.after.source),'Live mobile revision differs.');
  // Show all drift, including packaging differences; never silently assume an
  // old trigger can be upgraded to the current mobile source safely.
  const drift=diff(archive.inventory,baselineTree);
  targets.push({entry,revision,source,sourceSha256:archive.sha256,rollbackArchive:archive.name,config,runtime,iam,sourceDrift:drift});
 }
 must(same(beforeInventory,await inventory())&&same(protectedBefore,await protectedState()),'Production changed during read-only preparation.');
 const report={status:'PAID_LISTING_DEPLOYMENT_PREFLIGHT_READ_ONLY',sourceCommit:expected,baseline:BASE,termsHosting:HOST,protectedBefore,sourceDelta,targets,existingFunctions:beforeInventory.length,unrelatedFunctions:beforeInventory.filter(x=>!TARGETS.some(n=>x[0]===REGION+'/functions/'+n)).length,inventoryDigest:digest(beforeInventory),newWorker:NEW,newWorkerExists:false,checkoutPublished:false,publicCampaignEnabled:false,productionWrites:0,messagesSent:0,paymentsInitiated:0,deploymentAuthorized:false,note:'Review source drift for each existing trigger before preparing source-only updates. New worker requires independent creation and scheduler/IAM review. No deployment performed.'};
 const out=path.join(folder,'preflight.json');fs.writeFileSync(out,JSON.stringify(report,null,2),{flag:'wx',mode:0o600});console.log(JSON.stringify({...report,evidence:out},null,2));
}
module.exports={diff};
if(require.main===module)main().catch(e=>{console.error('Paid listing deployment preflight stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message));process.exitCode=1;});
