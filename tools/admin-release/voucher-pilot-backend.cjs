'use strict';
// Backend-only acceptance pilot release. No Hosting publication, control write,
// payment, outreach, rules change or new mobile application build.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath,archiveFiles}=require('./nbc-team-deployment-preview.cjs');
const {stableFunction,stableRun,stableHealth,currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {versionName}=require('./hosting-patch.cjs');
const P=require('../../services/teyza-mobile-v39/nbc-pilot-access');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='services/teyza-mobile-v39/';
const APP='6304202cd91a667452b2df2067b38d9627ae17c0';
const OLD_REV='teyzamobile-00067-qoj',OLD_HOST='sites/'+PROJECT+'/versions/e2d72a4d3b91c97b';
const OLD_ARCHIVE='bc9d9e916589cb4bd31f16730526ccc42aa3b616ed666f8585027aa929646a28';
const RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const PARENT='projects/'+PROJECT+'/locations/us-central1',FN=PARENT+'/functions/teyzaMobile',RUN=PARENT+'/services/teyzamobile',RULE='projects/'+PROJECT+'/releases/cloud.firestore',DB='projects/'+PROJECT+'/databases/(default)/documents/';
const URL='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile',MAX=64*1024*1024;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const same=(a,b)=>canonical(a)===canonical(b),fingerprint=v=>hash(canonical(v));
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const DELTA=['services/teyza-mobile-v39/nbc-registration-invite.js','services/teyza-mobile-v39/nbc-registration-invite.test.js','services/teyza-mobile-v39/business-acquisition.js'];
const TOOLS=['tools/admin-release/voucher-pilot-backend.cjs','tools/admin-release/voucher-pilot-control.cjs','tools/admin-release/voucher-pilot-backend.test.cjs','docs/TEYZA_RESTRICTED_VOUCHER_PILOT_20261203.md'];
function assertScope(changed){
 must(changed.length===DELTA.length+TOOLS.length&&[...DELTA,...TOOLS].every(p=>changed.includes(p)),'Unexpected change outside the voucher pilot and its deployment tooling.');
}
function campaignClosed(c){
 const p=c?.listingOffer||{};
 return c?.enabled!==true&&['enabled','paidListingAvailable','claimClientAccepted','directInvitationsEnabled'].every(k=>p[k]!==true);
}
function keep({revision,source,updatedAt,...rest}){return rest;}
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
 must((mode==='--check'&&process.argv.length===4)||(mode==='--deploy'&&process.argv.length===5&&confirm==='--confirm-voucher-pilot-backend-only')||(mode==='--rollback'&&process.argv.length===5&&confirm==='--confirm-restore-combined-backend'),'Use --check <exact SHA>, --deploy <exact SHA> --confirm-voucher-pilot-backend-only or --rollback <exact SHA> --confirm-restore-combined-backend.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(/^[a-f0-9]{40}$/.test(expected||'')&&expected===head&&!git('status','--porcelain','--untracked-files=no').toString().trim(),'Exact clean checkout required.');
 assertScope(git('diff','--name-only',APP,head).toString().split(/\r?\n/).filter(Boolean));
 if(mode==='--deploy')checkCi(head);
 const priorFolder=path.join(ROOT,'combined-release-preflight-2c9bbc59bedf');
 const prior=JSON.parse(fs.readFileSync(path.join(priorFolder,'coordinated-deployment.json'),'utf8'));
 must(prior.status==='COMBINED_BACKEND_AND_ADMIN_VERIFIED'&&prior.project===PROJECT&&prior.sourceCommit===APP&&prior.candidateArchiveSha256===OLD_ARCHIVE&&prior.after?.revision===OLD_REV&&prior.after.hosting===OLD_HOST,'Verified prior deployment journal required.');
 const folder=path.join(ROOT,'voucher-pilot-release-'+head.slice(0,12)),target=path.join(folder,'mobile.zip'),backup=path.join(folder,'prior-mobile.zip'),journal=path.join(folder,'deployment.json');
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
  must(campaignClosed(value),'Listing offer controls are not closed.');
  must(value?.acceptancePilot?.enabled!==true,'Close the voucher acceptance pilot before changing backend source.');
  const rows=await Promise.all(['scope','manualSenders','workRouting','whatsappInbox'].map(n=>maybe(fire,DB+'teyzaNbcControl/'+n)));
  const scope=rows[0]?decode({mapValue:{fields:rows[0].fields}}):null;
  must(P.hasTeam(scope)&&P.available(scope)&&scope.operationalTeam.geographyPolicy===P.TEAM_POLICY,'Existing independently reviewed province policy is not active.');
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
  for(const action of ['seller_account_read','account_directory_read','personal_owner_application']){const response=await fetch(URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,data:{}}),redirect:'error',signal:AbortSignal.timeout(30000)});must(response.status===401,'Unauthenticated account action not denied: '+action);}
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
  const after=await snapshot();record.after=after;save(record);
  verifySnapshot(baseline,after);must(hash(await readArchive(after.source))===hash(bytes),'Deployed immutable source hash differs.');
  must(same(await assets(),assetRows),'Invitation assets changed.');
  record.status=rollback?'VOUCHER_PILOT_BACKEND_ROLLED_BACK':'VOUCHER_PILOT_BACKEND_VERIFIED';save(record);
  return after;
 }
 if(mode==='--rollback'){
  const record=JSON.parse(fs.readFileSync(journal,'utf8')),bytes=fs.readFileSync(backup);
  must(record.project===PROJECT&&record.sourceCommit===head&&record.status==='VOUCHER_PILOT_BACKEND_VERIFIED'&&same(live,record.after)&&hash(bytes)===OLD_ARCHIVE&&hash(await readArchive(live.source))===record.candidateArchiveSha256,'No exact recorded candidate available for rollback. Close pilot first; do not overwrite newer changes.');
  const after=await update(bytes,live,record,true);console.log(JSON.stringify({status:record.status,revision:after.revision,campaignActivated:false,messagesSent:0},null,2));return;
 }
 must(same(live,prior.after)&&hash(await readArchive(live.source))===OLD_ARCHIVE,'Production changed from the reviewed combined release; no deployment.');
 if(mode==='--check'){
  must(!fs.existsSync(folder),'Review existing pilot evidence folder before repeating the check.');
  fs.mkdirSync(folder);fs.writeFileSync(backup,previous,{mode:0o600,flag:'wx'});
  await pack(target,entries(head));
  const report={status:'VOUCHER_PILOT_PREFLIGHT_VERIFIED',project:PROJECT,sourceCommit:head,before:live,candidateArchiveSha256:hash(fs.readFileSync(target)),priorArchiveSha256:OLD_ARCHIVE,assets:assetRows,productionWrites:0,messagesSent:0,paymentsInitiated:0,campaignActivated:false};
  fs.writeFileSync(path.join(folder,'preflight.json'),JSON.stringify(report,null,2),{mode:0o600,flag:'wx'});console.log(JSON.stringify(report,null,2));return;
 }
 const report=JSON.parse(fs.readFileSync(path.join(folder,'preflight.json'),'utf8')),bytes=fs.readFileSync(target);
 must(report.status==='VOUCHER_PILOT_PREFLIGHT_VERIFIED'&&report.project===PROJECT&&report.sourceCommit===head&&same(report.before,live)&&same(report.assets,assetRows)&&report.priorArchiveSha256===OLD_ARCHIVE&&hash(fs.readFileSync(backup))===OLD_ARCHIVE&&report.candidateArchiveSha256===hash(bytes),'Preflight evidence differs.');
 verifyArchive(target,entries(head));
 const record={...report,status:'PREPARED_WITH_ROLLBACK'};save(record,true);
 const after=await update(bytes,live,record);
 console.log(JSON.stringify({status:record.status,sourceCommit:head,newRevision:after.revision,hosting:after.hosting,rulesUnchanged:true,otherFunctionsUnchanged:true,campaignActivated:false,pilotActivated:false,messagesSent:0,paymentsInitiated:0,journal},null,2));
}
module.exports={assertScope,campaignClosed,verifySnapshot,sourcePatch};
if(require.main===module)main().catch(e=>{console.error('Voucher pilot backend stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message));process.exitCode=1;});
