'use strict';
// Exact Hosting-only UI update. No Functions, rules, Firestore or payment APIs.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('../admin-release/firebase-client.cjs');
const {allFiles,preserved,versionName}=require('../admin-release/hosting-patch.cjs');
const {render,FILES}=require('./modern-checkout.cjs');
const ROOT=path.resolve(__dirname,'../..'),SITE='sites/'+PROJECT,BASE=SITE+'/versions/9f6755e96e3bb9ee';
const JOURNAL=path.join(ROOT,'modern-checkout-release-20261204','publication.json');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),must=(v,m)=>{if(!v)throw Error(m);};
const canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const same=(a,b)=>canon(a)===canon(b);
const save=(j,first=false)=>fs.writeFileSync(JOURNAL,JSON.stringify(j,null,2)+'\n',{mode:0o600,...(first?{flag:'wx'}:{})});
const live=async c=>versionName((await c.hosting('GET','/'+SITE+'/channels/live')).release?.version?.name);
const config=async(c,v)=>(await c.hosting('GET','/'+v)).config||{};
function bundle(root=ROOT){
 return new Map([...render(root)].map(([p,text])=>{
  const raw=Buffer.from(text,'utf8'),bytes=zlib.gzipSync(raw,{level:9});
  return [p,{raw,bytes,hash:sha(bytes),plain:sha(raw)}];
 }));
}
function manifest(files){return Object.fromEntries([...files].map(([p,f])=>[p,{plain:f.plain,hash:f.hash}]));}
async function readPublic(p,expected){
 const u=new URL(p,'https://teyza.co.za');u.searchParams.set('checkoutDesignVerify',expected.slice(0,12));
 const r=await fetch(u,{cache:'no-store',redirect:'follow',signal:AbortSignal.timeout(60000)});
 must(r.ok&&new URL(r.url).origin===u.origin&&sha(Buffer.from(await r.arrayBuffer()))===expected,'Public checkout source differs: '+p);
}
async function verifyPublic(files){
 for(const p of ['/pay','/ads/',...FILES]){
  const f=files.get(p==='/pay'?'/pay.html':p==='/ads/'?'/ads/index.html':p);
  await readPublic(p,f.plain);
 }
}
function reviewedJournal(root=ROOT){
 const j=JSON.parse(fs.readFileSync(path.join(root,'modern-checkout-release-20261204','publication.json'),'utf8'));
 must(j.status==='MODERN_PAYMENT_PORTALS_VERIFIED'&&j.project===PROJECT&&j.prior===BASE&&j.nationalSource==='62bd21a5607fe43ff9002ade25b3e593158fb1cb'&&same(j.files,manifest(bundle(root))),'Modern checkout journal or exact generated source differs.');
 versionName(j.candidate);return j;
}
async function verifyLiveModern(c,root=ROOT){
 const j=reviewedJournal(root),files=bundle(root);
 must(await live(c)===j.candidate,'Modern checkout no longer matches live Hosting.');
 const before=await allFiles(c,j.prior),after=await allFiles(c,j.candidate);
 must(before.size===179&&FILES.every(p=>before.has(p)),'Unexpected original Hosting inventory.');
 preserved(before,after,files);must(same(await config(c,j.prior),await config(c,j.candidate)),'Modern checkout changed ServingConfig.');
 await verifyPublic(files);return j;
}
async function main(){
 const mode=process.argv[2];must(process.argv.length===3&&['--check','--publish'].includes(mode),'Use --check or --publish.');
 must(PROJECT==='business-lift-3c19c','Wrong project.');
 const files=bundle();
 if(mode==='--check'){console.log(JSON.stringify({status:'MODERN_CHECKOUT_SOURCE_READY',files:FILES,source:manifest(files),hostingWrites:0},null,2));return;}
 must(!execFileSync('git',['status','--porcelain','--untracked-files=no'],{cwd:ROOT,encoding:'utf8'}).trim(),'Tracked checkout changes present.');
 const nat=JSON.parse(fs.readFileSync(path.join(ROOT,'national-listing-release-62bd21a5607f','deployment.json'),'utf8')),pub=JSON.parse(fs.readFileSync(path.join(ROOT,'national-listing-release-62bd21a5607f','publication.json'),'utf8'));
 must(nat.status==='NATIONAL_BACKENDS_VERIFIED'&&nat.project===PROJECT&&nat.sourceCommit==='62bd21a5607fe43ff9002ade25b3e593158fb1cb'&&nat.after?.revision==='teyzamobile-00077-may'&&nat.after?.worker?.revision==='teyzaenhancedlistingsweep-00002-gur'&&pub.status==='NATIONAL_TERMS_VERIFIED'&&pub.candidate===BASE,'Original verified national checkout release journals required.');
 const c=await connect();
 if(fs.existsSync(JOURNAL)){
  const j=await verifyLiveModern(c);console.log(JSON.stringify({status:j.status,hosting:j.candidate,updatedFiles:FILES.length,unrelatedHostingFilesUnchanged:179-FILES.length,productionControlWrites:0,paymentsInitiated:0},null,2));return;
 }
 const before=await allFiles(c,BASE),cfg=await config(c,BASE);
 must(await live(c)===BASE&&before.size===179&&FILES.every(p=>before.has(p)),'Live Hosting differs from verified national checkout baseline.');
 // Guard against overwriting a newer provider/authentication script. The
 // original approved files remain the source of truth, not a payment mock.
 for(const p of [...FILES,'/js/seller-web-billing.mjs']){
  const raw=fs.readFileSync(path.join(ROOT,'web/app-first/public',p.slice(1)),'utf8').replace(/\r\n/g,'\n');
  await readPublic(p,sha(Buffer.from(raw,'utf8')));
 }
 fs.mkdirSync(path.dirname(JOURNAL),{recursive:true});
 const j={status:'MODERN_CHECKOUT_CLONE_STARTED',project:PROJECT,prior:BASE,nationalSource:nat.sourceCommit,files:manifest(files),createdAt:new Date().toISOString()};
 save(j,true);
 console.log('PUBLISH only redesigned checkout HTML and presentation scripts');
 let op=await c.hosting('POST','/'+SITE+'/versions:clone',{sourceVersion:BASE,finalize:false});
 must(op.name,'Hosting clone operation missing.');j.operation=op.name;save(j);
 const began=Date.now();
 while(!op.done){must(Date.now()-began<300000,'Hosting clone pending. Inspect journal.');await new Promise(r=>setTimeout(r,1000));op=await c.hosting('GET','/'+op.name.replace(/^\/+/,''));}
 must(!op.error,'Hosting clone failed.');j.candidate=versionName(op.response?.name);save(j);
 const populate=await c.hosting('POST','/'+j.candidate+':populateFiles',{files:Object.fromEntries([...files].map(([p,f])=>[p,f.hash]))});
 for(const h of populate.uploadRequiredHashes||[]){const f=[...files.values()].find(f=>f.hash===h);must(f,'Unexpected upload hash.');await c.upload(populate.uploadUrl+'/'+h,f.bytes);}
 preserved(before,await allFiles(c,j.candidate),files);must(same(cfg,await config(c,j.candidate)),'Hosting configuration changed.');
 await c.hosting('PATCH','/'+j.candidate,{status:'FINALIZED'},{updateMask:'status'});
 preserved(before,await allFiles(c,j.candidate),files);must(same(cfg,await config(c,j.candidate)),'Finalized Hosting configuration differs.');
 must(await live(c)===BASE,'Concurrent publication; do not replace a newer release.');
 j.status='MODERN_CHECKOUT_PUBLICATION_STARTED';save(j);
 await c.hosting('POST','/'+SITE+'/channels/live/releases',{message:'Modern Teyza checkout design only; preserve all billing and campaign controls'},{versionName:j.candidate});
 must(await live(c)===j.candidate,'New release not confirmed.');
 await verifyPublic(files);j.status='MODERN_PAYMENT_PORTALS_VERIFIED';save(j);
 console.log(JSON.stringify({status:j.status,hosting:j.candidate,updatedFiles:FILES.length,unrelatedHostingFilesUnchanged:179-FILES.length,backendDeployments:0,productionControlWrites:0,paymentsInitiated:0},null,2));
}
module.exports={JOURNAL,reviewedJournal,verifyLiveModern,bundle,manifest};
if(require.main===module)main().catch(e=>{console.error('Modern checkout publication stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; inspect publication journal before retrying.');process.exitCode=1;});
