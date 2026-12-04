'use strict';
// One-time replacement of an UNUSED restricted acceptance pilot only.
// Never sends messages, opens public invitations or enables payment.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createInterface}=require('node:readline/promises');
const {execFileSync}=require('node:child_process');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {encode}=require('./voucher-pilot-control.cjs');
const {closedCommercialControls,NATIONAL_SENDERS}=require('./nbc-commercial-launch-preflight.cjs');
const {sourceIdentity}=require('./nbc-team-deployment-preview.cjs');
const {currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {versionName}=require('./hosting-patch.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite'),P=require('../../services/teyza-mobile-v39/nbc-pilot-access'),N=require('../../services/teyza-mobile-v39/nbc-management');
const ROOT=path.resolve(__dirname,'../..'),DB='projects/'+PROJECT+'/databases/(default)/documents',REGION='projects/'+PROJECT+'/locations/us-central1';
const CANDIDATE='8e0a85c522d2efc852bebf06bd7b4dacb5e76b9c',sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const canon=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x),same=(a,b)=>canon(a)===canon(b),must=(v,m)=>{if(!v)throw Error(m);};
const val=d=>d?decode({mapValue:{fields:d.fields}}):null;
const load=p=>JSON.parse(fs.readFileSync(path.join(ROOT,p),'utf8'));
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function absencePaths(p){
 must(id(p.ownerUid)&&hash(p.identity),'Malformed pilot identity.');
 return ['teyzaSellerAccounts/'+p.ownerUid,'teyzaShopLocations/'+p.ownerUid,'teyzaAccountDeletionRequests/'+p.ownerUid,'teyzaEnhancedListingBilling/'+p.ownerUid,I.ROOT+'/direct_'+p.identity,I.ROOT+'/'+I.introductionId(p.identity,'whatsapp'),I.ROOT+'/'+I.introductionId(p.identity,'email')];
}
function replacement(control,paid,activation,target,now){
 must(closedCommercialControls(control,paid),'Public campaign or billing controls changed.');
 const old=I.acceptancePilot(control,now);
 must(old&&old.id===activation.pilotId&&old.endsAt===Date.parse(activation.expiresAt)&&old.channel==='whatsapp'&&activation.status==='RESTRICTED_VOUCHER_PILOT_ENABLED'&&activation.publicCampaignEnabled===false&&activation.paidListingAvailable===false,'Original active pilot does not match its activation journal.');
 must(id(target.ownerUid)&&target.ownerUid!==old.consultantUid&&hash(target.identity)&&hash(target.recipientHash)&&target.identity!==old.identity&&target.recipientHash!==old.recipientHash,'Replacement must be a distinct confirmed business and recipient.');
 must(target.confirmed===true,'Actual owner consent and independent review are required.');
 return {...old,id:'acceptance_'+crypto.randomBytes(12).toString('hex'),ownerUid:target.ownerUid,identity:target.identity,recipientHash:target.recipientHash,startsAt:now,endsAt:old.endsAt};
}
async function main(){
 must(process.argv.length===3&&process.argv[2]==='--replace-unused-pilot','Use --replace-unused-pilot.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected override: '+k);
 must(PROJECT==='business-lift-3c19c','Wrong Firebase project.');
 must(!execFileSync('git',['status','--porcelain','--untracked-files=no'],{cwd:ROOT,encoding:'utf8'}).trim(),'Tracked checkout changes present.');
 const api=load('paid-listing-api-release-8e0a85c522d2/deployment.json'),final=load('paid-listing-final-infrastructure-8e0a85c522d2/deployment.json'),terms=load('commercial-terms-release-3d3633e1b200/publication.json'),repair=load('admin-shell-login-repair-8e0a85c522d2.json'),activation=load('voucher-pilot-release-10b36e8e2792/pilot-activation.json');
 must(api.status==='PAID_LISTING_API_DEPLOYED_DISABLED_VERIFIED'&&api.project===PROJECT&&api.sourceCommit===CANDIDATE&&api.after?.revision==='teyzamobile-00071-yey'&&final.status==='PAID_LISTING_INFRASTRUCTURE_LIVE_DISABLED_VERIFIED'&&final.project===PROJECT&&final.sourceCommit===CANDIDATE&&final.publicCampaignEnabled===false&&final.paidCheckoutEnabled===false&&repair.status==='ADMIN_SHELL_REPAIRED_AND_VERIFIED'&&repair.original===final.liveHosting&&repair.candidate==='sites/business-lift-3c19c/versions/8a7772185964f4c9'&&terms.status==='COMMERCIAL_TERMS_PUBLISHED_VERIFIED','Original reviewed release journals required.');
 const file=path.join(ROOT,'unused-voucher-pilot-replacement-'+activation.pilotId+'.json');
 must(id(activation.pilotId)&&!fs.existsSync(file),'Previous replacement attempt exists; reconcile its journal. No retry.');
 const cli=await connect(),{Client}=require('firebase-tools/lib/apiv2');
 const client=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fire=client('https://firestore.googleapis.com'),auth=client('https://identitytoolkit.googleapis.com'),fn=client('https://cloudfunctions.googleapis.com','v2'),run=client('https://run.googleapis.com','v2'),rules=client('https://firebaserules.googleapis.com');
 const req=(c,method,p,body,queryParams)=>c.request({method,path:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const get=(c,p,q)=>req(c,'GET',p,undefined,q);
 async function read(p,transaction){try{return await get(fire,DB+'/'+p,transaction?{transaction}:undefined);}catch(e){if(errorInfo(e).http===404)return null;throw e;}}
 async function protectedRuntime(){
  const f=await get(fn,REGION+'/functions/teyzaMobile'),r=await get(run,f.serviceConfig.service);
  must(currentRevision(r)===api.after.revision&&same(sourceIdentity(f,'teyzaMobile'),api.after.source)&&f.updateTime===api.after.updatedAt&&(r.invokerIamDisabled===true)===api.after.invokerIamDisabled,'Production API changed.');
  const rel=await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore');
  must(rel.rulesetName===terms.after.rules&&sha(ruleBytes(await get(rules,rel.rulesetName)))==='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63','Firestore rules changed.');
  must(versionName((await cli.hosting('GET','/sites/'+PROJECT+'/channels/live')).release?.version?.name)===repair.candidate,'Hosting changed.');
 }
 async function lookup(input,by){
  const r=await req(auth,'POST','projects/'+PROJECT+'/accounts:lookup',{[by]:[input]},{fields:'users(localId,email,emailVerified,disabled,customAttributes)'});
  must(r.users?.length===1,'Exactly one existing Firebase account required.');
  const u=r.users[0];must(id(u.localId)&&u.emailVerified===true&&u.disabled!==true,'Active verified account required.');
  must(by==='localId'?u.localId===input:String(u.email||'').toLowerCase()===input.toLowerCase(),'Account lookup mismatch.');
  return {uid:u.localId,customClaims:JSON.parse(u.customAttributes||'{}')};
 }
 await protectedRuntime();
 const first=await read(I.CONTROL),old=I.acceptancePilot(val(first),Date.now());
 must(old&&old.id===activation.pilotId&&old.endsAt===Date.parse(activation.expiresAt),'Original active pilot not found.');
 must(closedCommercialControls(val(first),val(await read('teyzaEnhancedListingControl/rollout'))),'Campaign must remain closed.');
 const name=(process.env.TEYZA_PILOT_NAME||'').trim(),address=(process.env.TEYZA_PILOT_ADDRESS||'').trim(),recipient=(process.env.TEYZA_PILOT_RECIPIENT||'').replace(/[\s().-]/g,'').replace(/^0(?=\d{9}$)/,'+27');
 must(name.length>0&&name.length<=120&&address.length>0&&address.length<=250&&/^\+27\d{9}$/.test(recipient),'Confirmed name, address and WhatsApp number required.');
 const rl=createInterface({input:process.stdin,output:process.stdout});
 let owner,nbc;
 try{
  const email=(await rl.question('Actual consenting business owner verified Firebase email: ')).trim();
  must(email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),'Valid verified account email required.');
  owner=await lookup(email,'email');nbc=await lookup(old.consultantUid,'localId');
  must(P.onboarding(nbc.customClaims)&&!P.restricted(owner.customClaims)&&owner.customClaims.teyzaAdmin!==true&&owner.customClaims.teyzaSupportAgent!==true&&owner.uid!==nbc.uid,'Separate authorised NBC and ordinary owner account required.');
  const target={ownerUid:owner.uid,identity:I.identity(name,address,old.province),recipientHash:I.directContact('whatsapp',recipient),confirmed:true};
  // Check all records before asking for confirmation; repeat inside transaction.
  const absent=[...new Set([...absencePaths(old),...absencePaths(target)])];
  for(const p of absent)must(!(await read(p)),'An original or replacement business has an existing application, invitation, introduction or billing record. Review it; no replacement.');
  console.log('Replace ONLY the unused restricted test allocation for the selected business. No new public eligibility, charge, renewal or message. Same original expiry: '+new Date(old.endsAt).toISOString());
  must((await rl.question('Type REPLACE UNUSED PILOT to attest genuine owner consent, exact identity, recipient, and acceptance of the free test terms: ')).trim()==='REPLACE UNUSED PILOT','Operator did not authorise replacement.');
  await protectedRuntime();
  must(same(owner,await lookup(owner.uid,'localId'))&&same(nbc,await lookup(nbc.uid,'localId')),'Auth accounts changed.');
  // Transaction ensures all absence and control reads remain consistent with the
  // single update, including concurrent NBC preparation of the old pilot.
  const tx=(await req(fire,'POST',DB+':beginTransaction',{options:{readWrite:{}}})).transaction;
  must(typeof tx==='string'&&tx.length>0,'Transaction not created.');
  let attempted=false;
  try{
   const control=await read(I.CONTROL,tx),paid=await read('teyzaEnhancedListingControl/rollout',tx);
   must(same(control,first),'Original control changed; no replacement.');
   const profile=val(await read(P.ROOT+'/'+nbc.uid,tx)),provision=val(await read(P.PROVISION+'/'+nbc.uid,tx)),scope=val(await read(P.CONTROL,tx)),sender=N.manualSenderView(val(await read(N.SENDER_CONTROL,tx)),nbc.uid);
   must(P.approved(nbc.uid,profile,provision,scope)&&profile.provinces.includes(old.province)&&sender?.active===true&&sender.pilotEnabled===true&&NATIONAL_SENDERS.includes(sender.sender)&&sender.sender!==recipient,'Original consultant or shared sender is not eligible.');
   for(const p of absent)must(!(await read(p,tx)),'An existing record was found; no replacement.');
   const next=replacement(val(control),val(paid),activation,target,Date.now());
   must(I.pilotReady({...val(control),acceptancePilot:next},{uid:nbc.uid,provinces:profile.provinces,reviewedProvinceOnly:true},Date.now()),'Replacement pilot eligibility failed.');
   const record={status:'REPLACEMENT_COMMIT_PENDING',project:PROJECT,oldPilot:old,newPilot:next,priorUpdateTime:control.updateTime,createdAt:new Date().toISOString()};
   fs.writeFileSync(file,JSON.stringify(record,null,2),{flag:'wx',mode:0o600});
   attempted=true;
   await req(fire,'POST',DB+':commit',{transaction:tx,writes:[{update:{name:DB+'/'+I.CONTROL,fields:{acceptancePilot:encode(next)}},updateMask:{fieldPaths:['acceptancePilot']},currentDocument:{updateTime:control.updateTime}}]});
   const after=val(await read(I.CONTROL));
   must(same(after,{...val(control),acceptancePilot:next})&&closedCommercialControls(after,val(await read('teyzaEnhancedListingControl/rollout'))),'Readback differs; inspect pending journal, never retry.');
   record.status='UNUSED_VOUCHER_PILOT_REPLACED';record.completedAt=new Date().toISOString();
   fs.writeFileSync(file,JSON.stringify(record,null,2),{mode:0o600});
   console.log(JSON.stringify({status:record.status,consultant:profile.displayName,province:next.province,expiresAt:new Date(next.endsAt).toISOString(),publicCampaignEnabled:false,paidEnrollmentEnabled:false,productionWrites:1,messagesSent:0,paymentsInitiated:0},null,2));
  }catch(e){if(!attempted){try{await req(fire,'POST',DB+':rollback',{transaction:tx});}catch{}}throw e;}
 }finally{rl.close();}
}
module.exports={absencePaths,replacement};
if(require.main===module)main().catch(e=>{console.error('Replacement stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message)+'; if a replacement journal exists, reconcile it before any retry.');process.exitCode=1;});
