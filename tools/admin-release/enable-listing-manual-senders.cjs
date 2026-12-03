'use strict';
// Enable only previously authorised manual company WhatsApp senders. No
// invitation issuance, customer sends, offer-control changes or Meta activation.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {versionName}=require('./hosting-patch.cjs');
const P=require('../../services/teyza-mobile-v39/nbc-pilot-access');
const N=require('../../services/teyza-mobile-v39/nbc-management');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite');
const ROOT=path.resolve(__dirname,'../..');
const DB='projects/'+PROJECT+'/databases/(default)',DOC=DB+'/documents',PARENT='projects/'+PROJECT+'/locations/us-central1';
const REV='teyzamobile-00065-yah',HOST='sites/'+PROJECT+'/versions/dc78605a674ab5f1',RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const SOURCE_HASH='aa896f0152a880c29c113cf0af7fe9868973270ecfc26b3c639218cfeb6e0ac2';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const value=d=>d?decode({mapValue:{fields:d.fields}}):null;
function assess(scope,senders,accounts){
 must(P.hasTeam(scope)&&P.available(scope),'Permanent operational NBC team is not enabled.');
 const ids=P.pilotIds(scope),entries=senders?.entries??[];
 must(Array.isArray(entries)&&entries.length<=P.MAX_TEAM,'Invalid sender directory.');
 const active=entries.filter(e=>e?.active===true),seen=new Set();
 // The backend parser validates all entries, duplicate UID and shared-device rules.
 for(const e of entries){must(e&&typeof e.uid==='string'&&typeof e.active==='boolean'&&!seen.has(e.uid),'Invalid or duplicate sender entry.');seen.add(e.uid);N.manualSenderView(senders,e.uid);}
 const by=new Map(accounts.map(a=>[a.user.uid,a]));
 let approvedSenders=0,invalidActiveSenders=0;const provinces={};
 for(const e of active){
  const a=by.get(e.uid);
  if(!ids.includes(e.uid)||!a||a.user.disabled||!a.user.emailVerified||!P.onboarding(a.user.customClaims)||!P.approved(e.uid,a.profile,a.provision,scope)||!Number.isSafeInteger(e.updatedAt)||e.updatedAt<=0||typeof e.updatedBy!=='string'||!e.updatedBy){invalidActiveSenders++;continue;}
  approvedSenders++;for(const p of a.profile.provinces)provinces[p]=(provinces[p]||0)+1;
 }
 return {approvedConsultants:ids.length,senderEntries:entries.length,activeSenderEntries:active.length,approvedSenders,invalidActiveSenders,byProvince:provinces,enabled:senders?.enabled===true,ready:approvedSenders>0&&invalidActiveSenders===0};
}
function senderWrite(old){
 must(old?.name===DOC+'/'+N.SENDER_CONTROL&&typeof old.updateTime==='string'&&value(old)?.enabled!==true,'Existing disabled sender directory required.');
 return {update:{name:old.name,fields:{enabled:{booleanValue:true}}},updateMask:{fieldPaths:['enabled']},currentDocument:{updateTime:old.updateTime}};
}
async function main(){
 const [mode,confirm]=process.argv.slice(2);
 must(mode==='--check'&&process.argv.length===3||mode==='--enable'&&confirm==='--confirm-existing-authorised-senders-only'&&process.argv.length===4,'Use --check or --enable --confirm-existing-authorised-senders-only.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const c=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion}),fire=c('https://firestore.googleapis.com'),auth=c('https://identitytoolkit.googleapis.com'),fn=c('https://cloudfunctions.googleapis.com','v2'),run=c('https://run.googleapis.com','v2'),rules=c('https://firebaserules.googleapis.com');
 const req=(client,method,p,body,queryParams)=>client.request({method,path:p.startsWith('/')?p:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(r=>r.body);
 const get=(client,p,q)=>req(client,'GET',p,undefined,q);
 const doc=async p=>{try{return await get(fire,DOC+'/'+p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}};
 const controlPaths=[P.CONTROL,N.SENDER_CONTROL,I.CONTROL,'teyzaNbcControl/whatsappInbox','teyzaBusinessCommunicationSettings/control'];
 async function cloud(){
  const f=await get(fn,PARENT+'/functions/teyzaMobile'),r=await get(run,PARENT+'/services/teyzamobile');
  must(f.state==='ACTIVE'&&currentRevision(r)===REV,'Current backend is not the verified listing release.');
  const s=f.buildConfig?.sourceProvenance?.resolvedStorageSource;must(s?.bucket&&s?.object&&/^\d+$/.test(String(s.generation)),'Immutable source missing.');
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object));u.search=new URLSearchParams({alt:'media',generation:String(s.generation)});
  const res=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(90000)});must(res.ok&&res.body,'Backend source unavailable.');
  const h=crypto.createHash('sha256');let n=0;for await(const b of res.body){n+=b.length;must(n<=64*1024*1024,'Backend source too large.');h.update(b);}
  must(h.digest('hex')===SOURCE_HASH,'Backend source checksum changed.');
  must(versionName((await cli.hosting('GET','/sites/'+PROJECT+'/channels/live')).release?.version?.name)===HOST,'Hosting release changed.');
  const release=await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore');
  must(sha(ruleBytes(await get(rules,release.rulesetName)))===RULE_HASH,'Reviewed rules fingerprint changed.');
 }
 async function snapshot(){
  const raw=await Promise.all(controlPaths.map(doc)),[scope,senders,offer,inbox]=raw.map(value);
  must(offer?.listingOffer?.enabled!==true&&offer?.listingOffer?.directInvitationsEnabled!==true,'Offer must remain closed during sender activation.');
  must(inbox?.enabled!==true&&inbox?.introduction?.enabled!==true,'Central NBC inbox/marketing must be reviewed separately before this activation.');
  const ids=P.pilotIds(scope);must(P.available(scope)&&Array.isArray(ids),'Operational team unavailable.');
  const accountRows=ids.length?(await req(auth,'POST','projects/'+PROJECT+'/accounts:lookup',{localId:ids},{fields:'users(localId,disabled,emailVerified,customAttributes)'})).users||[]:[];
  must(accountRows.length===ids.length&&new Set(accountRows.map(u=>u.localId)).size===ids.length&&accountRows.every(u=>ids.includes(u.localId)),'Approved Auth directory incomplete.');
  const accounts=await Promise.all(accountRows.map(async u=>{const [p,v]=await Promise.all([doc(P.ROOT+'/'+u.localId),doc(P.PROVISION+'/'+u.localId)]);return {user:{uid:u.localId,disabled:u.disabled===true,emailVerified:u.emailVerified===true,customClaims:JSON.parse(u.customAttributes||'{}')},profile:value(p),provision:value(v)};}));
  const assessment=assess(scope,senders,accounts);
  return {raw,assessment,accountHash:sha(canonical(accounts)),offerFlags:{registrationInvitationsEnabled:offer?.enabled===true,listingOfferReady:!!I.offerTerms(offer),directReady:I.directReady(offer),catalogPublished:offer?.listingOffer?.catalogPublished===true,termsPublished:offer?.listingOffer?.termsPublished===true,paidListingAvailable:offer?.listingOffer?.paidListingAvailable===true,claimClientAccepted:offer?.listingOffer?.claimClientAccepted===true}};
 }
 await cloud();const before=await snapshot();
 const result={project:PROJECT,backendRevision:REV,hostingVersion:HOST,...before.assessment,...before.offerFlags,productionWrites:0,messagesSent:0,campaignActivated:false};
 console.log(JSON.stringify(result,null,2));
 if(mode==='--check')return;
 if(before.assessment.enabled){console.log('Manual sender control already enabled. No write.');return;}
 must(before.assessment.ready,'No eligible approved senders, or an invalid active sender exists. Correct allocations in full Admin.');
 // Recheck exact account and control state before writing, with Firestore
 // update-time preconditions. No number, user, province or role is changed.
 const now=await snapshot();must(canonical(now)===canonical(before),'Accounts or controls changed; repeat check.');
 const writes=[senderWrite(before.raw[1]),...before.raw.filter((d,i)=>i!==1&&d).map(d=>({verify:d.name,currentDocument:{updateTime:d.updateTime}})),...before.raw.map((d,i)=>d?null:{verify:DOC+'/'+controlPaths[i],currentDocument:{exists:false}}).filter(Boolean)];
 const journal=path.join(ROOT,'manual-sender-enable-'+Date.now()+'.json');fs.writeFileSync(journal,JSON.stringify({...result,status:'ENABLE_REQUESTED',senderControlUpdateTime:before.raw[1].updateTime},null,2),{flag:'wx',mode:0o600});
 const commit=await req(fire,'POST',DB+'/documents:commit',{writes});
 const after=await snapshot();must(after.assessment.enabled&&after.assessment.ready,'Sender control write not verified; inspect journal before retrying.');
 must(canonical(after.raw.filter((_d,i)=>i!==1))===canonical(before.raw.filter((_d,i)=>i!==1)),'Unrelated control changed during activation.');
 const priorFields={...before.raw[1].fields},nextFields={...after.raw[1].fields};delete priorFields.enabled;delete nextFields.enabled;
 must(canonical(priorFields)===canonical(nextFields),'Sender allocations changed.');
 const final={...result,status:'AUTHORISED_MANUAL_SENDERS_ENABLED',enabled:true,productionWrites:1,messagesSent:0,campaignActivated:false,commitTime:commit.commitTime,journal};
 fs.writeFileSync(journal,JSON.stringify(final,null,2));console.log(JSON.stringify(final,null,2));
}
module.exports={assess,senderWrite};
if(require.main===module)main().catch(e=>{console.error('Sender activation stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message));process.exitCode=1;});
