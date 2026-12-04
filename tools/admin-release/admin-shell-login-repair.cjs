'use strict';
// Repairs only the reviewed Admin HTML aliases and their static dependencies.
// No Firebase Auth, Firestore, Cloud Functions, billing or campaign changes.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {aliases,assets,allFiles,versionName,preserved}=require('./hosting-patch.cjs');
const {currentRevision,ruleBytes,stableFunction,stableRun}=require('./nbc-registration-deploy.cjs');
const {sourceIdentity}=require('./nbc-team-deployment-preview.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const ROOT=path.resolve(__dirname,'../..'),APP='8e0a85c522d2efc852bebf06bd7b4dacb5e76b9c';
const SITE='sites/'+PROJECT,REGION='projects/'+PROJECT+'/locations/us-central1';
const ORIGIN='https://teyza.co.za',RULE='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const digest=v=>sha(canon(v)),same=(a,b)=>canon(a)===canon(b),must=(v,m)=>{if(!v)throw Error(m);};
const load=p=>JSON.parse(fs.readFileSync(path.join(ROOT,p),'utf8'));
const git=p=>execFileSync('git',['show',APP+':web/teyza-admin/public/'+p],{cwd:ROOT,maxBuffer:64*1024*1024,stdio:['ignore','pipe','pipe']});
const inputs=['teyzaNbcControl/registrationInvitations','teyzaNbcControl/scope','teyzaNbcControl/manualSenders','teyzaEnhancedListingControl/rollout'];
function ids(html){return new Set([...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)].map(m=>m[1]));}
function missingResetIds(html,js){
 const loop=js.match(/for\s*\(const id of \[([^\]]+)\]\)\s*set\(id,/);
 must(loop,'Could not identify workspace reset fields; inspect live code.');
 const required=[...loop[1].matchAll(/['"]([^'"]+)['"]/g)].map(m=>m[1]);
 must(required.length>=9&&required.includes('sellerTitle'),'Unexpected workspace reset contract.');
 const present=ids(html);
 return required.filter(id=>!present.has(id));
}
function reviewedFiles(){
 const files=new Map();
 for(const p of [...aliases,...assets]){
  const source=aliases.includes(p)?'admin.html':p.slice(1),raw=git(source),bytes=zlib.gzipSync(raw,{level:9});
  files.set(p,{raw,bytes,hash:sha(bytes),plain:sha(raw)});
 }
 const html=files.get('/admin.html').raw.toString('utf8'),js=files.get('/js/teyza-app-admin.js').raw.toString('utf8');
 must(ids(html).has('sellerVoucher')&&missingResetIds(html,js).length===0,'Reviewed page is not compatible with workspace reset.');
 must(/src="\/js\/teyza-app-admin\.js\?v=20261203-account-invite-status-v8"/.test(html),'Unexpected reviewed Admin entry version.');
 return files;
}
async function main(){
 const [mode,confirm]=process.argv.slice(2);
 must(mode==='--check'&&process.argv.length===3||mode==='--publish'&&confirm==='--confirm-reviewed-admin-shell-only'&&process.argv.length===4,'Use --check or --publish --confirm-reviewed-admin-shell-only.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override: '+k);
 must(PROJECT==='business-lift-3c19c','Wrong Firebase project.');
 const api=load('paid-listing-api-release-8e0a85c522d2/deployment.json'),terms=load('commercial-terms-release-3d3633e1b200/publication.json'),final=load('paid-listing-final-infrastructure-8e0a85c522d2/deployment.json');
 must(api.status==='PAID_LISTING_API_DEPLOYED_DISABLED_VERIFIED'&&api.project===PROJECT&&api.sourceCommit===APP&&api.after?.revision==='teyzamobile-00071-yey','Original verified API journal required.');
 must(terms.status==='COMMERCIAL_TERMS_PUBLISHED_VERIFIED'&&terms.after?.hosting===final.oldHosting,'Original terms publication required.');
 must(final.status==='PAID_LISTING_INFRASTRUCTURE_LIVE_DISABLED_VERIFIED'&&final.project===PROJECT&&final.sourceCommit===APP&&final.apiRevision===api.after.revision&&final.liveHosting==='sites/business-lift-3c19c/versions/b2f7b5402ead0d10'&&final.publicCampaignEnabled===false&&final.paidCheckoutEnabled===false,'Original verified closed release required.');
 const files=reviewedFiles(),cli=await connect(),{Client}=require('firebase-tools/lib/apiv2');
 const get=(prefix,apiVersion,p,q)=>new Client({urlPrefix:prefix,apiVersion}).request({method:'GET',path:p,queryParams:q,timeout:90000,skipLog:{reqBody:true,resBody:true}}).then(r=>r.body);
 const fire=async p=>{try{return await get('https://firestore.googleapis.com','v1','/projects/'+PROJECT+'/databases/(default)/documents/'+p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const live=async()=>versionName((await cli.hosting('GET','/'+SITE+'/channels/live')).release?.version?.name);
 const config=async v=>(await cli.hosting('GET','/'+v)).config||{};
 async function protection(){
  const f=await get('https://cloudfunctions.googleapis.com','v2','/'+REGION+'/functions/teyzaMobile');
  const service=f.serviceConfig.service,r=await get('https://run.googleapis.com','v2','/'+service);
  const a=api.after,iam=digest(policySnapshot(await get('https://run.googleapis.com','v2','/'+service+':getIamPolicy',{'options.requestedPolicyVersion':3})));
  must(currentRevision(r)===a.revision&&same(sourceIdentity(f,'teyzaMobile'),a.source)&&f.updateTime===a.updatedAt&&digest(stableFunction(f))===a.config&&digest(stableRun(r))===a.runtime&&iam===a.iam&&(r.invokerIamDisabled===true)===a.invokerIamDisabled,'API source/configuration/security changed.');
  const rel=await get('https://firebaserules.googleapis.com','v1','/projects/'+PROJECT+'/releases/cloud.firestore');
  must(rel.rulesetName===terms.after.rules&&sha(ruleBytes(await get('https://firebaserules.googleapis.com','v1','/'+rel.rulesetName)))===RULE,'Rules changed.');
  const docs=await Promise.all(inputs.map(fire));
  must(digest(docs)===terms.after.controlDigest,'Protected campaign or NBC control changed.');
  return {revision:a.revision,rules:rel.rulesetName,controls:digest(docs)};
 }
 async function raw(p){
  const u=new URL(p,ORIGIN);
  must(u.origin===ORIGIN,'Unexpected public asset origin.');
  u.searchParams.set('adminShellVerify',String(Date.now()));
  const r=await fetch(u,{cache:'no-store',redirect:'follow',signal:AbortSignal.timeout(30000)});
  must(r.ok&&new URL(r.url).origin===ORIGIN,'Public asset unavailable: '+u.pathname);
  const b=Buffer.from(await r.arrayBuffer());must(b.length>0&&b.length<=32*1024*1024,'Unexpected public asset length: '+u.pathname);
  return b;
 }
 const original=await live();
 must(original===final.liveHosting,'A different release is live; do not overwrite it.');
 const [before,old,conf,protect]=await Promise.all([allFiles(cli,original),allFiles(cli,final.oldHosting),config(original),protection()]);
 must(before.size===179&&old.size===177&&[...old].every(([p,h])=>before.get(p)===h)&&digest(conf)===terms.config,'Reviewed Hosting inventory/configuration changed.');
 must([...files.keys()].every(p=>before.has(p)),'Reviewed Admin dependency missing from Hosting manifest.');
 const currentHtml=(await raw('/admin')).toString('utf8');
 const mainSrc=currentHtml.match(/src=["'](\/js\/teyza-app-admin\.js(?:\?[^"']*)?)["']/)?.[1];
 must(mainSrc,'Live Admin entry script not found.');
 const currentJs=(await raw(mainSrc)).toString('utf8');
 const missing=missingResetIds(currentHtml,currentJs);
 const rows=await Promise.all([...files].map(async([p,f])=>({path:p,matches:sha(await raw(p))===f.plain})));
 const changed=new Map(rows.filter(r=>!r.matches).map(r=>[r.path,files.get(r.path)]));
 const routeMatches=sha(Buffer.from(currentHtml))===files.get('/admin.html').plain;
 const report={status:changed.size?'ADMIN_SHELL_MISMATCH_CONFIRMED':routeMatches?'ADMIN_SHELL_ALREADY_MATCHES_REVIEWED_SOURCE':'ADMIN_ROUTE_REVIEW_REQUIRED',sourceCommit:APP,verifiedCiRun:47129079684,hosting:original,loadedEntry:mainSrc,missingWorkspaceFields:missing,reviewedFiles:rows.length,changedFiles:[...changed.keys()],preservedFiles:before.size-changed.size,routeMatches,firestoreWrites:0,paymentsInitiated:0,messagesSent:0};
 console.log(JSON.stringify(report,null,2));
 if(mode==='--check'||!changed.size){if(!changed.size&&!routeMatches)process.exitCode=2;return;}
 // Local browser tests exercise both a real synthetic sign-in and the restricted
 // acquisition role using the exact reviewed shell. They never authenticate
 // against production: the harness intercepts Firebase and API requests.
 for(const p of [...aliases.slice(0,1),...assets]){
  const local=fs.readFileSync(path.join(ROOT,'web/teyza-admin/public',p.slice(1)));
  const rawBytes=files.get(p).raw;
  must(sha(local)===sha(rawBytes)||sha(Buffer.from(local.toString('utf8').replace(/\r\n/g,'\n')))===sha(rawBytes),'Local browser fixture differs from approved source: '+p);
 }
 for(const filter of ['Signed-out desktop and phone layouts','Acquisition-only Admin opens its workspace']){
  execFileSync(process.execPath,[path.join(__dirname,'browser.test.cjs')],{cwd:ROOT,env:{...process.env,TEYZA_ADMIN_TEST_FILTER:filter},stdio:'inherit',timeout:180000});
 }
 must(await live()===original&&same(await protection(),protect),'Production changed during browser testing.');
 const journal=path.join(ROOT,'admin-shell-login-repair-8e0a85c522d2.json'),record={...report,status:'PREPARING_ADMIN_SHELL',original,createdAt:new Date().toISOString(),changes:[...changed].map(([p,f])=>({path:p,plainSha256:f.plain,hostingSha256:f.hash}))};
 const save=(first=false)=>fs.writeFileSync(journal,JSON.stringify(record,null,2),{mode:0o600,...(first?{flag:'wx'}:{})});save(true);
 let op=await cli.hosting('POST','/'+SITE+'/versions:clone',{sourceVersion:original,finalize:false});
 must(op.name,'Clone operation missing.');record.operation=op.name;save();
 const began=Date.now();while(!op.done){must(Date.now()-began<300000,'Clone pending; inspect journal.');await new Promise(r=>setTimeout(r,1000));op=await cli.hosting('GET','/'+op.name.replace(/^\/+/,''));}
 must(!op.error,'Hosting clone failed.');const candidate=versionName(op.response?.name);record.candidate=candidate;save();
 const result=await cli.hosting('POST','/'+candidate+':populateFiles',{files:Object.fromEntries([...changed].map(([p,f])=>[p,f.hash]))});
 for(const h of result.uploadRequiredHashes||[]){const f=[...changed.values()].find(f=>f.hash===h);must(f,'Unexpected upload hash.');await cli.upload(result.uploadUrl+'/'+h,f.bytes);}
 async function verify(v){preserved(before,await allFiles(cli,v),changed);must(same(await config(v),conf),'Hosting configuration changed.');}
 await verify(candidate);await cli.hosting('PATCH','/'+candidate,{status:'FINALIZED'},{updateMask:'status'});await verify(candidate);
 must(await live()===original&&same(await protection(),protect),'Production changed before release; no publication.');
 record.status='ADMIN_SHELL_PUBLICATION_STARTED';save();
 await cli.hosting('POST','/'+SITE+'/channels/live/releases',{message:'Synchronize reviewed Admin login HTML and static modules; retain closed campaign and all unrelated files'},{versionName:candidate});
 must(await live()===candidate,'New Hosting version not confirmed; inspect journal.');await verify(candidate);
 const checked=await Promise.all([...files].map(async([p,f])=>sha(await raw(p))===f.plain));
 must(checked.every(Boolean)&&sha(await raw('/admin'))===files.get('/admin.html').plain&&same(await protection(),protect),'Published readback differs; inspect journal before retry or rollback.');
 record.status='ADMIN_SHELL_REPAIRED_AND_VERIFIED';record.completedAt=new Date().toISOString();save();
 console.log(JSON.stringify({status:record.status,hosting:candidate,sourceCommit:APP,changedFiles:[...changed.keys()],preservedFiles:before.size-changed.size,totalWebsiteFiles:before.size,backendUnchanged:true,rulesUnchanged:true,commercialControlsUnchanged:true,firestoreWrites:0,paymentsInitiated:0,messagesSent:0,syntheticLoginTestsPassed:true,liveFilesVerified:checked.length,journal},null,2));
}
if(require.main===module)main().catch(e=>{console.error('Admin shell repair stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; inspect any repair journal before retrying.');process.exitCode=1;});
module.exports={missingResetIds};
