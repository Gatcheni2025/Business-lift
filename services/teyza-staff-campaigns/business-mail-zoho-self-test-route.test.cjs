'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createRoute}=require('./business-mail-zoho-self-test-route.cjs');
const {teyzaRequestedIntroduction}=require('./requested-introduction-email.js');
const placeId='ovt_'+'3'.repeat(64),recipient='requested@example.org',entry={placeId,name:'Fixture Shop',area:'Fixture Area',province:'KwaZulu-Natal'};
const requestReference='9 Dec, owner requested an email in recorded conversation';
function fixture({changed=false,missing=false,trackedByOther=false,status='ready',manualStatus=null,role='admin',permission='permission_required',requestedOffer=false}={}){
 const calls=[],id={role},token='fixture-token',route=createRoute();
 const deps={db:{async query(q,args){
   calls.push({q,args});
   if(q.includes('voucher_campaign_state'))return {rows:[{r:{state:permission}}]};
   if(q.includes('mailbox_correspondence_state'))return {rows:[{r:{state:manualStatus??status}}]};
   if(q.includes('_state'))return {rows:[{r:{state:status}}]};
   if(q.includes('mailbox_correspondence_record')){
    assert.equal(args[1],placeId);assert.equal(args[2],recipient);
    assert.deepEqual(JSON.parse(args[3]),entry);assert.equal(args[4],'Actual sent subject');assert.equal(args[5],true);
    if(status!=='ready')return {rows:[{r:{status:409,error:'Already recorded'}}]};
    status='manual_review';return {rows:[{r:{status:200,state:'recorded'}}]};
   }
   if(q.includes('business_mail_offer_queue')){
    assert.equal(args.length,6);assert.equal(args[1],placeId);assert.equal(args[2],recipient);assert.deepEqual(JSON.parse(args[3]),entry);assert.match(args[5],/12 months of completely free business listing/);
    return {rows:[{r:{status:200,result:{id:'offer-job',status:'queued'}}}]};
   }
   assert.match(q,/business_mail_queue/);assert.equal(args[1],placeId);assert.equal(args[2],recipient);
   assert.deepEqual(JSON.parse(args[3]),entry);assert.match(args[4],/Fixture Shop/);assert.match(args[5],requestedOffer?/12 months of completely free business listing/:/Thank you for asking us to contact you by email/);
   assert.equal(args[6],requestReference);assert.equal(args[7],true);
   return {rows:[{r:{status:200,result:{id:'job',status:'queued'}}}]};
 }},token,id,ops:{async run(){return {entry,consultantName:'Test Consultant',trackedByOther};}},
 contacts:{async lookup(){return {contacts:{email:missing?null:changed?'changed@example.org':recipient,whatsapp:null}};}},
 auth:{session:async()=>id},same:(a,b)=>a===b,requireAdmin(){throw Error('Role authorization is checked by the existing database');}};
 route.remember(token,placeId,{placeId});
 return {calls,run:data=>route.run({...deps,data})};
}
test('requested correspondence is neutral, personalized, and distinct from initial permission preview',()=>{
 const d=teyzaRequestedIntroduction({entry,consultantName:'Test Consultant'});
 assert.match(d.emailSubject,/Fixture Shop/);
 assert.match(d.emailBody,/Test Consultant/);assert.match(d.emailBody,/Fixture Area/);
 assert.doesNotMatch(d.emailBody,/voucher|R1,188|a\.html|i\.html/i);
});
test('canonical preview and requested response use authorized exact directory recipient',async()=>{
 const f=fixture(),r=await f.run({action:'status',placeId,recipient});
 assert.equal(r.state,'ready');assert.equal(r.sender,'support@teyza.co.za');assert.equal(r.replyTo,'support@teyza.co.za');assert.match(r.previewBody,/reply YES/);assert.match(r.body,/Thank you for asking/);
 const d=await f.run({action:'send_requested',placeId,recipient,attested:true,requestReference});
 assert.equal(d.state,'queued');assert.equal(f.calls.filter(x=>x.q.includes('_queue')).length,1);
});
test('reject old actions, missing evidence, changed recipients, edited bodies, and stale ownership',async()=>{
 const d={action:'send_requested',placeId,recipient,attested:true,requestReference};
 for(const [f,r] of [[fixture(),{...d,action:'pilot_send'}],[fixture(),{...d,action:'save_send'}],
 [fixture(),{...d,attested:false}],[fixture(),{...d,requestReference:''}],[fixture(),{...d,body:'Unexpected promotion'}],
 [fixture(),{...d,recipient:'different@example.org'}],[fixture({changed:true}),d],[fixture({trackedByOther:true}),d]]){
  await assert.rejects(f.run(r));assert.equal(f.calls.length,0);
 }
});

