'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {run,message,listingLive,config}=require('./registration-decision-worker.cjs');
const settings={enabled:true,rolloutStart:'2020-01-01T00:00:00Z',email:{region:'us',accountId:'12345',clientId:'fixture',clientSecret:'fixture',refreshToken:'fixture'}};
const response=x=>({ok:true,json:async()=>x});
const job={decision:'approved',businessName:'Fixture shop',active:true,freeActive:true,probe:null,recipient:'fixture@example.invalid'};
function dbFor(j){let claimed=false;const settled=[];return {settled,async query(q,args){
 if(q.includes('current_user'))return {rows:[{role:'teyza_registration_notifier'}]};
 if(q.includes('claim_registration_decision')){if(claimed)return {rows:[{job:{status:'empty'}}]};claimed=true;return {rows:[{job:{...j,status:'claimed',channel:args[0],attempt:args[2]}}]};}
 settled.push(args);return {rows:[{settled:true}]};
 }};}
test('approved address-only never claims live; corrections link to the original registration',()=>{
 assert.match(message(job,false).body,/map publication has not yet been confirmed/);
 assert.doesNotMatch(message(job,false).body,/listing is live/);
 const m=message({...job,decision:'needs_correction',reason:'Upload a clearer business photo'},false);
 assert.match(m.body,/Upload a clearer business photo/);assert.match(m.body,/business-registration-public.html/);assert.match(m.body,/resubmit/);
 assert.match(message({...job,decision:'rejected',reason:'Ownership not confirmed'},false).body,/has not been approved/);
});
test('live statement requires exact ID in public verified listing response',async()=>{
 const p={id:'12345678-1234-1234-1234-123456789012',lat:-29.85,lon:31.02,category:'spaza'};
 assert.equal(await listingLive(async()=>{throw Error('offline')},{...job,probe:p}),false);
 assert.equal(await listingLive(async()=>response({schema:1,provider:'teyza_verified',entries:[{id:'other',teyzaVerified:true}]}),{...job,probe:p}),false);
 assert.equal(await listingLive(async()=>response({schema:1,provider:'teyza_verified',entries:[{id:p.id,teyzaVerified:true}]}),{...job,probe:p}),true);
});
test('Zoho acceptance is recorded once, not as delivered',async()=>{
 const db=dbFor(job),requests=[];
 const counts=await run({db,settings,fetchImpl:async(u,o)=>{requests.push({u:String(u),o});return requests.length===1?response({access_token:'fixture'}):response({status:{code:200},data:{messageId:'123456'}});}});
 assert.deepEqual(counts,{accepted:1,needs_review:0,skipped:0});assert.equal(requests.length,2);
 assert.equal(JSON.parse(requests[1].o.body).toAddress,job.recipient);
 assert.deepEqual(db.settled[0].slice(1),['accepted','123456']);
});
test('uncertain send is not retried and unapproved WhatsApp configuration is rejected',async()=>{
 const db=dbFor(job);let calls=0;
 const counts=await run({db,settings,fetchImpl:async()=>{calls++;if(calls===1)return response({access_token:'fixture'});throw Error('timeout');}});
 assert.equal(counts.needs_review,1);assert.equal(calls,2);assert.deepEqual(db.settled[0].slice(1),['needs_review',null]);
 assert.throws(()=>config({...settings,whatsapp:{phoneNumberId:'12345',apiVersion:'v26.0',token:'fixture-token-not-a-real-token',templates:{}}}));
});
test('WhatsApp uses only an explicitly accepted template and current verified recipient',async()=>{
 const templates=Object.fromEntries(['approved_live','approved_pending','needs_correction','rejected'].map(k=>[k,{name:'fixture_'+k,language:'en',approvedContract:true,bodyFields:'businessName,detail'}]));
 const db=dbFor({...job,decision:'needs_correction',recipient:'+27820000705',reason:'Missing business photo'});let sent;
 const counts=await run({db,settings:{enabled:true,rolloutStart:settings.rolloutStart,whatsapp:{phoneNumberId:'12345',apiVersion:'v26.0',token:'fixture-token-not-a-real-token',templates}},fetchImpl:async(u,o)=>{sent=JSON.parse(o.body);return response({messages:[{id:'wamid.fixture'}]});}});
 assert.equal(counts.accepted,1);assert.equal(sent.to,'27820000705');assert.equal(sent.template.name,'fixture_needs_correction');assert.equal(sent.template.components[0].parameters[1].text,'Missing business photo');
});
