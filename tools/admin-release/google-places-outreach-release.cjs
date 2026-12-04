'use strict';
// Operator-approved exact source-only deployment, then two real consented
// pre-registration acceptance businesses. No live messages or payment calls.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process'),{createInterface}=require('node:readline/promises');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {sourceIdentity,sourcePath,archiveFiles}=require('./nbc-team-deployment-preview.cjs');
const {stableFunction,stableRun,stableHealth,currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {policySnapshot}=require('./nbc-team-final-admin-deploy.cjs');
const {versionName}=require('./hosting-patch.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {closedCommercialControls,NATIONAL_SENDERS,readWithRetry}=require('./nbc-commercial-launch-preflight.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite'),P=require('../../services/teyza-mobile-v39/nbc-pilot-access'),N=require('../../services/teyza-mobile-v39/nbc-management'),Status=require('../../services/teyza-mobile-v39/invitation-status');
const ROOT=path.resolve(__dirname,'../..'),SOURCE='services/teyza-mobile-v39/',BASE='8e0a85c522d2efc852bebf06bd7b4dacb5e76b9c',CANDIDATE='28c2b7cc6e171e34f0f46390f4af8caf40ac8d18';
const REGION='projects/'+PROJECT+'/locations/us-central1',DB='projects/'+PROJECT+'/databases/(default)/documents',FN=REGION+'/functions/teyzaMobile',HOST='sites/'+PROJECT+'/versions/8a7772185964f4c9',RULE='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63',MAX=64*1024*1024;
const FOLDER=path.join(ROOT,'google-places-outreach-release-'+CANDIDATE.slice(0,12)),JOURNAL=path.join(FOLDER,'deployment.json'),ACTIVATION=path.join(FOLDER,'outreach-activation.json');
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
function acceptanceWrite(old,pilot){
 must(old?.updateTime&&closedCommercialControls(val(old),null)&&!val(old)?.outreachAcceptance,'Existing outreach control or public activation requires review.');
 must(I.outreachPilots({...val(old),outreachAcceptance:pilot},pilot.startsAt).length===2,'Exactly two distinct valid acceptance entries required.');
 return {update:{name:DB+'/'+I.CONTROL,fields:{outreachAcceptance:encode(pilot)}},updateMask:{fieldPaths:['outreachAcceptance']},currentDocument:{updateTime:old.updateTime}};
}
async function main(){
 const mode=process.argv[2];
 must(process.argv.length===3&&['--deploy-and-enable','--deploy-only','--enable-only'].includes(mode),'Use --deploy-and-enable, --deploy-only or --enable-only.');
 must(PROJECT==='business-lift-3c19c','Wrong project.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected Firebase override: '+k);
 must(!git('status','--porcelain','--untracked-files=no').toString().trim(),'Tracked checkout changes present.');
 const head=git('rev-parse','HEAD').toString().trim();
 must(git('merge-base',CANDIDATE,head).toString().trim()===CANDIDATE&&git('diff','--name-only',CANDIDATE,head).toString().split(/\r?\n/).filter(Boolean).every(n=>['tools/admin-release/google-places-outreach-release.cjs','tools/admin-release/google-places-outreach-release.test.cjs'].includes(n)),'Reviewed runtime changed.');
 must(same(git('diff','--name-only',BASE,CANDIDATE,'--',SOURCE).toString().split(/\r?\n/).filter(Boolean).sort(),sourceChanges),'Unexpected reviewed backend source changes.');
 const prior=load('paid-listing-api-release-8e0a85c522d2/deployment.json'),final=load('paid-listing-final-infrastructure-8e0a85c522d2/deployment.json'),terms=load('commercial-terms-release-3d3633e1b200/publication.json'),repair=load('admin-shell-login-repair-8e0a85c522d2.json');
 must(prior.status==='PAID_LISTING_API_DEPLOYED_DISABLED_VERIFIED'&&prior.project===PROJECT&&prior.sourceCommit===BASE&&prior.after?.revision==='teyzamobile-00071-yey'&&final.status==='PAID_LISTING_INFRASTRUCTURE_LIVE_DISABLED_VERIFIED'&&final.project===PROJECT&&final.sourceCommit===BASE&&final.apiArchiveSha256===prior.candidateArchiveSha256&&final.publicCampaignEnabled===false&&final.paidCheckoutEnabled===false&&terms.status==='COMMERCIAL_TERMS_PUBLISHED_VERIFIED'&&repair.status==='ADMIN_SHELL_REPAIRED_AND_VERIFIED'&&repair.original===final.liveHosting&&repair.candidate===HOST,'Verified production release journals required.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const make=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fn=make('https://cloudfunctions.googleapis.com','v2'),run=make('https://run.googleapis.com','v2'),rules=make('https://firebaserules.googleapis.com'),fire=make('https://firestore.googleapis.com'),auth=make('https://identitytoolkit.googleapis.com'),scheduler=make('https://cloudscheduler.googleapis.com');
 const req=(client,method,p,body,queryParams)=>client.request({method,path:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const get=(c,p,q)=>q?.transaction?req(c,'GET',p,undefined,q):readWithRetry('Production metadata '+(p.startsWith(DB)?'Firestore':p.split('/').slice(-1)[0]),()=>req(c,'GET',p,undefined,q));
 const maybe=async(c,p,q)=>{try{return await get(c,p,q);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const read=(p,tx)=>maybe(fire,DB+'/'+p,tx?{transaction:tx}:undefined);
 const controls=[I.CONTROL,P.CONTROL,N.SENDER_CONTROL,'teyzaEnhancedListingControl/rollout'];
 async function protectedState(){
  const [docs,rel,channel]=await Promise.all([Promise.all(controls.map(p=>read(p))),get(rules,'projects/'+PROJECT+'/releases/cloud.firestore'),cli.hosting('GET','/sites/'+PROJECT+'/channels/live')]);
  must(closedCommercialControls(val(docs[0]),val(docs[3])),'Public campaign or payment enrollment controls changed.');
  must(P.hasTeam(val(docs[1]))&&P.available(val(docs[1])),'Reviewed NBC team unavailable.');
  must(rel.rulesetName===terms.after.rules&&sha(ruleBytes(await get(rules,rel.rulesetName)))===RULE,'Security rules changed.');
  must(versionName(channel.release?.version?.name)===HOST,'Live Hosting changed.');
  const [b,r]=await Promise.all([get(fire,DB+'/teyzaEnhancedListingBilling',{pageSize:1}),get(fire,DB+'/teyzaEnhancedListingReferences',{pageSize:1})]);
  must(!(b.documents||[]).length&&!(r.documents||[]).length,'Existing enhanced billing or payment records require review.');
  const job=await get(scheduler,final.scheduler.name);
  must(final.scheduler.status==='CLOSED_RUNTIME_VERIFIED'&&job.httpTarget?.oidcToken?.serviceAccountEmail,'Existing private payment scheduler differs.');
  // Exclude volatile scheduler run times/status. Keep schedule and target.
  return {controls:digest(docs),hosting:HOST,rules:rel.rulesetName,workerSchedule:digest({name:job.name,schedule:job.schedule,timeZone:job.timeZone,httpTarget:job.httpTarget,retryConfig:job.retryConfig,attemptDeadline:job.attemptDeadline,state:job.state})};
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
 console.log('VERIFY reviewed live source, runtime and closed commercial controls');
 let record;
 if(fs.existsSync(JOURNAL)){
  record=load(JOURNAL);
  must(record.status==='OUTREACH_BACKEND_DEPLOYED_VERIFIED'&&record.sourceCommit===CANDIDATE&&record.project===PROJECT,'Existing deployment is uncertain. Inspect journal; never repeat source patch.');
  const live=await snapshot();
  for(const k of ['revision','source','updatedAt','config','runtime','iam','invokerIamDisabled','unrelatedFunctions'])must(same(live[k],record.after[k]),'Verified deployment changed: '+k);
  must(sha(await immutableBytes(live.source))===record.candidateArchiveSha256,'Deployed source archive differs.');
 }else{
  must(mode!=='--enable-only','Deploy the reviewed backend first.');
  must(!fs.existsSync(FOLDER),'Release folder exists without a verified journal; inspect before retry.');
  const live=await snapshot();
  for(const k of ['revision','source','updatedAt','config','runtime','iam','invokerIamDisabled'])must(same(live[k],prior.after[k]),'Original API differs: '+k);
  const oldBytes=await immutableBytes(live.source);must(sha(oldBytes)===prior.candidateArchiveSha256,'Original API archive differs.');
  fs.mkdirSync(FOLDER);fs.writeFileSync(path.join(FOLDER,'rollback-mobile.zip'),oldBytes,{flag:'wx',mode:0o600});
  const target=path.join(FOLDER,'mobile.zip');await pack(target,entries(CANDIDATE));const bytes=fs.readFileSync(target);
  record={status:'OUTREACH_ARCHIVE_VERIFIED',project:PROJECT,sourceCommit:CANDIDATE,before:live,candidateArchiveSha256:sha(bytes),rollbackArchiveSha256:sha(oldBytes),messagesSent:0,paymentsInitiated:0};save(JOURNAL,record,true);
  console.log('UPLOAD exact reviewed source; teyzaMobile only');
  const upload=await req(fn,'POST',REGION+'/functions:generateUploadUrl',{environment:'GEN_2'}),u=new URL(upload.uploadUrl||'');
  must(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname==='storage.googleapis.com'||u.hostname.endsWith('.storage.googleapis.com')),'Unexpected upload destination.');
  must((await fetch(u,{method:'PUT',headers:{'Content-Type':'application/zip'},body:bytes,redirect:'error',signal:AbortSignal.timeout(180000)})).ok,'Source upload failed.');
  must(same(await snapshot(),live),'Production changed before source update.');
  record.status='OUTREACH_SOURCE_UPDATE_STARTED';save(JOURNAL,record);
  let op=await req(fn,'PATCH',FN,sourcePatch(upload.storageSource),{updateMask:'buildConfig.source'});
  must(typeof op.name==='string'&&op.name.startsWith(REGION+'/operations/'),'Unexpected source update operation.');
  record.operation=op.name;save(JOURNAL,record);const began=Date.now();
  while(!op.done){must(Date.now()-began<25*60*1000,'Operation pending; inspect journal.');await new Promise(r=>setTimeout(r,5000));op=await get(fn,op.name);}
  must(!op.error,'Source update failed; inspect journal.');
  const after=await snapshot();record.operationAfter=after;save(JOURNAL,record);
  must(after.revision!==live.revision&&!same(after.source,live.source)&&sameRuntime(live,after)&&sha(await immutableBytes(after.source))===record.candidateArchiveSha256,'Source or protected-state readback differs.');
  record.after=after;record.status='OUTREACH_BACKEND_DEPLOYED_VERIFIED';save(JOURNAL,record);
 }
 console.log(JSON.stringify({status:record.status,revision:record.after.revision,sourceCommit:CANDIDATE,otherFunctionsUnchanged:49,hostingUnchanged:true,rulesUnchanged:true,publicCampaignEnabled:false,paidEnrollmentEnabled:false,messagesSent:0,paymentsInitiated:0},null,2));
 if(mode==='--deploy-only')return;
 must(!fs.existsSync(ACTIVATION),'Existing outreach activation journal: inspect; do not repeat.');
 const initial=await Promise.all(controls.map(p=>read(p))),control=val(initial[0]),scope=val(initial[1]),senders=val(initial[2]);
 must(closedCommercialControls(control,val(initial[3]))&&!control.outreachAcceptance,'Existing outreach control or commercial rollout requires review.');
 const ids=P.pilotIds(scope);must(ids?.length>0,'No approved consultants.');
 const userRows=(await req(auth,'POST','projects/'+PROJECT+'/accounts:lookup',{localId:ids},{fields:'users(localId,email,emailVerified,disabled,customAttributes)'})).users||[];
 must(userRows.length===ids.length&&new Set(userRows.map(u=>u.localId)).size===ids.length&&userRows.every(u=>ids.includes(u.localId)),'Consultant directory incomplete.');
 const userData=u=>({uid:u.localId,email:String(u.email||'').toLowerCase(),emailVerified:u.emailVerified===true,disabled:u.disabled===true,customClaims:JSON.parse(u.customAttributes||'{}')});
 const consultants=[];
 for(const row of userRows){
  const u=userData(row),profileDoc=await read(P.ROOT+'/'+u.uid),provisionDoc=await read(P.PROVISION+'/'+u.uid),profile=val(profileDoc),sender=N.manualSenderView(senders,u.uid);
  if(u.disabled||!u.emailVerified||!P.onboarding(u.customClaims)||!P.approved(u.uid,profile,val(provisionDoc),scope))continue;
  consultants.push({u,profileDoc,provisionDoc,profile,sender,wa:sender?.active===true&&sender.pilotEnabled===true&&NATIONAL_SENDERS.includes(sender.sender),em:email(u.email)&&u.email.endsWith('@teyza.co.za')});
 }
 must(consultants.some(c=>c.wa),'No approved NBC with an authorised existing company WhatsApp number.');
 must(consultants.some(c=>c.em),'No approved NBC with a verified @teyza.co.za Firebase email. Backend deployed; authorise an eligible company-mailbox consultant before enabling two channels.');
 const rl=createInterface({input:process.stdin,output:process.stdout});
 const ask=async label=>(await rl.question(label)).trim();
 const selected=[];
 // Mirror the live registration-status lookup against REST, including known
 // Google Places IDs when available. No owner Firebase account is requested.
 async function status(target,transaction){
  const readSnap=async p=>{const d=await read(p,transaction);return {exists:d!==null,data:()=>val(d)};};
  const db={doc:path=>({path}),collection:collectionId=>({where:(fieldPath,op,wanted)=>({limit:limit=>({collectionId,fieldPath,op,wanted,limit})})})};
  const tx={get:async q=>{
   if(q.path)return readSnap(q.path);
   must(q.op==='=='&&['teyzaSellerAccounts','teyzaShopLocations'].includes(q.collectionId)&&['shopName','googleClaimPlaceId'].includes(q.fieldPath)&&q.limit===11,'Unexpected status query.');
   const rows=await req(fire,'POST',DB+':runQuery',{structuredQuery:{from:[{collectionId:q.collectionId}],where:{fieldFilter:{field:{fieldPath:q.fieldPath},op:'EQUAL',value:{stringValue:q.wanted}}},limit:q.limit},...(transaction?{transaction}:{})});
   must(Array.isArray(rows),'Status query response unavailable.');
   return {docs:rows.filter(r=>r.document).map(r=>({id:r.document.name.split('/').at(-1),data:()=>val(r.document)}))};
  }};
  return Status.lookup({db,tx,target,now:Date.now()});
 }
 async function unused(target,entry,tx){
  const state=await status(target,tx);
  must(state.state==='not_contacted','Business already registered, invited or requires review.');
  for(const channel of ['whatsapp','email'])must(!(await read(I.ROOT+'/'+I.introductionId(entry.identity,channel),tx)),'Prior introduction exists; select a not-yet-contacted business.');
 }
 try{
  for(const channel of ['whatsapp','email']){
   const choices=consultants.filter(c=>channel==='whatsapp'?c.wa:c.em);
   console.log('\nSelect approved '+channel+' consultant:');
   choices.forEach((c,i)=>console.log((i+1)+'. '+(c.profile.displayName||'Consultant')+' | '+c.profile.provinces.join(', ')+' | '+(channel==='whatsapp'?c.sender.sender:c.u.email)));
   const choice=Number(await ask('Consultant number: '));must(Number.isInteger(choice)&&choice>=1&&choice<=choices.length,'Select a listed consultant.');
   const c=choices[choice-1],name=await ask('Exact Google Places business name (independently confirmed): '),address=await ask('Exact business address (independently confirmed): '),province=c.profile.provinces.length===1?c.profile.provinces[0]:await ask('Allocated province (exact name): ');
   must(name.length>0&&name.length<=120&&address.length>0&&address.length<=250&&c.profile.provinces.includes(province),'Complete confirmed business identity in allocated province required.');
   const placeId=await ask('Google Place ID if available (Enter to skip): ');must(!placeId||/^[A-Za-z0-9_-]{3,256}$/.test(placeId),'Invalid Place ID.');
   const raw=await ask(channel==='whatsapp'?'Consenting business WhatsApp number: ':'Consenting business email: ');
   const recipient=channel==='whatsapp'?raw.replace(/[\s().-]/g,'').replace(/^0(?=\d{9}$)/,'+27'):raw.toLowerCase();
   must(channel==='whatsapp'?/^\+27\d{9}$/.test(recipient)&&!NATIONAL_SENDERS.includes(recipient):email(recipient)&&recipient!==c.u.email,'Valid distinct consenting business recipient required.');
   const entry={id:'outreach_'+crypto.randomBytes(12).toString('hex'),consultantUid:c.u.uid,province,identity:I.identity(name,address,province),recipientHash:I.directContact(channel,recipient),channel,ownerConsented:true,termsAccepted:true,independentConfirmed:true};
   const target={name,address,province,...(placeId?{placeId}:{})};
   await unused(target,entry);
   console.log('Confirm permission for this channel, independently verified business details, and agreement to the restricted acceptance terms: 12 months free after verification and approval; no charge or automatic renewal; no forwarding; 48-hour test window.');
   must(await ask('Type CONSENTED to confirm actual owner permission and terms: ')==='CONSENTED','Actual consent required; no activation.');
   selected.push({entry,target,c});
  }
  const at=Date.now(),pilot={enabled:true,termsVersion:I.OUTREACH_TERMS,startsAt:at,endsAt:at+I.PILOT_MAX,entries:selected.map(s=>s.entry)};
  must(I.outreachPilots({...control,outreachAcceptance:pilot},at).length===2,'Two distinct businesses/channels required; do not reuse original pilot.');
  const live=await snapshot();
  for(const k of ['revision','source','updatedAt','config','runtime','iam','invokerIamDisabled','unrelatedFunctions'])must(same(live[k],record.after[k]),'Verified deployment changed: '+k);
  // Verify only selected NBC identities; never look up or create recipient Auth.
  for(const s of selected){
   const rows=(await req(auth,'POST','projects/'+PROJECT+'/accounts:lookup',{localId:[s.c.u.uid]},{fields:'users(localId,email,emailVerified,disabled,customAttributes)'})).users||[];
   must(rows.length===1&&same(userData(rows[0]),s.c.u),'Consultant account changed.');
  }
  const tx=(await req(fire,'POST',DB+':beginTransaction',{options:{readWrite:{}}})).transaction;must(typeof tx==='string'&&tx.length>0,'Transaction unavailable.');
  let attempted=false;
  try{
   const fresh=await Promise.all(controls.map(p=>read(p,tx)));
   must(same(fresh,initial)&&closedCommercialControls(val(fresh[0]),val(fresh[3])),'Campaign, team or sender controls changed.');
   for(const s of selected){
    must(same(await read(P.ROOT+'/'+s.c.u.uid,tx),s.c.profileDoc)&&same(await read(P.PROVISION+'/'+s.c.u.uid,tx),s.c.provisionDoc),'Consultant allocation changed.');
    await unused(s.target,s.entry,tx);
   }
   const write=acceptanceWrite(fresh[0],pilot),journal={status:'OUTREACH_ACTIVATION_PENDING',project:PROJECT,sourceCommit:CANDIDATE,revision:record.after.revision,priorUpdateTime:fresh[0].updateTime,pilot,createdAt:new Date().toISOString()};
   save(ACTIVATION,journal,true);attempted=true;
   await req(fire,'POST',DB+':commit',{transaction:tx,writes:[write]});
   const after=val(await read(I.CONTROL));
   must(same(after,{...control,outreachAcceptance:pilot})&&closedCommercialControls(after,val(await read(controls[3])))&&I.outreachPilots(after,Date.now()).length===2,'Activation readback differs; inspect journal.');
   journal.status='TWO_BUSINESS_GOOGLE_PLACES_TEST_ENABLED';save(ACTIVATION,journal);
   console.log(JSON.stringify({status:journal.status,sourceCommit:CANDIDATE,revision:record.after.revision,approvedBusinesses:2,channels:selected.map(s=>({channel:s.entry.channel,consultant:s.c.profile.displayName,province:s.entry.province})),expiresAt:new Date(pilot.endsAt).toISOString(),publicCampaignEnabled:false,paidEnrollmentEnabled:false,productionControlWrites:1,messagesSent:0,paymentsInitiated:0},null,2));
  }catch(e){if(!attempted){try{await req(fire,'POST',DB+':rollback',{transaction:tx});}catch{}}throw e;}
 }finally{rl.close();}
}
module.exports={sourcePatch,encode,sameRuntime,acceptanceWrite};
if(require.main===module)main().catch(e=>{console.error('Outreach release stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; check release journal before retry.');process.exitCode=1;});