test('manual record never queues mail, survives status reload, and blocks a second record',async()=>{
 const f=fixture(),payload={action:'mark_sent',placeId,recipient,subject:'Actual sent subject',sender:'support@teyza.co.za',attested:true};
 const result=await f.run(payload);assert.equal(result.state,'manual_review');
 assert.equal(f.calls.filter(x=>x.q.includes('mailbox_correspondence_record')).length,1);
 assert.equal(f.calls.filter(x=>x.q.includes('business_mail_queue')).length,0);
 assert.equal((await f.run({action:'status',placeId,recipient})).state,'manual_review');
 await assert.rejects(f.run(payload),e=>e.status===409);
});
test('manual record requires a confirmed sent subject and exact authorized recipient',async()=>{
 const d={action:'mark_sent',placeId,recipient,subject:'Actual sent subject',sender:'support@teyza.co.za',attested:true};
 for(const [f,p] of [[fixture(),{...d,attested:false}],[fixture(),{...d,subject:''}],
 [fixture(),{...d,subject:'Injected\nheader'}],[fixture(),{...d,body:'Not a record'}],
 [fixture(),{...d,requestReference:'Not a send'}],[fixture(),{...d,sender:'personal@example.org'}],[fixture(),{...d,sender:undefined}],[fixture(),{...d,replyTo:'personal@example.org'}],[fixture(),{...d,recipient:'different@example.org'}],
 [fixture({changed:true}),d],[fixture({trackedByOther:true}),d]]){
  await assert.rejects(f.run(p));assert.equal(f.calls.length,0);
 }
});

test('voucher draft uses the exact business and consultant only with verified email permission',async()=>{
 const {teyzaBusinessIntroduction}=require('./business-introduction-email.js');
 const draft=teyzaBusinessIntroduction({entry,consultantName:'Zanele Ndlovu'});
 assert.equal(draft.emailSubject,'Fixture Shop: Your listing is live on Teyza (+ 12 months free)');
 assert.match(draft.emailBody,/^Dear Fixture Shop Team,/);
 assert.match(draft.emailBody,/Fixture Area/);
 assert.match(draft.emailBody,/My name is Zanele Ndlovu/);
 assert.match(draft.emailBody,/Warm regards,\n\nZanele Ndlovu/);
 assert.match(draft.emailBody,/When customers in Fixture Area and surrounding areas look for local businesses/);
 assert.match(draft.emailBody,/welcome voucher during registration in Teyza/);
 assert.match(draft.emailBody,/12-month free listing voucher is available to eligible businesses during registration/);
 assert.doesNotMatch(draft.emailBody,/\bDONE\b/);
 assert.match(draft.emailBody,/Support for your business in Fixture Area/);
 assert.doesNotMatch(draft.emailBody,/growing demand|actively searching|local support team in/i);
 assert.match(draft.emailBody,/R99\/month.*R1,188/);
 assert.match(draft.emailBody,/No banking details or card required/);
 assert.match(draft.emailBody,/No automatic billing for the free listing/);
 assert.match(draft.emailBody,/Optional selling and advertising are separate paid services/);
 assert.match(draft.emailBody,/Google Play Store \(Android\) or Apple App Store \(iPhone\)/);
 assert.match(draft.emailBody,/subject to eligibility, approval and voucher redemption/);
 assert.match(draft.emailBody,/https:\/\/teyza\.co\.za/);
 assert.match(draft.emailBody,/Unsubscribe/);
 assert.doesNotMatch(draft.emailBody,/business financing|limited-time|in 2 minutes/i);
 const f=fixture({permission:'ready'}),r=await f.run({action:'status',placeId,recipient});
 assert.equal(r.previewKind,'welcome_offer');assert.equal(r.previewSubject,draft.emailSubject);assert.equal(r.previewBody,teyzaBusinessIntroduction({entry,consultantName:'Test Consultant'}).emailBody);
 assert.match(r.previewBody,/12 months of completely free business listing/);
 assert.doesNotMatch(r.body,/voucher|R1,188/);
 await f.run({action:'send_requested',placeId,recipient,attested:true,requestReference});
 assert.equal(f.calls.filter(x=>x.q.includes('business_mail_queue')).length,1);
});
test('no voucher draft for unknown permission, suppression, duplicate, or uncertain send',async()=>{
 for(const [status,permission] of [['ready','permission_required'],['ready','blocked'],['ready','unavailable'],['manual_review','ready'],['confirmed_sent','ready'],['queued','ready'],['blocked','ready']]){
  const f=fixture({status,permission}),r=await f.run({action:'status',placeId,recipient});
  assert.equal(r.previewKind,'permission_request');assert.doesNotMatch(r.previewBody,/voucher|R1,188/i);
  assert.equal(f.calls.filter(x=>x.q.includes('business_mail_queue')).length,0);
 }
});

