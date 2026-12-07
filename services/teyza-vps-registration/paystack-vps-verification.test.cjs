'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createPaystackVerification,TERMS}=require('./paystack-vps-verification.cjs');
const now=Date.now(),identity={firebaseUid:'owner-a',providerId:'google.com',providerSubject:'subject-a',email:'a@example.invalid',emailVerified:true};
const consent={termsVersion:TERMS,refundVerification:true,recurringAfterApproval:true,cancelFutureCharges:true};
function fixture({enabled=true,environment='test',liveAccepted=false,failInitialize=false,nonReusable=false,wrongRefund=false}={}){
 let p=null,refund=null,paid=false,paidData=null,initializationAttempts=0,refundAttempts=0,providerPaths=[];
 const db={query:async(sql,args)=>{
  const ret=response=>({rows:[{response}]});
  if(sql.includes('card_begin(')){
   if(p)return ret({status:200,dispatch:false,result:p});
   const paymentId=args[4],suffix=paymentId.replaceAll('-','');
   p={paymentId,reference:'TZV-'+suffix,refundReference:'TZR-'+suffix,email:identity.email,environment,consentAt:now,state:'initializing',eligible:false,refundDispatched:false};return ret({status:200,dispatch:true,result:p});
  }
  if(sql.includes('card_save_checkout')){p={...p,state:'checkout',checkoutUrl:args[2]};return ret(true);}
  if(sql.includes('card_owner_lookup'))return ret(p?{status:200,result:p}:{status:404});
  if(sql.includes('card_reconcile_candidates'))return {rows:p&&p.state!=='refunded'?[{response:p}]:[]};
  if(sql.includes('card_record_paid')){paidData=args[4]?Buffer.from(args[4]):null;p={...p,state:'refund_required',transactionId:args[2],eligible:!!paidData,checkoutUrl:null};return ret(true);}
  if(sql.includes('card_claim_refund')){p={...p,refundDispatched:true};return ret(true);}
  if(sql.includes('card_record_refunded')){p={...p,state:'refunded'};return ret(true);}
  throw Error('Unexpected SQL');
 }};
 const fetchImpl=async(url,init)=>{
  const path=url.pathname;providerPaths.push(path);assert.equal(url.origin,'https://api.paystack.co');assert.equal(init.redirect,'error');
  if(path==='/transaction/initialize'){initializationAttempts++;const body=JSON.parse(init.body);assert.equal(body.amount,'1000');assert.deepEqual(body.channels,['card']);assert(!Object.hasOwn(body,'plan'));
   if(failInitialize)throw Error('Ambiguous timeout');return Response.json({status:true,data:{reference:p.reference,authorization_url:'https://checkout.paystack.com/fixture'}});
  }
  if(path.startsWith('/transaction/verify/'))return Response.json({status:true,data:paid?{id:12345,reference:p.reference,domain:environment,amount:1000,currency:'ZAR',channel:'card',status:'success',paid_at:new Date(now).toISOString(),customer:{email:identity.email},metadata:{purpose:'teyza-vps-listing-card-verification',paymentId:p.paymentId,termsVersion:TERMS},authorization:{channel:'card',reusable:!nonReusable,authorization_code:'AUTH_testcard1234'}}:{status:'abandoned'}});
  if(path==='/refund'&&init.method==='POST'){refundAttempts++;const body=JSON.parse(init.body);assert.equal(body.reference,p.refundReference);assert.equal(body.amount,1000);refund={reference:p.refundReference,domain:environment,amount:wrongRefund?9900:1000,currency:'ZAR',transaction:12345,status:'processed'};return Response.json({status:true,data:refund});}
  if(path==='/refund')return Response.json({status:true,data:refund?[refund]:[]});
  throw Error('Unexpected provider request');
 };
 const service=createPaystackVerification({db,secret:'sk_'+environment+'_'+'x'.repeat(32),authorizationKey:crypto.randomBytes(32),environment,enabled,liveAccepted,fetchImpl,clock:()=>now});
 return {service,pay:()=>paid=true,counts:()=>({initializationAttempts,refundAttempts}),record:()=>p,sealed:()=>paidData,paths:()=>providerPaths};
}
test('disabled or unaccepted live mode never contacts Paystack',async()=>{
 for(const f of [fixture({enabled:false}),fixture({environment:'live'})]){
  await assert.rejects(()=>f.service.start(identity,consent),e=>e.status===404);assert.equal(f.paths().length,0);
 }
});
test('one R10 checkout, server reconciliation, encrypted reusable authorization and one processed refund',async()=>{
 const f=fixture();
 await assert.rejects(()=>f.service.start(identity,{...consent,recurringAfterApproval:false}),e=>e.status===400);
 const a=await f.service.start(identity,consent),b=await f.service.start(identity,consent);
 assert.equal(a.checkoutUrl,b.checkoutUrl);assert.equal(f.counts().initializationAttempts,1);assert.equal(a.membershipActive,false);
 f.pay();assert.equal((await f.service.sweep()).advanced,1);
 assert.equal(f.record().state,'refund_required');assert(f.sealed());assert(!f.sealed().includes(Buffer.from('AUTH_testcard1234')));
 assert.equal((await f.service.sweep()).advanced,1);assert.equal((await f.service.lookup(identity)).state,'verification_refunded');
 await f.service.sweep();assert.deepEqual(f.counts(),{initializationAttempts:1,refundAttempts:1});assert(!f.paths().some(p=>p.includes('charge_authorization')));
});
test('ambiguous checkout never creates a second transaction; reconciliation can still refund',async()=>{
 const f=fixture({failInitialize:true});await assert.rejects(()=>f.service.start(identity,consent));
 assert.equal((await f.service.start(identity,consent)).state,'initializing');assert.equal(f.counts().initializationAttempts,1);
 f.pay();await f.service.sweep();await f.service.sweep();assert.equal(f.counts().refundAttempts,1);
});
test('non-reusable card still refunded; mismatched refund never satisfies proof',async()=>{
 const f=fixture({nonReusable:true});await f.service.start(identity,consent);f.pay();await f.service.sweep();await f.service.sweep();assert.equal((await f.service.lookup(identity)).state,'refunded_card_not_eligible');
 const bad=fixture({wrongRefund:true});await bad.service.start(identity,consent);bad.pay();await bad.service.sweep();assert.equal((await bad.service.sweep()).needsReview,1);assert.equal(bad.record().state,'refund_required');await bad.service.sweep();assert.equal(bad.counts().refundAttempts,1);
});
