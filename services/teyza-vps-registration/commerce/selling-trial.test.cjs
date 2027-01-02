'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {TRIAL_MS,REMINDER_MS,GRACE_MS,AUTH_CENTS,trialEnd,reminderAt,graceUntil,startMail,reminderMail,receiptMail,trialOfferCopy}=require('./selling-trial.cjs');
const {createSellingCheckout,TERMS}=require('./selling-checkout.cjs');

const now=Date.parse('2026-12-08T12:00:00Z');
const owner={firebaseUid:'fixture',providerId:'google.com',providerSubject:'subject',email:'owner@example.invalid',emailVerified:true};
const consent={revision:1,confirm:true,recurringConsent:true,termsVersion:TERMS};
const reg='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';

test('trial policy is 7 days, reminder 2 days before, and 3 day grace',()=>{
 assert.equal(TRIAL_MS,7*86400000);assert.equal(REMINDER_MS,2*86400000);assert.equal(GRACE_MS,3*86400000);assert.equal(AUTH_CENTS,100);
 assert.equal(trialEnd(now),now+TRIAL_MS);assert.equal(reminderAt(now+TRIAL_MS),now+5*86400000);assert.equal(graceUntil(now),now+GRACE_MS);
 const start=startMail({endsAt:now+TRIAL_MS});
 assert.match(start.text,/R99 from 2026-12-15, cancel anytime/);
 assert.match(start.text,/2026\/826905\/07/);assert.match(start.text,/not a VAT invoice/);
 assert.match(reminderMail({endsAt:now+TRIAL_MS}).text,/ends on 2026-12-15/);
 assert.match(receiptMail({paidAt:now,reference:'TZG-'+'a'.repeat(32)}).text,/R99/);
 assert.equal(trialOfferCopy(now+TRIAL_MS),'Trial ends 2026-12-15. R99 from 2026-12-15, cancel anytime.');
});