test('direct correspondence cannot override the fixed sender or reply address',async()=>{
 const data={action:'send_requested',placeId,recipient,attested:true,requestReference};
 for(const field of ['sender','from','fromAddress','replyTo','reply_to','replyToAddress','senderAddress']){
  const f=fixture();await assert.rejects(f.run({...data,[field]:'personal@example.org'}),e=>e.status===400);assert.equal(f.calls.length,0);
 }
});

test('external Sent Items recipient is record-only and only when directory email is missing',async()=>{
 const d={action:'mark_sent',placeId,recipient,subject:'Actual sent subject',sender:'support@teyza.co.za',attested:true,externalRecipient:true};
 const f=fixture({missing:true});assert.equal((await f.run(d)).state,'manual_review');
 assert.equal(f.calls.filter(x=>x.q.includes('business_mail_queue')).length,0);
 await assert.rejects(f.run(d),e=>e.status===409);
 for(const [g,p] of [[fixture(),d],[fixture({missing:true,trackedByOther:true}),d],[fixture({missing:true}),{...d,externalRecipient:undefined}],[fixture({missing:true}),{...d,attested:false}],[fixture({missing:true}),{action:'send_requested',placeId,recipient,requestReference,attested:true,externalRecipient:true}]]){
  await assert.rejects(g.run(p));assert.equal(g.calls.length,0);
 }
});
test('manual eligibility is separate from direct worker eligibility',async()=>{
 const f=fixture({status:'unavailable',manualStatus:'ready'});const res=await f.run({action:'status',placeId,recipient});
 assert.equal(res.state,'unavailable');assert.equal(res.manualRecordState,'ready');
});

test('requested listing information uses the exact approved template and same existing mail queue only with verified permission',async()=>{
 const d={action:'send_requested_offer',placeId,recipient,attested:true,requestReference};
 const f=fixture({permission:'ready',requestedOffer:true});
 assert.equal((await f.run(d)).state,'queued');
 assert.equal(f.calls.filter(x=>x.q.includes('business_mail_offer_queue')).length,1);
 assert.match(f.calls.find(x=>x.q.includes('business_mail_offer_queue')).args[4],/Your listing is live/);
 assert.equal(f.calls.filter(x=>x.q.includes('voucher_campaign_state')).length,1);
 for(const permission of ['permission_required','blocked','unavailable','locked','recorded']){
  const f=fixture({permission,requestedOffer:true});
  await assert.rejects(f.run(d),e=>e.status===403);
  assert.equal(f.calls.filter(x=>x.q.includes('business_mail_queue')).length,0);
 }
 for(const patch of [{attested:false},{requestReference:''},{body:'client supplied'},{sender:'elsewhere@example.org'}]){
  const f=fixture({permission:'ready',requestedOffer:true});await assert.rejects(f.run({...d,...patch}));assert.equal(f.calls.length,0);
 }
});

