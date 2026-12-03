'use strict';
// Read-only signed 1.0.53 coordinated release preparation. No cloud writes, publication or sends. Writes local packages/evidence only.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath,archiveFiles}=require('./nbc-team-deployment-preview.cjs');
const {stableFunction,stableRun,stableHealth,currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {versionName,allFiles}=require('./hosting-patch.cjs');
const P=require('../../services/teyza-mobile-v39/nbc-pilot-access');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='services/teyza-mobile-v39/';
const REVIEWED='6304202cd91a667452b2df2067b38d9627ae17c0', BASELINE='2825751e324a7d7359a291170f95fa13dba0bcaa';
const OLD_REV='teyzamobile-00066-jig',OLD_HOST='sites/'+PROJECT+'/versions/532779e0cee75a3f',OLD_GENERATION='1796284786235050';
const BACKEND_DELTA=['admin-session.js','business-acquisition.js','invitation-status.js','invitation-status.test.js','nbc-management.js','nbc-registration-invite.js','onboarding.js','seller-experience.js','service.js','service.test.js'].map(n=>SOURCE+n);
const ADMIN_DELTA=['admin.html','js/teyza-app-admin.js','js/teyza-business-acquisition.js','js/teyza-combined-coverage.mjs','js/teyza-operations.js'].map(n=>'web/teyza-admin/public/'+n);
const ADMIN_TESTS=['web/teyza-admin/map.test.mjs','web/teyza-admin/operations.test.mjs'];
const OTHER_DELTA=['apps/teyza_shopper/lib/personal_owner_application.dart','apps/teyza_shopper/lib/registration_options.dart','apps/teyza_shopper/lib/seller_onboarding.dart','apps/teyza_shopper/lib/seller_phone.dart','apps/teyza_shopper/lib/seller_workspace.dart','apps/teyza_shopper/lib/shopper_home.dart','apps/teyza_shopper/lib/teyza_mode_chooser.dart','apps/teyza_shopper/pubspec.yaml','apps/teyza_shopper/scripts/test_play_version_code.py','apps/teyza_shopper/test/unified_account_routing_test.dart','docs/TEYZA_ACCOUNT_DISCOVERY_PERSONAL_OWNER_20261203.md','tools/admin-release/browser.test.cjs'];
const SIGNED_RUN=47079411428, ARTIFACTS={'teyza-android-apk-qa-signed':15706831674,'teyza-android-aab-qa-signed':15705049716,'teyza-ios-release-qa-signed':15706451987};
const ALIASES=['/admin-review.html','/admin-sellers.html','/admin-login.html','/admin-dashboard.html','/admin/index.html','/admin-payments.html','/admin-support.html','/admin-users.html'];
const PREP_DELTA=['tools/admin-release/combined-release-preflight.cjs','tools/admin-release/combined-release-preflight.test.cjs'];
const RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const PARENT='projects/'+PROJECT+'/locations/us-central1',FN=PARENT+'/functions/teyzaMobile',RUN=PARENT+'/services/teyzamobile',RULE='projects/'+PROJECT+'/releases/cloud.firestore',DB='projects/'+PROJECT+'/databases/(default)/documents/';
const URL='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile',MAX=64*1024*1024;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const same=(a,b)=>canonical(a)===canonical(b),fingerprint=v=>hash(canonical(v));
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
function campaignClosed(control){return control?.enabled!==true&&control?.listingOffer?.enabled!==true&&control?.listingOffer?.directInvitationsEnabled!==true;}
function assertScope(delta){
 const actual=delta.filter(n=>n.startsWith('services/')||n.startsWith('web/teyza-admin/'));
 const expected=[...BACKEND_DELTA,...ADMIN_DELTA,...ADMIN_TESTS,...OTHER_DELTA];
 must(new Set(delta).size===delta.length&&delta.length===expected.length&&expected.every(n=>delta.includes(n)),'Unexpected signed application delta.');
 must(!delta.some(n=>n.startsWith('tools/seller-access/')||/^firebase.*\.json$/.test(n)||/(^|\/)firestore\.(rules|indexes\.json)$/.test(n)||/geography|national-acquisition-validation|nbc-pilot-access/.test(n)),'Rules, geographic policy or national validation changed.');
 return [...BACKEND_DELTA,...ADMIN_DELTA].sort();
}
function adminScope(before){
 const entry='/admin.html',managed=ADMIN_DELTA.map(p=>p.slice('web/teyza-admin/public'.length));
 must(managed.every(n=>before.has(n)),'Existing Admin paths not present.');
 return [...managed,...ALIASES.filter(n=>before.get(n)===before.get(entry))];
}
function checkCheckout(expected){
 const head=git('rev-parse','HEAD').toString().trim();
 must(/^[a-f0-9]{40}$/.test(expected||'')&&head===expected&&!git('status','--porcelain','--untracked-files=no').toString().trim(),'Exact clean candidate checkout required.');
 const diff=(a,b)=>git('diff','--name-only',a,b).toString().split(/\r?\n/).filter(Boolean);
 const prep=diff(REVIEWED,head);
 must(prep.length===PREP_DELTA.length&&PREP_DELTA.every(n=>prep.includes(n)),'Source differs from reviewed registration candidate and exact release preparation.');
 const changed=assertScope(diff(BASELINE,REVIEWED));
 must(git('show',REVIEWED+':apps/teyza_shopper/pubspec.yaml').toString().includes('\nversion: 1.0.53+63\n'),'Unexpected mobile release version.');
 return {head,changed};
}
function trackedFiles(commit){
 must([BASELINE,REVIEWED].includes(commit),'Unexpected source comparison commit.');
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
function verifyArchive(target,entries){
 const tar=(...args)=>execFileSync('tar',args,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 const names=tar('-tf',target).toString().split(/\r?\n/).filter(Boolean);
 must(names.length===entries.size&&new Set(names).size===names.length&&names.every(n=>entries.has(n)),'Archive inventory differs from reviewed Git source.');
 for(const n of names)must(tar('-xOf',target,n).equals(entries.get(n)),'Archive member differs from reviewed Git source: '+n);
 return names.length;
}
async function pack(target){
 const entries=files(),arc=require('archiver')('zip',{zlib:{level:9}}),out=fs.createWriteStream(target,{flags:'wx',mode:0o600});
 const done=new Promise((resolve,reject)=>{out.on('close',resolve);out.on('error',reject);arc.on('error',reject);arc.on('warning',reject);});arc.pipe(out);
 for(const [name,bytes] of entries)arc.append(bytes,{name,date:new Date('2026-12-03T00:00:00Z'),mode:0o644});
 await arc.finalize();await done;
 verifyArchive(target,entries);
 const bytes=fs.readFileSync(target);must(bytes.length>0&&bytes.length<=MAX,'Invalid package size.');
 return {bytes,sha256:hash(bytes),files:entries.size};
}
async function main(){
 must(process.argv[2]==='--check'&&process.argv.length===4,'Use --check <exact candidate SHA>. No deployment mode exists.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const {head,changed}=checkCheckout(process.argv[3]),cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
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
  return fingerprint(stableHealth(h));
 }
 async function assets(){
  const manifest=require('../app-first-release/listing-offer-assets.json'),rows=[];
  for(const a of manifest.files){
   const expected=a.sha256||hash(git('show',REVIEWED+':'+a.source));
   const res=await fetch('https://teyza.co.za'+a.destination,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
   must(res.ok,'Existing campaign asset could not be read: '+a.destination);
   const actual=hash(Buffer.from(await res.arrayBuffer()));
   rows.push({path:a.destination,http:res.status,contentType:res.headers.get('content-type'),expected,actual,match:expected===actual});
  }
  return rows;
 }
 async function snapshot(){
  const f=await get(fn,FN),r=await get(run,RUN);
  must(f.serviceConfig?.service===RUN,'Unexpected Cloud Run service.');
  const source=sourceIdentity(f,'teyzaMobile'),revision=currentRevision(r);
  const config=fingerprint(stableFunction(f)),runtime=fingerprint(stableRun(r)),iam=fingerprint(policySnapshot(await get(run,RUN+':getIamPolicy',{'options.requestedPolicyVersion':3})));
  return {revision,source,updatedAt:f.updateTime,config,runtime,iam,invokerIamDisabled:r.invokerIamDisabled===true,hosting:await host(),rules:await rule(),controls:await control(),otherFunctions:fingerprint(await inventory()),health:await health()};
 }
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'teyza-owner-prep-'));
 try{
  const candidate=await pack(path.join(tmp,'mobile.zip')),campaignAssets=await assets();
  const before=await snapshot();
  must(before.revision===OLD_REV&&before.hosting===OLD_HOST&&before.source.generation===OLD_GENERATION,'Production backend or Hosting changed since the verified baseline.');
  const priorBytes=await readArchive(before.source),priorArchiveSha256=hash(priorBytes),priorFile=path.join(tmp,'prior-mobile.zip');
  fs.writeFileSync(priorFile,priorBytes,{flag:'wx',mode:0o600});
  const priorFiles=verifyArchive(priorFile,archiveFiles(trackedFiles(BASELINE),'mobile'));
  const hostConfig=await cli.hosting('GET','/'+before.hosting),manifest=await allFiles(cli,before.hosting),managed=adminScope(manifest);
  const records=[];
  for(const dest of managed){
   const source='web/teyza-admin/public'+(ALIASES.includes(dest)?'/admin.html':dest);
   const prior=git('show',BASELINE+':'+source),raw=git('show',head+':'+source);
   const live=await fetch('https://teyza.co.za'+dest,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
   must(live.ok&&hash(Buffer.from(await live.arrayBuffer()))===hash(prior),'Live Admin baseline differs: '+dest);
   const gzip=zlib.gzipSync(raw,{level:9});
   records.push({path:dest,source,priorPlainSha256:hash(prior),candidatePlainSha256:hash(raw),candidateGzipSha256:hash(gzip),bytes:gzip});
  }
  must(same(await snapshot(),before)&&same(await assets(),campaignAssets),'Production changed during read-only preparation.');
  const output=path.join(ROOT,'combined-release-preflight-'+head.slice(0,12));
  fs.mkdirSync(output,{mode:0o700});
  fs.writeFileSync(path.join(output,'mobile.zip'),candidate.bytes,{flag:'wx',mode:0o600});
  fs.writeFileSync(path.join(output,'prior-mobile.zip'),priorBytes,{flag:'wx',mode:0o600});
  for(const row of records){
   const target=path.join(output,'admin',row.path.slice(1)+'.gz');
   fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});fs.writeFileSync(target,row.bytes,{flag:'wx',mode:0o600});
  }
  const result={status:'COMBINED_PREFLIGHT_VERIFIED',project:PROJECT,sourceCommit:REVIEWED,toolCommit:head,baselineCommit:BASELINE,version:'1.0.53+63',signedRun:SIGNED_RUN,signedArtifactIds:ARTIFACTS,before,priorArchiveSha256,priorFiles,candidateArchiveSha256:candidate.sha256,candidateFiles:candidate.files,reviewedDelta:changed,hostingFileCount:manifest.size,hostingManifestSha256:fingerprint([...manifest].sort(([a],[b])=>a.localeCompare(b))),hostingConfigSha256:fingerprint(hostConfig.config??{}),managed:records.map(({bytes,...row})=>row),campaignAssets,campaignAssetsVerified:campaignAssets.every(x=>x.match),nationalGeographyCertified:false,existingReviewedProvincePolicyPreserved:true,productionWrites:0,messagesSent:0,campaignActivated:false,storeReleaseAuthorized:false,remaining:['Review exact-head CI and signed artifacts','Review local dependency audit','Store version confirmation','Device acceptance','National source resolution or explicit limited-scope approval','Reviewed coordinated deployment tool and rollback','Campaign assets, commercial entitlement and claim acceptance separate']};
  fs.writeFileSync(path.join(output,'preflight.json'),JSON.stringify(result,null,2),{flag:'wx',mode:0o600});
  console.log(JSON.stringify({...result,output},null,2));
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
module.exports={assertScope,adminScope,campaignClosed,BACKEND_DELTA,ADMIN_DELTA,ADMIN_TESTS,OTHER_DELTA,verifyArchive};
if(require.main===module)main().catch(e=>{console.error('Combined preflight stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message));process.exitCode=1;});
