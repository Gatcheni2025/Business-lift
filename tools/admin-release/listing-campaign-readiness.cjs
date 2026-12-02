'use strict';
// Read-only production status; no PII, auth tokens, secrets, writes, messages.
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {connect,PROJECT,errorInfo}=require('./firebase-client.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const Invite=require('../../services/teyza-mobile-v39/nbc-registration-invite');
const ROOT=path.resolve(__dirname,'../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const knownRules='e24e0e7761e0ee9a0786d3109e6d5e1bff7cffe47e667bb474e00eb49213cf63';
const flags=['enabled','catalogPublished','termsPublished','artworkApproved','paidListingAvailable','claimLinkPublished','claimClientAccepted','directInvitationsEnabled','shortLinksPublished'];
async function main(){
 for(const k of ['FIRESTORE_EMULATOR_HOST','FIRESTORE_HOST','FIREBASE_CONFIG'])if(process.env[k])throw Error('Unexpected environment override: '+k);
 await connect();
 const {Client}=require('firebase-tools/lib/apiv2');
 const get=(prefix,apiVersion,p)=>new Client({urlPrefix:prefix,apiVersion}).request({method:'GET',path:p,timeout:45000,skipLog:{resBody:true,reqBody:true}}).then(r=>r.body);
 const r={project:PROJECT,productionWrites:0,messagesSent:0,errors:[]};
 async function probe(name,fn){try{return await fn();}catch(e){r.errors.push({check:name,http:errorInfo(e).http||null,code:errorInfo(e).code||null});return null;}}
 const rule=await probe('Firestore rules',async()=>{
  const rel=await get('https://firebaserules.googleapis.com','v1','/projects/'+PROJECT+'/releases/cloud.firestore');
  const rs=await get('https://firebaserules.googleapis.com','v1','/'+rel.rulesetName),files=rs.source?.files;
  const hash=files?.length===1&&typeof files[0].content==='string'?sha(files[0].content):null;
  return {name:rel.rulesetName,sha256:hash,knownReviewedHash:hash===knownRules};
 });r.rules=rule;
 r.backend=await probe('teyzaMobile',async()=>{
  const x=await get('https://cloudfunctions.googleapis.com','v2','/projects/'+PROJECT+'/locations/us-central1/functions/teyzaMobile');
  return {state:x.state,revision:x.serviceConfig?.revision,updateTime:x.updateTime,entryPoint:x.buildConfig?.entryPoint,sourceGeneration:x.buildConfig?.sourceProvenance?.resolvedStorageSource?.generation||null};
 });
 const fire=p=>get('https://firestore.googleapis.com','v1','/projects/'+PROJECT+'/databases/(default)/documents/'+p);
 r.control=await probe('campaign control',async()=>{
  let d;try{d=await fire(Invite.CONTROL);}catch(e){if(errorInfo(e).http===404)d=null;else throw e;}
  const c=d?decode({mapValue:{fields:d.fields}}):null,p=c?.listingOffer;
  return {exists:!!d,updatedAt:d?.updateTime||null,registrationInvitationsEnabled:c?.enabled===true,flags:Object.fromEntries(flags.map(k=>[k,p?.[k]===true])),termsVersion:p?.termsVersion||null,artworkMatches:p?.artworkId===Invite.MASTER_ARTWORK.artworkId&&p?.artworkSha256===Invite.MASTER_ARTWORK.artworkSha256,offerReady:!!Invite.offerTerms(c),directReady:Invite.directReady(c)};
 });
 r.scope=await probe('NBC operating scope',async()=>{
  const x=decode({mapValue:{fields:(await fire('teyzaNbcControl/scope')).fields}}),s=decode({mapValue:{fields:(await fire('teyzaNbcControl/manualSenders')).fields}});
  return {operationalPilotEnabled:x?.operationalPilot?.enabled===true,operationalTeamEnabled:x?.operationalTeam?.enabled===true,manualSendersEnabled:s?.enabled===true};
 });
 const assets=require('../app-first-release/listing-offer-assets.json').files;
 r.liveAssets=[];
 for(const a of assets){
  const result=await probe(a.destination,async()=>{
   const expected=a.sha256||sha(fs.readFileSync(path.join(ROOT,a.source)));
   const res=await fetch('https://teyza.co.za'+a.destination,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
   if(!res.ok)return {http:res.status,match:false};
   const raw=Buffer.from(await res.arrayBuffer());return {http:res.status,match:sha(raw)===expected};
  });r.liveAssets.push({path:a.destination,...result});
 }
 r.backendDeploymentVerified=false;
 r.commercialAcceptanceVerified=false;
 r.note='Control flags and static asset matches are not proof of a working checkout, accepted signed clients, consent, or actual claim redemption. Review missing evidence before activation. No settings changed.';
 console.log(JSON.stringify(r,null,2));if(r.errors.length||!r.rules?.knownReviewedHash||r.backend?.state!=='ACTIVE')process.exitCode=2;
}
main().catch(e=>{console.error('Readiness stopped: '+(errorInfo(e).http||errorInfo(e).code||'configuration or request error'));process.exitCode=1;});
