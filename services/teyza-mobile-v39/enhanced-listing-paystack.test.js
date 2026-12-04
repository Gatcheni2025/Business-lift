'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),E=require('./enhanced-listing-paystack'),L=require('./listing-payment-policy'),C=require('./listing-credit'),crypto=require('node:crypto');
const uid='owner1',email='owner@example.test',reviewer='admin2',submission='selfie1',start=Date.parse('2026-12-03T10:00:00Z');
const consent={accepted:true,termsVersion:L.TERMS,planId:L.PLAN,verificationCents:1000,monthlyCents:9900,currency:'ZAR',refundVerification:true,recurringAfterApproval:true,cancelFutureCharges:true};
function fixture({environment='test',project='isolated-test-project',enabled=true}={}){
 let now=start,verificationTx=null,monthlyTx=null,refunds=[],failInitialize=false,failMonthly=false,failRefund=false,refreshCount=0;
 const account={uid,shopName:'Synthetic shop',address:'Synthetic address',category:'spaza',approvalStatus:'pending',createdAt:new Date(start-1000)};
 const rows=new Map([['teyzaSellerAccounts/'+uid,account],['teyzaSellerOnboarding/'+uid,{requiredVersion:2,completedAt:start-100,selfieSubmissionId:submission}],['teyzaMobileVerification/'+uid,{ownerUid:uid,submissionId:submission,status:'pending_review'}],[E.CONTROL,{enabled,workerEnabled:true,environment,termsVersion:L.TERMS,catalogPublished:true,termsPublished:true,providerAccepted:true,storePolicyReviewed:true,enrollmentNotBefore:start-2000,allowedUids:[uid]}]]);
 const snap=p=>({exists:rows.has(p),data:()=>structuredClone(rows.get(p)),id:p.split('/').at(-1)});
 const db={doc:p=>({path:p,get:async()=>snap(p)}),collection:p=>({orderBy:()=>({limit:n=>({get:async()=>({docs:[...rows.keys()].filter(k=>k.startsWith(p+'/')).slice(0,n).map(snap)})})})}),runTransaction:async fn=>{
  const writes=[];const result=await fn({get:async r=>snap(r.path),set:(r,v)=>writes.push([r.path,structuredClone(v),false]),update:(r,v)=>writes.push([r.path,structuredClone(v),true])});
  for(const [p,v,merge] of writes)rows.set(p,merge?{...rows.get(p),...v}:v);return result;
 }};
 const calls=[],getRecord=()=>rows.get(E.ROOT+'/'+uid);
 const common={domain:environment,currency:'ZAR',channel:'card',customer:{email,customer_code:'CUS_test1234'},authorization:{channel:'card',reusable:true,authorization_code:'AUTH_test1234',signature:'SIG_test1234'}};
 const send=async(url,{method,body})=>{
  const u=new URL(url),req=body?JSON.parse(body):null;calls.push({method,path:u.pathname});
  assert.equal(u.origin,'https://api.paystack.co');let data;
  if(u.pathname==='/transaction/initialize'){
   assert.equal(req.amount,1000);assert(!req.plan);assert.deepEqual(req.channels,['card']);assert(getRecord().checkoutDispatchAt);
   if(failInitialize)throw Error('Response lost');
   data={reference:req.reference,authorization_url:'https://checkout.paystack.com/synthetic'};
  }else if(u.pathname.startsWith('/transaction/verify/')){
   const ref=u.pathname.split('/').at(-1);data=[verificationTx,monthlyTx].find(t=>t?.reference===ref)||{reference:ref,status:'pending'};
  }else if(u.pathname==='/refund'&&method==='POST'){
   const r=getRecord();assert(r.refundDispatchAt);assert.equal(req.transaction,r.reference);assert.equal(req.amount,1000);
   refunds=[{reference:r.refundReference,domain:environment,amount:1000,currency:'ZAR',status:'pending',transaction:r.verificationTransactionId}];
   if(failRefund)throw Error('Refund response lost');data={reference:r.refundReference};
  }else if(u.pathname==='/refund'&&method==='GET')data=refunds;
  else if(u.pathname==='/transaction/charge_authorization'){
   const r=getRecord();assert.equal(r.status,'monthly_pending');assert(r.monthlyDispatchAt);assert.equal(req.amount,9900);assert.equal(req.reference,r.monthlyReference);
   monthlyTx={...common,id:124,reference:req.reference,amount:9900,status:'success',paid_at:new Date(now).toISOString(),metadata:JSON.parse(req.metadata)};
   if(failMonthly)throw Error('Charge response lost');data={reference:req.reference,status:'success'};
  }else throw Error('Unexpected provider path');
  return {ok:true,json:async()=>({status:true,data})};
 };
 const options={db,clock:()=>now,getSecret:()=>environment==='test'?'sk_test_synthetic':'sk_live_synthetic',getProjectId:()=>project,getAuthUser:async id=>({uid:id,email,emailVerified:true}),send,refresh:async()=>{refreshCount++;}};
 const api=()=>E.createEnhancedListing(options),execute=(action,data={})=>api().execute({uid},action,data);
 return {rows,account,calls,api,execute,getRecord,now:()=>now,advance:n=>{now+=n},checkout:()=>execute('enhanced_listing_checkout',{checkoutChannel:'web',consent}),pay:()=>{const r=getRecord();verificationTx={...common,id:123,amount:1000,status:'success',reference:r.reference,paid_at:new Date(now).toISOString(),metadata:{purpose:L.PURPOSE.verify,ownerUid:uid,planId:L.PLAN}};},refund:()=>{refunds[0].status='processed'},approve:()=>{rows.set('teyzaSellerAccounts/'+uid,{...rows.get('teyzaSellerAccounts/'+uid),approvalStatus:'approved'});rows.set('teyzaMobileVerification/'+uid,{ownerUid:uid,submissionId:submission,status:'approved',reviewedBy:reviewer,reviewedAt:now});rows.set('teyzaSellerReviewAudit/'+submission,{sellerUid:uid,submissionId:submission,status:'approved',reviewedBy:reviewer,reviewedAt:now});},failInitialize:()=>{failInitialize=true},failMonthly:()=>{failMonthly=true},failRefund:()=>{failRefund=true},count:p=>calls.filter(c=>c.method==='POST'&&c.path===p).length,refreshCount:()=>refreshCount};
}
test('Disabled control, voucher, existing businesses, wrong project and absent consent never call Paystack',async()=>{
 for(const f of [fixture({enabled:false}),fixture({environment:'test',project:'business-lift-3c19c'}),fixture({environment:'live',project:'isolated-test-project'})]){
  await assert.rejects(f.checkout());assert.equal(f.calls.length,0);assert(!f.getRecord());
 }
 const f=fixture();f.rows.set('teyzaSellerAccounts/'+uid,{...f.account,businessListingCredit:{status:'pending_verification'}});
 await assert.rejects(f.checkout());assert.equal(f.calls.length,0);
 f.rows.set('teyzaSellerAccounts/'+uid,{...f.account,createdAt:new Date(start-999999)});
 await assert.rejects(f.checkout());assert.equal(f.calls.length,0);
 f.rows.set('teyzaSellerAccounts/'+uid,f.account);
 await assert.rejects(f.execute('enhanced_listing_checkout',{checkoutChannel:'web',consent:{...consent,recurringAfterApproval:false}}));assert.equal(f.calls.length,0);
 await assert.rejects(f.execute('enhanced_listing_checkout',{checkoutChannel:'app',consent}));assert.equal(f.calls.length,0);
});
test('Durable verification, one full refund, actual review and R99 payment; renew only at expiry',async()=>{
 const f=fixture();assert((await f.execute('enhanced_listing_status')).checkoutAvailable);
 const a=await f.checkout();assert(a.checkoutUrl);assert.deepEqual(await f.checkout(),a);assert.equal(f.count('/transaction/initialize'),1);
 assert.equal(await f.api().chargeDue(uid),false);
 f.advance(1000);f.pay();await f.api().reconcile(uid);assert.equal(f.count('/refund'),1);
 assert.equal(await f.api().chargeDue(uid),false);
 f.refund();await f.api().reconcile(uid);assert.equal(f.getRecord().refundStatus,'processed');assert.equal(f.count('/refund'),1);
 assert.equal(await f.api().chargeDue(uid),false);
 f.advance(1000);f.approve();assert(await f.api().chargeDue(uid));assert.equal(f.count('/transaction/charge_authorization'),1);
 const r=f.getRecord();assert.equal(r.status,'active');assert.equal(r.paidThrough,C.endAt(r.lastPaidAt,1));
 assert.equal(await f.api().chargeDue(uid),false);
 assert(!f.rows.get('teyzaSellerAccounts/'+uid).enhancedListingPaidEntitlement,'sandbox never projects production paid access');
 const status=await f.execute('enhanced_listing_status');assert(!JSON.stringify(status).includes('AUTH_test1234'));assert(!JSON.stringify(status).includes('CUS_test1234'));
 f.advance(r.paidThrough-f.now());assert(await f.api().chargeDue(uid));assert.equal(f.count('/transaction/charge_authorization'),2);
 await f.execute('enhanced_listing_cancel');f.advance(f.getRecord().paidThrough-f.now());assert.equal(await f.api().chargeDue(uid),false);
});
test('Uncertain provider POSTs remain durable and cannot be repeated after restart',async()=>{
 const a=fixture();a.failInitialize();await assert.rejects(a.checkout());assert(a.getRecord().checkoutDispatchAt);await assert.rejects(a.checkout());assert.equal(a.count('/transaction/initialize'),1);
 const f=fixture();await f.checkout();f.advance(1000);f.pay();f.failRefund();await assert.rejects(f.api().reconcile(uid));assert(f.getRecord().refundDispatchAt);await f.api().reconcile(uid);assert.equal(f.count('/refund'),1);
 f.refund();await f.api().reconcile(uid);f.advance(1000);f.approve();f.failMonthly();await assert.rejects(f.api().chargeDue(uid));assert.equal(f.getRecord().status,'monthly_pending');
 assert.equal(await f.api().chargeDue(uid),false);await f.api().reconcile(uid);assert.equal(f.getRecord().status,'active');assert.equal(f.count('/transaction/charge_authorization'),1);
});
test('No actual matching Admin audit, cancellation, deletion or voucher means no monthly charge',async()=>{
 for(const variant of ['no audit','cancelled','deleted','voucher','paused rollout']){
  const f=fixture();await f.checkout();f.advance(1000);f.pay();await f.api().reconcile(uid);f.refund();await f.api().reconcile(uid);f.advance(1000);f.approve();
  if(variant==='no audit')f.rows.delete('teyzaSellerReviewAudit/'+submission);
  if(variant==='cancelled')await f.execute('enhanced_listing_cancel');
  if(variant==='deleted')f.rows.set('teyzaAccountDeletionRequests/'+uid,{status:'requested'});
  if(variant==='voucher')f.rows.set('teyzaSellerAccounts/'+uid,{...f.rows.get('teyzaSellerAccounts/'+uid),nbcRegistrationInviteId:'a'.repeat(64)});
  if(variant==='paused rollout')f.rows.set(E.CONTROL,{...f.rows.get(E.CONTROL),enabled:false});
  assert.equal(await f.api().chargeDue(uid),false,variant);assert.equal(f.count('/transaction/charge_authorization'),0);
 }
});
test('Live mode synthetic provider proof projects only verified paid listing, not selling or advertising',async()=>{
 const f=fixture({environment:'live',project:'business-lift-3c19c'});await f.checkout();f.advance(1000);f.pay();await f.api().reconcile(uid);f.refund();await f.api().reconcile(uid);f.advance(1000);f.approve();assert(await f.api().chargeDue(uid));
 const a=f.rows.get('teyzaSellerAccounts/'+uid),e=E.paidState(uid,a,f.now());assert(e.active);assert.equal(e.endsAt,C.endAt(e.startsAt,1));assert.equal(f.refreshCount(),1);assert(!f.rows.has('teyzaBilling/'+uid));
 assert.equal(E.paidState(uid,{...a,address:'Changed'},f.now()),null);assert.equal(E.paidState(uid,a,e.endsAt),null);
 assert.equal(E.paidState(uid,{...a,enhancedListingPaidEntitlement:{...a.enhancedListingPaidEntitlement,environment:'test'}},f.now()),null);
 await f.execute('enhanced_listing_cancel');assert(E.paidState(uid,a,f.now()).active);
});
test('Webhook rejects unsigned events and ignores unknown references',async()=>{
 const f=fixture(),event={event:'charge.success',data:{reference:'TZL-'+'a'.repeat(32)}},raw=Buffer.from(JSON.stringify(event));
 await assert.rejects(f.api().webhook(raw,'bad',event));const signature=crypto.createHmac('sha512','sk_test_synthetic').update(raw).digest('hex');
 assert.deepEqual(await f.api().webhook(raw,signature,event),{accepted:true});assert.equal(f.calls.length,0);
});


