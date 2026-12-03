'use strict';
// Scoped Admin/PNG and static invitation-link publication only. NO functions, rules, indexes,
// billing, campaign controls, customer messages or public claim activation.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),crypto=require('node:crypto');
const {connect,PROJECT}=require('./firebase-client.cjs');
const {allFiles,versionName}=require('./hosting-patch.cjs');
const {assertAdminReady}=require('./publish-admin-whatsapp-benefits-only.cjs');
const {execFileSync}=require('node:child_process');
const SITE='sites/'+PROJECT,ROOT=path.resolve(__dirname,'../..'),ADMIN=path.join(ROOT,'web/teyza-admin/public');
const entry='/admin.html',art='/assets/admin-benefits/teyza-listing-offer-multibusiness.png',artHash='2cb3b0dc67e2a1f58129ea659ffe7df0de2a52e92d2b4e8e9886887890631260';
const WEB=path.join(ROOT,'web/app-first/public'),linkPages=['/claim.html','/js/listing-claim.mjs','/a.html','/i.html'];
const scripts=['/js/teyza-app-admin.js','/js/teyza-operations.js','/js/teyza-business-acquisition.js','/js/teyza-combined-coverage.mjs'];
const aliases=['/admin-review.html','/admin-sellers.html','/admin-login.html','/admin-dashboard.html','/admin/index.html','/admin-payments.html','/admin-support.html','/admin-users.html'];
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const must=(ok,message)=>{if(!ok)throw Error(message);};
function scope(before){
 must(before.has(entry)&&scripts.every(p=>before.has(p)),'Current live Admin dependency missing. Hosting unchanged.');
 // Only clone known aliases that already contain the same live Admin HTML.
 const matched=aliases.filter(p=>before.get(p)===before.get(entry));
 return [entry,...matched,...scripts,art,...linkPages];
}
function verifyArtwork(raw){
 must(Buffer.isBuffer(raw)&&raw.length===2009891&&raw.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&raw.readUInt32BE(16)===1254&&raw.readUInt32BE(20)===1254&&sha(raw)===artHash,'Approved master PNG missing or altered.');
}
function files(before,readFile=p=>fs.readFileSync(path.join(linkPages.includes(p)?WEB:ADMIN,p.slice(1)))){
 return new Map(scope(before).map(p=>{
  const raw=readFile(aliases.includes(p)?entry:p);
  if(p===art)verifyArtwork(raw);
  else if(linkPages.includes(p)){
   if(p==='/a.html'||p==='/i.html'){
    const target=p==='/a.html'?'https://play.google.com/store/apps/details?id=com.asiyedriver.asiye':'https://apps.apple.com/za/app/teyza/id6827037733';
    must(raw.includes('0;url='+target)&&raw.includes('href="'+target+'"')&&raw.includes('no-referrer')&&!raw.includes('<script'),'Unexpected store redirect: '+p);
   }else if(p==='/claim.html')must(raw.includes('noindex,nofollow')&&raw.includes('no-referrer')&&raw.includes('/js/listing-claim.mjs'),'Invalid claim landing page.');
   else must(raw.includes('location.hash.slice(1)')&&!raw.includes('fetch(')&&!raw.includes('localStorage'),'Unexpected claim helper.');
  }
  else if(p===entry||aliases.includes(p)||scripts.slice(0,2).includes(p))must(raw.includes('20261202-direct-invite-v5'),'Admin cache identity differs: '+p);
  else must(raw.includes('listingOfferPreview')||raw.includes('listingCampaignPicture'),'Campaign search source differs: '+p);
  const bytes=zlib.gzipSync(raw,{level:9});
  return [p,{hash:sha(bytes),bytes,plainHash:sha(raw)}];
 }));
}
function verify(before,after,managed){
 const wanted=scope(before);
 must(managed.size===wanted.length&&wanted.every(p=>managed.has(p)),'Unexpected managed Hosting scope.');
 must(after.size===new Set([...before.keys(),...managed.keys()]).size,'Unexpected Hosting file count.');
 for(const [p,h] of before)if(!managed.has(p))must(after.get(p)===h,'Unrelated Hosting asset changed: '+p);
 for(const [p,v] of managed)must(after.get(p)===v.hash,'Managed Hosting asset did not verify: '+p);
}
async function current(client){return versionName((await client.hosting('GET','/'+SITE+'/channels/live')).release?.version?.name);}
async function health(fetcher=fetch){
 const response=await fetcher('https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaMobile',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
 must(response.ok,'Admin health request failed.');assertAdminReady(await response.json());
}
async function prepare(client){
 await health();
 const domain=await client.hosting('GET','/projects/'+PROJECT+'/sites/'+PROJECT+'/customDomains/teyza.co.za');
 must(domain.name?.endsWith('/customDomains/teyza.co.za'),'Incorrect Hosting domain.');
 const source=await current(client),before=await allFiles(client,source),original=await client.hosting('GET','/'+source),managed=files(before);
 must(['/assets/app-first.css','/assets/app/wordmark.svg','/support.html'].every(p=>before.has(p)),'Claim landing page dependency missing.');
 // Never overwrite a different independently published public route.
 for(const p of linkPages)must(!before.has(p)||before.get(p)===managed.get(p).hash,'Existing invitation route differs: '+p);
 return {source,before,original,managed};
}
async function clone(client,source){
 let op=await client.hosting('POST','/'+SITE+'/versions:clone',{sourceVersion:source,finalize:false});
 must(op.name,'Missing Hosting clone operation.');
 const started=Date.now();
 while(!op.done){must(Date.now()-started<300000,'Hosting clone timed out; no release published.');await new Promise(r=>setTimeout(r,1000));op=await client.hosting('GET','/'+op.name.replace(/^\/+/,''));}
 must(!op.error,'Hosting clone failed.');return versionName(op.response?.name);
}
function report(p){return {mode:'ADMIN_LISTING_PREVIEW_ONLY',project:PROJECT,source:p.source,existingFiles:p.before.size,managed:[...p.managed].map(([path,v])=>({path,sha256:v.plainHash})),campaignActivated:false,functionsChanged:false,rulesChanged:false,messagesSent:0};}
async function deploy(client,p,expected){
 must(p.source===versionName(expected),'Live Hosting version changed since preflight; repeat --check.');
 const candidate=await clone(client,p.source),backup=path.join(ROOT,'listing-preview-'+candidate.split('/').at(-1)+'.json');
 fs.writeFileSync(backup,JSON.stringify({...report(p),candidate,published:false},null,2),{flag:'wx'});
 const populated=await client.hosting('POST','/'+candidate+':populateFiles',{files:Object.fromEntries([...p.managed].map(([k,v])=>[k,v.hash]))});
 const byHash=new Map([...p.managed.values()].map(v=>[v.hash,v]));
 for(const h of populated.uploadRequiredHashes||[]){const file=byHash.get(h);must(file,'Unexpected Hosting upload.');await client.upload(populated.uploadUrl+'/'+h,file.bytes);}
 verify(p.before,await allFiles(client,candidate),p.managed);
 const after=await client.hosting('GET','/'+candidate);
 must(canonical(after.config??{})===canonical(p.original.config??{}),'Hosting configuration changed.');
 await client.hosting('PATCH','/'+candidate,{status:'FINALIZED'},{updateMask:'status'});
 await health();must(await current(client)===p.source,'Newer live release detected; preview publication stopped.');
 const release=await client.hosting('POST','/'+SITE+'/channels/live/releases',{message:'Teyza simplified NBC Admin and invitation landing pages; campaign inactive'},{versionName:candidate});
 must(await current(client)===candidate,'Live Hosting version not confirmed; inspect Firebase console before retrying.');
 fs.writeFileSync(backup,JSON.stringify({...report(p),candidate,release:release.name,published:true},null,2));
 console.log(JSON.stringify({...report(p),published:true,liveVersion:candidate,rollbackCheckpoint:backup},null,2));
}
async function main(){
 const [mode,expectedHead,expectedVersion,confirm]=process.argv.slice(2);
 must(mode==='--check'&&process.argv.length===4||mode==='--deploy'&&confirm==='--confirm-preview-only'&&process.argv.length===6,'Use --check <exact commit> or --deploy <exact commit> <verified live version> --confirm-preview-only.');
 const git=(...args)=>execFileSync('git',args,{cwd:ROOT,encoding:'utf8'}).trim();
 must(/^[a-f0-9]{40}$/.test(expectedHead||'')&&git('rev-parse','HEAD')===expectedHead&&!git('status','--porcelain','--untracked-files=no'),'Use the exact reviewed clean Git checkout. The approved untracked PNG is hash checked separately.');
 const client=await connect(),p=await prepare(client);
 if(mode==='--check')console.log(JSON.stringify({...report(p),published:false,productionWrites:0},null,2));
 else await deploy(client,p,expectedVersion);
}
if(require.main===module)main().catch(e=>{console.error('Listing preview stopped: '+e.message);process.exitCode=1;});
module.exports={scope,verifyArtwork,files,verify};
