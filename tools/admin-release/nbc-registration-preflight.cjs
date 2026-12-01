'use strict';
// Read-only, non-secret production baseline check. No deployment functions.
const crypto=require('node:crypto'),zlib=require('node:zlib'),{execFileSync}=require('node:child_process'),path=require('node:path');
const {connect,PROJECT}=require('./firebase-client.cjs'),{allFiles,versionName,BASE}=require('./hosting-patch.cjs');
const ROOT=path.resolve(__dirname,'../..'),BASE_COMMIT='c142c3a732e81872cbae9ecec491e4a8c770743e',EXPECTED_REVISION='teyzamobile-00061-nov';
const allowed=['/js/teyza-app-admin.js','/js/teyza-operations.js'];
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function git(...args){return execFileSync('git',args,{cwd:ROOT,maxBuffer:8*1024*1024});}
function baseline(pathname){
 return git('show',BASE_COMMIT+':web/teyza-admin/public'+pathname);
}
// A Windows checkout may have published CRLF rather than the Git blob's LF.
// Permit only byte-exact original or uniform line-ending equivalents of the
// pinned UTF-8 Git source. Never normalize whitespace or executable content.
function assessAsset(baseBytes,liveBytes,hostingHash){
 const source=baseBytes.toString('utf8'),variants=[{kind:'git-blob',bytes:baseBytes}];
 if(Buffer.from(source,'utf8').equals(baseBytes)&&!/\r(?!\n)/.test(source)){
  const lf=source.replace(/\r\n/g,'\n');
  for(const [kind,value] of [['LF',lf],['CRLF',lf.replace(/\n/g,'\r\n')]]){
   const bytes=Buffer.from(value,'utf8');
   if(!variants.some(v=>v.bytes.equals(bytes)))variants.push({kind,bytes});
  }
 }
 const matched=variants.find(v=>v.bytes.equals(liveBytes));
 const compressedLive=sha(zlib.gzipSync(liveBytes,{level:9}));
 return {liveBytesMatchBase:baseBytes.equals(liveBytes),
  exactSourceEquivalent:Boolean(matched),matchedRepresentation:matched?.kind||null,
  hostingHashMatchesServedBytes:typeof hostingHash==='string'&&hostingHash===compressedLive,
  liveSha256:sha(liveBytes),gitBlobSha256:sha(baseBytes),
  hostingHash:hostingHash||null,compressedLiveSha256:compressedLive,
  reviewedVariants:variants.map(v=>({representation:v.kind,sha256:sha(v.bytes),compressedSha256:sha(zlib.gzipSync(v.bytes,{level:9}))})),
  pass:Boolean(matched)&&hostingHash===compressedLive};
}
async function main(){
 const status=git('status','--porcelain','--untracked-files=no').toString().trim();
 if(status)throw Error('Tracked checkout changes detected. Use a clean release checkout.');
 const head=git('rev-parse','HEAD').toString().trim();
 const ancestor=git('merge-base',BASE_COMMIT,head).toString().trim();
 if(ancestor!==BASE_COMMIT)throw Error('Unexpected candidate ancestry.');
 const cli=await connect(),{Client}=require('firebase-tools/lib/apiv2');
 const functions=new Client({urlPrefix:'https://cloudfunctions.googleapis.com',apiVersion:'v2'});
 const run=new Client({urlPrefix:'https://run.googleapis.com',apiVersion:'v2'});
 const get=async(client,p)=>(await client.request({method:'GET',path:p,timeout:30000})).body;
 const fn=await get(functions,'/projects/'+PROJECT+'/locations/us-central1/functions/teyzaMobile');
 const service=fn.serviceConfig?.service;
 if(service!=='projects/'+PROJECT+'/locations/us-central1/services/teyzamobile')throw Error('Unexpected production service identity.');
 const live=await get(run,'/'+service);
 const traffic=(live.trafficStatuses||[]).filter(t=>Number(t.percent)>0);
 if(traffic.length!==1||Number(traffic[0].percent)!==100||!traffic[0].revision)throw Error('Production traffic is split or cannot be independently verified.');
 const revision=traffic[0].revision.split('/').at(-1);
 const r=await cli.hosting('GET','/'+BASE+'/channels/live'),version=versionName(r.release?.version?.name);
 const files=await allFiles(cli,version);
 const matching=[];
 for(const p of allowed){
  const expected=baseline(p);
  const res=await fetch('https://teyza.co.za'+p,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!res.ok)throw Error('Live Admin asset missing: '+p);
  const liveBytes=Buffer.from(await res.arrayBuffer());
  matching.push({path:p,...assessAsset(expected,liveBytes,files.get(p))});
 }
 const healthRes=await fetch('https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaMobile',{cache:'no-store',signal:AbortSignal.timeout(20000)});
 if(!healthRes.ok)throw Error('Production health unavailable.');
 const h=await healthRes.json();
 const healthOk=h.ok===true&&h.version==='3.26.0'&&h.adminAcquisitionOnlyUsers===true&&h.adminInactivitySession===true&&h.adminSessionRequired===true;
 const exactRevision=revision===EXPECTED_REVISION;
 console.log(JSON.stringify({project:PROJECT,candidateCommit:head,baseCommit:BASE_COMMIT,expectedRevision:EXPECTED_REVISION,actualRevision:revision,exactRevision,hostingVersion:version,hostingFileCount:files.size,managedAssets:matching,healthOk,scope:'READ_ONLY',deployAuthorized:false},null,2));
 if(!exactRevision||!healthOk||matching.some(v=>!v.pass))throw Error('Production does not match the pinned baseline. Reconcile before deployment.');
 console.log('Read-only baseline checks passed. Independent CI, source provenance, deployed rules, staging and rollback review are still required. No production changes made.');
}
if(require.main===module)main().catch(e=>{console.error('Registration preflight stopped: '+e.message);process.exitCode=1;});

module.exports={assessAsset};
