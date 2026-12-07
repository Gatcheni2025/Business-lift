'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createListingBilling,PURPOSE}=require('./listing-billing-worker.cjs');
const now=Date.now(),reg='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',paymentId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',email='owner@example.invalid',verificationReference='TZV-'+paymentId.replaceAll('-','');
function fixture({enabled=true,liveAccepted=true,timeout=false,wrongAmount=false,paused=false}={}){
 const key=crypto.randomBytes(32),iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(Buffer.from(['teyza-vps-listing-card-verification',paymentId,verificationReference,'live',1].join('|')));
 const sealed=Buffer.concat([iv,cipher.update('AUTH_fixture1234'),cipher.final(),cipher.getAuthTag()]).toString('hex');
 let p=null,settled=false,requests=0,posts=0,writes=0,queries=0,challenge=null;
 const db={query:async(sql,args)=>{
  queries++;const ret=response=>({rows:[{response}]});
  if(sql.includes('current_user'))return {rows:[{role:'teyza_registration_payment',isolated:true}]};
  if(sql.includes('listing_billing_reconcile'))return {rows:p&&!settled?[{response:p}]:[]};
  if(sql.includes('listing_billing_candidates'))return {rows:p?[]:[{response:reg}]};
  if(sql.includes('listing_billing_claim')){p={registrationId:reg,reference:'TZL-'+args[1].replaceAll('-',''),claimedAt:now,email,paymentId,verificationReference,keyVersion:1,sealed};return ret(p);}
  if(sql.includes('listing_billing_paid')){assert.equal(args[3],9900);assert.equal(args[4],'ZAR');settled=true;writes++;return ret(true);}
  if(sql.includes('listing_billing_pause')){challenge=args[1];return ret(true);}
  throw Error('Unexpected query');
 }};
 const fetchImpl=async(url,init)=>{
  requests++;assert.equal(url.origin,'https://api.paystack.co');assert.equal(init.redirect,'error');
  if(init.method==='POST'){
   posts++;assert.equal(url.pathname,'/transaction/charge_authorization');
   const b=JSON.parse(init.body);assert.equal(b.authorization_code,'AUTH_fixture1234');assert.equal(b.amount,'9900');assert.equal(b.currency,'ZAR');assert.equal(b.reference,p.reference);assert.equal(b.email,email);
   if(timeout)throw Error('Ambiguous network outcome');
   return Response.json({status:true,data:{reference:p.reference,...(paused?{paused:true,authorization_url:'https://checkout.paystack.com/resume/fixture'}:{})}});
  }
  assert.equal(url.pathname,'/transaction/verify/'+p.reference);
  return Response.json({status:true,data:{id:1234567,status:paused?'pending':'success',reference:p.reference,domain:'live',channel:'card',amount:wrongAmount?1000:9900,currency:'ZAR',customer:{email},paid_at:new Date(now).toISOString(),metadata:{purpose:PURPOSE,registrationId:reg}}});
 };
 const worker=createListingBilling({db,secret:'sk_live_'+'a'.repeat(32),authorizationKey:key,enabled,liveAccepted,fetchImpl,clock:()=>now});
 return {worker,counts:()=>({queries,requests,posts,writes,challenge})};
}
test('disabled and unaccepted billing makes no provider or database calls',async()=>{
 for(const f of [fixture({enabled:false}),fixture({liveAccepted:false})]){assert.equal((await f.worker.sweep()).enabled,false);assert.equal(f.counts().queries,0);assert.equal(f.counts().posts,0);}
});
test('one R99 dispatch, independently verified before entitlement; never repeats',async()=>{
 const f=fixture();assert.equal((await f.worker.sweep()).paid,1);assert.equal((await f.worker.sweep()).dispatched,0);assert.equal(f.counts().posts,1);assert.equal(f.counts().writes,1);
});
test('ambiguous dispatch reconciles original reference without a second POST',async()=>{
 const f=fixture({timeout:true});assert.equal((await f.worker.sweep()).needsReview,1);assert.equal((await f.worker.sweep()).paid,1);assert.equal(f.counts().posts,1);
});
test('wrong amount cannot grant entitlement; challenged charge exposes only hosted resume',async()=>{
 const bad=fixture({wrongAmount:true});assert.equal((await bad.worker.sweep()).needsReview,1);assert.equal((await bad.worker.sweep()).needsReview,1);assert.equal(bad.counts().posts,1);assert.equal(bad.counts().writes,0);
 const p=fixture({paused:true});assert.equal((await p.worker.sweep()).paid,0);assert.equal(p.counts().challenge,'https://checkout.paystack.com/resume/fixture');assert.equal((await p.worker.sweep()).dispatched,0);assert.equal(p.counts().posts,1);assert.equal(p.counts().writes,0);
});
