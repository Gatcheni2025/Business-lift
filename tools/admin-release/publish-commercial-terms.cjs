'use strict';
// Publish only the finalised launch-information/terms page. This never
// publishes checkout, opens the offer, changes a control or deploys a function.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib'),{execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {allFiles,preserved,versionName}=require('./hosting-patch.cjs');
const {currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {sourceIdentity}=require('./nbc-team-deployment-preview.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const ROOT=path.resolve(__dirname,'../..'),BASE='f884017df9d4d5594f9e702cb86cb1f7bc4cfebb',HOST='sites/'+PROJECT+'/versions/c6d201fa65b94bdf',REV='teyzamobile-00070-neb',ARCHIVE='a4808c543874f9f6070f89212a342544f8b7f9a3a23db761e8964983040c0447',RULE='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63',MANAGED='/business-listing.html',SOURCE='web/app-first/public'+MANAGED;
const DB='projects/'+PROJECT+'/databases/(default)/documents/',REGION='projects/'+PROJECT+'/locations/us-central1';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x),same=(a,b)=>canon(a)===canon(b),must=(v,m)=>{if(!v)throw Error(m);};
const val=d=>d?decode({mapValue:{fields:d.fields}}):null;
function validateTerms(raw){
 const html=raw.toString('utf8');
 must(html.includes('listing-12m-v1-20261203')&&html.includes('enhanced-listing-card-verification-v1-20261203')&&html.includes('public enhanced-listing campaign and new paid checkout are not yet open')&&html.includes('R1,188')&&html.includes('R10')&&html.includes('R99')&&html.includes('Statutory cancellation')&&html.includes('No card or automatic paid renewal'),'Terms are missing required launch restrictions.');
 must(!/<script\b|<form\b|<iframe\b|checkout\.paystack\.com|business-listing-pay\.html/i.test(html),'Terms publication cannot enable checkout or collect data.');
}
async function main(){
 const [mode,expected,confirm]=process.argv.slice(2);
 must((mode==='--check'&&process.argv.length===4)||(mode==='--publish'&&process.argv.length===5&&confirm==='--confirm-commercial-terms-only'),'Use --check <SHA> or --publish <SHA> --confirm-commercial-terms-only.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']});
 const head=git('rev-parse','HEAD').toString().trim();
 must(/^[a-f0-9]{40}$/.test(expected||'')&&head===expected&&!git('status','--porcelain','--untracked-files=no').toString().trim(),'Exact clean source required.');
 execFileSync('git',['merge-base','--is-ancestor',BASE,head],{cwd:ROOT,stdio:'ignore'});
 const journal=JSON.parse(fs.readFileSync(path.join(ROOT,'nbc-voucher-autofill-release-f884017df9d4','deployment.json'),'utf8'));
 must(journal.status==='NBC_VOUCHER_AUTOFILL_RELEASE_VERIFIED'&&journal.project===PROJECT&&journal.sourceCommit===BASE&&journal.candidateArchiveSha256===ARCHIVE&&journal.after?.revision===REV&&journal.after.hosting===HOST,'Verified autofill deployment journal required.');
 const raw=git('show',head+':'+SOURCE);validateTerms(raw);const bytes=zlib.gzipSync(raw,{level:9}),managed=new Map([[MANAGED,{hash:hash(bytes),bytes}]]);
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const client=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fire=client('https://firestore.googleapis.com'),rules=client('https://firebaserules.googleapis.com');
 const get=(c,p)=>c.request({method:'GET',path:'/'+p,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const read=async p=>{try{return await get(fire,DB+p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const liveVersion=async()=>versionName((await cli.hosting('GET','/sites/'+PROJECT+'/channels/live')).release?.version?.name);
 async function snapshot(){
  const [f,r,release,...controls]=await Promise.all([get(client('https://cloudfunctions.googleapis.com','v2'),REGION+'/functions/teyzaMobile'),get(client('https://run.googleapis.com','v2'),REGION+'/services/teyzamobile'),get(rules,'projects/'+PROJECT+'/releases/cloud.firestore'),...['teyzaNbcControl/registrationInvitations','teyzaNbcControl/scope','teyzaNbcControl/manualSenders','teyzaEnhancedListingControl/rollout'].map(read)]);
  const s=sourceIdentity(f,'teyzaMobile'),c=val(controls[0]),p=val(controls[3]);
  must(f.state==='ACTIVE'&&currentRevision(r)===REV&&same(s,journal.after.source),'Live backend changed.');
  must(release.rulesetName===journal.after.rules.name&&hash(ruleBytes(await get(rules,release.rulesetName)))===RULE,'Reviewed Firestore rules changed.');
  must(c?.enabled!==true&&c?.listingOffer?.enabled!==true&&c?.listingOffer?.paidListingAvailable!==true&&p?.enabled!==true,'Campaign or paid listing already changed. Do not overwrite newer commercial publication.');
  return {hosting:await liveVersion(),revision:REV,source:s,rules:release.rulesetName,controlDigest:hash(canon(controls))};
 }
 const before=await snapshot();must(before.hosting===HOST,'Different Hosting release already live; review its journal.');
 const s=before.source,u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));u.search=new URLSearchParams({alt:'media',generation:String(s.generation)});
 const response=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
 must(response.ok&&hash(Buffer.from(await response.arrayBuffer()))===ARCHIVE,'Live backend archive changed.');
 const old=await allFiles(cli,HOST),config=async v=>(await cli.hosting('GET','/'+v)).config||{},oldConfig=await config(HOST);
 must(old.size===176&&['/assets/app-first.css','/assets/app/wordmark.svg','/privacy.html','/terms.html','/support.html'].every(p=>old.has(p)),'Expected website dependencies or inventory changed.');
 async function assets(){
  for(const a of [...journal.assets,{path:'/js/teyza-business-acquisition.js',expected:journal.candidateAdminPlainSha256}]){
   const r=await fetch('https://teyza.co.za'+a.path,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
   must(r.ok&&hash(Buffer.from(await r.arrayBuffer()))===a.expected,'Live accepted asset changed: '+a.path);
  }
 }
 await assets();
 const folder=path.join(ROOT,'commercial-terms-release-'+head.slice(0,12)),preflight=path.join(folder,'preflight.json'),record=path.join(folder,'publication.json');
 const evidence={status:'COMMERCIAL_TERMS_PREFLIGHT_VERIFIED',sourceCommit:head,prior:HOST,before,priorFiles:old.size,priorManifest:hash(canon([...old].sort())),config:hash(canon(oldConfig)),termsSha256:hash(raw),termsGzipSha256:hash(bytes),publicCampaignEnabled:false,checkoutPublished:false,productionWrites:0,messagesSent:0,paymentsInitiated:0};
 if(mode==='--check'){
  must(!fs.existsSync(folder),'Review existing preflight instead of overwriting evidence.');
  fs.mkdirSync(folder);fs.writeFileSync(preflight,JSON.stringify(evidence,null,2),{flag:'wx',mode:0o600});console.log(JSON.stringify(evidence,null,2));return;
 }
 must(same(JSON.parse(fs.readFileSync(preflight,'utf8')),evidence),'Preflight changed; no publication.');
 const publication={...evidence,status:'PREPARING_TERMS_HOSTING'};const save=(first=false)=>fs.writeFileSync(record,JSON.stringify(publication,null,2),{mode:0o600,...(first?{flag:'wx'}:{})});save(true);
 let op=await cli.hosting('POST','/sites/'+PROJECT+'/versions:clone',{sourceVersion:HOST,finalize:false});must(op.name,'Hosting clone missing.');publication.operation=op.name;save();
 const started=Date.now();while(!op.done){must(Date.now()-started<300000,'Hosting clone pending; inspect journal.');await new Promise(r=>setTimeout(r,1000));op=await cli.hosting('GET','/'+op.name.replace(/^\/+/,''));}
 must(!op.error,'Hosting clone failed.');const candidate=versionName(op.response?.name);publication.candidate=candidate;save();
 const uploaded=await cli.hosting('POST','/'+candidate+':populateFiles',{files:{[MANAGED]:hash(bytes)}});
 for(const h of uploaded.uploadRequiredHashes||[]){must(h===hash(bytes),'Unexpected upload request.');await cli.upload(uploaded.uploadUrl+'/'+h,bytes);}
 preserved(old,await allFiles(cli,candidate),managed);must(same(oldConfig,await config(candidate)),'Hosting configuration changed.');
 await cli.hosting('PATCH','/'+candidate,{status:'FINALIZED'},{updateMask:'status'});
 preserved(old,await allFiles(cli,candidate),managed);must(same(oldConfig,await config(candidate)),'Finalized configuration differs.');
 must(same(before,await snapshot()),'Production changed before publication.');await assets();
 publication.status='TERMS_PUBLICATION_STARTED';save();
 await cli.hosting('POST','/sites/'+PROJECT+'/channels/live/releases',{message:'Enhanced listing commercial terms — launch and checkout remain disabled'},{versionName:candidate});
 must(same(await snapshot(),{...before,hosting:candidate}),'Publication state differs.');
 preserved(old,await allFiles(cli,candidate),managed);await assets();
 const r=await fetch('https://teyza.co.za'+MANAGED,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
 must(r.ok&&hash(Buffer.from(await r.arrayBuffer()))===hash(raw),'Published commercial terms bytes differ.');
 publication.status='COMMERCIAL_TERMS_PUBLISHED_VERIFIED';publication.after={...before,hosting:candidate};save();
 console.log(JSON.stringify({status:publication.status,url:'https://teyza.co.za'+MANAGED,liveHosting:candidate,unchangedFiles:old.size-(old.has(MANAGED)?1:0),backendUnchanged:true,rulesUnchanged:true,pilotUnchanged:true,publicCampaignEnabled:false,checkoutPublished:false,commercialFlagsChanged:false,messagesSent:0,paymentsInitiated:0,journal:record},null,2));
}
module.exports={validateTerms};
if(require.main===module)main().catch(e=>{console.error('Terms publication stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; inspect any publication journal before retry.');process.exitCode=1;});
