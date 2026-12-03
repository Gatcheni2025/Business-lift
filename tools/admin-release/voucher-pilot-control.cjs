'use strict';
// Local authenticated Firebase CLI operator only. No public API, no outreach,
// no payment, no commercial launch and no national geographic expansion.
// Select a single consenting test owner with an existing Google/Firebase
// account but no seller application; the original NBC owns the voucher.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process'),{createInterface}=require('node:readline/promises');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const {sourceIdentity}=require('./nbc-team-deployment-preview.cjs');
const {currentRevision,ruleBytes}=require('./nbc-registration-deploy.cjs');
const {versionName}=require('./hosting-patch.cjs');
const {campaignClosed}=require('./voucher-pilot-backend.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite'),P=require('../../services/teyza-mobile-v39/nbc-pilot-access'),N=require('../../services/teyza-mobile-v39/nbc-management');
const ROOT=path.resolve(__dirname,'../..'),DB='projects/'+PROJECT+'/databases/(default)/documents',PARENT='projects/'+PROJECT+'/locations/us-central1';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const same=(a,b)=>canonical(a)===canonical(b);
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const value=d=>d?decode({mapValue:{fields:d.fields}}):null;
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const email=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
function encode(v){
 if(typeof v==='boolean')return {booleanValue:v};
 if(typeof v==='string')return {stringValue:v};
 if(Number.isSafeInteger(v))return {integerValue:String(v)};
 if(v&&typeof v==='object'&&!Array.isArray(v))return {mapValue:{fields:Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)]))}};
 throw Error('Unexpected pilot control value.');
}
function pilotWrite(old,pilot){
 const prior=value(old);
 must(campaignClosed(prior)&&!prior?.acceptancePilot,'A public or previous acceptance pilot requires independent review. No overwrite.');
 return {update:{name:DB+'/'+I.CONTROL,fields:{acceptancePilot:encode(pilot)}},updateMask:{fieldPaths:['acceptancePilot']},currentDocument:old?{updateTime:old.updateTime}:{exists:false}};
}
async function main(){
 const [mode,expected,confirm]=process.argv.slice(2);
 must((mode==='--check'&&process.argv.length===4)||(mode==='--enable'&&process.argv.length===5&&confirm==='--confirm-one-consenting-test-owner')||(mode==='--close'&&process.argv.length===5&&confirm==='--confirm-close-pilot'),'Use --check <exact SHA>, --enable <exact SHA> --confirm-one-consenting-test-owner or --close <exact SHA> --confirm-close-pilot.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])must(!process.env[k],'Unexpected environment override.');
 const git=(...a)=>execFileSync('git',a,{cwd:ROOT,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const head=git('rev-parse','HEAD');must(expected===head&&/^[a-f0-9]{40}$/.test(head)&&!git('status','--porcelain','--untracked-files=no'),'Exact clean checkout required.');
 const folder=path.join(ROOT,'voucher-pilot-release-'+head.slice(0,12));
 const journal=JSON.parse(fs.readFileSync(path.join(folder,'deployment.json'),'utf8'));
 must(journal.status==='VOUCHER_PILOT_BACKEND_VERIFIED'&&journal.project===PROJECT&&journal.sourceCommit===head&&journal.after?.revision&&journal.campaignActivated===false,'Verified backend deployment required before enabling any pilot.');
 const cli=await connect(),{Client,getAccessToken}=require('firebase-tools/lib/apiv2');
 const client=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fire=client('https://firestore.googleapis.com'),fn=client('https://cloudfunctions.googleapis.com','v2'),run=client('https://run.googleapis.com','v2'),rules=client('https://firebaserules.googleapis.com'),auth=client('https://identitytoolkit.googleapis.com');
 const req=(c,method,p,body,queryParams)=>c.request({method,path:'/'+p,body,queryParams,timeout:60000,skipLog:{reqBody:true,resBody:true}}).then(x=>x.body);
 const get=(c,p,q)=>req(c,'GET',p,undefined,q);
 async function read(p){try{return await get(fire,DB+'/'+p);}catch(e){if(errorInfo(e).http===404)return null;throw e;}}
 async function live(){
  const f=await get(fn,PARENT+'/functions/teyzaMobile'),r=await get(run,PARENT+'/services/teyzamobile'),source=sourceIdentity(f,'teyzaMobile');
  must(currentRevision(r)===journal.after.revision&&same(source,journal.after.source),'Backend revision changed; no control write.');
  const u=new URL('https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(source.bucket)+'/o/'+encodeURIComponent(source.object));u.search=new URLSearchParams({alt:'media',generation:source.generation});
  const response=await fetch(u,{headers:{Authorization:'Bearer '+await getAccessToken()},redirect:'error',signal:AbortSignal.timeout(120000)});
  must(response.ok&&sha(Buffer.from(await response.arrayBuffer()))===journal.candidateArchiveSha256,'Backend source hash changed.');
  must(versionName((await cli.hosting('GET','/sites/'+PROJECT+'/channels/live')).release?.version?.name)===journal.after.hosting,'Hosting changed; re-review the live client and claim assets.');
  const release=await get(rules,'projects/'+PROJECT+'/releases/cloud.firestore'),actual=sha(ruleBytes(await get(rules,release.rulesetName)));
  must(release.rulesetName===journal.after.rules.name&&actual===journal.after.rules.sha256,'Firestore rules changed.');
  for(const a of journal.assets){
   const res=await fetch('https://teyza.co.za'+a.path,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
   must(res.ok&&sha(Buffer.from(await res.arrayBuffer()))===a.expected,'Live claim/download asset changed.');
  }
  const [control,scope,senders]=await Promise.all([read(I.CONTROL),read(P.CONTROL),read(N.SENDER_CONTROL)]);
  must(campaignClosed(value(control))&&P.hasTeam(value(scope))&&P.available(value(scope)),'Public campaign must remain closed and reviewed province scope active.');
  return {control,scope,senders};
 }
 async function lookup(address){
  must(email(address),'Use a valid verified Firebase account email.');
  const result=await req(auth,'POST','projects/'+PROJECT+'/accounts:lookup',{email:[address]});
  const rows=result.users||[];must(rows.length===1,'Exactly one existing Firebase account is required.');
  const u=rows[0];must(id(u.localId)&&!u.disabled&&u.emailVerified===true&&String(u.email||'').toLowerCase()===address.toLowerCase(),'Verified active account required.');
  return {uid:u.localId,email:u.email,customClaims:JSON.parse(u.customAttributes||'{}')};
 }
 const initial=await live(),c=value(initial.control);
 if(mode==='--check'){
  console.log(JSON.stringify({status:'VOUCHER_PILOT_CONTROL_CHECKED',backendRevision:journal.after.revision,approvedConsultantCount:P.pilotIds(value(initial.scope)).length,publicCampaignEnabled:false,pilotConfigured:!!c?.acceptancePilot,pilotActive:!!I.acceptancePilot(c,Date.now()),productionWrites:0,messagesSent:0,paymentsInitiated:0},null,2));return;
 }
 if(mode==='--close'){
  must(c?.acceptancePilot?.enabled===true,'No open voucher pilot to close.');
  const write={update:{name:DB+'/'+I.CONTROL,fields:{acceptancePilot:encode({...c.acceptancePilot,enabled:false,closedAt:Date.now()})}},updateMask:{fieldPaths:['acceptancePilot']},currentDocument:{updateTime:initial.control.updateTime}};
  await req(fire,'POST',DB+':commit',{writes:[write]});
  const after=value(await read(I.CONTROL));must(after?.acceptancePilot?.enabled===false&&campaignClosed(after),'Pilot closure could not be verified.');
  console.log(JSON.stringify({status:'VOUCHER_PILOT_CLOSED',publicCampaignEnabled:false,productionWrites:1,messagesSent:0,paymentsInitiated:0},null,2));return;
 }
 must(!c?.acceptancePilot,'A previous acceptance pilot exists; no replacement allowed.');
 const rl=createInterface({input:process.stdin,output:process.stdout});
 try{
  const ask=async label=>(await rl.question(label)).trim();
  const nbc=await lookup(await ask('Approved NBC company email: ')),owner=await lookup(await ask('Consenting test owner verified Firebase email (no existing seller application): '));
  must(nbc.uid!==owner.uid&&P.onboarding(nbc.customClaims)&&!P.restricted(owner.customClaims)&&owner.customClaims.teyzaAdmin!==true&&owner.customClaims.teyzaSupportAgent!==true,'Use separate approved NBC and ordinary owner accounts.');
  const profileDoc=await read(P.ROOT+'/'+nbc.uid),provisionDoc=await read(P.PROVISION+'/'+nbc.uid),profile=value(profileDoc);
  must(P.approved(nbc.uid,profile,value(provisionDoc),value(initial.scope)),'NBC is not operationally approved.');
  const name=await ask('Independently confirmed exact test business name: '),address=await ask('Independently confirmed exact test business address: '),province=await ask('Province (exact name): ');
  must(name.length>0&&name.length<=120&&address.length>0&&address.length<=250&&profile.provinces.includes(province),'Complete business identity in allocated province required.');
  const channel=await ask('Consented invitation channel (whatsapp or email): ');
  must(['email','whatsapp'].includes(channel),'Choose email or whatsapp.');
  let recipient=owner.email;
  if(channel==='email')must(nbc.email.toLowerCase().endsWith('@teyza.co.za'),'Use the approved Teyza email sender.');
  else{
   const sender=N.manualSenderView(value(initial.senders),nbc.uid);
   must(sender?.active&&sender.pilotEnabled,'NBC has no active allocated WhatsApp sender.');
   recipient=(await ask('Consenting owner WhatsApp number (+27 format): ')).replace(/[\s().-]/g,'').replace(/^0(?=\d{9}$)/,'+27');
   must(/^\+27\d{9}$/.test(recipient)&&recipient!==sender.sender,'Valid consenting recipient distinct from sender required.');
  }
  const identity=I.identity(name,address,province),lockPath=I.ROOT+'/direct_'+identity;
  async function unused(){
   const docs=await Promise.all([read('teyzaSellerAccounts/'+owner.uid),read('teyzaShopLocations/'+owner.uid),read('teyzaAccountDeletionRequests/'+owner.uid),read(lockPath)]);
   must(docs.every(x=>!x),'Existing seller, deletion record or invitation requires review; select a fresh consenting test owner/business.');
  }
  await unused();
  console.log('This grants one real eligible business a 12-month enhanced listing after normal Admin verification. No charge, no card, no automatic renewal. The restricted reference expires in 48 hours. Do not forward or send unsolicited messages. The public paid campaign remains off.');
  must(await ask('Type CONSENT-AND-PILOT to confirm independent business/location verification, actual recipient consent, and acceptance of these pilot terms: ')==='CONSENT-AND-PILOT','Pilot not confirmed.');
  const fresh=await live();must(same(fresh,initial)&&same(await read(P.ROOT+'/'+nbc.uid),profileDoc)&&same(await read(P.PROVISION+'/'+nbc.uid),provisionDoc),'Pilot scope changed; no write.');
  const [currentNbc,currentOwner]=await Promise.all([lookup(nbc.email),lookup(owner.email)]);
  must(same(nbc,currentNbc)&&same(owner,currentOwner),'Firebase accounts changed; no write.');await unused();
  const at=Date.now(),pilot={enabled:true,id:'acceptance_'+crypto.randomBytes(12).toString('hex'),consultantUid:nbc.uid,ownerUid:owner.uid,province,identity,channel,recipientHash:I.directContact(channel,recipient),startsAt:at,endsAt:at+I.PILOT_MAX,ownerConsented:true,termsAccepted:true,termsVersion:I.PILOT_TERMS};
  must(I.pilotReady({...c,acceptancePilot:pilot},{uid:nbc.uid,provinces:profile.provinces,reviewedProvinceOnly:true},at),'Pilot eligibility failed.');
  const evidence=path.join(folder,'pilot-activation.json');
  fs.writeFileSync(evidence,JSON.stringify({status:'PILOT_ACTIVATION_PENDING',project:PROJECT,sourceCommit:head,pilotId:pilot.id,priorControlUpdateTime:initial.control?.updateTime||null,expiresAt:pilot.endsAt},null,2),{flag:'wx',mode:0o600});
  await req(fire,'POST',DB+':commit',{writes:[pilotWrite(initial.control,pilot)]});
  const after=value(await read(I.CONTROL));must(campaignClosed(after)&&same(after.acceptancePilot,pilot)&&I.pilotReady(after,{uid:nbc.uid,provinces:profile.provinces,reviewedProvinceOnly:true},Date.now()),'Pilot control readback differs; inspect evidence before retry.');
  const result={status:'RESTRICTED_VOUCHER_PILOT_ENABLED',pilotId:pilot.id,expiresAt:new Date(pilot.endsAt).toISOString(),province,channel,publicCampaignEnabled:false,paidListingAvailable:false,productionWrites:1,messagesSent:0,paymentsInitiated:0};
  fs.writeFileSync(evidence,JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
 }finally{rl.close();}
}
module.exports={encode,pilotWrite};
if(require.main===module)main().catch(e=>{console.error('Voucher control stopped: '+(errorInfo(e).http?'HTTP '+errorInfo(e).http:e.message));process.exitCode=1;});