test('one-click offer uses stored authorization only, not browser attestation',async()=>{
 const d={action:'send_permitted_offer',placeId,recipient};
 const f=fixture({permission:'ready'});
 assert.equal((await f.run({action:'status',placeId,recipient})).oneClickOffer,true);
 assert.equal((await f.run(d)).state,'queued');
 assert.equal(f.calls.filter(x=>x.q.includes('business_mail_offer_queue')).length,1);
 assert.equal(f.calls.filter(x=>x.q.includes('business_mail_queue')).length,0);
 for(const permission of ['permission_required','blocked','unavailable','locked']){
   const g=fixture({permission});assert.equal((await g.run({action:'status',placeId,recipient})).oneClickOffer,false);
   await assert.rejects(g.run(d),e=>e.status===403);assert.equal(g.calls.filter(x=>x.q.includes('business_mail_offer_queue')).length,0);
 }
 for(const [g,p] of [[fixture({permission:'ready',changed:true}),d],[fixture({permission:'ready',trackedByOther:true}),d],[fixture({permission:'ready'}),{...d,requestReference:'fake',attested:true}],[fixture({permission:'ready'}),{...d,body:'unreviewed'}]]){
   await assert.rejects(g.run(p));assert.equal(g.calls.length,0);
 }
});

test('requested individual Zoho reply needs no marketing permission',async()=>{
 const f=fixture({permission:'permission_required'});assert.equal((await f.run({action:'send_zoho',placeId,recipient,attested:true,requestReference})).state,'queued');
 assert.equal(f.calls.filter(c=>c.q.includes('business_mail_queue')).length,1);
 assert.equal(f.calls.filter(c=>c.q.includes('voucher_campaign_state')).length,0);
});
test('internal tests do not require directory selection and reject external or injected recipients',async()=>{
 const route=createRoute(),id={role:'admin'},token='fixture-token',reference='12345678-1234-1234-1234-123456789abc';
 let calls=[];const deps={id,token,auth:{session:async()=>id},same:(a,b)=>a===b,requireAdmin(){},db:{async query(q,a){calls.push(q);return {rows:[{r:q.includes('_access')?true:q.includes('_queue')?{status:200,state:'queued',reference}:{state:'accepted',messageId:'123'}}]};}}};
 assert.deepEqual(await route.run({...deps,data:{action:'zoho_test_access'}}),{allowed:true});
 assert.equal((await route.run({...deps,data:{action:'zoho_test_send',recipient:'admin@teyza.co.za'}})).reference,reference);
 assert.equal((await route.run({...deps,data:{action:'zoho_test_send',recipient:'support@teyza.co.za'}})).reference,reference);
 assert.equal((await route.run({...deps,data:{action:'zoho_test_status',reference}})).messageId,'123');
 for(const data of [{action:'zoho_test_send',recipient:'external@example.org'},{action:'zoho_test_send',recipient:'admin@teyza.co.za',body:'promotion'},{action:'zoho_test_send',recipient:'admin@teyza.co.za,other@example.org'}])await assert.rejects(route.run({...deps,data}));
 await assert.rejects(route.run({...deps,requireAdmin(){throw Error('Forbidden');},data:{action:'zoho_test_send',recipient:'admin@teyza.co.za'}}));
 assert.equal(calls.filter(q=>q.includes('_queue')).length,2);
});

test('self address remains forbidden in ordinary correspondence',async()=>{
 const f=fixture();await assert.rejects(f.run({action:'send_zoho',placeId,recipient:'support@teyza.co.za',requestReference,attested:true}),e=>e.status===400);assert.equal(f.calls.length,0);
});
