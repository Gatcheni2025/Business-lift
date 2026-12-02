'use strict';
// Production readiness inventory ONLY. No deploy, writes, secret access or sends.
// Query Explain analyze:false plans the exact query shape without executing it.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const DB='/projects/'+PROJECT+'/databases/(default)',DOC=DB+'/documents';
const REGION='/projects/'+PROJECT+'/locations/us-central1/functions/';
const RULE='/projects/'+PROJECT+'/rulesets/d46d78e3-48fc-4ca7-ae0c-1158cd95ac1d';
const RULE_HASH='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const FIXTURE='nbc_readiness_synthetic_no_account',DAY='2000-01-01';
const SECRET_NAMES=['TEYZA_WHATSAPP_WEBHOOK_VERIFY_TOKEN','TEYZA_WHATSAPP_APP_SECRET','TEYZA_WHATSAPP_ACCESS_TOKEN'];
const TARGETS={
 teyzaMobile:{},
 teyzaWhatsAppWebhook:{secrets:SECRET_NAMES,phone:true},
 teyzaWhatsAppHumanReply:{secrets:[SECRET_NAMES[2]],phone:true,document:'teyzaSupportTickets/{ticketId}/messages/{messageId}',event:'google.cloud.firestore.document.v1.created'},
 teyzaNbcWhatsAppReply:{secrets:[SECRET_NAMES[2]],phone:true,document:'teyzaNbcWhatsAppOutbox/{jobId}',event:'google.cloud.firestore.document.v1.created'},
 teyzaNbcProspectWork:{document:'teyzaBusinessProspects/{reference}',event:'google.cloud.firestore.document.v1.written'},
 teyzaNbcSupportWork:{document:'teyzaSupportTickets/{reference}',event:'google.cloud.firestore.document.v1.written'},
 teyzaNbcInterestWork:{document:'teyzaWhatsAppPilotActions/{reference}',event:'google.cloud.firestore.document.v1.written'},
 teyzaNbcWorkSweep:{scheduler:true}
};
const val=v=>({stringValue:v});
const filter=(fieldPath,v,op='EQUAL')=>({fieldFilter:{field:{fieldPath},op,value:op==='IN'?{arrayValue:{values:v.map(val)}}:val(v)}});
function query(parent,collection,filters=[],sort='__name__',direction='ASCENDING',limit=31){
 return {parent,body:{structuredQuery:{from:[{collectionId:collection}],...(filters.length?{where:filters.length===1?filters[0]:{compositeFilter:{op:'AND',filters}}}:{}),orderBy:[{field:{fieldPath:sort},direction}],limit},explainOptions:{analyze:false}}};
}
function outboxProbe(){const {parent,body}=query(DOC,'teyzaNbcWhatsAppOutbox',[filter('status',['queued','sending'],'IN')],'__name__','ASCENDING',1);return {parent,body:{structuredQuery:{...body.structuredQuery,select:{fields:[{fieldPath:'status'}]}}}};}
function probes(){
 const f=filter,root=DOC;
 return [
 ['Consultant portfolio',query(root,'teyzaBusinessProspects',[f('assignedTo',FIXTURE)])],
 ['Assigned open work',query(root,'teyzaNbcWorkItems',[f('assignedTo',FIXTURE),f('status','open')],'__name__','ASCENDING',41)],
 ['Admin unassigned work',query(root,'teyzaNbcWorkItems',[f('assignedTo',''),f('status','open')],'__name__','ASCENDING',41)],
 ['Admin all open work',query(root,'teyzaNbcWorkItems',[f('status','open')],'__name__','ASCENDING',41)],
 ['Consultant daily evidence',query(root+'/teyzaNbcActivityDays/'+DAY,'items',[f('actorUid',FIXTURE)],'__name__','ASCENDING',301)],
 ['Admin daily evidence',query(root+'/teyzaNbcActivityDays/'+DAY,'items',[],'__name__','ASCENDING',301)],
 ['Consultant directory',query(root,'teyzaNbcConsultants',[],'__name__','ASCENDING',101)],
 ['Prospect events',query(root+'/teyzaBusinessProspects/'+FIXTURE,'events',[],'createdAt','DESCENDING',26)],
 ['Historical contact evidence',query(root+'/teyzaBusinessProspects/'+FIXTURE,'events',[f('type',['contact','email_sent','message_accepted'],'IN')])],
 ['Support messages',query(root+'/teyzaSupportTickets/'+FIXTURE,'messages',[],'sequence','DESCENDING',60)],
 ['WhatsApp thread messages',query(root+'/teyzaNbcWhatsAppThreads/'+FIXTURE,'messages',[],'receivedAt','DESCENDING',60)],
 ['Prospect recipient dedupe',query(root,'teyzaBusinessProspects',[f('phone','+27000000000')],'__name__','ASCENDING',2)],
 ['Seller recipient dedupe',query(root,'teyzaSellerAccounts',[f('phone','+27000000000')],'__name__','ASCENDING',1)],
 ['WhatsApp preference dedupe',query(root,'teyzaWhatsAppPreferences',[f('phone','+27000000000')],'__name__','ASCENDING',1)],
 ['Seller support lookup',query(root,'teyzaSupportTickets',[f('ownerUid',FIXTURE)],'__name__','ASCENDING',26)],
 ['Ad status evidence',query(root,'teyzaShopperAds',[f('ownerUid',[FIXTURE,'nbc_readiness_synthetic_second'],'IN')])],
 ...['province','city','municipalityCode','localityId','category'].map(k=>['Admin geography '+k,query(root,'teyzaBusinessProspects',[f(k,k==='province'?'KwaZulu-Natal':FIXTURE)])]),
 ...['teyzaBusinessProspects','teyzaSupportTickets','teyzaWhatsAppPilotActions'].map(c=>['Routing sweep '+c,query(root,c,[],'__name__','ASCENDING',20)])
 ];
}
function decode(v){
 if(!v||typeof v!=='object')return null;
 if('mapValue'in v)return Object.fromEntries(Object.entries(v.mapValue.fields||{}).map(([k,x])=>[k,decode(x)]));
 if('arrayValue'in v)return (v.arrayValue.values||[]).map(decode);
 if('booleanValue'in v)return v.booleanValue;
 if('stringValue'in v)return v.stringValue;
 if('integerValue'in v)return Number(v.integerValue);
 if('doubleValue'in v)return v.doubleValue;
 return null;
}
function controls(d){
 const scope=d.scope,manual=d.manualSenders,inbox=d.whatsappInbox,work=d.workRouting,comm=d.businessCommunication;
 return {
  scope:{present:!!scope,enforce:scope?.enforce===true,operationalPilotEnabled:scope?.operationalPilot?.enabled===true,operationalTeamEnabled:scope?.operationalTeam?.enabled===true,teamAllowedCount:Array.isArray(scope?.operationalTeam?.consultantUids)?scope.operationalTeam.consultantUids.length:null,allowedCount:Array.isArray(scope?.operationalPilot?.consultantUids)?scope.operationalPilot.consultantUids.length:null},
  manualSenders:{present:!!manual,enabled:manual?.enabled===true,entries:Array.isArray(manual?.entries)?manual.entries.length:null,active:Array.isArray(manual?.entries)?manual.entries.filter(e=>e?.active===true).length:null},
  workRouting:{present:!!work,enabled:work?.enabled===true},
  whatsappInbox:{present:!!inbox,enabled:inbox?.enabled===true,centralNumberMatches:inbox?.centralNumber==='27798261972',phoneNumberIdPresent:/^\d{5,25}$/.test(inbox?.phoneNumberId||''),prospectCount:Array.isArray(inbox?.prospectIds)?inbox.prospectIds.length:null,consultantCount:Array.isArray(inbox?.consultantUids)?inbox.consultantUids.length:null,centralMarketingEnabled:inbox?.introduction?.enabled===true},
  directBusinessCommunication:{emailEnabled:comm?.emailEnabled===true,whatsappEnabled:comm?.whatsappEnabled===true}
 };
}
const status=e=>errorInfo(e).http??e?.status??null;
function functionView(n,f,webhookId){
 if(!f)return {name:n,present:false,ready:false};
 const t=TARGETS[n],env=f.serviceConfig?.environmentVariables||{},bindings=f.serviceConfig?.secretEnvironmentVariables||[],ev=f.eventTrigger;
 const actual=bindings.map(x=>x.key);
 const pathMatch=!t.document||ev?.eventType===t.event&&ev.eventFilters?.some(x=>x.attribute==='document'&&x.value===t.document)&&ev.eventFilters?.some(x=>x.attribute==='database'&&x.value==='(default)');
 const phoneNumberIdPresent=/^\d{5,25}$/.test(env.TEYZA_WHATSAPP_PHONE_NUMBER_ID||'');
 const phoneMatches=!t.phone||phoneNumberIdPresent&&!!webhookId&&env.TEYZA_WHATSAPP_PHONE_NUMBER_ID===webhookId;
 const secretsMatch=(t.secrets||[]).every(k=>bindings.some(x=>x.key===k&&x.secret===k&&typeof x.version==='string'&&x.version.length>0));
 const ready=f.state==='ACTIVE'&&pathMatch&&phoneMatches&&secretsMatch;
 return {name:n,present:true,state:f.state||null,revision:f.serviceConfig?.revision||null,triggerMatches:!!pathMatch,requiredSecretBindingsPresent:secretsMatch,phoneNumberIdPresent:t.phone?phoneNumberIdPresent:null,phoneNumberIdMatchesWebhook:t.phone?phoneMatches:null,apiVersion:t.phone&&/^v\d+\.\d+$/.test(env.TEYZA_WHATSAPP_API_VERSION||'')?env.TEYZA_WHATSAPP_API_VERSION:null,ready,secretBindingCount:actual.length};
}
async function main(){
 const requireClosed=process.argv[3]==='--require-closed';
 if(process.argv[2]!=='--read-only-production'||!(process.argv.length===3||process.argv.length===4&&requireClosed))throw Error('Use --read-only-production [--require-closed]. No deployment mode exists.');
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])if(process.env[k])throw Error('Unexpected environment override: '+k);
 await connect();const {Client}=require('firebase-tools/lib/apiv2');
 const client=(urlPrefix,apiVersion='v1')=>new Client({urlPrefix,apiVersion});
 const fire=client('https://firestore.googleapis.com'),fn=client('https://cloudfunctions.googleapis.com','v2'),rules=client('https://firebaserules.googleapis.com'),sec=client('https://secretmanager.googleapis.com'),sched=client('https://cloudscheduler.googleapis.com');
 // Never log raw response bodies: they may include customer IDs, config, or
 // provider metadata. POSTs are read-only Firestore Explain and bounded status-only outbox query.
 const get=(c,p,queryParams)=>c.request({method:'GET',path:p,queryParams,skipLog:{resBody:true,reqBody:true},timeout:45000}).then(r=>r.body);
 const maybe=async(c,p,queryParams)=>{try{return await get(c,p,queryParams);}catch(e){if(status(e)===404)return null;throw e;}};
 const report={project:PROJECT,mode:'READ_ONLY_PRODUCTION',observedAt:new Date().toISOString(),productionWrites:0,messagesSent:0,errors:[]};
 const attempt=async(label,fn)=>{try{return await fn();}catch(e){report.errors.push({check:label,http:status(e),code:errorInfo(e).code||null});return null;}};
 report.rules=await attempt('active rules',async()=>{
  const release=await get(rules,'/projects/'+PROJECT+'/releases/cloud.firestore');
  const active=release.rulesetName;
  const rs=await get(rules,'/'+active),files=rs.source?.files;
  const sha=Array.isArray(files)&&files.length===1&&typeof files[0].content==='string'?crypto.createHash('sha256').update(files[0].content).digest('hex'):null;
  return {activeRuleset:active,expected:('/'+active)===RULE,hashMatches:sha===RULE_HASH};
 });
 report.compositeIndexes=await attempt('composite index inventory',async()=>{
  let next,rows=[],pages=0;
  // Match the Firebase CLI's unparameterized first index-list request.
  // Request subsequent pages only if the service returns a page token.
  do{const r=await get(fire,DB+'/collectionGroups/-/indexes',next?{pageToken:next}:undefined);if(!r||typeof r!=='object'||r.indexes!==undefined&&!Array.isArray(r.indexes))throw Error('Unexpected index inventory response');rows.push(...(r.indexes||[]));next=r.nextPageToken;if(++pages>30)throw Error('Index inventory too large');}while(next);
  return rows.map(x=>({collection:x.name?.split('/collectionGroups/')[1]?.split('/')[0]||null,state:x.state,queryScope:x.queryScope,fields:(x.fields||[]).map(f=>({field:f.fieldPath,mode:f.order||f.arrayConfig||f.vectorConfig?.dimension||null}))}));
 });
 report.queryPlans=[];
 for(const [label,q] of probes()){
  try{
   const r=await fire.request({method:'POST',path:q.parent+':runQuery',body:q.body,skipLog:{resBody:true,reqBody:true},timeout:45000});
   const rows=Array.isArray(r.body)?r.body:[r.body];
   if(rows.some(x=>x?.document||x?.explainMetrics?.executionStats))throw Error('Unexpected executed query response');
   const plan=rows.find(x=>x?.explainMetrics?.planSummary)?.explainMetrics?.planSummary;
   report.queryPlans.push({check:label,pass:!!plan,indexesUsed:plan?.indexesUsed||[]});
  }catch(e){report.queryPlans.push({check:label,pass:false,http:status(e),code:errorInfo(e).code||null});}
 }
 report.indexReady=report.compositeIndexes!==null&&report.queryPlans.every(x=>x.pass);
 const actual={};
 for(const name of Object.keys(TARGETS))actual[name]=await attempt('function '+name,()=>maybe(fn,REGION+name));
 const webhookId=actual.teyzaWhatsAppWebhook?.serviceConfig?.environmentVariables?.TEYZA_WHATSAPP_PHONE_NUMBER_ID;
 report.functions=Object.keys(TARGETS).map(n=>functionView(n,actual[n],webhookId));
 report.scheduler=await attempt('NBC sweep scheduler',async()=>{
  const f=actual.teyzaNbcWorkSweep;if(!f)return {present:false};
  const job=await maybe(sched,'/projects/'+PROJECT+'/locations/us-central1/jobs/firebase-schedule-teyzaNbcWorkSweep-us-central1');
  return {present:!!job,state:job?.state||null,schedule:job?.schedule||null,timeZone:job?.timeZone||null};
 });
 report.secrets=[];
 for(const name of SECRET_NAMES){
  const s=await attempt('secret metadata '+name,()=>maybe(sec,'/projects/'+PROJECT+'/secrets/'+name+'/versions/latest'));
  report.secrets.push({name,present:!!s,state:s?.state||null,enabled:s?.state==='ENABLED'});
 }
 const d={};
 for(const n of ['scope','manualSenders','workRouting','whatsappInbox']){
  d[n]=await attempt('control '+n,async()=>{const v=await maybe(fire,DOC+'/teyzaNbcControl/'+n);return v?decode({mapValue:{fields:v.fields}}):null;});
 }
 d.businessCommunication=await attempt('business communication control',async()=>{const v=await maybe(fire,DOC+'/teyzaBusinessCommunicationSettings/control');return v?decode({mapValue:{fields:v.fields}}):null;});
 report.controls=controls(d);
 report.inboxPhoneIdMatchesWebhook=!!webhookId&&d.whatsappInbox?.phoneNumberId===webhookId;
 report.existingWhatsAppInfrastructureReady=report.functions.filter(x=>['teyzaWhatsAppWebhook','teyzaWhatsAppHumanReply'].includes(x.name)).every(x=>x.ready)&&report.secrets.every(x=>x.enabled);
 report.nbcWorkerPresent=report.functions.find(x=>x.name==='teyzaNbcWhatsAppReply')?.ready===true;
 report.routingWorkersPresent=report.functions.filter(x=>/^teyzaNbc(?:ProspectWork|SupportWork|InterestWork|WorkSweep)$/.test(x.name)).every(x=>x.ready)&&report.scheduler?.state==='ENABLED';
 report.activationGatesClosed=!report.controls.scope.operationalPilotEnabled&&!report.controls.scope.operationalTeamEnabled&&!report.controls.manualSenders.enabled&&!report.controls.workRouting.enabled&&!report.controls.whatsappInbox.enabled&&!report.controls.whatsappInbox.centralMarketingEnabled;
 report.outbox=await attempt('NBC outbox queued or sending',async()=>{
  const q=outboxProbe(),r=await fire.request({method:'POST',path:q.parent+':runQuery',body:q.body,skipLog:{resBody:true,reqBody:true},timeout:45000});
  const rows=Array.isArray(r.body)?r.body:[r.body];
  if(!rows.length||rows.some(x=>!x||typeof x!=='object'||x.error||x.document&&(!['queued','sending'].includes(x.document.fields?.status?.stringValue))))throw Error('Unexpected outbox query response');
  return {clear:!rows.some(x=>x.document),bounded:true};
 });
 report.predeployGatePassed=report.indexReady&&report.errors.length===0&&report.rules?.expected===true&&report.rules?.hashMatches===true&&report.existingWhatsAppInfrastructureReady&&report.activationGatesClosed&&report.outbox?.clear===true;
 report.productionEndToEndVerified=false;
 report.note='Cloud metadata and plan-only readiness, not live send/delivery, signed inbound acceptance, geography certification, source provenance or service account IAM verification. Missing functions are expected before deployment. No tokens accessed.';
 const folder=path.join(os.homedir(),'Teyza-NBC-Release-Evidence');fs.mkdirSync(folder,{recursive:true});
 const out=path.join(folder,'production-readiness-'+Date.now()+'.json');fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
 console.log(JSON.stringify(report,null,2));console.log('READ ONLY COMPLETE: '+out);
 if(!report.indexReady||report.errors.length||!report.rules?.expected||!report.rules?.hashMatches||requireClosed&&!report.predeployGatePassed)process.exitCode=2;
}
module.exports={probes,query,decode,controls,functionView,TARGETS,outboxProbe};
if(require.main===module)main().catch(e=>{console.error('READ ONLY CHECK STOPPED: '+(status(e)?'HTTP '+status(e):'Local authentication or configuration check failed.'));process.exitCode=1;});
