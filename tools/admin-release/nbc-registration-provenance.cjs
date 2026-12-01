'use strict';
// Local authenticated, read-only source/rules provenance verification.
// No deploy, Auth-user reads, writes, secrets or source contents in output.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT}=require('./firebase-client.cjs');
const {allFiles,versionName,BASE}=require('./hosting-patch.cjs');
const ROOT=path.resolve(__dirname,'../..'),BASE_COMMIT='c142c3a732e81872cbae9ecec491e4a8c770743e',REVISION='teyzamobile-00061-nov',HOSTING='sites/business-lift-3c19c/versions/1ae402c0318d95cb';
const SOURCE='services/teyza-mobile-v39/',LIMIT=64*1024*1024;
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
function git(...args){return execFileSync('git',args,{cwd:ROOT,maxBuffer:16*1024*1024});}
function equivalent(expected,actual){
 if(expected.equals(actual))return true;
 const source=expected.toString('utf8');
 if(!Buffer.from(source,'utf8').equals(expected)||/\r(?!\n)/.test(source))return false;
 const lf=source.replace(/\r\n/g,'\n');
 return Buffer.from(lf).equals(actual)||Buffer.from(lf.replace(/\n/g,'\r\n')).equals(actual);
}
function deployedManifest(expected,actual){
 // The reviewed isolated deploy helper changes only the package entrypoint.
 const manifest=JSON.parse(expected.toString('utf8'));
 if(manifest.main!=='index.js')return false;
 return equivalent(Buffer.from(JSON.stringify({...manifest,main:'index.admin-only.js'},null,2)+'\n'),actual);
}
function parseArchiveEntries(list){
 const entries=new Map();
 for(const original of list.split(/\r?\n/)){
  if(!original||original==='.'||original==='./')continue;
  const name=original.replace(/^\.\//,'');
  if(!/^[A-Za-z0-9_.\/-]+$/.test(name)||name.startsWith('/')||name.split('/').some(part=>part==='..'||part==='.')||name.includes('//'))throw Error('Unexpected deployed source archive path.');
  if(name.endsWith('/'))continue;
  if(entries.has(name))throw Error('Duplicate deployed source archive member.');
  entries.set(name,original);
 }
 if(!entries.size||entries.size>500)throw Error('Unexpected deployed archive member count.');
 return entries;
}
function requiredRuntime(name){
 return !name.endsWith('.test.js')&&!name.endsWith('.md')&&name!=='test-admin-fixtures.cjs'&&name!=='set-teyza-admin.js'&&!name.endsWith('-setup.cjs');
}
function verifyArchive(entries,tracked,expected,read){
 const missing=[],different=[];let matched=0,unexpected=0;
 for(const [name,original] of entries){
  if(!tracked.has(name)){unexpected++;continue;}
  const base=expected(name),actual=read(original);
  const ok=name==='package.json'?deployedManifest(base,actual):equivalent(base,actual);
  if(ok)matched++;else different.push(name);
 }
 for(const name of tracked)if(requiredRuntime(name)&&!entries.has(name))missing.push(name);
 return {archiveFiles:entries.size,matched,unexpectedFileCount:unexpected,missingRequired:missing,differentTracked:different,pass:unexpected===0&&missing.length===0&&different.length===0};
}
function storageIdentity(fn){
 const b=fn.buildConfig||{},source=b.sourceProvenance?.resolvedStorageSource;
 if(b.runtime!=='nodejs22'||b.entryPoint!=='teyzaMobile'||!source||typeof source.bucket!=='string'||! /^[a-z0-9][a-z0-9._-]{2,222}$/.test(source.bucket)||typeof source.object!=='string'||!source.object||source.object.length>1024||! /^\d+$/.test(String(source.generation??'')))throw Error('Immutable deployed source generation could not be verified.');
 return {bucket:source.bucket,object:source.object,generation:String(source.generation)};
}
async function getArchive(source,getAccessToken){
 const url=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(source.bucket)+'/o/'+encodeURIComponent(source.object));
 url.search=new URLSearchParams({alt:'media',generation:source.generation}).toString();
 const token=await getAccessToken();
 const res=await fetch(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(60000)});
 if(!res.ok)throw Error('Deployed source archive read failed (HTTP '+res.status+').');
 if(Number(res.headers.get('content-length'))>LIMIT||!res.body)throw Error('Unexpected deployed source archive size.');
 let n=0;const chunks=[];
 for await(const chunk of res.body){n+=chunk.length;if(n>LIMIT)throw Error('Deployed source archive exceeds audit size limit.');chunks.push(Buffer.from(chunk));}
 return Buffer.concat(chunks);
}
function inspectArchive(bytes){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'teyza-nbc-source-'));
 try{
  const archive=path.join(tmp,'source.zip');fs.writeFileSync(archive,bytes,{mode:0o600});
  // Read members without extracting paths or executing deployed code.
  const tar=(...args)=>execFileSync('tar',args,{maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']});
  const entries=parseArchiveEntries(tar('-tf',archive).toString('utf8'));
  const tracked=new Set(git('ls-tree','-r','--name-only','-z',BASE_COMMIT,'--',SOURCE).toString('utf8').split('\0').filter(Boolean).map(n=>n.slice(SOURCE.length)));
  return verifyArchive(entries,tracked,n=>git('show',BASE_COMMIT+':'+SOURCE+n),n=>tar('-xOf',archive,n));
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
async function main(){
 if(git('status','--porcelain','--untracked-files=no').toString().trim())throw Error('Use a clean candidate checkout.');
 const head=git('rev-parse','HEAD').toString().trim();
 if(git('merge-base',BASE_COMMIT,head).toString().trim()!==BASE_COMMIT)throw Error('Candidate ancestry mismatch.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const functions=new Client({urlPrefix:'https://cloudfunctions.googleapis.com',apiVersion:'v2'});
 const run=new Client({urlPrefix:'https://run.googleapis.com',apiVersion:'v2'});
 const rules=new Client({urlPrefix:'https://firebaserules.googleapis.com',apiVersion:'v1'});
 const get=async(c,p)=>(await c.request({method:'GET',path:p,timeout:30000})).body;
 const fnPath='/projects/'+PROJECT+'/locations/us-central1/functions/teyzaMobile';
 const service='projects/'+PROJECT+'/locations/us-central1/services/teyzamobile';
 async function current(){
  const fn=await get(functions,fnPath);
  if(fn.state!=='ACTIVE'||fn.serviceConfig?.service!==service)throw Error('Unexpected function state or service.');
  const deployed=await get(run,'/'+service),traffic=(deployed.trafficStatuses||[]).filter(t=>Number(t.percent)>0);
  if(traffic.length!==1||Number(traffic[0].percent)!==100||traffic[0].revision?.split('/').at(-1)!==REVISION)throw Error('Live backend revision changed.');
  const host=await cli.hosting('GET','/'+BASE+'/channels/live');
  if(versionName(host.release?.version?.name)!==HOSTING)throw Error('Live Hosting version changed.');
  const release=await get(rules,'/projects/'+PROJECT+'/releases/cloud.firestore');
  if(!new RegExp('^projects/'+PROJECT+'/rulesets/[A-Za-z0-9_-]+$').test(release.rulesetName||''))throw Error('Unexpected active Firestore ruleset.');
  return {fn,ruleset:release.rulesetName,source:storageIdentity(fn)};
 }
 const before=await current();
 const archive=await getArchive(before.source,getAccessToken);
 const sourceResult=inspectArchive(archive);
 const ruleset=await get(rules,'/'+before.ruleset),files=ruleset.source?.files;
 const baseRules=git('show',BASE_COMMIT+':firestore.rules');
 const validRules=Array.isArray(files)&&files.length===1&&typeof files[0].content==='string';
 const actualRules=validRules?Buffer.from(files[0].content,'utf8'):null;
 const ruleResult={ruleset:before.ruleset,sourceFiles:Array.isArray(files)?files.length:null,sha256:actualRules?digest(actualRules):null,baselineSha256:digest(baseRules),pass:Boolean(actualRules)&&equivalent(baseRules,actualRules)};
 const hosting=await cli.hosting('GET','/'+HOSTING),hostFiles=await allFiles(cli,HOSTING);
 const manifestSha256=digest(Buffer.from(JSON.stringify([...hostFiles].sort((a,b)=>a[0].localeCompare(b[0])))));
 const configSha256=digest(Buffer.from(JSON.stringify(hosting.config??{},(k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort()):v)));
 const after=await current();
 if(after.ruleset!==before.ruleset||JSON.stringify(after.source)!==JSON.stringify(before.source)||after.fn.updateTime!==before.fn.updateTime)throw Error('Production changed during the audit.');
 const report={project:PROJECT,candidateCommit:head,baseCommit:BASE_COMMIT,backendRevision:REVISION,hostingVersion:HOSTING,hostingFileCount:hostFiles.size,hostingManifestSha256:manifestSha256,hostingConfigSha256:configSha256,sourceArchiveSha256:digest(archive),sourceGeneration:before.source.generation,source:sourceResult,firestoreRules:ruleResult,scope:'READ_ONLY',deployAuthorized:false};
 console.log(JSON.stringify(report,null,2));
 if(!sourceResult.pass||!ruleResult.pass)throw Error('Source or active rules differ from reviewed base. Independent reconciliation required.');
 const evidenceDir=path.join(os.homedir(),'Teyza-NBC-Release-Evidence');
 fs.mkdirSync(evidenceDir,{recursive:true});
 const evidencePath=path.join(evidenceDir,'registration-'+head.slice(0,12)+'-'+Date.now()+'.json');
 fs.writeFileSync(evidencePath,JSON.stringify(report,null,2),{flag:'wx',mode:0o600});
 console.log('Read-only evidence saved: '+evidencePath);
 console.log('Provenance and active rules match. Staged acceptance and reviewed release/rollback are still required.');
}
if(require.main===module)main().catch(e=>{console.error('Provenance audit stopped: '+(e.code==='ENOENT'?'Required local Git or tar tool unavailable.':e.message));process.exitCode=1;});
module.exports={equivalent,deployedManifest,parseArchiveEntries,verifyArchive,storageIdentity};
