'use strict';
// Explicitly approved three-stage NBC registration-only release.
// Run with the existing pinned Firebase CLI login. No user invitations,
// secret changes, other function deployments or broad Hosting overlay.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const {connect,PROJECT}=require('./firebase-client.cjs');
const {allFiles,versionName,BASE,preserved}=require('./hosting-patch.cjs');
const {storageIdentity,parseArchiveEntries,verifyArchive}=require('./nbc-registration-provenance.cjs');
const ROOT=path.resolve(__dirname,'../..');
const REVIEWED='c06d0527d7de5f99f052861adf4c8e681184d9f4',SOURCE='services/teyza-mobile-v39/';
const OLD_RULE='projects/'+PROJECT+'/rulesets/0f907aae-553d-42d2-b60f-e475627bfcad';
const OLD_RULE_HASH='196e7c5ee814a9f57bcad9b3254eb4b371c6ff0114de59ca2bbe2778320638e1';
const NEW_RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const OLD_REV='teyzamobile-00061-nov',OLD_GENERATION='1795938633437689',OLD_ARCHIVE='cf924732fa3a306441b20f23f2fdba1e34731ae4fac838ec054039e900054db0';
const OLD_HOST='sites/'+PROJECT+'/versions/1ae402c0318d95cb',OLD_MANIFEST='966477bae9404ca6cce7cdd80c68e46b46a3bb244798d098a5302012427873f9',OLD_CONFIG='27b3f0b5f367ae124b942cce3fa4b7d0c9e788318e25ac17d19e762cb171cdf4';
const OLD_ASSETS={'/js/teyza-app-admin.js':'eb71fdabdb0498e4c266cb894e2e4ee0db95ec770e0b8ac7590a9626a7fad186','/js/teyza-operations.js':'5175baf189d0b812c78b66f60aaa447de3602ce909cd1a8780aa11a4ae451c77'};
const ASSETS=Object.keys(OLD_ASSETS),PARENT='projects/'+PROJECT+'/locations/us-central1',FN=PARENT+'/functions/teyzaMobile',RUN=PARENT+'/services/teyzamobile',RELEASE='projects/'+PROJECT+'/releases/cloud.firestore';
const URL='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile';
const limit=64*1024*1024;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort()):x);
const same=(a,b)=>canonical(a)===canonical(b);
const must=(ok,reason)=>{if(!ok)throw Error(reason);};
const git=(...args)=>execFileSync('git',args,{cwd:ROOT,maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const ruleName=n=>typeof n==='string'&&new RegExp('^projects/(?:'+PROJECT+'|983479810697)/rulesets/[A-Za-z0-9_-]+$').test(n);
function ruleBytes(ruleset){
 const f=ruleset?.source?.files;
 must(Array.isArray(f)&&f.length===1&&typeof f[0].content==='string'&&typeof f[0].name==='string','Unexpected ruleset source format.');
 return Buffer.from(f[0].content,'utf8');
}
function currentRevision(run){
 const traffic=(run.trafficStatuses||[]).filter(t=>Number(t.percent)>0);
 must(traffic.length===1&&Number(traffic[0].percent)===100&&traffic[0].revision,'Expected one revision receiving all traffic.');
 return traffic[0].revision.split('/').at(-1);
}
function stableFunction(fn){
 const s={...fn.serviceConfig},b={...fn.buildConfig};
 delete s.revision;
 delete b.build;delete b.source;delete b.sourceProvenance;delete b.sourceToken;
 if(b.onDeployUpdatePolicy){b.onDeployUpdatePolicy={...b.onDeployUpdatePolicy};delete b.onDeployUpdatePolicy.runtimeVersion;}
 return {description:fn.description,labels:fn.labels,environment:fn.environment,kmsKeyName:fn.kmsKeyName,eventTrigger:fn.eventTrigger,service:s,build:b};
}
function stableRun(run){
 const t=run.template||{};
 return {serviceAccount:t.serviceAccount,timeout:t.timeout,maxInstanceRequestConcurrency:t.maxInstanceRequestConcurrency,
  scaling:t.scaling,executionEnvironment:t.executionEnvironment,vpcAccess:t.vpcAccess,volumes:t.volumes,ingress:run.ingress,
  containers:(t.containers||[]).map(c=>{const x={...c};delete x.image;return x;})};
}
function stableHealth(h){
 const x={...h};delete x.membershipInitialChargeCents;delete x.membershipProrationQuoteDate;return x;
}
function verifyHost(before,after,managed,originalConfig,newConfig){
 must(before.size===170,'Unexpected baseline file count.');
 must(managed.size===2&&ASSETS.every(p=>managed.has(p)&&before.has(p)),'Only the two approved JS files may change.');
 preserved(before,after,managed);
 must(same(originalConfig,newConfig),'Hosting configuration changed.');
}
async function ordered(stages,record){
 for(const [name,run] of stages){await record(name,'STARTED');await run();await record(name,'VERIFIED');}
}
function checkCheckout(){
 const head=git('rev-parse','HEAD').toString().trim();
 must(!git('status','--porcelain','--untracked-files=no').toString().trim(),'Tracked checkout changes detected.');
 must(git('merge-base',REVIEWED,head).toString().trim()===REVIEWED,'Validated commit is not an ancestor.');
 const diff=git('diff','--name-only',REVIEWED,head).toString().trim().split(/\r?\n/).filter(Boolean);
 const allowed=new Set(['tools/admin-release/nbc-registration-deploy.cjs','tools/admin-release/nbc-registration-deploy.test.cjs','docs/TEYZA_NBC_REGISTRATION_ONLY_20261201.md']);
 must(diff.every(f=>allowed.has(f)),'Application or rules code changed after validation.');
 return head;
}
function trackedSource(){
 return new Set(git('ls-tree','-r','--name-only','-z',REVIEWED,'--',SOURCE).toString('utf8').split('\0').filter(Boolean).map(n=>n.slice(SOURCE.length)));
}
function sourceBlob(n){return git('show',REVIEWED+':'+SOURCE+n);}
async function createZip(){
 const archiver=require('archiver');
 const files=trackedSource(),archive=archiver('zip',{zlib:{level:9}}),chunks=[];
 let n=0;
 const complete=new Promise((resolve,reject)=>{
  archive.on('data',b=>{n+=b.length;if(n>limit){archive.abort();reject(Error('Source archive too large.'));}else chunks.push(b);});
  archive.on('end',()=>resolve(Buffer.concat(chunks)));
  archive.on('error',reject);archive.on('warning',reject);
 });
 for(const name of files){
  must(/^[A-Za-z0-9_.\/-]+$/.test(name)&&!name.split('/').includes('..'),'Unsafe source path.');
  let bytes=sourceBlob(name);
  if(name==='package.json'){
   const m=JSON.parse(bytes.toString('utf8'));must(m.main==='index.js','Unexpected original package entrypoint.');
   bytes=Buffer.from(JSON.stringify({...m,main:'index.admin-only.js'},null,2)+'\n');
  }
  archive.append(bytes,{name,date:new Date('2026-12-01T00:00:00Z'),mode:0o644});
 }
 await archive.finalize();return complete;
}
function auditZip(bytes){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'teyza-nbc-deploy-'));
 try{
  const archive=path.join(temp,'source.zip');fs.writeFileSync(archive,bytes,{mode:0o600});
  const tar=(...args)=>execFileSync('tar',args,{maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']});
  const entries=parseArchiveEntries(tar('-tf',archive).toString('utf8')),tracked=trackedSource();
  const result=verifyArchive(entries,tracked,sourceBlob,n=>tar('-xOf',archive,n));
  must(result.pass&&entries.size===tracked.size&&result.matched===tracked.size,'Source archive does not match reviewed commit.');
  return result;
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
async function downloadArchive(source,getAccessToken){
 const url=new globalThis.URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(source.bucket)+'/o/'+encodeURIComponent(source.object));
 url.search=new URLSearchParams({alt:'media',generation:source.generation}).toString();
 const token=await getAccessToken();
 const res=await fetch(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(90000)});
 must(res.ok&&res.body,'Cannot read immutable deployed source archive.');
 const chunks=[];let size=0;for await(const chunk of res.body){size+=chunk.length;must(size<=limit,'Source archive too large.');chunks.push(Buffer.from(chunk));}
 return Buffer.concat(chunks);
}
function managedFiles(){
 return new Map(ASSETS.map(p=>{
  const plain=git('show',REVIEWED+':web/teyza-admin/public'+p),bytes=zlib.gzipSync(plain,{level:9});
  return [p,{plain,bytes,hash:hash(bytes)}];
 }));
}
async function main(){
 const mode=process.argv[2],folder=path.resolve(process.argv[3]||'');
 must(['check','deploy'].includes(mode)&&process.argv[3],'Use check|deploy with the prepared local rules evidence folder.');
 const head=checkCheckout();
 const original=fs.readFileSync(path.join(folder,'production-before.rules')),candidate=fs.readFileSync(path.join(folder,'registration-candidate.rules'));
 must(hash(original)===OLD_RULE_HASH&&hash(candidate)===NEW_RULE_HASH,'Prepared rules hash mismatch.');
 const {prepareCandidate}=await import(pathToFileURL(path.join(ROOT,'tools/seller-access/nbc-registration-rules.mjs')).href);
 must(Buffer.from(prepareCandidate(original.toString('utf8'))).equals(candidate),'Prepared rules are not the exact reviewed transformation.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const rules=new Client({urlPrefix:'https://firebaserules.googleapis.com',apiVersion:'v1'});
 const fn=new Client({urlPrefix:'https://cloudfunctions.googleapis.com',apiVersion:'v2'});
 const run=new Client({urlPrefix:'https://run.googleapis.com',apiVersion:'v2'});
 const get=(c,p,q)=>c.request({method:'GET',path:'/'+p,queryParams:q,timeout:60000}).then(r=>r.body);
 const request=(c,method,p,body,queryParams)=>c.request({method,path:'/'+p,body,queryParams,timeout:60000}).then(r=>r.body);
 async function currentHost(){return versionName((await cli.hosting('GET','/'+BASE+'/channels/live')).release?.version?.name);}
 async function currentRule(){return (await get(rules,RELEASE)).rulesetName;}
 async function health(){
  const res=await fetch(URL,{cache:'no-store',signal:AbortSignal.timeout(30000)});
  must(res.ok,'Backend health HTTP error.');const h=await res.json();
  must(h.ok===true&&h.version==='3.26.0'&&h.adminUsers===true&&h.adminAcquisitionOnlyUsers===true&&h.adminSessionRequired===true,'Backend health flags missing.');
  return h;
 }
 async function otherFunctions(){
  let pageToken;const result=[];
  do{
   const r=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(pageToken?{pageToken}:{})});
   must(!r.unreachable?.length,'Cannot verify all function regions.');
   for(const f of r.functions||[])if(f.name!==FN)result.push([f.name,f.updateTime,f.state]);
   pageToken=r.nextPageToken;
  }while(pageToken);
  must(result.length>0,'Unrelated function inventory unavailable.');
  return result.sort((a,b)=>a[0].localeCompare(b[0]));
 }
 const baselineFn=await get(fn,FN),baselineRun=await get(run,RUN);
 must(baselineFn.state==='ACTIVE'&&baselineFn.serviceConfig?.service===RUN&&currentRevision(baselineRun)===OLD_REV,'Live backend changed.');
 const oldSource=storageIdentity(baselineFn);
 must(oldSource.generation===OLD_GENERATION,'Deployed source generation changed.');
 must(hash(await downloadArchive(oldSource,getAccessToken))===OLD_ARCHIVE,'Deployed source archive changed.');
 must(await currentRule()===OLD_RULE,'Active Firestore ruleset changed.');
 const oldRules=await get(rules,OLD_RULE);
 must(ruleBytes(oldRules).equals(original),'Active rules bytes changed.');
 must(await currentHost()===OLD_HOST,'Live Hosting changed.');
 const before=await allFiles(cli,OLD_HOST),originalVersion=await cli.hosting('GET','/'+OLD_HOST);
 must(before.size===170&&hash(Buffer.from(JSON.stringify([...before].sort((a,b)=>a[0].localeCompare(b[0])))))===OLD_MANIFEST,'Live Hosting manifest changed.');
 must(hash(Buffer.from(canonical(originalVersion.config??{})))===OLD_CONFIG,'Live Hosting config changed.');
 must(ASSETS.every(p=>before.get(p)===OLD_ASSETS[p]),'Live Admin JS hash changed.');
 const other=await otherFunctions(),beforeHealth=await health(),managed=managedFiles();
 const packageBytes=await createZip(),packageAudit=auditZip(packageBytes);
 const record={project:PROJECT,reviewedCommit:REVIEWED,toolCommit:head,oldRuleset:OLD_RULE,newRuleset:null,oldRuleHash:OLD_RULE_HASH,newRuleHash:NEW_RULE_HASH,oldRevision:OLD_REV,oldSource,oldHosting:OLD_HOST,newHosting:null,sourceArchiveSha256:hash(packageBytes),sourceFiles:packageAudit.matched,unrelatedFunctions:other.length,steps:[]};
 const journal=path.join(folder,'deployment-'+Date.now()+'.json');
 const save=()=>fs.writeFileSync(journal,JSON.stringify(record,null,2),{mode:0o600});
 save();
 console.log(JSON.stringify({project:PROJECT,reviewedCommit:REVIEWED,toolCommit:head,oldRuleset:OLD_RULE,oldRevision:OLD_REV,oldHosting:OLD_HOST,sourceFiles:packageAudit.matched,unrelatedFunctions:other.length,scope:mode==='check'?'READ_ONLY':'APPROVED_THREE_STAGE_RELEASE',journal},null,2));
 if(mode==='check'){console.log('CHECK PASSED. No production writes.');return;}
 async function assertBaselineBackend(){
  const a=await get(fn,FN),r=await get(run,RUN);
  must(a.state==='ACTIVE'&&a.updateTime===baselineFn.updateTime&&same(storageIdentity(a),oldSource)&&currentRevision(r)===OLD_REV&&same(stableFunction(a),stableFunction(baselineFn))&&same(stableRun(r),stableRun(baselineRun)),'Backend changed concurrently.');
  must(same(await otherFunctions(),other),'Unrelated function inventory changed.');
 }
 async function assertRules(){
  must(record.newRuleset&&await currentRule()===record.newRuleset,'Verified new rules not active.');
  must(hash(ruleBytes(await get(rules,record.newRuleset)))===NEW_RULE_HASH,'Active rules bytes not verified.');
 }
 let deployedFn,deployedRevision;
 async function assertNewBackend(){
  const a=await get(fn,FN),r=await get(run,RUN);
  must(deployedFn&&a.state==='ACTIVE'&&a.updateTime===deployedFn.updateTime&&same(storageIdentity(a),storageIdentity(deployedFn))&&currentRevision(r)===deployedRevision,'Deployed backend changed or is not active.');
  must(same(stableFunction(a),stableFunction(baselineFn))&&same(stableRun(r),stableRun(baselineRun)),'Backend configuration differs from baseline.');
  must(same(await otherFunctions(),other),'Unrelated functions changed.');
  must(same(stableHealth(await health()),stableHealth(beforeHealth)),'Existing backend health flags changed.');
 }
 await ordered([
  ['1_FIRESTORE_RULES',async()=>{
   await assertBaselineBackend();must(await currentHost()===OLD_HOST&&await currentRule()===OLD_RULE,'Production changed before rules preparation.');
   const created=await request(rules,'POST','projects/'+PROJECT+'/rulesets',{source:{files:[{name:oldRules.source.files[0].name,content:candidate.toString('utf8')}]}}); 
   must(ruleName(created.name),'Unexpected newly compiled ruleset identity.');
   record.newRuleset=created.name;save();
   must(ruleBytes(await get(rules,created.name)).equals(candidate),'Compiled ruleset source mismatch.');
   must(await currentRule()===OLD_RULE&&await currentHost()===OLD_HOST,'Production changed before rules publication.');
   await request(rules,'PATCH',RELEASE,{release:{name:RELEASE,rulesetName:created.name},updateMask:'rulesetName'});
   await assertRules();console.log('STAGE 1 VERIFIED: exact NBC-only rules published.');
  }],
  ['2_TEYZA_MOBILE_ONLY',async()=>{
   await assertRules();await assertBaselineBackend();must(await currentHost()===OLD_HOST,'Live Hosting changed.');
   const upload=await request(fn,'POST',PARENT+'/functions:generateUploadUrl',{environment:'GEN_2'});
   const u=new globalThis.URL(upload.uploadUrl||'');
   must(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com')),'Unexpected signed upload destination.');
   must(upload.storageSource?.bucket&&upload.storageSource?.object,'Missing source upload reference.');
   const uploaded=await fetch(u,{method:'PUT',headers:{'Content-Type':'application/zip'},body:packageBytes,redirect:'error',signal:AbortSignal.timeout(180000)});
   must(uploaded.ok,'Function source upload failed.');
   await assertBaselineBackend();await assertRules();must(await currentHost()===OLD_HOST,'Live Hosting changed.');
   // No runtime, secrets, environment variables, trigger, IAM or traffic mask.
   let op=await request(fn,'PATCH',FN,{name:FN,buildConfig:{source:{storageSource:upload.storageSource}}},{updateMask:'buildConfig.source'});
   must(typeof op.name==='string'&&/^projects\/[^/]+\/locations\/us-central1\/operations\/[^/]+$/.test(op.name),'Unexpected function operation identity.');
   record.backendOperation=op.name;save();
   const start=Date.now();
   while(!op.done){must(Date.now()-start<25*60*1000,'Function update still pending. Review operation before retry.');await delay(5000);op=await get(fn,record.backendOperation);}
   must(!op.error,'Function source-only update failed.');
   deployedFn=await get(fn,FN);const r=await get(run,RUN);
   deployedRevision=currentRevision(r);record.newRevision=deployedRevision;record.newSource=storageIdentity(deployedFn);save();
   must(deployedRevision!==OLD_REV&&record.newSource.generation!==OLD_GENERATION,'New function revision/source not confirmed.');
   const archive=await downloadArchive(record.newSource,getAccessToken);
   const audit=auditZip(archive);record.deployedSourceFiles=audit.matched;record.deployedArchiveSha256=hash(archive);save();
   await assertNewBackend();await assertRules();console.log('STAGE 2 VERIFIED: teyzaMobile source updated; existing configuration, health and other functions preserved.');
  }],
  ['3_ADMIN_HOSTING_ONLY',async()=>{
   await assertNewBackend();await assertRules();must(await currentHost()===OLD_HOST,'Live Hosting changed.');
   const domain=await cli.hosting('GET','/projects/'+PROJECT+'/sites/'+PROJECT+'/customDomains/teyza.co.za');
   must(domain.name?.endsWith('/customDomains/teyza.co.za'),'Custom domain mismatch.');
   let op=await cli.hosting('POST','/'+BASE+'/versions:clone',{sourceVersion:OLD_HOST,finalize:false});
   const operation=op.name;must(typeof operation==='string'&&operation,'Hosting clone operation missing.');
   const start=Date.now();
   while(!op.done){must(Date.now()-start<300000,'Hosting clone still pending.');await delay(1000);op=await cli.hosting('GET','/'+operation.replace(/^\//,''));}
   must(!op.error,'Hosting clone failed.');
   const version=versionName(op.response?.name);record.newHosting=version;save();
   const populated=await cli.hosting('POST','/'+version+':populateFiles',{files:Object.fromEntries([...managed].map(([p,f])=>[p,f.hash]))});
   const hashes=new Map([...managed.values()].map(f=>[f.hash,f]));
   for(const h of populated.uploadRequiredHashes||[]){must(hashes.has(h),'Unexpected upload requested.');await cli.upload(populated.uploadUrl+'/'+h,hashes.get(h).bytes);}
   const after=await allFiles(cli,version),configured=await cli.hosting('GET','/'+version);
   verifyHost(before,after,managed,originalVersion.config,configured.config);
   await cli.hosting('PATCH','/'+version,{status:'FINALIZED'},{updateMask:'status'});
   await assertRules();await assertNewBackend();must(await currentHost()===OLD_HOST,'Another Hosting version went live.');
   await cli.hosting('POST','/'+BASE+'/channels/live/releases',{message:'Teyza NBC registration-only Admin interface'},{versionName:version});
   must(await currentHost()===version,'Published Hosting version not confirmed.');
   verifyHost(before,await allFiles(cli,version),managed,originalVersion.config,(await cli.hosting('GET','/'+version)).config);
   for(const [p,f] of managed){
    const res=await fetch('https://teyza.co.za'+p+'?nbc-release='+REVIEWED.slice(0,12),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
    must(res.ok&&Buffer.from(await res.arrayBuffer()).equals(f.plain),'Published Admin JS readback mismatch: '+p);
   }
   await assertRules();await assertNewBackend();console.log('STAGE 3 VERIFIED: two Admin JS files updated, 168 other Hosting files preserved.');
  }]
 ],async(name,status)=>{record.steps.push({name,status,at:new Date().toISOString()});save();console.log(name+': '+status);});
 console.log(JSON.stringify({status:'THREE_STAGE_RELEASE_VERIFIED',newRuleset:record.newRuleset,newRevision:record.newRevision,newHosting:record.newHosting,journal,realAccountsCreated:0,messagesSent:0},null,2));
 console.log('Live Admin login and invitation acceptance remain required before real consultant registration.');
}
if(require.main===module)main().catch(e=>{
 // Do not print raw cloud API request/response bodies or signed URLs.
 const message=String(e.message||'');
 console.error('Controlled release stopped. '+(/^(Prepared|Active|Unexpected|Reviewed|Source|Deployed|Live|Backend|Existing|Unrelated|Function|Compiled|Cannot|Tracked|Validated|Application|Production|Only|Hosting|Published|Another|Verified|Expected|New|Custom|No |Use |Unsafe)/.test(message)&&message.length<180&&!/https?:|Bearer|token|secret/i.test(message)?message:'API or local verification failed.'));
 console.error('Do not retry or roll back blindly. Inspect the saved deployment journal and actual current production state. No later stage is intentionally run after failure.');
 process.exitCode=1;
});
module.exports={ordered,verifyHost,stableFunction,stableRun,stableHealth,ruleBytes,currentRevision,createZip,auditZip,checkCheckout};