test('Initial paid intake reserves a finite owner slot only with valid consent and keeps the existing worker scope',async()=>{
 const f=fixture(),control={...f.rows.get(E.CONTROL),selfEnrollmentEnabled:true,allowedUids:[]};
 f.rows.set(E.CONTROL,control);
 assert(!E.scope(control,uid,'test',f.now()));assert(E.canSelfEnroll(control,uid,'test',f.now()));
 assert((await f.execute('enhanced_listing_status')).checkoutAvailable);
 assert.deepEqual(f.rows.get(E.CONTROL).allowedUids,[]);assert.equal(f.calls.length,0);
 await assert.rejects(f.execute('enhanced_listing_checkout',{checkoutChannel:'web',consent:{...consent,accepted:false}}));
 assert.deepEqual(f.rows.get(E.CONTROL).allowedUids,[]);assert(!f.getRecord());assert.equal(f.calls.length,0);
 const checkout=await f.checkout(),r=f.getRecord();
 assert.equal(r.selfEnrollment,true);assert.deepEqual(f.rows.get(E.CONTROL).allowedUids,[uid]);
 assert(E.scope(f.rows.get(E.CONTROL),uid,'test',f.now()));assert(!E.canSelfEnroll(f.rows.get(E.CONTROL),uid,'test',f.now()));
 assert.deepEqual(await f.checkout(),checkout);assert.equal(f.count('/transaction/initialize'),1);
 assert(!E.paidRegistrationApprovalReady(uid,f.account,r,f.now()));
 const ready={...r,status:'card_verified',refundStatus:'processed',verifiedAt:f.now(),authorizationCode:'AUTH_test1234'};
 assert(E.paidRegistrationApprovalReady(uid,f.account,ready,f.now()));
 for(const change of [{refundStatus:'required'},{reviewRequired:true},{authorizationCode:null},{uid:'other'},{verifiedAt:f.now()+1}])assert(!E.paidRegistrationApprovalReady(uid,f.account,{...ready,...change},f.now()));
 assert(E.paidRegistrationApprovalReady(uid,f.account,{...r,cancelledAt:f.now()},f.now()));
 assert(E.paidRegistrationApprovalReady(uid,{...f.account,nbcRegistrationInviteId:'a'.repeat(64)},r,f.now()));
 assert(E.paidRegistrationApprovalReady(uid,f.account,null,f.now()));
});
test('Initial paid intake refuses full capacity, old registrations, vouchers and missing policy review without a provider request',async()=>{
 for(const change of [{allowedUids:Array.from({length:20},(_,i)=>'owner_'+i)},{storePolicyReviewed:false},{selfEnrollmentEnabled:false},{allowedUids:['dup','dup']},{enabled:false}]){
  const f=fixture();f.rows.set(E.CONTROL,{...f.rows.get(E.CONTROL),selfEnrollmentEnabled:true,allowedUids:[],...change});
  assert(!(await f.execute('enhanced_listing_status')).checkoutAvailable);await assert.rejects(f.checkout());assert(!f.getRecord());assert.equal(f.calls.length,0);
 }
 for(const change of [{createdAt:new Date(start-9000)},{businessListingCredit:{status:'pending_verification'}},{nbcRegistrationInviteId:'a'.repeat(64)},{approvalStatus:'approved'}]){
  const f=fixture();f.rows.set(E.CONTROL,{...f.rows.get(E.CONTROL),selfEnrollmentEnabled:true,allowedUids:[]});f.rows.set('teyzaSellerAccounts/'+uid,{...f.account,...change});
  await assert.rejects(f.checkout());assert.deepEqual(f.rows.get(E.CONTROL).allowedUids,[]);assert.equal(f.calls.length,0);
 }
});