test('eligible seller starts a refunded R1 card check and R99 subscription begins after day 7',async()=>{
 let row,trial,stamp=now;const calls=[],mails=[];
 const out=response=>({rows:[{response}]});
 const db={query:async(sql,args)=>{
  if(sql.includes('selling_claim')){
   if(row)return out({status:200,result:{...row,created:false}});
   const id=args[5];
   row={paymentId:id,registrationId:reg,reference:'TZG-'+id.replaceAll('-',''),email:owner.email,environment:'test',planCode:'PLN_selling',service:'sell',amountCents:9900,blocks:1,draftRevision:1,claimedAt:now,state:'initializing',renewalState:'awaiting_payment',authorizationUrl:null,paidUntil:null,nextBillingAt:null,subscriptionCode:null,customerCode:null,created:true};
   return out({status:200,result:{...row,created:true}});
  }
  if(sql.includes('trial_eligible'))return out(!trial);
  if(sql.includes('trial_claim')){
   if(trial)return out({status:200,result:{authReference:trial.authReference,state:trial.state,authorizationUrl:trial.authorizationUrl,endsAt:trial.endsAt,created:false}});
   trial={authReference:args[2],state:'awaiting_card',authorizationUrl:null,endsAt:null,paymentReference:row.reference,email:owner.email};
   return out({status:200,result:{...trial,created:true}});
  }
  if(sql.includes('trial_save_checkout')){trial.authorizationUrl=args[2];return out(true);}
  if(sql.includes('trial_read'))return out(trial?{status:200,result:{...trial}}:{status:404});
  if(sql.includes('trial_mark_refund')){trial.state='refund_pending';return out(true);}
  if(sql.includes('trial_activate')){trial.state='active';trial.endsAt=Date.parse(args[4])+TRIAL_MS;return out({status:200,result:{state:'active',endsAt:trial.endsAt,email:owner.email,paymentReference:row.reference}});}
  if(sql.includes('trial_save_subscription')){row.subscriptionCode=args[2];row.renewalState='scheduled';return out(true);}
  if(sql.includes('trial_cancel')){trial.state='cancelled';return out({status:200,result:{state:'cancelled',charged:false,subscriptionCode:row.subscriptionCode}});}
  if(sql.includes('selling_read'))return out(args[4]===row.reference?{status:200,result:{...row,created:false}}:{status:404});
  if(sql.includes('selling_by_provider'))return out({status:200,result:{...row,created:false}});
  throw Error('Unexpected SQL '+sql);
 }};
 const send=async(url,opt)=>{
  calls.push({url,method:opt.method,body:opt.body?JSON.parse(opt.body):null});
  const path=new URL(url).pathname;
  const wrap=data=>({ok:true,json:async()=>({status:true,data})});
  if(path==='/plan/PLN_selling')return wrap({plan_code:'PLN_selling',domain:'test',amount:9900,currency:'ZAR',interval:'monthly',id:25});
  if(path==='/transaction/initialize'){const body=JSON.parse(opt.body);return wrap({reference:body.reference,authorization_url:'https://checkout.paystack.com/trial'});}
  if(path.startsWith('/transaction/verify/'))return wrap({id:55,reference:trial.authReference,domain:'test',status:'success',amount:100,currency:'ZAR',channel:'card',paid_at:new Date(stamp).toISOString(),customer:{id:7,customer_code:'CUS_owner',email:owner.email},authorization:{authorization_code:'AUTH_new',reusable:true,signature:'SIG_card_1'}});
  if(path==='/refund')return wrap({status:'processed',transaction:55,amount:100});
  if(path==='/subscription'&&opt.method==='POST')return wrap({subscription_code:'SUB_trial',domain:'test',amount:9900});
  if(path==='/subscription/SUB_trial')return wrap({subscription_code:'SUB_trial',email_token:'token',status:'active'});
  if(path==='/subscription/disable')return wrap({status:'non-renewing'});
  throw Error('Unexpected provider '+path);
 };
 const svc=createSellingCheckout({db,secret:'sk_test_'+'a'.repeat(32),planCode:'PLN_selling',listingPlanCode:'PLN_listing',environment:'test',enabled:true,fetchImpl:send,clock:()=>stamp,sendMail:async mail=>{mails.push(mail);return true;}});
 const started=await svc.start(owner,consent);
 assert.equal(started.amountDueTodayCents,100);assert.equal(started.state,'pending');
 assert.equal(calls.find(c=>c.url.endsWith('/transaction/initialize')).body.amount,'100');
 const active=await svc.verify(owner,started.reference);
 assert.equal(active.trialState,'active');assert.equal(active.amountDueTodayCents,0);assert.equal(active.trialEndsAt,now+TRIAL_MS);
 assert.equal(calls.find(c=>c.url.endsWith('/refund')).body.amount,100);
 const sub=calls.find(c=>c.url.endsWith('/subscription')&&c.method==='POST').body;
 assert.equal(Date.parse(sub.start_date),now+TRIAL_MS);assert.equal(sub.plan,'PLN_selling');
 assert.equal(mails.length,1);assert.match(mails[0].text,/cancel anytime/);
 const cancelled=await svc.cancelTrial(owner,started.reference);
 assert.equal(cancelled.charged,false);assert.equal(trial.state,'cancelled');
 assert.equal(calls.some(c=>c.url.endsWith('/subscription/disable')),true);
});

test('a second trial is refused for the same business or email',async()=>{
 const db={query:async sql=>{
  if(sql.includes('selling_claim')){const id='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';return {rows:[{response:{status:200,result:{paymentId:id,registrationId:reg,reference:'TZG-'+id.replaceAll('-',''),email:owner.email,environment:'test',planCode:'PLN_selling',service:'sell',amountCents:9900,blocks:1,draftRevision:1,claimedAt:now,state:'initializing',renewalState:'awaiting_payment',authorizationUrl:null,paidUntil:null,nextBillingAt:null,subscriptionCode:null,customerCode:null,created:true}}}]};}
  if(sql.includes('trial_eligible'))return {rows:[{response:false}]};
  if(sql.includes('trial_read'))return {rows:[{response:{status:404}}]};
  if(sql.includes('save_checkout'))return {rows:[{response:true}]};
  throw Error(sql);
 }};
 const send=async(url,opt)=>{
  const path=new URL(url).pathname;
  const wrap=data=>({ok:true,json:async()=>({status:true,data})});
  if(path==='/plan/PLN_selling')return wrap({plan_code:'PLN_selling',domain:'test',amount:9900,currency:'ZAR',interval:'monthly',id:25});
  if(path==='/transaction/initialize')return wrap({reference:JSON.parse(opt.body).reference,authorization_url:'https://checkout.paystack.com/paid'});
  throw Error(path);
 };
 const svc=createSellingCheckout({db,secret:'sk_test_'+'a'.repeat(32),planCode:'PLN_selling',listingPlanCode:'PLN_listing',environment:'test',enabled:true,fetchImpl:send,clock:()=>now});
 const started=await svc.start(owner,consent);
 assert.equal(started.amountDueTodayCents,0);
});
