'use strict';
// One-file Hosting repair for the already active restricted voucher pilot.
// Does not write Firestore, deploy a function, generate vouchers, send messages
// or change public campaign or payment controls.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib'),{execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {versionName,allFiles,preserved}=require('./hosting-patch.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {sourceIdentity}=require('./nbc-team-deployment-preview.cjs');
const {currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite'),P=require('../../services/teyza-mobile-v39/nbc-pilot-access');
const ROOT=path.resolve(__dirname,'../..'),BASE='10b36e8e2792c5a3bfc8e9fed23d7d634e92c0bd',HOST='sites/'+PROJECT+'/versions/e2d72a4d3b91c97b';
const MANAGED='/js/teyza-business-acquisition.js',SOURCE='web/teyza-admin/public'+MANAGED;
const DELTA=[SOURCE,'web/teyza-admin/operations.test.mjs','tools/admin-release/manual-voucher-hosting.cjs','docs/TEYZA_MANUAL_VOUCHER_PILOT_20261203.md'];
const DB='projects/'+PROJECT+'/databases/(default)/documents/',REGION='projects/'+PROJECT+'/locations/us-central1';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x),same=(a,b)=>canonical(a)===canonical(b);
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const git=(...a)=>execFileSync('git',a,{cwd:ROOT,maxBuffer:64*1024*1024,stdio:['ignore','pipe','pipe']});
const value=d=>d?decode({mapValue:{fields:d.fields}}):null;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
 const [mode,expected,confirm]=process.argv.slice(2);
 must((mode==='--check'&&process.argv.length===4)||(mode==='--deploy'&&process.argv.length===5&&confirm==='--confirm-one-admin-file')||(mode==='--rollback'&&process.argv.length===5&&confirm==='--confirm-restore-prior-admin'),'Use --check <SHA>, --deploy <SHA> --confirm-one-admin-file or --rollback <SHA> --confirm-restore-prior-admin.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(/^[a-f0-9]{40}$/.test(expected||'')&&head===expected&&!git('status','--porcelain','--untracked-files=no').toString().trim(),'Exact clean checkout required.');
 const changed=git('diff','--name-only',BASE,head).toString().split(/\r?\n/).filter(Boolean);
 must(changed.length===DELTA.length&&DELTA.every(x=>changed.includes(x)),'Unexpected changes beyond the manual voucher UI and local tools.');
 const pilotDir=path.join(ROOT,'voucher-pilot-release-'+BASE.slice(0,12));
 const journal=JSON.parse(fs.readFileSync(path.join(pilotDir,'deployment.json'),'utf8')),activation=JSON.parse(fs.readFileSync(path.join(pilotDir,'pilot-activation.json'),'utf8'));
 must(journal.status==='VOUCHER_PILOT_BACKEND_VERIFIED'&&journal.project===PROJECT&&journal.sourceCommit===BASE&&journal.after?.revision==='teyzamobile-00068-cer'&&journal.after.hosting===HOST&&activation.status==='RESTRICTED_VOUCHER_PILOT_ENABLED'&&activation.publicCampaignEnabled===false,'Verified existing pilot deployment and activation required.');
 const raw=git('show',head+':'+SOURCE),oldRaw=git('show',BASE+':'+SOURCE),bytes=zlib.gzipSync(raw,{level:9}),managed=new Map([[MANAGED,{hash:hash(bytes),bytes}]]);
 must(hash(raw)!==hash(oldRaw),'Manual voucher file has not changed.');
 const folder=path.join(ROOT,'manual-voucher-hosting-'+head.slice(0,12)),preflight=path.join(folder,'preflight.json'),recordPath=path.join(folder,'publication.json');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const client=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fn=client('https://cloudfunctions.googleapis.com','v2'),run=client('https://run.googleapis.com','v2'),fire=client('https://firestore.googleapis.com'),rules=client('https://firebaserules.googleapis.com');
 const get=(c,p)=>c.request({method:'GET',path:'/'+p,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const liveVersion=async()=>versionName((await cli.hosting('GET','/sites/'+PROJECT+'/channels/live')).release?.version?.name);
 async function snapshot(){
  const [f,r,release,control,scope]=await Promise.all([get(fn,REGION+'/functions/teyzaMobile'),get(run,REGION+'/services/teyzamobile'),get(rules,'projects/'+PROJECT+'/releases/cloud.firestore'),get(fire,DB+I.CONTROL),get(fire,DB+P.CONTROL)]);
  const source=sourceIdentity(f,'teyzaMobile'),revision=currentRevision(r),c=value(control),s=value(scope);
  must(revision===journal.after.revision&&same(source,journal.after.source),'Backend changed; no Hosting release.');
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(source.bucket)+'/o/'+encodeURIComponent(source.object));u.search=new URLSearchParams({alt:'media',generation:source.generation});
  const archive=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
  must(archive.ok&&hash(Buffer.from(await archive.arrayBuffer()))===journal.candidateArchiveSha256,'Backend source checksum differs.');
  must(release.rulesetName===journal.after.rules.name&&hash(ruleBytes(await get(rules,release.rulesetName)))===journal.after.rules.sha256,'Firestore rules changed.');
  must(c?.enabled!==true&&c?.listingOffer?.enabled!==true&&c?.listingOffer?.paidListingAvailable!==true&&c?.listingOffer?.claimClientAccepted!==true&&c?.listingOffer?.directInvitationsEnabled!==true,'Public campaign must remain closed.');
  must(c?.acceptancePilot?.id===activation.pilotId&&P.available(s)&&P.hasTeam(s),'Pilot identity or reviewed scope changed.');
  if(mode!=='--rollback')must(I.acceptancePilot(c,Date.now()),'The restricted pilot has expired or closed.');
  return {revision,source,host:await liveVersion(),rules:release.rulesetName,controls:hash(canonical([control,scope]))};
 }
 async function verifyAssets(which){
  for(const a of journal.assets){const res=await fetch('https://teyza.co.za'+a.path,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});must(res.ok&&hash(Buffer.from(await res.arrayBuffer()))===a.expected,'Claim or artwork asset changed: '+a.path);}
  const res=await fetch('https://teyza.co.za'+MANAGED,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
  must(res.ok&&hash(Buffer.from(await res.arrayBuffer()))===hash(which==='new'?raw:oldRaw),'Live Admin file differs.');
 }
 async function config(v){return (await cli.hosting('GET','/'+v)).config||{};}
 const before=await snapshot(),oldMap=await allFiles(cli,HOST),oldConfig=await config(HOST);
 must(oldMap.size===176&&oldMap.has(MANAGED),'Prior Hosting inventory differs.');
 const inventory=map=>hash(canonical([...map].sort(([a],[b])=>a.localeCompare(b))));
 const save=r=>fs.writeFileSync(recordPath,JSON.stringify(r,null,2),{mode:0o600});
 if(mode==='--rollback'){
  const record=JSON.parse(fs.readFileSync(recordPath,'utf8'));
  must(record.status==='MANUAL_VOUCHER_ADMIN_VERIFIED'&&record.sourceCommit===head&&record.prior===HOST&&before.host===record.candidate&&record.candidatePlainSha256===hash(raw),'Only the exact current manual voucher UI can be restored.');
  preserved(oldMap,await allFiles(cli,before.host),managed);must(same(oldConfig,await config(before.host)),'Hosting configuration differs.');
  await verifyAssets('new');must(same(before,await snapshot()),'Production changed before rollback.');
  record.status='RESTORE_STARTED';save(record);
  await cli.hosting('POST','/sites/'+PROJECT+'/channels/live/releases',{message:'Restore prior Admin before manual voucher pilot'},{versionName:HOST});
  const after=await snapshot();must(same(after,{...before,host:HOST}),'Rollback state differs.');await verifyAssets('old');
  record.status='MANUAL_VOUCHER_ADMIN_RESTORED';save(record);console.log(JSON.stringify({status:record.status,hosting:HOST,pilotControlUnchanged:true},null,2));return;
 }
 must(before.host===HOST,'A different Hosting release is live; no overwrite.');
 await verifyAssets('old');
 const report={status:'MANUAL_VOUCHER_ADMIN_PREFLIGHT_VERIFIED',sourceCommit:head,before,hostingFileCount:oldMap.size,manifest:inventory(oldMap),config:hash(canonical(oldConfig)),candidatePlainSha256:hash(raw),priorPlainSha256:hash(oldRaw),candidateGzipSha256:hash(bytes),managedPath:MANAGED,productionWrites:0,messagesSent:0,paymentsInitiated:0};
 if(mode==='--check'){
  must(!fs.existsSync(folder),'Review existing preflight evidence instead of overwriting it.');
  fs.mkdirSync(folder);fs.writeFileSync(preflight,JSON.stringify(report,null,2),{mode:0o600,flag:'wx'});console.log(JSON.stringify(report,null,2));return;
 }
 const prior=JSON.parse(fs.readFileSync(preflight,'utf8'));must(same(prior,report),'Preflight state differs; no deployment.');
 const runs=JSON.parse(execFileSync('gh',['api','-X','GET','repos/Gatcheni2025/Business-lift/actions/runs','-f','head_sha='+head,'-f','event=pull_request','-f','per_page=50'],{cwd:ROOT,encoding:'utf8',maxBuffer:8*1024*1024}));
 must((runs.workflow_runs||[]).some(r=>r.head_sha===head&&r.name==='Teyza operations admin R319'&&r.status==='completed'&&r.conclusion==='success'),'Exact source Admin CI not yet successful.');
 const record={...report,status:'PREPARING_HOSTING',prior:HOST};
 fs.writeFileSync(recordPath,JSON.stringify(record,null,2),{mode:0o600,flag:'wx'});
 let op=await cli.hosting('POST','/sites/'+PROJECT+'/versions:clone',{sourceVersion:HOST,finalize:false});must(op.name,'Hosting clone operation missing.');record.operation=op.name;save(record);
 const started=Date.now();while(!op.done){must(Date.now()-started<300000,'Hosting clone still pending; inspect publication journal.');await delay(1000);op=await cli.hosting('GET','/'+op.name.replace(/^\/+/,''));}
 must(!op.error,'Hosting clone failed.');const candidate=versionName(op.response?.name);record.candidate=candidate;save(record);
 const population=await cli.hosting('POST','/'+candidate+':populateFiles',{files:{[MANAGED]:hash(bytes)}});
 for(const h of population.uploadRequiredHashes||[]){must(h===hash(bytes),'Unexpected requested upload.');await cli.upload(population.uploadUrl+'/'+h,bytes);}
 preserved(oldMap,await allFiles(cli,candidate),managed);must(same(oldConfig,await config(candidate)),'Hosting config differs.');
 await cli.hosting('PATCH','/'+candidate,{status:'FINALIZED'},{updateMask:'status'});
 preserved(oldMap,await allFiles(cli,candidate),managed);must(same(oldConfig,await config(candidate)),'Finalized Hosting config differs.');
 must(same(before,await snapshot()),'Production changed during preparation; no publication.');
 record.status='PUBLICATION_STARTED';save(record);
 await cli.hosting('POST','/sites/'+PROJECT+'/channels/live/releases',{message:'Restricted voucher pilot manual preparation — one Admin JS file'},{versionName:candidate});
 const after=await snapshot();must(same(after,{...before,host:candidate}),'Publication state differs.');
 await verifyAssets('new');preserved(oldMap,await allFiles(cli,candidate),managed);
 record.status='MANUAL_VOUCHER_ADMIN_VERIFIED';record.after=after;save(record);
 console.log(JSON.stringify({status:record.status,hosting:candidate,adminFiles:1,unchangedHostingFiles:oldMap.size-1,backendUnchanged:true,pilotControlUnchanged:true,publicCampaignEnabled:false,messagesSent:0,paymentsInitiated:0,journal:recordPath},null,2));
}
if(require.main===module)main().catch(e=>{console.error('Manual voucher Hosting stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; inspect any publication journal before retrying.');process.exitCode=1;});
