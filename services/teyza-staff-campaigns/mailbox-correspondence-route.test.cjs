'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createRoute}=require('./mailbox-correspondence-route.cjs');
const placeId='ovt_'+'e'.repeat(64),email='business@example.org',entry={placeId,name:'Fixture shop',area:'Fixture area',province:'KwaZulu-Natal'};
const payload={action:'record_mail',placeId,recipient:email,subject:'Actual support reply',attested:true};
function fixture({changed=false,other=false}={}){
 const calls=[],id={role:'admin'},token='fixture-token';
 let saved=false;
 const route=createRoute();
 const deps={db:{async query(q,args){
   calls.push({q,args});
   if(q.includes('_state'))return {rows:[{r:{state:saved?'recorded':'ready'}}]};
   assert.match(q,/_record/);assert.equal(args[1],placeId);assert.equal(args[2],email);assert.deepEqual(JSON.parse(args[3]),entry);
   if(saved)return {rows:[{r:{status:409}}]};
   saved=true;return {rows:[{r:{status:200,state:'recorded'}}]};
 }},token,id,ops:{async run(i,t,action,d){
   if(action==='saved_details'&&!saved)throw Object.assign(Error('Reopen contact'),{status:404});
   return {entry,trackedByOther:other};}},contacts:{async lookup(){return {contacts:{email:changed?'changed@example.org':email,whatsapp:null}};}},
 auth:{session:async()=>id},same:(a,b)=>a===b,requireAdmin(){}};
 route.remember(token,placeId,{placeId});
 return {calls,run:data=>route.run({...deps,data}),route,deps};
}
test('read current record and save exactly once without provider calls',async()=>{
 const f=fixture();assert.equal((await f.run({action:'status',placeId,recipient:email})).state,'ready');
 assert.equal((await f.run(payload)).state,'recorded');
 assert.equal((await f.run({action:'status',placeId,recipient:email})).state,'recorded');
 await assert.rejects(f.run(payload));assert.equal(f.calls.filter(x=>x.q.includes('_record')).length,2);
});
test('old campaign, unknown actions, false attestation, changed recipient and other assignment are blocked',async()=>{
 for(const [f,d] of [[fixture(),{...payload,action:'save_send'}],[fixture(),{...payload,attested:false}],
 [fixture(),{...payload,action:'unknown'}],[fixture({changed:true}),payload],[fixture({other:true}),payload]]){
  await assert.rejects(f.run(d));assert.equal(f.calls.length,0);
 }
});
