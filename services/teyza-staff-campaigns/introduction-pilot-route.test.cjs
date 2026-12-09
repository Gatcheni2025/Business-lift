'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {teyzaFirstIntroduction}=require('./first-introduction-email.js');
const {createRoute}=require('./introduction-pilot-route.cjs');
const placeId='ovt_'+'1'.repeat(64),recipient='pilot@example.org',entry={placeId,name:'Fixture Business',area:'Fixture Town',province:'KwaZulu-Natal'};
test('approved first introduction is personalized and contains no voucher promotion',()=>{
 const d=teyzaFirstIntroduction({entry,consultantName:'Test Consultant',drafts:{whatsappBody:'Existing WhatsApp'}});
 assert.match(d.emailSubject,/Fixture Business/);
 assert.match(d.emailBody,/Test Consultant/);assert.match(d.emailBody,/Fixture Town/);
 assert.match(d.emailBody,/reply YES/);assert.match(d.emailBody,/ or NO /);
 assert.doesNotMatch(d.emailBody,/R1,188|voucher|a\.html|i\.html/i);
 assert.equal(d.whatsappBody,'Existing WhatsApp');
});
function fixture({admin=true,changed=false,trackedByOther=false,status='ready'}={}){
 const calls=[],id={role:admin?'admin':'nbc'},token='fixture-token',route=createRoute();
 const deps={db:{async query(q,args){
   calls.push({q,args});
   if(q.includes('_state'))return {rows:[{r:{state:status}}]};
   assert.match(q,/_queue/);assert.equal(args[1],placeId);assert.equal(args[2],recipient);
   assert.deepEqual(JSON.parse(args[3]),entry);assert.match(args[4],/Fixture Business/);
   assert.match(args[5],/reply YES/);assert.equal(args[6],true);
   return {rows:[{r:{status:200,result:{id:'job',status:'queued'}}}]};
 }},token,id,ops:{async run(){return {entry,consultantName:'Test Consultant',trackedByOther};}},
 contacts:{async lookup(){return {contacts:{email:changed?'changed@example.org':recipient,whatsapp:null}};}},
 auth:{session:async()=>id},same:(a,b)=>a===b,requireAdmin(i){if(i.role!=='admin')throw Object.assign(Error('Admin only'),{status:403});}};
 route.remember(token,placeId,{placeId});
 return {calls,run:data=>route.run({...deps,data})};
}
test('status returns the actual canonical draft, submit queues only the exact authorized recipient',async()=>{
 const f=fixture(),r=await f.run({action:'status',placeId,recipient});
 assert.equal(r.state,'ready');assert.match(r.subject,/Fixture Business/);assert.match(r.body,/reply YES/);
 assert.equal(r.whatsappNumber,null);
 const queued=await f.run({action:'pilot_send',placeId,recipient,attested:true});
 assert.deepEqual(queued,{state:'queued',reference:'job',whatsappNumber:null});
 assert.equal(f.calls.filter(x=>x.q.includes('_queue')).length,1);
});
test('old manual record and campaign actions, false authorization, altered message and recipient, and NBC sends are rejected',async()=>{
 const d={action:'pilot_send',placeId,recipient,attested:true};
 for(const [f,request] of [[fixture(),{...d,action:'record_mail'}],[fixture(),{...d,action:'save_send'}],
 [fixture(),{...d,attested:false}],[fixture(),{...d,body:'Injected content'}],[fixture(),{...d,recipient:'wrong@example.org'}],
 [fixture({admin:false}),d],[fixture({changed:true}),d],[fixture({trackedByOther:true}),d]]){
  await assert.rejects(f.run(request));assert.equal(f.calls.length,0);
 }
 const n=fixture({admin:false});assert.equal((await n.run({action:'status',placeId,recipient})).state,'pilot_admin');
});
