'use strict';
// Operator-authorised national complimentary listing launch. Source-only
// backend update, one terms-page Hosting overlay, one campaign control.
// No message sends, billing enrollment, account creation or payment calls.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process'),zlib=require('node:zlib');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath,archiveFiles}=require('./nbc-team-deployment-preview.cjs');
const {stableFunction,stableRun,stableHealth,currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {versionName,allFiles,preserved}=require('./hosting-patch.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {commercialControlChecks,NATIONAL_SENDERS,readWithRetry}=require('./nbc-commercial-launch-preflight.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite'),P=require('../../services/teyza-mobile-v39/nbc-pilot-access'),N=require('../../services/teyza-mobile-v39/nbc-management');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='services/teyza-mobile-v39/',BASE='28c2b7cc6e171e34f0f46390f4af8caf40ac8d18',CANDIDATE='9e48cb4dee3a4def2a0aef68054517a820c984a9';
const REGION='projects/'+PROJECT+'/locations/us-central1',DB='projects/'+PROJECT+'/databases/(default)/documents',FN=REGION+'/functions/teyzaMobile',HOST='sites/'+PROJECT+'/versions/8a7772185964f4c9',RULE='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63',MAX=64*1024*1024;
const FOLDER=path.join(ROOT,'complimentary-listing-launch-'+CANDIDATE.slice(0,12)),JOURNAL=path.join(FOLDER,'deployment.json'),TERMS_JOURNAL=path.join(FOLDER,'terms-publication.json'),ACTIVATION=path.join(FOLDER,'campaign-activation.json'),TERMS_PATH='/business-listing.html';
const must=(ok,m)=>{if(!ok)throw Error(m);},sha=b=>crypto.createHash('sha256').update(b).digest('hex'),canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x),same=(a,b)=>canon(a)===canon(b),digest=v=>sha(canon(v));
const val=d=>d?decode({mapValue:{fields:d.fields}}):null;
const git=(...args)=>execFileSync('git',args,{cwd:ROOT,maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
const load=p=>JSON.parse(fs.readFileSync(path.isAbsolute(p)?p:path.join(ROOT,p),'utf8'));
const save=(file,record,first=false)=>fs.writeFileSync(file,JSON.stringify(record,null,2),{mode:0o600,...(first?{flag:'wx'}:{})});
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const email=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const sourceChanges=['nbc-registration-invite.js','nbc-registration-invite.test.js','operations.test.js'].map(n=>SOURCE+n).sort();
function encode(v){
 if(typeof v==='boolean')return {booleanValue:v};
 if(typeof v==='string')return {stringValue:v};
 if(Number.isSafeInteger(v))return {integerValue:String(v)};
 if(Array.isArray(v))return {arrayValue:{values:v.map(encode)}};
 if(v&&typeof v==='object')return {mapValue:{fields:Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)]))}};
 throw Error('Unexpected acceptance value.');
}
function sourcePatch(storageSource){
 must(storageSource&&typeof storageSource.bucket==='string'&&/^[a-z0-9][a-z0-9._-]{2,222}$/.test(storageSource.bucket)&&typeof storageSource.object==='string'&&storageSource.object.length>0,'Invalid upload storage source.');
 return {name:FN,buildConfig:{source:{storageSource}}};
}
function entries(commit){
 const files=new Map();
 for(const row of git('ls-tree','-r','-z',commit,'--',SOURCE).toString().split('\0').filter(Boolean)){
  const m=/^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(row);must(m&&m[2].startsWith(SOURCE),'Unexpected source mode.');
  const n=m[2].slice(SOURCE.length);must(sourcePath(n)&&!files.has(n),'Unexpected source path.');files.set(n,git('cat-file','blob',m[1]));
 }
 return archiveFiles(files,'mobile');
}
async function pack(file,files){
 const a=require('archiver')('zip',{zlib:{level:9}}),out=fs.createWriteStream(file,{flags:'wx',mode:0o600});
 const done=new Promise((resolve,reject)=>{out.on('close',resolve);out.on('error',reject);a.on('error',reject);a.on('warning',reject);});a.pipe(out);
 for(const [n,b] of files)a.append(b,{name:n,date:new Date('2026-12-04T00:00:00Z'),mode:0o644});
 await a.finalize();await done;
 const tar=(...args)=>execFileSync('tar',args,{maxBuffer:MAX,stdio:['ignore','pipe','pipe']});
 const names=tar('-tf',file).toString().split(/\r?\n/).filter(Boolean);
 must(names.length===files.size&&new Set(names).size===names.length&&names.every(n=>files.has(n)),'Source archive inventory differs.');
 for(const n of names)must(tar('-xOf',file,n).equals(files.get(n)),'Source archive member differs: '+n);
}
function sameRuntime(a,b){
 const strip=({revision,source,updatedAt,...v})=>v;
 return same(strip(a),strip(b));
}
// Check only legacy/paid controls; the new independent complimentary gate
// is intentionally not part of commercialOfferUnavailable after activation.
function paidControlsClosed(offer,paid){
 const c=commercialControlChecks(offer,paid);
 return c.registrationControlPresent&&c.registrationInvitationsDisabled&&c.listingOfferMapValid&&c.nonClosedOfferFlags.length===0&&!I.offerTerms(offer)&&c.paidRolloutAbsent;
}
function activationWrite(old,paid,at){
 const c=val(old);
 must(old?.updateTime&&paidControlsClosed(c,paid)&&!c?.complimentaryListing,'Existing complimentary control or paid rollout requires review.');
 const offer={...I.OFFER,...I.MASTER_ARTWORK,enabled:true,termsVersion:I.COMPLIMENTARY_TERMS,termsPublished:true,artworkApproved:true,claimLinkPublished:true,shortLinksPublished:true,startsAt:at};
 must(I.directReady({...c,complimentaryListing:offer})&&paidControlsClosed({...c,complimentaryListing:offer},paid),'Complimentary activation policy failed.');
 return {offer,write:{update:{name:DB+'/'+I.CONTROL,fields:{complimentaryListing:encode(offer)}},updateMask:{fieldPaths:['complimentaryListing']},currentDocument:{updateTime:old.updateTime}}};
}
async function main(){
 must(process.argv.length===3&&process.argv[2]==='--activate-complimentary-campaign','Use --activate-complimentary-campaign.');
 must(PROJECT==='business-lift-3c19c','Wrong project.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected Firebase override: '+k);
 must(!git('status','--porcelain','--untracked-files=no').toString().trim(),'Tracked checkout changes present.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(git('merge-base',CANDIDATE,head).toString().trim()===CANDIDATE&&git('diff','--name-only',CANDIDATE,head).toString().split(/\r?\n/).filter(Boolean).every(n=>['tools/admin-release/complimentary-listing-launch.cjs','tools/admin-release/complimentary-listing-launch.test.cjs','scripts/check_app_first_website.py','tools/admin-release/publish-commercial-terms.test.cjs'].includes(n)),'Reviewed runtime changed.');
 must(same(git('diff','--name-only',BASE,CANDIDATE,'--',SOURCE).toString().split(/\r?\n/).filter(Boolean).sort(),sourceChanges),'Unexpected reviewed backend source changes.');
 const prior=load('google-places-outreach-release-28c2b7cc6e17/deployment.json'),final=load('paid-listing-final-infrastructure-8e0a85c522d2/deployment.json'),terms=load('commercial-terms-release-3d3633e1b200/publication.json'),repair=load('admin-shell-login-repair-8e0a85c522d2.json');
 must(prior.status==='OUTREACH_BACKEND_DEPLOYED_VERIFIED'&&prior.project===PROJECT&&prior.sourceCommit===BASE&&prior.after?.revision==='teyzamobile-00072-qux'&&final.status==='PAID_LISTING_INFRASTRUCTURE_LIVE_DISABLED_VERIFIED'&&final.project===PROJECT&&final.sourceCommit==='8e0a85c522d2efc852bebf06bd7b4dacb5e76b9c'&&final.publicCampaignEnabled===false&&final.paidCheckoutEnabled===false&&terms.status==='COMMERCIAL_TERMS_PUBLISHED_VERIFIED'&&repair.status==='ADMIN_SHELL_REPAIRED_AND_VERIFIED'&&repair.original===final.liveHosting&&repair.candidate===HOST,'Verified production release journals required.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const make=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fn=make('https://cloudfunctions.googleapis.com','v2'),run=make('https://run.googleapis.com','v2'),rules=make('https://firebaserules.googleapis.com'),fire=make('https://firestore.googleapis.com'),auth=make('https://identitytoolkit.googleapis.com'),scheduler=make('https://cloudscheduler.googleapis.com');
 const req=(client,method,p,body,queryParams)=>client.request({method,path:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const get=(c,p,q)=>q?.transaction?req(c,'GET',p,undefined,q):readWithRetry('Production metadata '+(p.startsWith(DB)?'Firestore':p.split('/').slice(-1)[0]),()=>req(c,'GET',p,undefined,q));
 const maybe=async(c,p,q)=>{try{return await get(c,p,q);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const read=(p,tx)=>maybe(fire,DB+'/'+p,tx?{transaction:tx}:undefined);
 const controls=[I.CONTROL,P.CONTROL,N.SENDER_CONTROL,'teyzaEnhancedListingControl/rollout'];
 let expectedHost=HOST;
 if(fs.existsSync(TERMS_JOURNAL)){const saved=load(TERMS_JOURNAL);must(saved.status==='COMPLIMENTARY_TERMS_PUBLISHED_VERIFIED'&&saved.prior===HOST,'Existing terms publication is uncertain. Inspect its journal.');expectedHost=versionName(saved.candidate);}
 async function protectedState(){
  const [docs,rel,channel]=await Promise.all([Promise.all(controls.map(p=>read(p))),get(rules,'projects/'+PROJECT+'/releases/cloud.firestore'),cli.hosting('GET','/sites/'+PROJECT+'/channels/live')]);
  must(paidControlsClosed(val(docs[0]),val(docs[3])),'Legacy commercial or paid enrollment controls changed.');
  if(!fs.existsSync(ACTIVATION))must(!val(docs[0])?.complimentaryListing,'Complimentary control exists before verified activation.');
  must(P.hasTeam(val(docs[1]))&&P.available(val(docs[1])),'Reviewed NBC team unavailable.');
  must(rel.rulesetName===terms.after.rules&&sha(ruleBytes(await get(rules,rel.rulesetName)))===RULE,'Security rules changed.');
  must(versionName(channel.release?.version?.name)===expectedHost,'Live Hosting changed.');
  const [b,r]=await Promise.all([get(fire,DB+'/teyzaEnhancedListingBilling',{pageSize:1}),get(fire,DB+'/teyzaEnhancedListingReferences',{pageSize:1})]);
  must(!(b.documents||[]).length&&!(r.documents||[]).length,'Existing enhanced billing or payment records require review.');
  const job=await get(scheduler,final.scheduler.name);
  must(final.scheduler.status==='CLOSED_RUNTIME_VERIFIED'&&job.httpTarget?.oidcToken?.serviceAccountEmail,'Existing private payment scheduler differs.');
  // Exclude volatile scheduler run times/status. Keep schedule and target.
  return {controls:digest(docs),hosting:expectedHost,rules:rel.rulesetName,workerSchedule:digest({name:job.name,schedule:job.schedule,timeZone:job.timeZone,httpTarget:job.httpTarget,retryConfig:job.retryConfig,attemptDeadline:job.attemptDeadline,state:job.state})};
 }
 async function inventory(){
  let token,rows=[],pages=0;do{
   const r=await get(fn,'projects/'+PROJECT+'/locations/-/functions',{pageSize:100,...(token?{pageToken:token}:{})});
   must(!r.unreachable?.length&&Array.isArray(r.functions)&&++pages<=20,'Function inventory incomplete.');
   rows.push(...r.functions.map(f=>[f.name,f.updateTime,f.state]));token=r.nextPageToken;
  }while(token);
  must(rows.length===50&&new Set(rows.map(x=>x[0])).size===50,'Expected reviewed 50-function inventory.');
  return rows.sort((a,b)=>a[0].localeCompare(b[0]));
 }
 async function immutableBytes(s){
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));u.search=new URLSearchParams({alt:'media',generation:String(s.generation)});
  const res=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
  must(res.ok&&res.body,'Live immutable source unavailable.');
  let size=0,parts=[];for await(const b of res.body){size+=b.length;must(size<=MAX,'Archive exceeds limit.');parts.push(Buffer.from(b));}
  must(size>0,'Empty source archive.');return Buffer.concat(parts);
 }
 async function health(){
  const u='https://us-central1-'+PROJECT+'.cloudfunctions.net/teyzaMobile';
  const res=await fetch(u,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});must(res.ok,'Backend health failed.');
  const h=await res.json();must(h.ok===true&&h.version==='3.26.0'&&h.adminUsers===true&&h.adminAcquisitionOnlyUsers===true&&h.adminSessionRequired===true,'Backend readiness differs.');
  for(const action of ['ops_acquisition_list','ops_acquisition_listing_invitation','seller_account_read','enhanced_listing_checkout']){
   const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,data:{}}),redirect:'error',signal:AbortSignal.timeout(30000)});
   must(r.status===401,'Unauthenticated action not denied: '+action);
  }
  return digest(stableHealth(h));
 }
 async function snapshot(){
  const f=await get(fn,FN),source=sourceIdentity(f,'teyzaMobile'),service=f.serviceConfig.service;
  must(service===REGION+'/services/teyzamobile','Unexpected API service.');
  const r=await get(run,service),all=await inventory();
  return {revision:currentRevision(r),source,updatedAt:f.updateTime,config:digest(stableFunction(f)),runtime:digest(stableRun(r)),iam:digest(policySnapshot(await get(run,service+':getIamPolicy',{'options.requestedPolicyVersion':3}))),invokerIamDisabled:r.invokerIamDisabled===true,protected:await protectedState(),unrelatedFunctions:digest(all.filter(x=>x[0]!==FN)),health:await health()};
 }
 console.log('VERIFY previous successful release and closed paid enrollment');
 let record;
 if(fs.existsSync(JOURNAL)){
  record=load(JOURNAL);
  must(record.status==='COMPLIMENTARY_BACKEND_DEPLOYED_VERIFIED'&&record.sourceCommit===CANDIDATE&&record.project===PROJECT,'Existing deployment is uncertain. Inspect journal; never repeat source patch.');
  const live=await snapshot();
  for(const k of ['revision','source','updatedAt','config','runtime','iam','invokerIamDisabled','unrelatedFunctions'])must(same(live[k],record.after[k]),'Verified deployment changed: '+k);
  must(sha(await immutableBytes(live.source))===record.candidateArchiveSha256,'Deployed source archive differs.');
 }else{
  must(!fs.existsSync(FOLDER),'Release folder exists without a verified journal; inspect before retry.');
  const live=await snapshot();
  for(const k of ['revision','source','updatedAt','config','runtime','iam','invokerIamDisabled'])must(same(live[k],prior.after[k]),'Original API differs: '+k);
  const oldBytes=await immutableBytes(live.source);must(sha(oldBytes)===prior.candidateArchiveSha256,'Original API archive differs.');
  fs.mkdirSync(FOLDER);fs.writeFileSync(path.join(FOLDER,'rollback-mobile.zip'),oldBytes,{flag:'wx',mode:0o600});
  const target=path.join(FOLDER,'mobile.zip');await pack(target,entries(CANDIDATE));const bytes=fs.readFileSync(target);
  record={status:'COMPLIMENTARY_ARCHIVE_VERIFIED',project:PROJECT,sourceCommit:CANDIDATE,before:live,candidateArchiveSha256:sha(bytes),rollbackArchiveSha256:sha(oldBytes),messagesSent:0,paymentsInitiated:0};save(JOURNAL,record,true);
  console.log('UPLOAD exact reviewed source; teyzaMobile only');
  const upload=await req(fn,'POST',REGION+'/functions:generateUploadUrl',{environment:'GEN_2'}),u=new URL(upload.uploadUrl||'');
  must(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com')),'Unexpected upload destination.');
  must((await fetch(u,{method:'PUT',headers:{'Content-Type':'application/zip'},body:bytes,redirect:'error',signal:AbortSignal.timeout(180000)})).ok,'Source upload failed.');
  must(same(await snapshot(),live),'Production changed before source update.');
  record.status='COMPLIMENTARY_SOURCE_UPDATE_STARTED';save(JOURNAL,record);
  let op=await req(fn,'PATCH',FN,sourcePatch(upload.storageSource),{updateMask:'buildConfig.source'});
  must(typeof op.name==='string'&&op.name.startsWith(REGION+'/operations/'),'Unexpected source update operation.');
  record.operation=op.name;save(JOURNAL,record);const began=Date.now();
  while(!op.done){must(Date.now()-began<25*60*1000,'Operation pending; inspect journal.');await new Promise(r=>setTimeout(r,5000));op=await get(fn,op.name);}
  must(!op.error,'Source update failed; inspect journal.');
  const after=await snapshot();record.operationAfter=after;save(JOURNAL,record);
  must(after.revision!==live.revision&&!same(after.source,live.source)&&sameRuntime(live,after)&&sha(await immutableBytes(after.source))===record.candidateArchiveSha256,'Source or protected-state readback differs.');
  record.after=after;record.status='COMPLIMENTARY_BACKEND_DEPLOYED_VERIFIED';save(JOURNAL,record);
 }
 console.log(JSON.stringify({status:record.status,revision:record.after.revision,sourceCommit:CANDIDATE,otherFunctionsUnchanged:49,paidEnrollmentEnabled:false},null,2));
 // Publish only the truthful complimentary terms; preserve the remaining
 // 178 live Hosting files, existing aliases, rewrites and headers.
 const termsRaw=git('show',CANDIDATE+':web/app-first/public/business-listing.html'),termsZip=zlib.gzipSync(termsRaw,{level:9}),termsHash=sha(termsZip),termsPlain=sha(termsRaw);
 must(termsRaw.includes(Buffer.from(I.COMPLIMENTARY_TERMS))&&termsRaw.includes(Buffer.from('New paid checkout is not yet open')),'Complimentary terms differ.');
 async function publicTerms(){
  const r=await fetch('https://teyza.co.za'+TERMS_PATH,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(60000)});
  must(r.ok&&sha(Buffer.from(await r.arrayBuffer()))===termsPlain,'Published complimentary terms differ.');
 }
 if(fs.existsSync(TERMS_JOURNAL)){
  const j=load(TERMS_JOURNAL);
  must(j.status==='COMPLIMENTARY_TERMS_PUBLISHED_VERIFIED'&&j.sourceCommit===CANDIDATE&&j.termsSha256===termsPlain&&j.candidate===expectedHost,'Terms journal differs.');
  await publicTerms();
 }else{
  const before=await snapshot(),old=await allFiles(cli,HOST),config=async v=>(await cli.hosting('GET','/'+v)).config||{},oldConfig=await config(HOST);
  must(old.size===179&&old.has(TERMS_PATH),'Expected original Hosting inventory.');
  must(!val(await read(I.CONTROL)).complimentaryListing,'Campaign control already exists before terms publication.');
  const managed=new Map([[TERMS_PATH,{hash:termsHash}]]),j={status:'TERMS_CLONE_STARTED',project:PROJECT,sourceCommit:CANDIDATE,prior:HOST,termsSha256:termsPlain,termsGzipSha256:termsHash};save(TERMS_JOURNAL,j,true);
  console.log('PUBLISH updated complimentary terms page only');
  let op=await cli.hosting('POST','/sites/'+PROJECT+'/versions:clone',{sourceVersion:HOST,finalize:false});
  must(op.name,'Hosting clone operation missing.');j.operation=op.name;save(TERMS_JOURNAL,j);
  const began=Date.now();while(!op.done){must(Date.now()-began<300000,'Hosting clone pending; inspect journal.');await new Promise(r=>setTimeout(r,1000));op=await cli.hosting('GET','/'+op.name.replace(/^\/+/,''));}
  must(!op.error,'Hosting clone failed.');const candidate=versionName(op.response?.name);j.candidate=candidate;save(TERMS_JOURNAL,j);
  const uploaded=await cli.hosting('POST','/'+candidate+':populateFiles',{files:{[TERMS_PATH]:termsHash}});
  for(const h of uploaded.uploadRequiredHashes||[]){must(h===termsHash,'Unexpected upload request.');await cli.upload(uploaded.uploadUrl+'/'+h,termsZip);}
  preserved(old,await allFiles(cli,candidate),managed);must(same(await config(candidate),oldConfig),'Hosting config changed.');
  await cli.hosting('PATCH','/'+candidate,{status:'FINALIZED'},{updateMask:'status'});
  preserved(old,await allFiles(cli,candidate),managed);must(same(await config(candidate),oldConfig),'Finalized Hosting config differs.');
  must(same(before,await snapshot()),'Production changed before terms publication.');
  j.status='TERMS_PUBLICATION_STARTED';save(TERMS_JOURNAL,j);
  await cli.hosting('POST','/sites/'+PROJECT+'/channels/live/releases',{message:'Complimentary NBC listing terms; paid enrollment remains closed'},{versionName:candidate});
  expectedHost=candidate;
  const after=await snapshot();must(same(after,{...before,protected:{...before.protected,hosting:candidate}}),'Protected state changed during publication.');
  await publicTerms();j.status='COMPLIMENTARY_TERMS_PUBLISHED_VERIFIED';save(TERMS_JOURNAL,j);
 }
 console.log('COMPLIMENTARY_TERMS_PUBLISHED_VERIFIED');
 // Verify at least one currently authorised existing sender. An unavailable
 // email consultant is reported, never a prerequisite for WhatsApp launch.
 const initial=await Promise.all(controls.map(p=>read(p))),control=val(initial[0]),scope=val(initial[1]),senders=val(initial[2]),ids=P.pilotIds(scope);
 must(paidControlsClosed(control,val(initial[3]))&&P.hasTeam(scope)&&P.available(scope)&&ids?.length>0,'NBC team or paid controls changed.');
 if(fs.existsSync(ACTIVATION)){
  const j=load(ACTIVATION);
  must(j.status==='COMPLIMENTARY_CAMPAIGN_ACTIVE'&&j.sourceCommit===CANDIDATE&&same(control.complimentaryListing,j.offer)&&I.directReady(control),'Existing activation uncertain or changed; reconcile rather than repeat.');
  console.log(JSON.stringify({status:j.status,revision:record.after.revision,hosting:expectedHost,publicComplimentaryCampaignEnabled:true,paidEnrollmentEnabled:false,productionControlWrites:0,messagesSent:0,paymentsInitiated:0},null,2));return;
 }
 must(!control.complimentaryListing,'Previous complimentary activation exists; inspect before retry.');
 const rows=(await req(auth,'POST','projects/'+PROJECT+'/accounts:lookup',{localId:ids},{fields:'users(localId,email,emailVerified,disabled,customAttributes)'})).users||[];
 must(rows.length===ids.length&&new Set(rows.map(u=>u.localId)).size===ids.length&&rows.every(u=>ids.includes(u.localId)),'Approved NBC directory incomplete.');
 const consultants=[];
 for(const u of rows){
  const uid=u.localId,profileDoc=await read(P.ROOT+'/'+uid),provisionDoc=await read(P.PROVISION+'/'+uid),profile=val(profileDoc),claims=JSON.parse(u.customAttributes||'{}');
  if(u.disabled===true||u.emailVerified!==true||!P.onboarding(claims)||!P.approved(uid,profile,val(provisionDoc),scope))continue;
  const sender=N.manualSenderView(senders,uid);
  const whatsapp=sender?.active===true&&sender.pilotEnabled===true&&NATIONAL_SENDERS.includes(sender.sender);
  const companyEmail=email(u.email)&&u.email.toLowerCase().endsWith('@teyza.co.za');
  consultants.push({uid,profileDoc,provisionDoc,displayName:profile.displayName||'NBC',provinces:profile.provinces,whatsapp,companyEmail});
 }
 must((senders?.entries||[]).every(e=>NATIONAL_SENDERS.includes(e.sender)&&(!e.active||consultants.some(c=>c.uid===e.uid&&c.whatsapp))),'Review invalid active or outside-pool company WhatsApp allocations.');
 must(consultants.some(c=>c.whatsapp||c.companyEmail),'No currently authorised NBC communication channel.');
 const verified=await snapshot();
 for(const k of ['revision','source','updatedAt','config','runtime','iam','invokerIamDisabled','unrelatedFunctions'])must(same(verified[k],record.after[k]),'Verified backend changed: '+k);
 const tx=(await req(fire,'POST',DB+':beginTransaction',{options:{readWrite:{}}})).transaction;
 must(typeof tx==='string'&&tx.length>0,'Transaction unavailable.');
 let attempted=false;
 try{
  const fresh=await Promise.all(controls.map(p=>read(p,tx)));
  must(same(initial,fresh)&&paidControlsClosed(val(fresh[0]),val(fresh[3])),'Campaign or team controls changed before activation.');
  for(const c of consultants)must(same(await read(P.ROOT+'/'+c.uid,tx),c.profileDoc)&&same(await read(P.PROVISION+'/'+c.uid,tx),c.provisionDoc),'NBC allocation changed before activation.');
  const {offer,write}=activationWrite(fresh[0],val(fresh[3]),Date.now());
  const j={status:'COMPLIMENTARY_ACTIVATION_PENDING',project:PROJECT,sourceCommit:CANDIDATE,revision:record.after.revision,hosting:expectedHost,priorUpdateTime:fresh[0].updateTime,offer};save(ACTIVATION,j,true);
  attempted=true;
  // Exactly one field on the existing registration-invitations document.
  await req(fire,'POST',DB+':commit',{transaction:tx,writes:[write]});
  const after=val(await read(I.CONTROL));
  must(same(after,{...control,complimentaryListing:offer})&&paidControlsClosed(after,val(await read(controls[3])))&&I.directReady(after),'Campaign readback differs. Inspect journal before retry.');
  j.status='COMPLIMENTARY_CAMPAIGN_ACTIVE';save(ACTIVATION,j);
  console.log(JSON.stringify({status:j.status,revision:record.after.revision,sourceCommit:CANDIDATE,hosting:expectedHost,publicComplimentaryCampaignEnabled:true,offerValueCents:118800,complimentaryMonths:12,voucherExpiryDays:14,paidEnrollmentEnabled:false,legacyReferralFlagChanged:false,originalPilotsUnchanged:true,approvedConsultants:consultants.length,authorisedWhatsAppConsultants:consultants.filter(c=>c.whatsapp).length,authorisedEmailConsultants:consultants.filter(c=>c.companyEmail).length,operationalChannels:consultants.map(({displayName,provinces,whatsapp,companyEmail})=>({displayName,provinces,whatsapp,companyEmail})),productionControlWrites:1,messagesSent:0,paymentsInitiated:0},null,2));
 }catch(e){if(!attempted){try{await req(fire,'POST',DB+':rollback',{transaction:tx});}catch{}}throw e;}
}
module.exports={paidControlsClosed,activationWrite,sourcePatch,sameRuntime};
if(require.main===module)main().catch(e=>{console.error('Complimentary campaign stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; inspect the named release journal before retrying an uncertain operation.');process.exitCode=1;});
