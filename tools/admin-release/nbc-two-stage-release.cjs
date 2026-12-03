'use strict';
// Coordinated restricted-pilot source + one Admin JS file publication.
// No payment, outreach, rule change, campaign expansion or mobile build.
// Pilot closure is a separate explicit command, never part of publication.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath,archiveFiles}=require('./nbc-team-deployment-preview.cjs');
const {stableFunction,stableRun,stableHealth,currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {versionName,allFiles,preserved}=require('./hosting-patch.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite');
const P=require('../../services/teyza-mobile-v39/nbc-pilot-access');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='services/teyza-mobile-v39/';
const APP='10b36e8e2792c5a3bfc8e9fed23d7d634e92c0bd';
const OLD_REV='teyzamobile-00068-cer',OLD_HOST='sites/'+PROJECT+'/versions/e2d72a4d3b91c97b';
const OLD_ARCHIVE='4390549f2ea593478d44a6d928e073b61a0f48dffe8c31bec117818f665aa350';
const MANAGED='/js/teyza-business-acquisition.js',ADMIN='web/teyza-admin/public'+MANAGED;
const RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const PARENT='projects/'+PROJECT+'/locations/us-central1',FN=PARENT+'/functions/teyzaMobile',RUN=PARENT+'/services/teyzamobile',RULE='projects/'+PROJECT+'/releases/cloud.firestore',DB='projects/'+PROJECT+'/databases/(default)/documents/';
const URL='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile',MAX=64*1024*1024;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const same=(a,b)=>canonical(a)===canonical(b),fingerprint=v=>hash(canonical(v));
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const DELTA=['services/teyza-mobile-v39/nbc-registration-invite.js','services/teyza-mobile-v39/nbc-registration-invite.test.js','services/teyza-mobile-v39/business-acquisition.js','services/teyza-mobile-v39/nbc-management.js','services/teyza-mobile-v39/nbc-management.test.js',ADMIN,'web/teyza-admin/operations.test.mjs'];
const TOOLS=['tools/admin-release/manual-voucher-hosting.cjs','docs/TEYZA_MANUAL_VOUCHER_PILOT_20261203.md','tools/admin-release/nbc-two-stage-release.cjs','tools/admin-release/nbc-two-stage-release.test.cjs','docs/TEYZA_NBC_TWO_STAGE_RELEASE_20261203.md'];
function assertScope(changed){
 must(changed.length===DELTA.length+TOOLS.length&&[...DELTA,...TOOLS].every(p=>changed.includes(p)),'Unexpected change outside the two-stage voucher release and its local tools.');
}
function campaignClosed(c){
 const p=c?.listingOffer||{};
 return c?.enabled!==true&&['enabled','paidListingAvailable','claimClientAccepted','directInvitationsEnabled'].every(k=>p[k]!==true);
}
function keep({revision,source,updatedAt,...rest}){return rest;}
function validatePilot(value,activation,at,allowExpired=false){
 must(campaignClosed(value)&&value?.acceptancePilot?.id===activation.pilotId&&value.acceptancePilot.enabled===true&&value.acceptancePilot.endsAt===Date.parse(activation.expiresAt),'Original restricted pilot or commercial gate changed.');
 must(allowExpired||I.acceptancePilot(value,at),'Original restricted voucher pilot expired or is invalid.');
}
function verifySnapshot(before,after){
 must(same(keep(before),keep(after)),'Protected configuration, hosting, controls, rules, health or unrelated functions changed.');
 must(before.revision!==after.revision&&before.source.generation!==after.source.generation,'No new immutable source revision.');
}
function sourcePatch(storage){
 must(typeof storage?.bucket==='string'&&/^[a-z0-9][a-z0-9._-]{2,222}$/.test(storage.bucket)&&typeof storage.object==='string'&&storage.object.length>0,'Invalid source storage destination.');
 return {name:FN,buildConfig:{source:{storageSource:storage}}};
}
function entries(commit){
 const out=new Map();
 for(const row of git('ls-tree','-r','-z',commit,'--',SOURCE).toString().split('\0').filter(Boolean)){
  const m=/^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(row);
  must(m&&m[2].startsWith(SOURCE),'Unexpected source entry.');
  const n=m[2].slice(SOURCE.length);must(sourcePath(n)&&!out.has(n),'Unsafe source path.');
  out.set(n,git('cat-file','blob',m[1]));
 }
 return archiveFiles(out,'mobile');
}
function verifyArchive(target,files){
 const tar=(...a)=>execFileSync('tar',a,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 const names=tar('-tf',target).toString().split(/\r?\n/).filter(Boolean);
 must(names.length===files.size&&new Set(names).size===names.length&&names.every(n=>files.has(n)),'Archive inventory differs from reviewed Git source.');
 for(const n of names)must(tar('-xOf',target,n).equals(files.get(n)),'Archive member differs: '+n);
}
async function pack(target,files){
 const arc=require('archiver')('zip',{zlib:{level:9}}),out=fs.createWriteStream(target,{flags:'wx',mode:0o600});
 const done=new Promise((resolve,reject)=>{out.on('close',resolve);out.on('error',reject);arc.on('error',reject);arc.on('warning',reject);});arc.pipe(out);
 for(const [name,bytes] of files)arc.append(bytes,{name,date:new Date('2026-12-03T00:00:00Z'),mode:0o644});
 await arc.finalize();await done;verifyArchive(target,files);
}
function checkCi(head){
 const r=JSON.parse(execFileSync('gh',['api','-X','GET','repos/Gatcheni2025/Business-lift/actions/runs','-f','head_sha='+head,'-f','event=pull_request','-f','per_page=50'],{cwd:ROOT,encoding:'utf8',maxBuffer:8*1024*1024}));
 must((r.workflow_runs||[]).some(x=>x.head_sha===head&&x.name==='Teyza operations admin R319'&&x.status==='completed'&&x.conclusion==='success'),'Required exact-source backend/Admin/rules CI has not passed.');
}
async function main(){
 const [mode,expected,confirm]=process.argv.slice(2);
 must((mode==='--check'&&process.argv.length===4)||(mode==='--deploy'&&process.argv.length===5&&confirm==='--confirm-two-stage-pilot-only')||(mode==='--rollback'&&process.argv.length===5&&confirm==='--confirm-restore-prior-pilot')||(mode==='--close'&&process.argv.length===5&&confirm==='--confirm-close-original-pilot'),'Use --check <exact SHA>, --deploy <exact SHA> --confirm-two-stage-pilot-only, --rollback <exact SHA> --confirm-restore-prior-pilot or --close <exact SHA> --confirm-close-original-pilot.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(/^[a-f0-9]{40}$/.test(expected||'')&&expected===head&&!git('status','--porcelain','--untracked-files=no').toString().trim(),'Exact clean checkout required.');
 assertScope(git('diff','--name-only',APP,head).toString().split(/\r?\n/).filter(Boolean));
 if(mode==='--deploy')checkCi(head);
 const priorFolder=path.join(ROOT,'voucher-pilot-release-'+APP.slice(0,12));
 const prior=JSON.parse(fs.readFileSync(path.join(priorFolder,'deployment.json'),'utf8')),activation=JSON.parse(fs.readFileSync(path.join(priorFolder,'pilot-activation.json'),'utf8'));
 must(prior.status==='VOUCHER_PILOT_BACKEND_VERIFIED'&&prior.project===PROJECT&&prior.sourceCommit===APP&&prior.candidateArchiveSha256===OLD_ARCHIVE&&prior.after?.revision===OLD_REV&&prior.after.hosting===OLD_HOST,'Verified prior pilot deployment journal required.');
 must(activation.status==='RESTRICTED_VOUCHER_PILOT_ENABLED'&&activation.publicCampaignEnabled===false&&activation.paidListingAvailable===false&&typeof activation.pilotId==='string','Original restricted pilot activation journal required.');
 const folder=path.join(ROOT,'nbc-two-stage-release-'+head.slice(0,12)),target=path.join(folder,'mobile.zip'),backup=path.join(folder,'prior-mobile.zip'),journal=path.join(folder,'deployment.json');
 const previous=fs.readFileSync(path.join(priorFolder,'mobile.zip'));
 must(hash(previous)===OLD_ARCHIVE,'Verified prior archive missing or changed.');
 verifyArchive(path.join(priorFolder,'mobile.zip'),entries(APP));
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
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
  const value=d?decode({mapValue:{fields:d.fields}}):null;
  validatePilot(value,activation,Date.now(),mode==='--rollback'||mode==='--close');
  const rows=await Promise.all(['scope','manualSenders','workRouting','whatsappInbox'].map(n=>maybe(fire,DB+'teyzaNbcControl/'+n)));
  const scope=rows[0]?decode({mapValue:{fields:rows[0].fields}}):null;
  must(P.hasTeam(scope)&&P.available(scope)&&scope.operationalTeam.geographyPolicy===P.TEAM_POLICY,'Existing independently reviewed province policy is not active.');
  must(fingerprint([null,...rows])===prior.after.controls&&Object.keys(value).every(k=>k==='acceptancePilot'),'Unexpected control change outside original pilot activation.');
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
  for(const action of ['seller_account_read','account_directory_read','personal_owner_application','ops_acquisition_listing_invitation','ops_acquisition_nbc_day']){const response=await fetch(URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,data:{}}),redirect:'error',signal:AbortSignal.timeout(30000)});must(response.status===401,'Unauthenticated account action not denied: '+action);}
  return fingerprint(stableHealth(h));
 }
 async function assets(){
  const manifest=require('../app-first-release/listing-offer-assets.json'),rows=[];
  for(const a of manifest.files){
   const expected=a.sha256||hash(git('show',APP+':'+a.source));
   const res=await fetch('https://teyza.co.za'+a.destination,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
   must(res.ok,'Existing campaign asset unavailable: '+a.destination);
   const actual=hash(Buffer.from(await res.arrayBuffer()));rows.push({path:a.destination,http:res.status,contentType:res.headers.get('content-type'),expected,actual,match:expected===actual});
  }
  must(rows.length===5&&rows.every(x=>x.match),'Live invitation assets must match the approved source.');
  return rows;
 }
 async function snapshot(){
  const f=await get(fn,FN),r=await get(run,RUN);
  must(f.serviceConfig?.service===RUN,'Unexpected Cloud Run service.');
  const source=sourceIdentity(f,'teyzaMobile'),revision=currentRevision(r);
  const config=fingerprint(stableFunction(f)),runtime=fingerprint(stableRun(r)),iam=fingerprint(policySnapshot(await get(run,RUN+':getIamPolicy',{'options.requestedPolicyVersion':3})));
  return {revision,source,updatedAt:f.updateTime,config,runtime,iam,invokerIamDisabled:r.invokerIamDisabled===true,hosting:await host(),rules:await rule(),controls:await control(),otherFunctions:fingerprint(await inventory()),health:await health()};
 }
 const live=await snapshot(),assetRows=await assets();
 const raw=git('show',head+':'+ADMIN),oldRaw=git('show',APP+':'+ADMIN),gzip=zlib.gzipSync(raw,{level:9}),managed=new Map([[MANAGED,{hash:hash(gzip),bytes:gzip}]]);
 must(hash(raw)!==hash(oldRaw),'Admin source unchanged.');
 const oldMap=await allFiles(cli,OLD_HOST),config=async v=>(await cli.hosting('GET','/'+v)).config||{},oldConfig=await config(OLD_HOST);
 must(oldMap.size===176&&oldMap.has(MANAGED),'Unexpected prior Hosting inventory.');
 const inventoryHash=map=>fingerprint([...map].sort(([a],[b])=>a.localeCompare(b)));
 async function verifyAdmin(which){const res=await fetch('https://teyza.co.za'+MANAGED,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});must(res.ok&&hash(Buffer.from(await res.arrayBuffer()))===hash(which==='new'?raw:oldRaw),'Live Admin JS does not match expected source.');}
 async function checkHosting(v){preserved(oldMap,await allFiles(cli,v),managed);must(same(oldConfig,await config(v)),'Hosting configuration changed.');}
 const save=(data,exclusive=false)=>fs.writeFileSync(journal,JSON.stringify(data,null,2),{mode:0o600,...(exclusive?{flag:'wx'}:{})});
 async function update(bytes,baseline,record,rollback=false){
  const upload=await req(fn,'POST',PARENT+'/functions:generateUploadUrl',{environment:'GEN_2'}),u=new globalThis.URL(upload.uploadUrl||'');
  must(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com')),'Unexpected source upload destination.');
  must((await fetch(u,{method:'PUT',headers:{'Content-Type':'application/zip'},body:bytes,redirect:'error',signal:AbortSignal.timeout(180000)})).ok,'Source upload failed.');
  must(same(await snapshot(),baseline),'Production baseline changed before source update.');
  record.status=rollback?'ROLLBACK_STARTED':'SOURCE_UPDATE_STARTED';save(record);
  let op=await req(fn,'PATCH',FN,sourcePatch(upload.storageSource),{updateMask:'buildConfig.source'});
  must(typeof op.name==='string'&&/^projects\/[^/]+\/locations\/us-central1\/operations\/[^/]+$/.test(op.name),'Unexpected backend operation.');
  record.operation=op.name;save(record);
  const started=Date.now();while(!op.done){must(Date.now()-started<25*60*1000,'Backend operation still pending. Inspect journal; do not retry.');await delay(5000);op=await get(fn,op.name);}
  must(!op.error,'Backend source update failed.');
  const after=await snapshot();record.operationAfter=after;save(record);
  verifySnapshot(baseline,after);must(hash(await readArchive(after.source))===hash(bytes),'Deployed immutable source hash differs.');
  must(same(await assets(),assetRows),'Invitation assets changed.');
  if(!rollback)record.backendAfter=after;
  record.status=rollback?'BACKEND_RESTORED':'BACKEND_VERIFIED';save(record);
  return after;
 }
 if(mode==='--close'){
  const record=JSON.parse(fs.readFileSync(journal,'utf8'));
  must(record.status==='NBC_TWO_STAGE_RELEASE_VERIFIED'&&record.sourceCommit===head&&same(live,record.after)&&hash(await readArchive(live.source))===record.candidateArchiveSha256,'Exact verified published release required for closure.');
  await verifyAdmin('new');await checkHosting(live.hosting);
  const controlDoc=await get(fire,DB+I.CONTROL),v=decode({mapValue:{fields:controlDoc.fields}});
  validatePilot(v,activation,Date.now(),true);must(same(live,await snapshot()),'Production changed before pilot closure.');
  const write={update:{name:DB+I.CONTROL,fields:{acceptancePilot:{mapValue:{fields:{...controlDoc.fields.acceptancePilot.mapValue.fields,enabled:{booleanValue:false},closedAt:{integerValue:String(Date.now())}}}}}},updateMask:{fieldPaths:['acceptancePilot']},currentDocument:{updateTime:controlDoc.updateTime}};
  await req(fire,'POST',DB.slice(0,-1)+':commit',{writes:[write]});
  const after=decode({mapValue:{fields:(await get(fire,DB+I.CONTROL)).fields}});
  must(campaignClosed(after)&&after.acceptancePilot.id===activation.pilotId&&after.acceptancePilot.enabled===false,'Closure readback differs. Inspect before retry.');
  record.pilotClosedAt=after.acceptancePilot.closedAt;save(record);
  console.log(JSON.stringify({status:'RESTRICTED_VOUCHER_PILOT_CLOSED',publicCampaignEnabled:false,productionWrites:1,messagesSent:0,paymentsInitiated:0},null,2));return;
 }
 if(mode==='--rollback'){
  const record=JSON.parse(fs.readFileSync(journal,'utf8')),bytes=fs.readFileSync(backup);
  must(record.project===PROJECT&&record.sourceCommit===head&&['NBC_TWO_STAGE_RELEASE_VERIFIED','BACKEND_VERIFIED','HOSTING_PUBLICATION_STARTED'].includes(record.status)&&record.backendAfter&&same(live,{...record.backendAfter,hosting:live.hosting})&&[OLD_HOST,record.candidateHosting].includes(live.hosting)&&hash(bytes)===OLD_ARCHIVE&&hash(await readArchive(live.source))===record.candidateArchiveSha256,'No exact recorded candidate available for rollback. Do not overwrite newer or uncertain changes.');
  if(live.hosting!==OLD_HOST){
   await checkHosting(live.hosting);await verifyAdmin('new');must(same(live,await snapshot()),'Production changed before rollback.');
   record.status='HOSTING_RESTORE_STARTED';save(record);
   await cli.hosting('POST','/sites/'+PROJECT+'/channels/live/releases',{message:'Restore restricted pilot Admin before two-stage release'},{versionName:OLD_HOST});
  }
  const restoredHost=await snapshot();must(same(restoredHost,{...live,hosting:OLD_HOST}),'Hosting rollback state differs.');await verifyAdmin('old');
  const after=await update(bytes,restoredHost,record,true);record.status='NBC_TWO_STAGE_RELEASE_ROLLED_BACK';record.after=after;save(record);
  console.log(JSON.stringify({status:record.status,revision:after.revision,hosting:after.hosting,pilotControlUnchanged:true,publicCampaignEnabled:false,messagesSent:0},null,2));return;
 }
 must(same({...live,controls:prior.after.controls},prior.after)&&hash(await readArchive(live.source))===OLD_ARCHIVE,'Production changed from the reviewed pilot baseline; no deployment.');
 await verifyAdmin('old');
 const evidence={before:live,assets:assetRows,hostingFileCount:oldMap.size,hostingManifestSha256:inventoryHash(oldMap),hostingConfigSha256:fingerprint(oldConfig),candidateAdminPlainSha256:hash(raw),candidateAdminGzipSha256:hash(gzip),priorAdminPlainSha256:hash(oldRaw),priorArchiveSha256:OLD_ARCHIVE};
 if(mode==='--check'){
  must(!fs.existsSync(folder),'Review existing release evidence folder before repeating the check.');
  fs.mkdirSync(folder);fs.writeFileSync(backup,previous,{mode:0o600,flag:'wx'});await pack(target,entries(head));
  const report={status:'NBC_TWO_STAGE_PREFLIGHT_VERIFIED',project:PROJECT,sourceCommit:head,...evidence,candidateArchiveSha256:hash(fs.readFileSync(target)),productionWrites:0,messagesSent:0,paymentsInitiated:0,publicCampaignEnabled:false,pilotPreserved:true};
  fs.writeFileSync(path.join(folder,'preflight.json'),JSON.stringify(report,null,2),{mode:0o600,flag:'wx'});console.log(JSON.stringify(report,null,2));return;
 }
 const report=JSON.parse(fs.readFileSync(path.join(folder,'preflight.json'),'utf8')),bytes=fs.readFileSync(target);
 must(report.status==='NBC_TWO_STAGE_PREFLIGHT_VERIFIED'&&report.project===PROJECT&&report.sourceCommit===head&&Object.entries(evidence).every(([k,v])=>same(report[k],v))&&hash(fs.readFileSync(backup))===OLD_ARCHIVE&&report.candidateArchiveSha256===hash(bytes),'Preflight evidence differs.');
 verifyArchive(target,entries(head));
 const record={...report,status:'PREPARING_HOSTING',priorHosting:OLD_HOST};save(record,true);
 let op=await cli.hosting('POST','/sites/'+PROJECT+'/versions:clone',{sourceVersion:OLD_HOST,finalize:false});must(op.name,'Hosting clone operation missing.');record.hostingOperation=op.name;save(record);
 const began=Date.now();while(!op.done){must(Date.now()-began<300000,'Hosting clone still pending; inspect journal.');await delay(1000);op=await cli.hosting('GET','/'+op.name.replace(/^\/+/,''));}
 must(!op.error,'Hosting clone failed.');
 const candidate=versionName(op.response?.name);record.candidateHosting=candidate;save(record);
 const population=await cli.hosting('POST','/'+candidate+':populateFiles',{files:{[MANAGED]:hash(gzip)}});
 for(const h of population.uploadRequiredHashes||[]){must(h===hash(gzip),'Unexpected requested upload.');await cli.upload(population.uploadUrl+'/'+h,gzip);}
 await checkHosting(candidate);
 await cli.hosting('PATCH','/'+candidate,{status:'FINALIZED'},{updateMask:'status'});await checkHosting(candidate);
 must(same(live,await snapshot()),'Production changed during Hosting preparation; no deployment.');await verifyAdmin('old');
 const backend=await update(bytes,live,record);
 must(backend.hosting===OLD_HOST&&same(backend,await snapshot()),'Backend or Hosting changed before publication.');
 await checkHosting(candidate);record.status='HOSTING_PUBLICATION_STARTED';save(record);
 await cli.hosting('POST','/sites/'+PROJECT+'/channels/live/releases',{message:'Restricted pilot: separate NBC introduction and voucher activity'},{versionName:candidate});
 const after=await snapshot();must(same(after,{...backend,hosting:candidate}),'Publication state differs.');
 await verifyAdmin('new');await checkHosting(candidate);must(same(await assets(),assetRows),'Invitation assets changed.');
 record.status='NBC_TWO_STAGE_RELEASE_VERIFIED';record.after=after;save(record);
 console.log(JSON.stringify({status:record.status,sourceCommit:head,newRevision:after.revision,hosting:after.hosting,adminFiles:1,unchangedHostingFiles:oldMap.size-1,rulesUnchanged:true,otherFunctionsUnchanged:true,pilotControlUnchanged:true,publicCampaignEnabled:false,nationalGeographyCertified:false,messagesSent:0,paymentsInitiated:0,journal},null,2));
}
module.exports={assertScope,campaignClosed,verifySnapshot,sourcePatch,validatePilot};
if(require.main===module)main().catch(e=>{console.error('Two-stage release stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; inspect any deployment journal before retrying.');process.exitCode=1;});
