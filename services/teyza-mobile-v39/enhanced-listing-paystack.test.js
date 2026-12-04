'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),E=require('./enhanced-listing-paystack'),L=require('./listing-payment-policy'),C=require('./listing-credit'),crypto=require('node:crypto');
const uid='owner1',email='owner@example.test',reviewer='admin2',submission='selfie1',start=Date.parse('2026-12-03T10:00:00Z');
const consent={accepted:true,termsVersion:L.TERMS,planId:L.PLAN,verificationCents:1000,monthlyCents:9900,currency:'ZAR',refundVerification:true,recurringAfterApproval:true,cancelFutureCharges:true};
function fixture({environment='test',project='isolated-test-project',enabled=true,ownerUid='owner1',sharedRows=null}={}){
 const uid=ownerUid,submission=uid==='owner1'?'selfie1':'selfie_'+uid;
 let now=start,verificationTx=null,monthlyTx=null,refunds=[],failInitialize=false,failMonthly=false,failRefund=false,refreshCount=0;
 const account={uid,shopName:'Synthetic shop',address:'Synthetic address',category:'spaza',approvalStatus:'pending',createdAt:new Date(start-1000)};
 const rows=sharedRows||new Map();
 rows.set('teyzaSellerAccounts/'+uid,account);
 rows.set('teyzaSellerOnboarding/'+uid,{requiredVersion:2,completedAt:start-100,selfieSubmissionId:submission});
 rows.set('teyzaMobileVerification/'+uid,{ownerUid:uid,submissionId:submission,status:'pending_review'});
 if(!rows.has(E.CONTROL))rows.set(E.CONTROL,{enabled,workerEnabled:true,environment,termsVersion:L.TERMS,catalogPublished:true,termsPublished:true,providerAccepted:true,storePolicyReviewed:true,enrollmentNotBefore:start-2000,allowedUids:[uid]});
 const snap=p=>({exists:rows.has(p),data:()=>structuredClone(rows.get(p)),id:p.split('/').at(-1)});
 function query(p,filters=[],order='__name__',n=Infinity){
  return {where:(field,op,value)=>{assert.equal(op,'<=');return query(p,[...filters,[field,value]],order,n);},orderBy:field=>query(p,filters,field,n),limit:limit=>query(p,filters,order,limit),
   get:async()=>({docs:[...rows.keys()].filter(k=>k.startsWith(p+'/')&&k.split('/').length===p.split('/').length+1&&filters.every(([field,value])=>typeof rows.get(k)[field]==='number'&&rows.get(k)[field]<=value)).sort((a,b)=>order==='__name__'?a.localeCompare(b):rows.get(a)[order]-rows.get(b)[order]||a.localeCompare(b)).slice(0,n).map(snap)})};
 }
 const db={doc:p=>({path:p,get:async()=>snap(p)}),collection:p=>query(p),runTransaction:async fn=>{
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
 return {rows,account,calls,api,options,execute,getRecord,now:()=>now,advance:n=>{now+=n},checkout:()=>execute('enhanced_listing_checkout',{checkoutChannel:'web',consent}),pay:()=>{const r=getRecord();verificationTx={...common,id:123,amount:1000,status:'success',reference:r.reference,paid_at:new Date(now).toISOString(),metadata:{purpose:L.PURPOSE.verify,ownerUid:uid,planId:L.PLAN}};},refund:()=>{refunds[0].status='processed'},approve:()=>{rows.set('teyzaSellerAccounts/'+uid,{...rows.get('teyzaSellerAccounts/'+uid),approvalStatus:'approved'});rows.set('teyzaMobileVerification/'+uid,{ownerUid:uid,submissionId:submission,status:'approved',reviewedBy:reviewer,reviewedAt:now});rows.set('teyzaSellerReviewAudit/'+submission,{sellerUid:uid,submissionId:submission,status:'approved',reviewedBy:reviewer,reviewedAt:now});},failInitialize:()=>{failInitialize=true},failMonthly:()=>{failMonthly=true},failRefund:()=>{failRefund=true},count:p=>calls.filter(c=>c.method==='POST'&&c.path===p).length,refreshCount:()=>refreshCount};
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


function nationalControl(f){
 const {allowedUids,...c}=f.rows.get(E.CONTROL);
 return {...c,enrollmentMode:E.NATIONAL};
}
test('National checkout admits 25 consenting owners without a shared UID list and processes every due first monthly payment',async()=>{
 const shared=new Map(),owners=new Map();
 const first=fixture({ownerUid:'national_00',sharedRows:shared}),control=nationalControl(first);
 shared.set(E.CONTROL,control);owners.set(first.account.uid,first);
 for(let i=1;i<25;i++){const f=fixture({ownerUid:'national_'+String(i).padStart(2,'0'),sharedRows:shared});owners.set(f.account.uid,f);}
 for(const f of owners.values()){
  assert((await f.execute('enhanced_listing_status')).checkoutAvailable);
  assert.equal(f.getRecord(),undefined);
  assert.equal(f.calls.length,0);
  await assert.rejects(f.execute('enhanced_listing_checkout',{checkoutChannel:'web',consent:{...consent,accepted:false}}));
  assert.equal(f.getRecord(),undefined);assert.equal(f.calls.length,0);
  await f.checkout();assert.equal(f.getRecord().nationalEnrollment,true);assert.equal(f.getRecord().nextSweepAt,start+900000);
  assert(E.scope(control,f.account.uid,'test',f.now(),f.getRecord()));assert(!E.scope(control,f.account.uid,'test',f.now()));
  await f.checkout();assert.equal(f.count('/transaction/initialize'),1);
  f.advance(1000);f.pay();await f.api().reconcile(f.account.uid);f.refund();await f.api().reconcile(f.account.uid);
  f.advance(1000);f.approve();
  // The real independent approval transaction sets the indexed due date.
  shared.set(E.ROOT+'/'+f.account.uid,{...f.getRecord(),nextSweepAt:f.now()});
 }
 assert.deepEqual(shared.get(E.CONTROL),control);assert(!Object.hasOwn(control,'allowedUids'));
 // Use the actual worker, backed only by the shared in-memory test store.
 const worker=E.createEnhancedListing({...first.options,send:async(url,opts)=>{
  const u=new URL(url),body=opts.body?JSON.parse(opts.body):null;
  const reference=body?.reference||u.pathname.split('/').at(-1);
  const m=shared.get(E.REFS+'/'+reference);
  assert(m&&owners.has(m.uid),'Worker used an original owner reference');
  return owners.get(m.uid).options.send(url,opts);
 }});
 const swept=await worker.sweep();
 assert.equal(swept.charged,25);assert.equal(swept.reconciled,25);assert.equal(swept.needsReview,0);assert.equal(swept.backlog,false);
 for(const f of owners.values()){
  assert.equal(f.count('/transaction/charge_authorization'),1);assert.equal(f.getRecord().status,'active');assert.equal(f.getRecord().nextSweepAt,f.getRecord().paidThrough);
  assert.equal(f.count('/refund'),1);
 }
 assert.equal((await worker.sweep()).charged,0);
 // Renew only at the paid-through date; cancellation of one owner does
 // not block the other 24 from renewing after the original 20-owner limit.
 await first.execute('enhanced_listing_cancel');
 for(const f of owners.values())f.advance(f.getRecord().paidThrough-f.now());
 const renewal=await worker.sweep();assert.equal(renewal.charged,24);assert.equal(renewal.needsReview,0);
 assert.equal(first.count('/transaction/charge_authorization'),1);
 for(const f of owners.values())if(f!==first)assert.equal(f.count('/transaction/charge_authorization'),2);
 assert.equal((await worker.sweep()).charged,0);
 assert.deepEqual(shared.get(E.CONTROL),control);
});
test('National due queue drains more than one invocation, oldest first, even with enrollment paused; no fresh billing',async()=>{
 const f=fixture(),control={...nationalControl(f),enabled:false};
 f.rows.set(E.CONTROL,control);
 const old=start-3600000;
 for(let i=0;i<125;i++){
  const id='pending_'+String(i).padStart(3,'0');
  f.rows.set(E.ROOT+'/'+id,{uid:id,environment:'test',status:'verification_pending',reference:'TZL-'+crypto.createHash('md5').update(id).digest('hex'),consentAt:old,nextSweepAt:old+i,cancelledAt:old});
 }
 const result=await f.api().sweep();assert.equal(result.processed,120);assert.equal(result.reconciled,120);assert.equal(result.backlog,true);assert.equal(result.charged,0);
 assert(f.rows.get(E.ROOT+'/pending_119').nextSweepAt>start);assert(f.rows.get(E.ROOT+'/pending_120').nextSweepAt<start);
 const rest=await f.api().sweep();assert.equal(rest.processed,5);assert.equal(rest.backlog,false);assert.equal(rest.charged,0);
 assert.equal(f.calls.filter(c=>c.method==='POST').length,0);
 // Missing control must not strand an original pending refund/reference.
 f.rows.delete(E.CONTROL);f.advance(3600000);
 assert((await f.api().sweep()).reconciled>0);
});
test('National intake respects policy review, legacy conflict, voucher and prior approvals; cancellation removes final due record',async()=>{
 for(const change of [{storePolicyReviewed:false},{allowedUids:[]},{selfEnrollmentEnabled:true},{enabled:false},{workerEnabled:false},{enrollmentMode:'unknown'}]){
  const f=fixture();f.rows.set(E.CONTROL,{...nationalControl(f),...change});
  assert(!(await f.execute('enhanced_listing_status')).checkoutAvailable);await assert.rejects(f.checkout());assert.equal(f.calls.length,0);
 }
 for(const change of [{createdAt:new Date(start-9000)},{approvalStatus:'approved'},{nbcRegistrationInviteId:'a'.repeat(64)},{businessListingCredit:{status:'pending_verification'}}]){
  const f=fixture();f.rows.set(E.CONTROL,nationalControl(f));f.rows.set('teyzaSellerAccounts/'+uid,{...f.account,...change});await assert.rejects(f.checkout());assert.equal(f.calls.length,0);
 }
 const f=fixture();f.rows.set(E.CONTROL,nationalControl(f));await f.checkout();f.advance(1000);f.pay();await f.api().reconcile(uid);f.refund();await f.api().reconcile(uid);
 await f.execute('enhanced_listing_cancel');assert.equal(f.getRecord().nextSweepAt,undefined);
 f.approve();assert.equal(await f.api().chargeDue(uid),false);
});
