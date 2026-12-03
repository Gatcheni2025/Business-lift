'use strict';
// Final infrastructure stage: preserve exact live API, update only the six
// archived publication projections, create one private scheduler and add two
// website files. Payment controls remain closed throughout.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib'),{execFileSync}=require('node:child_process');
const {compatibleArchive}=require('./paid-listing-worker-compat.cjs');
const {compareFunctionConfig}=require('./paid-listing-api-release.cjs');
const {connect,PROJECT,errorInfo,retryable}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath,archiveFiles}=require('./nbc-team-deployment-preview.cjs');
const {stableFunction,stableRun,stableHealth,currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {allFiles,versionName,preserved}=require('./hosting-patch.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='services/teyza-mobile-v39/',BASE='f884017df9d4d5594f9e702cb86cb1f7bc4cfebb',TERMS='3d3633e1b200f20337b1adc082da42561db3cd52',REV='teyzamobile-00070-neb',HOST='sites/'+PROJECT+'/versions/63120168b150cef2',ARCHIVE='a4808c543874f9f6070f89212a342544f8b7f9a3a23db761e8964983040c0447',RULE='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const CANDIDATE='8e0a85c522d2efc852bebf06bd7b4dacb5e76b9c',FN='projects/'+PROJECT+'/locations/us-central1/functions/teyzaMobile',API='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile';
const TARGETS=['teyzaMobile','teyzaCatalogueDraftChanged','teyzaCatalogueShopChanged','teyzaCatalogueApprovalChanged','teyzaSellerBillingChanged','teyzaPublicationRepair','teyzaShopLocationRefresh'],NEW='teyzaEnhancedListingSweep';
const DB='projects/'+PROJECT+'/databases/(default)/documents/',REGION='projects/'+PROJECT+'/locations/us-central1',MAX=64*1024*1024;
const must=(ok,m)=>{if(!ok)throw Error(m);},hash=b=>crypto.createHash('sha256').update(b).digest('hex'),canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x),digest=v=>hash(canon(v)),same=(a,b)=>canon(a)===canon(b);
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const val=d=>d?decode({mapValue:{fields:d.fields}}):null;
function entries(commit){
 const files=new Map();
 for(const row of git('ls-tree','-r','-z',commit,'--',SOURCE).toString().split('\0').filter(Boolean)){
  const m=/^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(row);must(m&&m[2].startsWith(SOURCE),'Unexpected source file mode.');
  const n=m[2].slice(SOURCE.length);must(sourcePath(n)&&!files.has(n),'Unexpected source path.');files.set(n,git('cat-file','blob',m[1]));
 }
 return archiveFiles(files,'mobile');
}
function verifyArchive(file,files){
 const tar=(...a)=>execFileSync('tar',a,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 const names=tar('-tf',file).toString().split(/\r?\n/).filter(Boolean);
 must(names.length===files.size&&new Set(names).size===names.length&&names.every(n=>files.has(n)),'Archive inventory differs.');
 for(const n of names)must(tar('-xOf',file,n).equals(files.get(n)),'Archive member differs: '+n);
}
async function pack(file,files){
 const arc=require('archiver')('zip',{zlib:{level:9}}),out=fs.createWriteStream(file,{flags:'wx',mode:0o600});
 const done=new Promise((resolve,reject)=>{out.on('close',resolve);out.on('error',reject);arc.on('error',reject);arc.on('warning',reject);});arc.pipe(out);
 for(const [n,b] of files)arc.append(b,{name:n,date:new Date('2026-12-03T00:00:00Z'),mode:0o644});
 await arc.finalize();await done;verifyArchive(file,files);
}
function safeArchive(file){
 const tar=(...a)=>execFileSync('tar',a,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 const names=tar('-tf',file).toString().split(/\r?\n/).filter(Boolean).filter(n=>!n.endsWith('/'));
 const map=new Map();
 for(const raw of names){const n=raw.replace(/^\.\//,'');must(sourcePath(n)&&!map.has(n),'Unexpected archive member.');map.set(n,tar('-xOf',file,raw));}
 must(map.has('package.json')&&map.has('publication.js'),'Incomplete archive.');return map;
}
function writeTree(dir,files){for(const [n,v] of files){must(sourcePath(n),'Unsafe local path.');const dest=path.join(dir,n);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,v,{flag:'wx'});}}
function checkProjection(dir){
 const script=String.raw`const assert=require('node:assert/strict'),crypto=require('node:crypto'),P=require('./publication'),C=require('./listing-credit');
 const uid='synthetic_owner',now=Date.parse('2026-12-03T10:00:00Z'),base={uid,shopName:'Synthetic business',address:'Synthetic address',category:'spaza',approvalStatus:'approved',listingPlan:'free',businessListingIntroduction:'Synthetic description'};
 const shop={sellerUid:uid,status:'active',approvalStatus:'approved',enhancedListingUntil:now+1,businessListingIntroduction:'stale'};
 const project=(a,t=now)=>P.project(uid,{account:a,shop,setup:{},now:t});
 const ordinary=project(base);assert.equal(ordinary.enhancedListingUntil,undefined);assert.equal(ordinary.businessListingIntroduction,undefined);assert.equal(ordinary.sellingEnabled,false);
 const key='a'.repeat(64),voucher={...base,nbcRegistrationInviteId:key};voucher.businessListingCredit=C.approved(uid,key,now-1000,now-500,voucher);
 const v=project(voucher);assert.equal(v.enhancedListingUntil,C.endAt(now-500));assert.equal(v.businessListingIntroduction,'Synthetic description');assert.equal(v.sellingEnabled,false);
 const id=crypto.createHash('sha256').update(JSON.stringify([base.uid,base.shopName,base.address,base.category].map(x=>x.toLowerCase()))).digest('hex');
 const a={...base,enhancedListingPaidEntitlement:{ownerUid:uid,planId:C.PLAN,provider:'paystack',environment:'live',businessIdentity:id,lastPaidReference:'TZL-'+'b'.repeat(32),lastPaidAt:now,paidThrough:C.endAt(now,1)}};
 assert.equal(project(a).enhancedListingUntil,C.endAt(now,1));assert.equal(project(a).sellingEnabled,false);
 assert.equal(project(a,C.endAt(now,1)).enhancedListingUntil,undefined);assert.equal(project({...a,address:'Different'}).enhancedListingUntil,undefined);assert.equal(project({...a,approvalStatus:'pending'}).enhancedListingUntil,undefined);
 assert.equal(project({...a,enhancedListingPaidEntitlement:{...a.enhancedListingPaidEntitlement,environment:'test'}}).enhancedListingUntil,undefined);`;
 execFileSync(process.execPath,['-e',script],{cwd:dir,stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_PATH:path.join(ROOT,SOURCE,'node_modules')}});
}
function safeNewWorkerSpec(mobile,repair,storage){
 const SA='983479810697-compute@developer.gserviceaccount.com',secret='TEYZA_PAYSTACK_SECRET_KEY';
 must(mobile.serviceConfig?.serviceAccountEmail===SA&&repair.serviceConfig?.serviceAccountEmail===SA,'Existing verified runtime identity differs.');
 const bindings=(mobile.serviceConfig.secretEnvironmentVariables||[]).filter(x=>x.key===secret&&x.secret===secret);
 must(bindings.length===1&&[PROJECT,'983479810697'].includes(bindings[0].projectId||PROJECT)&&/^(latest|\d+)$/.test(bindings[0].version||''),'Existing Paystack binding unavailable.');
 const env={},firebase=mobile.serviceConfig.environmentVariables?.FIREBASE_CONFIG;
 if(firebase!==undefined){must(JSON.parse(firebase).projectId===PROJECT,'Firebase environment differs.');env.FIREBASE_CONFIG=firebase;}
 return {name:REGION+'/functions/'+NEW,environment:'GEN_2',buildConfig:{runtime:'nodejs22',entryPoint:NEW,source:{storageSource:storage}},serviceConfig:{serviceAccountEmail:SA,availableMemory:'256Mi',availableCpu:'1',timeoutSeconds:540,maxInstanceCount:1,maxInstanceRequestConcurrency:1,environmentVariables:env,ingressSettings:'ALLOW_ALL',secretEnvironmentVariables:[{key:secret,secret,projectId:bindings[0].projectId||PROJECT,version:bindings[0].version}]},labels:{'teyza-release':'enhanced-listing-20261203'}};
}
function scheduledEntrypoint(){
 // Verify the real runtime project from the GCP metadata server, not a
 // caller-controlled or manually overwritten platform environment variable.
 return Buffer.from(String.raw`'use strict';
const {onSchedule}=require('firebase-functions/v2/scheduler'),{defineSecret}=require('firebase-functions/params'),admin=require('firebase-admin');
const {createService}=require('./service'),E=require('./enhanced-listing-paystack');
const secret=defineSecret('TEYZA_PAYSTACK_SECRET_KEY');
const PROJECT='business-lift-3c19c';
exports.teyzaEnhancedListingSweep=onSchedule({schedule:'every 15 minutes',timeZone:'Africa/Johannesburg',region:'us-central1',maxInstances:1,concurrency:1,timeoutSeconds:540,memory:'256MiB',secrets:[secret]},async()=>{
 const response=await fetch('http://metadata.google.internal/computeMetadata/v1/project/project-id',{headers:{'Metadata-Flavor':'Google'},redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!response.ok||response.headers.get('Metadata-Flavor')!=='Google'||(await response.text()).trim()!==PROJECT)throw Error('Worker project verification failed.');
 if(!/^sk_live_[A-Za-z0-9_]+$/.test(secret.value()||''))throw Error('Live worker payment configuration unavailable.');
 if(!admin.apps.length)admin.initializeApp({projectId:PROJECT,storageBucket:PROJECT+'.firebasestorage.app'});
 const db=admin.firestore(),getAuthUser=uid=>admin.auth().getUser(uid),getSecret=()=>secret.value(),service=createService({db,bucket:admin.storage().bucket(),getAuthUser,getPaystackSecret:getSecret});
 const worker=E.createEnhancedListing({db,getAuthUser,getSecret,getProjectId:()=>PROJECT,refresh:service.synchronizeCatalogue});
 const result=await worker.sweep();
 console.log('TEYZA_ENHANCED_LISTING_SWEEP '+result.reconciled+' '+result.charged+' '+result.needsReview);
});
`);
}
function jobSpec(uri,sa){
 const u=new URL(uri);must(u.protocol==='https:'&&u.hostname.endsWith('.run.app')&&u.pathname==='/'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash,'Unexpected worker URI.');
 return {name:REGION+'/jobs/firebase-schedule-'+NEW+'-us-central1',schedule:'*/15 * * * *',timeZone:'Africa/Johannesburg',attemptDeadline:'600s',retryConfig:{retryCount:0},httpTarget:{uri,httpMethod:'POST',oidcToken:{serviceAccountEmail:sa,audience:uri}}};
}
function checkJob(actual,expected){
 const h=actual?.httpTarget||{},e=expected.httpTarget;
 return actual?.name===expected.name&&actual.state==='ENABLED'&&actual.schedule===expected.schedule&&actual.timeZone===expected.timeZone&&Number(String(actual.attemptDeadline).replace(/s$/,''))===600&&Number(actual.retryConfig?.retryCount||0)===0&&Number(String(actual.retryConfig?.maxRetryDuration||'0s').replace(/s$/,''))===0&&h.httpMethod==='POST'&&new URL(h.uri).origin===new URL(e.uri).origin&&new URL(h.uri).pathname==='/'&&!new URL(h.uri).search&&!new URL(h.uri).hash&&same(h.oidcToken,e.oidcToken)&&!h.oauthToken&&!h.body&&!actual.pubsubTarget&&!actual.appEngineHttpTarget;
}
// A historical read-only inventory can supply the six old update timestamps.
 // Both original fingerprints must match; never bless a fresh baseline.
function reconstructInventory(live,old,targets,mobileBefore,apiDigest,preDigest){
 if(!Array.isArray(live)||!Array.isArray(old)||live.length!==49||new Set(live.map(x=>x[0])).size!==49||targets.length!==6||new Set(targets).size!==6)return false;
 const names=new Set(targets.map(n=>REGION+'/functions/'+n));
 const original=new Map();
 for(const row of old){
  if(!row||!names.has(row.name))continue;
  if(original.has(row.name)||row.state!=='ACTIVE'||typeof row.updatedAt!=='string'||!Number.isFinite(Date.parse(row.updatedAt)))return false;
  original.set(row.name,[row.name,row.updatedAt,row.state]);
 }
 if(original.size!==6||!live.every(x=>Array.isArray(x)&&x.length===3)||!targets.every(n=>live.some(x=>x[0]===REGION+'/functions/'+n&&x[2]==='ACTIVE')))return false;
 const before=live.map(x=>original.get(x[0])||x).sort((a,b)=>a[0].localeCompare(b[0]));
 if(digest(before.filter(x=>x[0]!==FN))!==apiDigest)return false;
 if(typeof mobileBefore!=='string'||!Number.isFinite(Date.parse(mobileBefore)))return false;
 const pre=before.map(x=>x[0]===FN?[FN,mobileBefore,'ACTIVE']:x);
 return digest(pre)===preDigest;
}
function priorInventoryEvidence(live,targets,apiJournal,pre){
 const dir=path.join(os.homedir(),'Teyza-NBC-Release-Evidence');
 must(fs.existsSync(dir),'Original NBC read-only evidence folder missing; cannot reconstruct the earlier function inventory safely.');
 for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
  if(!entry.isFile()||!/^team-provenance-[a-f0-9]{12}-\d+\.json$/.test(entry.name))continue;
  const file=path.join(dir,entry.name);
  if(fs.statSync(file).size>4*1024*1024)continue;
  let v;try{v=JSON.parse(fs.readFileSync(file,'utf8'));}catch{continue;}
  if(v.project===PROJECT&&v.productionWrites===0&&reconstructInventory(live,v.functionInventory,targets,apiJournal.before?.updatedAt,apiJournal.after.unrelatedFunctions,pre.inventoryDigest))return {file:entry.name,sha256:hash(fs.readFileSync(file))};
 }
 throw Error('No original read-only inventory matches both saved fingerprints; no renewal worker created. Preserve the journal and reconcile the historical inventory.');
}
// Accept only the exact no-record result from the verified private revision.
function closedRuntimeLog(entries,{project,service,revision,since}){
 const start=Date.parse(since);
 if(!Number.isFinite(start)||!Array.isArray(entries))return null;
 for(const e of entries){
  const r=e?.resource,l=r?.labels||{},timestamp=Date.parse(e?.timestamp);
  const message=typeof e?.textPayload==='string'?e.textPayload:typeof e?.jsonPayload?.message==='string'?e.jsonPayload.message:'';
  if(r?.type==='cloud_run_revision'&&l.project_id===project&&l.location==='us-central1'&&l.service_name===service&&l.revision_name===revision&&Number.isFinite(timestamp)&&timestamp>=start&&message.trim()==='TEYZA_ENHANCED_LISTING_SWEEP 0 0 0')return {timestamp:e.timestamp,insertId:typeof e.insertId==='string'?e.insertId:null};
 }
 return null;
}
function safeRuntimeIssue(e){
 const p=e?.jsonPayload||{},message=[e?.textPayload,p.message,p.status,p.debugInfo,p.error].filter(v=>typeof v==='string').join(' ');
 const patterns=[['METADATA_PROJECT_CHECK',/Worker project verification failed|metadata\.google\.internal/i],['LIVE_SECRET_CONFIGURATION',/Live worker payment configuration unavailable|secret.*(not found|permission denied|failed to access)/i],['FIRESTORE_PERMISSION',/PERMISSION_DENIED|Missing or insufficient permissions/i],['RUNTIME_DEPENDENCY',/MODULE_NOT_FOUND|Cannot find module|ERR_MODULE_NOT_FOUND/i],['RUNTIME_STARTUP',/failed to start|failed to listen|container failed/i],['AUTHENTICATION',/UNAUTHENTICATED|URL_ERROR-ERROR_AUTHENTICATION|unauthorized/i],['ACCESS_DENIED',/URL_ERROR-ERROR_PERMISSION|access denied|forbidden/i],['DEADLINE',/DEADLINE_EXCEEDED|timeout|timed out/i],['INVENTORY_LIMIT',/Pilot billing inventory exceeds reviewed scope/i]];
 return {timestamp:e?.timestamp||null,severity:e?.severity||null,httpStatus:Number.isInteger(e?.httpRequest?.status)?e.httpRequest.status:null,category:patterns.find(([,r])=>r.test(message))?.[0]||'UNCLASSIFIED'};
}
async function main(){
 const [mode,expected,confirmation]=process.argv.slice(2);
 const portalOnly=mode==='--resume-portal-closed',resume=mode==='--resume-closed'||portalOnly;
 must((resume||mode==='--deploy-closed')&&confirmation===(portalOnly?'--confirm-existing-scheduler-and-portal-only':resume?'--confirm-renewal-and-portal-only':'--confirm-workers-and-portal-only')&&expected===CANDIDATE&&process.argv.length===5,'Use the reviewed release or the exact matching checkpoint continuation mode.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected Firebase environment override.');
 must(!git('status','--porcelain','--untracked-files=no').toString().trim(),'Clean tracked source required.');
 const head=git('rev-parse','HEAD').toString().trim();
 const allowed=['tools/admin-release/paid-listing-api-release.cjs','tools/admin-release/paid-listing-api-release.test.cjs','tools/admin-release/paid-listing-worker-compat.cjs','tools/admin-release/paid-listing-worker-compat.test.cjs','tools/admin-release/paid-listing-final-infrastructure.cjs','docs/TEYZA_PAID_LISTING_FINAL_INFRASTRUCTURE_20261203.md'];
 must(git('diff','--name-only',CANDIDATE,head).toString().split(/\r?\n/).filter(Boolean).every(n=>allowed.includes(n)),'Reviewed runtime changed.');
 const ci=JSON.parse(execFileSync('gh',['api','repos/Gatcheni2025/Business-lift/actions/runs/47129079684'],{cwd:ROOT,encoding:'utf8',maxBuffer:8*1024*1024}));
 must(ci.head_sha===CANDIDATE&&ci.name==='Teyza operations admin R319'&&ci.status==='completed'&&ci.conclusion==='success','Required exact runtime CI unavailable.');
 const preflightFolder=path.join(ROOT,'paid-listing-preflight-'+CANDIDATE.slice(0,12)),pre=JSON.parse(fs.readFileSync(path.join(preflightFolder,'preflight.json'),'utf8'));
 must(pre.status==='PAID_LISTING_DEPLOYMENT_PREFLIGHT_READ_ONLY'&&pre.sourceCommit===CANDIDATE&&pre.baseline===BASE&&pre.termsHosting===HOST&&pre.productionWrites===0&&pre.existingFunctions===49&&pre.unrelatedFunctions===42&&pre.newWorkerExists===false&&pre.targets.length===7&&TARGETS.every(n=>pre.targets.some(t=>t.entry===n)),'Original verified seven-function preflight required.');
 for(const t of pre.targets){
  must(/^prior-[A-Za-z0-9]+\.zip$/.test(t.rollbackArchive)&&hash(fs.readFileSync(path.join(preflightFolder,t.rollbackArchive)))===t.sourceSha256,'Original archive changed: '+t.entry);
 }
 const oldMobile=pre.targets.find(t=>t.entry==='teyzaMobile');
 must(oldMobile.sourceSha256===ARCHIVE&&oldMobile.revision===REV,'Original mobile archive differs.');
 const prior=JSON.parse(fs.readFileSync(path.join(ROOT,'nbc-voucher-autofill-release-f884017df9d4','deployment.json'),'utf8')),terms=JSON.parse(fs.readFileSync(path.join(ROOT,'commercial-terms-release-3d3633e1b200','publication.json'),'utf8'));
 must(prior.status==='NBC_VOUCHER_AUTOFILL_RELEASE_VERIFIED'&&prior.sourceCommit===BASE&&prior.candidateArchiveSha256===ARCHIVE&&prior.after?.revision===REV,'Verified autofill journal required.');
 must(terms.status==='COMMERCIAL_TERMS_PUBLISHED_VERIFIED'&&terms.sourceCommit===TERMS&&terms.after?.hosting===HOST&&terms.after.revision===REV&&same(terms.after.source,prior.after.source)&&terms.publicCampaignEnabled===false,'Verified terms publication journal required.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const make=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fn=make('https://cloudfunctions.googleapis.com','v2'),run=make('https://run.googleapis.com','v2'),rules=make('https://firebaserules.googleapis.com'),fire=make('https://firestore.googleapis.com'),scheduler=make('https://cloudscheduler.googleapis.com');
 const get=async(client,p,q)=>{
  for(let attempt=1;attempt<=3;attempt++){
   try{return (await client.request({method:'GET',path:'/'+p,queryParams:q,timeout:90000,skipLog:{reqBody:true,resBody:true}})).body;}
   catch(e){if(attempt===3||!(retryable(errorInfo(e))||['TimeoutError','AbortError'].includes(e.name)))throw e;console.log('Read-only metadata request interrupted; retry '+(attempt+1)+'/3');await new Promise(r=>setTimeout(r,1000*attempt));}
  }
 };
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
 if(!portalOnly){
  must(!await maybe(fn,REGION+'/functions/'+NEW),'New listing worker already exists; review before retry.');
  must(!await maybe(scheduler,REGION+'/jobs/firebase-schedule-'+NEW+'-us-central1'),'Listing scheduler already exists; review before retry.');
 }
 const apiFolder=path.join(ROOT,'paid-listing-api-release-'+CANDIDATE.slice(0,12)),apiJournal=JSON.parse(fs.readFileSync(path.join(apiFolder,'deployment.json'),'utf8'));
 must(apiJournal.status==='PAID_LISTING_API_DEPLOYED_DISABLED_VERIFIED'&&apiJournal.project===PROJECT&&apiJournal.sourceCommit===CANDIDATE&&apiJournal.after?.revision==='teyzamobile-00071-yey'&&same(apiJournal.after.protected,pre.protectedBefore)&&apiJournal.checkoutPublished===false&&apiJournal.publicCampaignEnabled===false,'Verified live API deployment required.');
 const req=(client,method,p,body,queryParams)=>client.request({method,path:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 async function inventory(){let token,rows=[],pages=0;do{const v=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(token?{pageToken:token}:{})});must(!v.unreachable?.length&&Array.isArray(v.functions)&&++pages<=20,'Function inventory incomplete.');rows.push(...v.functions.map(f=>[f.name,f.updateTime,f.state]));token=v.nextPageToken;}while(token);return rows.sort((a,b)=>a[0].localeCompare(b[0]));}
 async function immutableHash(s){
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));u.search=new URLSearchParams({alt:'media',generation:String(s.generation)});
  const res=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});must(res.ok&&res.body,'Immutable source unavailable.');
  let size=0;const h=crypto.createHash('sha256');for await(const b of res.body){size+=b.length;must(size<=MAX,'Archive too large.');h.update(b);}must(size>0,'Empty archive.');return h.digest('hex');
 }
 async function snapshot(n){
  const f=await get(fn,REGION+'/functions/'+n),source=sourceIdentity(f,n),r=await get(run,f.serviceConfig.service),iam=digest(policySnapshot(await get(run,f.serviceConfig.service+':getIamPolicy',{'options.requestedPolicyVersion':3})));
  return {f,r,source,revision:currentRevision(r),updatedAt:f.updateTime,config:digest(stableFunction(f)),runtime:digest(stableRun(r)),iam,invokerIamDisabled:r.invokerIamDisabled===true};
 }
 function matches(x,t){return same(x.source,t.source)&&x.revision===t.revision&&compareFunctionConfig(x.f,t.config)!=='different'&&x.runtime===t.runtime&&x.iam===t.iam;}
 const allBefore=await inventory(),mobile=await snapshot('teyzaMobile');
 const sweepName=REGION+'/functions/'+NEW,originalInventory=allBefore.filter(row=>row[0]!==sweepName);
 must(allBefore.length===(portalOnly?50:49)&&new Set(allBefore.map(x=>x[0])).size===allBefore.length&&originalInventory.length===49&&(!portalOnly||allBefore.some(row=>row[0]===sweepName&&row[2]==='ACTIVE'))&&matches(mobile,apiJournal.after)&&mobile.updatedAt===apiJournal.after.updatedAt&&mobile.invokerIamDisabled===apiJournal.after.invokerIamDisabled&&await immutableHash(mobile.source)===apiJournal.candidateArchiveSha256,'Live API or function inventory changed.');
 must(same(protectedBefore,pre.protectedBefore),'Closed production controls changed.');
 const targets=pre.targets.filter(t=>t.entry!=='teyzaMobile');must(targets.length===6,'Six worker targets required.');
 const folder=path.join(ROOT,'paid-listing-final-infrastructure-'+CANDIDATE.slice(0,12)),journal=path.join(folder,'deployment.json');
 const snapshots=new Map();
 const credit=git('show',CANDIDATE+':'+SOURCE+'listing-credit.js'),billing=git('show',CANDIDATE+':'+SOURCE+'enhanced-listing-paystack.js'),packs=new Map();
 let record;
 const save=()=>fs.writeFileSync(journal,JSON.stringify(record,null,2),{mode:0o600});
 if(resume){
  must(fs.existsSync(journal),'Existing verified final infrastructure journal required.');
  const originalJournal=fs.readFileSync(journal);record=JSON.parse(originalJournal.toString('utf8'));
  must(record.status==='ALL_ARCHIVES_AND_PERMISSIONS_VERIFIED'&&record.project===PROJECT&&record.sourceCommit===CANDIDATE&&record.apiRevision===mobile.revision&&record.apiArchiveSha256===apiJournal.candidateArchiveSha256&&record.oldHosting===HOST&&same(record.controls,pre.protectedBefore)&&record.checkoutPublished===false&&record.paidCheckoutEnabled===false&&record.publicCampaignEnabled===false&&record.paymentsInitiated===0&&record.messagesSent===0&&!record.portalCandidate&&!record.hostingOperation&&record.workers?.length===6&&record.operations?.length===(portalOnly?7:6)&&(!portalOnly?!record.scheduler:record.scheduler?.name===REGION+'/jobs/firebase-schedule-'+NEW+'-us-central1'&&record.scheduler?.status==='CLOSED_RUNTIME_CHECK_STARTED'&&record.operations.filter(o=>o.name===NEW&&o.status==='PRIVATE_WORKER_VERIFIED').length===1),'Journal is not the exact reviewed checkpoint; no retry authorized.');
  const priorEvidence=priorInventoryEvidence(originalInventory,targets.map(t=>t.entry),apiJournal,pre);
  for(const t of targets){
   const x=await snapshot(t.entry),w=record.workers.find(w=>w.name===t.entry),step=record.operations.find(o=>o.name===t.entry);
   must(w&&step?.status==='SOURCE_VERIFIED'&&step.operation?.startsWith(REGION+'/operations/')&&w.rollbackArchive===t.rollbackArchive&&same(w.priorSource,t.source)&&w.priorRevision===t.revision&&w.candidateArchive===t.entry+'.zip'&&w.projectionTest==='passed'&&w.candidateHash===step.sha256&&x.revision===step.revision&&x.revision!==t.revision&&same(x.source,step.source)&&!same(x.source,t.source)&&compareFunctionConfig(x.f,t.config)!=='different'&&x.runtime===t.runtime&&x.iam===t.iam&&!x.invokerIamDisabled,'Verified worker checkpoint differs: '+t.entry);
   const op=await get(fn,step.operation);must(op.done===true&&!op.error,'Prior worker operation not completed: '+t.entry);
   const archive=path.join(folder,w.candidateArchive),bytes=fs.readFileSync(archive),original=safeArchive(path.join(preflightFolder,t.rollbackArchive)),v=compatibleArchive(original,credit,billing);
   verifyArchive(archive,v.files);
   must(hash(bytes)===step.sha256&&await immutableHash(x.source)===step.sha256,'Verified worker archive differs: '+t.entry);
   snapshots.set(t.entry,x);console.log('RESUME_WORKER_VERIFIED '+t.entry);
  }
  must(same(allBefore,await inventory())&&same(protectedBefore,await protectedState()),'Production changed during recovery verification.');
  const backup=path.join(folder,'deployment-before-resume-'+Date.now()+'.json');fs.writeFileSync(backup,originalJournal,{flag:'wx',mode:0o600});
  if(portalOnly){
   must(record.resumeEvidence?.file===priorEvidence.file&&record.resumeEvidence?.sha256===priorEvidence.sha256&&Number.isFinite(Date.parse(record.resumeEvidence?.verifiedAt)),'Original renewal recovery evidence differs.');
   record.portalResumeEvidence={...priorEvidence,verifiedAt:new Date().toISOString(),journalBackup:path.basename(backup)};
  }else record.resumeEvidence={...priorEvidence,verifiedAt:new Date().toISOString(),journalBackup:path.basename(backup)};
  console.log('ORIGINAL_INVENTORY_FINGERPRINTS_VERIFIED');
 }else{
  must(digest(allBefore.filter(x=>x[0]!==FN))===apiJournal.after.unrelatedFunctions,'Unrelated functions changed.');
  for(const t of targets){const x=await snapshot(t.entry);must(matches(x,t)&&await immutableHash(x.source)===t.sourceSha256,'Original worker differs: '+t.entry);snapshots.set(t.entry,x);}
  must(!fs.existsSync(folder),'Existing final infrastructure journal. Inspect it; do not restart an uncertain deployment.');
  fs.mkdirSync(folder);
  record={status:'LOCAL_COMPATIBILITY_PREPARATION',project:PROJECT,sourceCommit:CANDIDATE,apiRevision:mobile.revision,apiArchiveSha256:apiJournal.candidateArchiveSha256,oldHosting:HOST,controls:pre.protectedBefore,workers:[],operations:[],checkoutPublished:false,paidCheckoutEnabled:false,publicCampaignEnabled:false,paymentsInitiated:0,messagesSent:0};save();
  // Prepare and test ALL six original archives before any production mutation.
  for(const t of targets){
   const original=safeArchive(path.join(preflightFolder,t.rollbackArchive)),v=compatibleArchive(original,credit,billing),archive=path.join(folder,t.entry+'.zip');
   const local=path.join(folder,t.entry+'-compat');fs.mkdirSync(local);writeTree(local,v.files);checkProjection(local);await pack(archive,v.files);
   const bytes=fs.readFileSync(archive);packs.set(t.entry,{bytes,hash:hash(bytes)});record.workers.push({name:t.entry,rollbackArchive:t.rollbackArchive,priorSource:t.source,priorRevision:t.revision,candidateArchive:path.basename(archive),candidateHash:hash(bytes),...v.report,projectionTest:'passed'});save();
   console.log(JSON.stringify({worker:t.entry,projectionTest:'passed',entrypoint:v.report.entrypoint,changed:v.report.changed,added:v.report.added}));
  }
 }
 // The new worker uses the exact tested API runtime with a single export
 // wrapper; it cannot deploy or expose the other application functions.
 const workerFiles=entries(CANDIDATE),pkg=JSON.parse(workerFiles.get('package.json').toString('utf8'));
 pkg.main='index.enhanced-listing-only.js';must(!workerFiles.has(pkg.main),'Worker wrapper conflict.');
 workerFiles.set('package.json',Buffer.from(JSON.stringify(pkg,null,2)+'\n'));const wrapper=scheduledEntrypoint();new Function(wrapper.toString());workerFiles.set(pkg.main,wrapper);
 const workerZip=path.join(folder,NEW+'.zip');
 if(resume)verifyArchive(workerZip,workerFiles);else await pack(workerZip,workerFiles);
 const workerBytes=fs.readFileSync(workerZip);
 if(resume)must(hash(workerBytes)===record.sweepArchiveSha256,'Renewal worker archive changed.');
 else record.sweepArchiveSha256=hash(workerBytes);
 save();
 const repair=snapshots.get('teyzaPublicationRepair').f,proposed=safeNewWorkerSpec(mobile.f,repair,{bucket:'preview',object:'preview.zip'}),sa=proposed.serviceConfig.serviceAccountEmail,secret=proposed.serviceConfig.secretEnvironmentVariables[0];
 const refJob=await get(scheduler,REGION+'/jobs/firebase-schedule-teyzaPublicationRepair-us-central1');must(refJob.httpTarget?.oidcToken?.serviceAccountEmail===sa,'Reference scheduler identity changed.');
 const json=async(url,method='GET',body)=>{const res=await fetch(url,{method,headers:{Authorization:'Bearer '+await getAccessToken(),'Content-Type':'application/json','x-goog-user-project':PROJECT},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(45000)});const v=await res.json();must(res.ok,'Permission or metadata API rejected (HTTP '+res.status+').');return v;};
 const checkAccess=async tuple=>{const v=await json('https://policytroubleshooter.googleapis.com/v3/iam:troubleshoot','POST',{accessTuple:tuple});must(v.overallAccessState==='CAN_ACCESS','Existing runtime permission not proven: '+tuple.permission);};
 const meta=await json('https://secretmanager.googleapis.com/v1/projects/983479810697/secrets/'+secret.secret+'/versions/'+secret.version);
 must(meta.state==='ENABLED'&&/^\d+$/.test(meta.name?.split('/').at(-1)||''),'Paystack secret reference version not enabled.');
 await checkAccess({principal:sa,permission:'secretmanager.versions.access',fullResourceName:'//secretmanager.googleapis.com/'+meta.name});
 for(const permission of ['datastore.databases.get','datastore.entities.get','datastore.entities.list','datastore.entities.create','datastore.entities.update','firebaseauth.users.get'])await checkAccess({principal:sa,permission,fullResourceName:'//cloudresourcemanager.googleapis.com/projects/'+PROJECT,...(permission.startsWith('datastore.')?{conditionContext:{resource:{service:'firestore.googleapis.com',type:'firestore.googleapis.com/Database',name:'projects/'+PROJECT+'/databases/(default)'},request:{receiveTime:new Date().toISOString()}}}:{})});
 const act=await json('https://iam.googleapis.com/v1/projects/-/serviceAccounts/'+encodeURIComponent(sa)+':testIamPermissions','POST',{permissions:['iam.serviceAccounts.actAs']});must(act.permissions?.includes('iam.serviceAccounts.actAs'),'Operator cannot use existing runtime identity.');
 const permissions=['cloudfunctions.functions.create','cloudfunctions.functions.update','cloudfunctions.functions.sourceCodeSet','cloudscheduler.jobs.create','cloudscheduler.jobs.run','logging.logEntries.list'];
 const opPerms=await json('https://cloudresourcemanager.googleapis.com/v1/projects/'+PROJECT+':testIamPermissions','POST',{permissions});must(permissions.every(p=>opPerms.permissions?.includes(p)),'Operator lacks required scoped deployment permissions.');
 const expectedInventory=new Map(allBefore.map(x=>[x[0],x]));
 async function baseline(){
  must(same(await protectedState(),protectedBefore),'Protected controls changed.');
  must(same(await inventory(),[...expectedInventory.values()].sort((a,b)=>a[0].localeCompare(b[0]))),'Function inventory changed.');
  const x=await snapshot('teyzaMobile');must(matches(x,apiJournal.after)&&x.updatedAt===apiJournal.after.updatedAt&&x.invokerIamDisabled===apiJournal.after.invokerIamDisabled,'Live API changed.');
 }
 async function upload(bytes){
  const u=await req(fn,'POST',REGION+'/functions:generateUploadUrl',{environment:'GEN_2'}),dest=new URL(u.uploadUrl||'');
  must(dest.protocol==='https:'&&!dest.username&&!dest.password&&!dest.port&&(dest.hostname==='storage.googleapis.com'||dest.hostname.endsWith('.storage.googleapis.com')),'Unexpected source upload URL.');
  must((await fetch(dest,{method:'PUT',headers:{'Content-Type':'application/zip'},body:bytes,redirect:'error',signal:AbortSignal.timeout(600000)})).ok,'Source upload failed.');return u.storageSource;
 }
 async function poll(op,step){
  must(typeof op.name==='string'&&op.name.startsWith(REGION+'/operations/'),'Operation identity missing.');step.operation=op.name;save();
  const began=Date.now();while(!op.done){must(Date.now()-began<25*60*1000,'Operation pending. Inspect journal.');await new Promise(r=>setTimeout(r,5000));op=await get(fn,op.name);}
  must(!op.error,'Operation failed. Inspect journal.');
 }
 const portalPaths=['/business-listing-pay.html','/js/enhanced-listing-web.mjs'],portal=new Map();
 for(const p of portalPaths){must(!hostFiles.has(p),'Portal already published; review existing release.');const raw=git('show',CANDIDATE+':web/app-first/public'+p),bytes=zlib.gzipSync(raw,{level:9});portal.set(p,{raw,bytes,hash:hash(bytes)});}
 must(portal.get(portalPaths[0]).raw.toString().includes('id="checkout" type="button" disabled')&&portal.get(portalPaths[0]).raw.toString().includes('noindex,nofollow'),'Portal launch restrictions differ.');
 record.status='ALL_ARCHIVES_AND_PERMISSIONS_VERIFIED';save();
 // Sequential source-only patches; no changes to existing trigger or runtime
 // configuration. After each operation verify immutable bytes and all unrelated
 // function inventory entries before proceeding.
 if(!resume)for(const t of targets){
  await baseline();const before=await snapshot(t.entry);must(matches(before,t),'Worker changed before patch.');
  const candidate=packs.get(t.entry),storage=await upload(candidate.bytes);await baseline();
  const step={name:t.entry,status:'SOURCE_UPDATE_STARTED'};record.operations.push(step);save();
  const name=REGION+'/functions/'+t.entry;
  await poll(await req(fn,'PATCH',name,{name,buildConfig:{source:{storageSource:storage}}},{updateMask:'buildConfig.source'}),step);
  const after=await snapshot(t.entry);
  must(after.revision!==before.revision&&!same(after.source,before.source)&&compareFunctionConfig(after.f,t.config)!=='different'&&after.runtime===t.runtime&&after.iam===t.iam&&after.invokerIamDisabled===before.invokerIamDisabled&&await immutableHash(after.source)===candidate.hash,'Updated worker source/config differs: '+t.entry);
  expectedInventory.set(name,[name,after.updatedAt,after.f.state]);await baseline();step.status='SOURCE_VERIFIED';step.revision=after.revision;step.source=after.source;step.sha256=candidate.hash;save();console.log('WORKER_VERIFIED '+t.entry);
 }
 await baseline();
 let spec=proposed,step;
 if(portalOnly){
  step=record.operations.find(o=>o.name===NEW);
  must(step?.operation?.startsWith(REGION+'/operations/')&&step.revision&&step.source,'Verified renewal worker checkpoint missing.');
  const op=await get(fn,step.operation);must(op?.done===true&&!op.error,'Original renewal worker creation not verified.');
 }else{
  must(!await maybe(fn,REGION+'/functions/'+NEW)&&!await maybe(scheduler,REGION+'/jobs/firebase-schedule-'+NEW+'-us-central1'),'Worker/schedule exists unexpectedly.');
  console.log('RENEWAL_WORKER_SOURCE_UPLOAD_STARTED');
  const storage=await upload(workerBytes);console.log('RENEWAL_WORKER_SOURCE_UPLOADED');await baseline();spec=safeNewWorkerSpec(mobile.f,repair,storage);step={name:NEW,status:'CREATE_STARTED'};record.operations.push(step);save();
  await poll(await req(fn,'POST',REGION+'/functions',spec,{functionId:NEW}),step);
 }
 const sweep=await snapshot(NEW),s=sweep.f.serviceConfig,x=spec.serviceConfig;
 must(!sweep.f.eventTrigger&&sweep.f.labels?.['teyza-release']==='enhanced-listing-20261203'&&s.serviceAccountEmail===sa&&s.timeoutSeconds===540&&s.maxInstanceCount===1&&s.maxInstanceRequestConcurrency===1&&['256Mi','256MiB','256M','268435456'].includes(s.availableMemory)&&Number(s.availableCpu)===1&&s.ingressSettings===x.ingressSettings&&Object.entries(x.environmentVariables).every(([k,v])=>s.environmentVariables?.[k]===v),'New worker runtime differs.');
 must((s.secretEnvironmentVariables||[]).length===1&&s.secretEnvironmentVariables[0].key===secret.key&&s.secretEnvironmentVariables[0].secret===secret.secret&&s.secretEnvironmentVariables[0].version===secret.version&&[PROJECT,'983479810697'].includes(s.secretEnvironmentVariables[0].projectId||PROJECT),'New worker secret binding differs.');
 must(await immutableHash(sweep.source)===record.sweepArchiveSha256&&(!portalOnly||same(sweep.source,step.source)&&sweep.revision===step.revision),'New worker source or checkpoint differs.');
 const policy=await get(run,s.service+':getIamPolicy',{'options.requestedPolicyVersion':3});must(!sweep.invokerIamDisabled&&!(policy.bindings||[]).some(b=>(b.members||[]).some(m=>['allUsers','allAuthenticatedUsers'].includes(m))),'Payment worker must remain private.');
 await checkAccess({principal:sa,permission:'run.routes.invoke',fullResourceName:'//run.googleapis.com/'+s.service});
 expectedInventory.set(spec.name,[spec.name,sweep.updatedAt,sweep.f.state]);await baseline();step.status='PRIVATE_WORKER_VERIFIED';step.revision=sweep.revision;step.source=sweep.source;save();
 const job=jobSpec(s.uri,sa);
 if(!portalOnly){
  must(!await maybe(scheduler,job.name),'Scheduler exists unexpectedly.');
  record.scheduler={name:job.name,status:'CREATE_STARTED'};save();await req(scheduler,'POST',REGION+'/jobs',job);
 }
 let actual=await get(scheduler,job.name);must(checkJob(actual,job),'New private scheduler configuration differs.');
 if(!portalOnly){record.scheduler.status='SCHEDULER_VERIFIED';save();}
 const previousAttempt=actual.lastAttemptTime||null;
 let invokedAt;
 if(portalOnly){
  invokedAt=record.resumeEvidence.verifiedAt; // before the verified revision was created
  console.log('EXISTING_PRIVATE_WORKER_AND_SCHEDULER_VERIFIED; no new invocation requested');
 }else{
  record.scheduler.status='CLOSED_RUNTIME_CHECK_STARTED';save();
  await baseline();invokedAt=new Date().toISOString();record.scheduler.invokedAt=invokedAt;save();await req(scheduler,'POST',job.name+':run',{});
 }
 const service=s.service.split('/').at(-1),revision=sweep.revision;
 must(/^[a-z0-9-]+$/.test(service)&&/^[a-z0-9-]+$/.test(revision)&&Number.isFinite(Date.parse(invokedAt)),'Invalid live runtime log scope.');
 const scope='resource.type="cloud_run_revision" AND resource.labels.project_id="'+PROJECT+'" AND resource.labels.location="us-central1" AND resource.labels.service_name="'+service+'" AND resource.labels.revision_name="'+revision+'" AND timestamp>="'+invokedAt+'"';
 const logsUrl='https://logging.googleapis.com/v2/entries:list';
 const readLogs=async filter=>json(logsUrl,'POST',{resourceNames:['projects/'+PROJECT],filter,pageSize:50,orderBy:'timestamp desc'});
 const marker=scope+' AND (textPayload:"TEYZA_ENHANCED_LISTING_SWEEP" OR jsonPayload.message:"TEYZA_ENHANCED_LISTING_SWEEP")';
 let accepted=null,observed=null;
 for(let i=0;i<(portalOnly?12:30);i++){
  if(i)await new Promise(r=>setTimeout(r,portalOnly?10000:4000));
  actual=await get(scheduler,job.name);must(checkJob(actual,job),'Scheduler configuration changed during verification.');
  const logs=await readLogs(marker);
  observed=closedRuntimeLog(logs.entries||[],{project:PROJECT,service,revision,since:invokedAt});
  const attempt=Date.parse(actual.lastAttemptTime||'');
  if(observed&&Number.isFinite(attempt)&&attempt>=Date.parse(invokedAt)&&(portalOnly||actual.lastAttemptTime!==previousAttempt)&&Number(actual.status?.code||0)===0){accepted=observed;break;}
 }
 if(!accepted){
  const errors=await readLogs(scope+' AND (severity>=ERROR OR httpRequest.status>=400)');
  const requests=await readLogs(scope+' AND httpRequest.status>=100');
  const schedulerErrors=await readLogs('resource.type="cloud_scheduler_job" AND resource.labels.job_id="'+job.name.split('/').at(-1)+'" AND resource.labels.location="us-central1" AND timestamp>="'+invokedAt+'" AND severity>=WARNING');
  console.log(JSON.stringify({status:'CLOSED_RUNTIME_EVIDENCE_MISSING',service,revision,logSince:invokedAt,zeroChargeMarkerFound:!!observed,lastAttemptTime:actual.lastAttemptTime||null,schedulerStatusCode:actual.status?.code??null,workerErrors:(errors.entries||[]).slice(0,8).map(safeRuntimeIssue),requestStatuses:(requests.entries||[]).slice(0,8).map(e=>({timestamp:e.timestamp,httpStatus:e.httpRequest?.status??null})),schedulerErrors:(schedulerErrors.entries||[]).slice(0,8).map(safeRuntimeIssue)},null,2));
  throw Error('Closed worker execution log not confirmed; no Hosting publication performed.');
 }
 await baseline();record.scheduler.status='CLOSED_RUNTIME_VERIFIED';record.scheduler.lastAttemptTime=actual.lastAttemptTime;record.scheduler.runtimeProof={...accepted,service,revision};save();
 console.log('CLOSED_RUNTIME_ZERO_CHARGE_VERIFIED');
 // Publish two exact CI-validated portal files by cloning the live 177-file
 // manifest. No change to terms, admin, claim assets or Hosting configuration.
 record.status='PORTAL_HOSTING_CLONE_STARTED';save();
 let hop=await cli.hosting('POST','/sites/'+PROJECT+'/versions:clone',{sourceVersion:HOST,finalize:false});must(hop.name,'Hosting clone missing.');record.hostingOperation=hop.name;save();
 const began=Date.now();while(!hop.done){must(Date.now()-began<300000,'Hosting clone pending.');await new Promise(r=>setTimeout(r,1000));hop=await cli.hosting('GET','/'+hop.name.replace(/^\/+/,''));}
 must(!hop.error,'Hosting clone failed.');const version=versionName(hop.response?.name);record.portalCandidate=version;save();
 const response=await cli.hosting('POST','/'+version+':populateFiles',{files:Object.fromEntries([...portal].map(([p,v])=>[p,v.hash]))});
 for(const h of response.uploadRequiredHashes||[]){const v=[...portal.values()].find(v=>v.hash===h);must(v,'Unexpected upload request.');await cli.upload(response.uploadUrl+'/'+h,v.bytes);}
 const cfg=async v=>(await cli.hosting('GET','/'+v)).config||{};preserved(hostFiles,await allFiles(cli,version),portal);must(same(hc,await cfg(version)),'Hosting config changed.');
 await cli.hosting('PATCH','/'+version,{status:'FINALIZED'},{updateMask:'status'});preserved(hostFiles,await allFiles(cli,version),portal);must(same(hc,await cfg(version)),'Finalized Hosting config differs.');
 await baseline();record.status='PORTAL_PUBLICATION_STARTED';save();
 await cli.hosting('POST','/sites/'+PROJECT+'/channels/live/releases',{message:'Enhanced listing secure portal; enrollment and payment controls closed'},{versionName:version});
 must(versionName((await cli.hosting('GET','/sites/'+PROJECT+'/channels/live')).release?.version?.name)===version,'Portal Hosting not verified.');
 for(const [p,v] of portal){const res=await fetch('https://teyza.co.za'+p,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});must(res.ok&&hash(Buffer.from(await res.arrayBuffer()))===hash(v.raw),'Portal asset bytes differ.');}
 preserved(hostFiles,await allFiles(cli,version),portal);must(same(hc,await cfg(version)),'Live config differs.');
 // Same protected-state comparison except Hosting is now the verified clone.
 const [controls,release,rows,refs]=await Promise.all([Promise.all(controlPaths.map(p=>maybe(fire,DB+p))),get(rules,'projects/'+PROJECT+'/releases/cloud.firestore'),get(fire,DB+'teyzaEnhancedListingBilling',{pageSize:1}),get(fire,DB+'teyzaEnhancedListingReferences',{pageSize:1})]);
 must(digest(controls)===terms.after.controlDigest&&release.rulesetName===terms.after.rules&&hash(ruleBytes(await get(rules,release.rulesetName)))===RULE&&!(rows.documents||[]).length&&!(refs.documents||[]).length&&same(await inventory(),[...expectedInventory.values()].sort((a,b)=>a[0].localeCompare(b[0]))),'Final production protection check failed.');
 record.status='PAID_LISTING_INFRASTRUCTURE_LIVE_DISABLED_VERIFIED';record.checkoutPublished=true;record.liveHosting=version;save();
 console.log(JSON.stringify({status:record.status,apiRevision:mobile.revision,workersUpdated:6,newWorker:NEW,schedulerVerified:true,closedRuntimeVerified:true,unchangedExistingFunctions:43,hosting:version,unchangedWebsiteFiles:177,newWebsiteFiles:2,rulesUnchanged:true,controlsUnchanged:true,checkoutPublished:true,paidCheckoutEnabled:false,publicCampaignEnabled:false,paymentsInitiated:0,messagesSent:0,journal},null,2));
}
module.exports={safeNewWorkerSpec,scheduledEntrypoint,jobSpec,checkJob,reconstructInventory,closedRuntimeLog,safeRuntimeIssue};
if(require.main===module)main().catch(e=>{console.error('Final infrastructure stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; inspect deployment journal before any retry.');process.exitCode=1;});
