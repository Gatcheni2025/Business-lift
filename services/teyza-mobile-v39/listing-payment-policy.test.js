'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),L=require('./listing-payment-policy'),C=require('./listing-credit');
const uid='seller-demo',at=Date.parse('2026-12-03T10:00:00Z'),account={uid,shopName:'Test Market',address:'10 Test Road',category:'spaza',approvalStatus:'pending'};
const user={uid,email:'seller@example.test',emailVerified:true};
const consent={accepted:true,termsVersion:L.TERMS,planId:L.PLAN,verificationCents:1000,monthlyCents:9900,currency:'ZAR',refundVerification:true,recurringAfterApproval:true,cancelFutureCharges:true};
const create=(extra={})=>L.createCardIntent({uid,account,user,consent,environment:'test',now:at,nonce:'a'.repeat(32),requiredForNew:true,...extra});
const txFor=(request,purpose=L.PURPOSE.verify,paid=at+1000)=>({status:'success',reference:request.reference,domain:'test',amount:request.amount,currency:'ZAR',channel:'card',
 paid_at:new Date(paid).toISOString(),metadata:{purpose,ownerUid:uid,planId:L.PLAN},customer:{email:user.email,customer_code:'CUS_TEST1234'},authorization:{channel:'card',reusable:true,authorization_code:'AUTH_TEST1234'}});
const card=()=>{const x=create();return L.acceptCardVerification({record:x.record,transaction:txFor(x.request),now:at+2000});};
const refunded=()=>{const x=card();return L.acceptRefund(x,{status:'processed',reference:x.refundReference,transactionReference:x.reference,amount:1000,currency:'ZAR'});};
const approved={...account,approvalStatus:'approved'};
const approval={sellerUid:uid,status:'approved',reviewedAt:at+3000};
const args=(record,over={})=>({uid,account:approved,record,approval,now:at+4000,...over});
test('12-month invitation never triggers card or monthly billing; existing basic sellers remain unaffected',()=>{
 const key='a'.repeat(64),a={...account,nbcRegistrationInviteId:key};a.businessListingCredit=C.pending(uid,key,at,a);
 assert.equal(L.paymentMode({uid,account:a,now:at,requiredForNew:true}),'invitation_credit');
 assert.throws(()=>create({account:a}));assert.equal(L.monthlyDue(args(refunded(),{account:{...a,approvalStatus:'approved'}})),false);
 assert.equal(L.paymentMode({uid,account,now:at}),'existing_basic');assert.throws(()=>create({requiredForNew:false}));
 const bad={...a,businessListingCredit:{...a.businessListingCredit,valueCents:119800}};
 assert.equal(L.paymentMode({uid,account:bad,now:at,requiredForNew:true}),'invitation_review');assert.throws(()=>create({account:bad}));
});
test('R10 verification is a separate explicit card-only request; cannot duplicate or trust wrong owner',()=>{
 const x=create();assert.equal(x.request.amount,1000);assert.equal(x.record.monthlyCents,9900);assert.deepEqual(x.request.channels,['card']);assert.equal(x.request.plan,undefined);
 assert.throws(()=>create({consent:{...consent,recurringAfterApproval:false}}));assert.throws(()=>create({consent:{...consent,verificationCents:0}}));
 assert.throws(()=>create({user:{...user,uid:'different'}}));assert.throws(()=>create({previous:x.record}));assert.throws(()=>create({account:approved}));
});
test('only exact successful reusable provider proof and matched refund are accepted',()=>{
 const x=create(),v=txFor(x.request);
 for(const patch of [{amount:9900},{domain:'live'},{status:'failed'},{reference:'wrong'},{currency:'USD'},{customer:{email:'wrong@example.test',customer_code:'CUS_TEST1234'}},{authorization:{...v.authorization,reusable:false}},{metadata:{...v.metadata,planId:'selling'}}])
  assert.throws(()=>L.acceptCardVerification({record:x.record,transaction:{...v,...patch},now:at+2000}));
 const r=card(),q=L.refundRequest(r);assert.equal(q.amount,1000);assert.equal(q.transaction,r.reference);
 assert.throws(()=>L.acceptRefund(r,{status:'pending',reference:r.refundReference,transactionReference:r.reference,amount:1000,currency:'ZAR'}));
 assert.equal(refunded().refundStatus,'processed');
});
test('no recurring charge before independent approval, processed refund, or when cancelled/deleted',()=>{
 const r=refunded();
 assert.equal(L.monthlyDue(args(r,{account})),false);assert.equal(L.monthlyDue(args(card())),false);
 assert.equal(L.monthlyDue(args(r,{approval:{...approval,status:'pending'}})),false);
 assert.equal(L.monthlyDue(args(r,{approval:{...approval,reviewedAt:at-1}})),false);
 assert.equal(L.monthlyDue(args(r,{account:{...approved,address:'Changed address'}})),false);
 assert.equal(L.monthlyDue(args(r,{account:{...approved,deletionPending:true}})),false);
 assert.equal(L.monthlyDue(args(L.cancel(r,at+3500))),false);
 assert.equal(L.monthlyDue(args(r)),true);
});
test('exactly one R99 lease per due period; payment proof activates listing only; no credential exposed',()=>{
 const r=refunded(),x=L.prepareMonthly(args(r));
 assert.equal(x.request.amount,9900);assert.equal(x.record.status,'monthly_pending');
 assert.throws(()=>L.prepareMonthly(args(x.record)));
 const v=txFor(x.request,L.PURPOSE.monthly,at+5000);
 assert.throws(()=>L.acceptMonthly({uid,account,record:x.record,transaction:v,now:at+6000}));
 assert.throws(()=>L.acceptMonthly({uid,account:approved,record:x.record,transaction:{...v,amount:1000},now:at+6000}));
 const p=L.acceptMonthly({uid,account:approved,record:x.record,transaction:v,now:at+6000});
 const publicView=L.publicState(uid,approved,p,at+6000);
 assert(publicView.active);assert.equal(publicView.paidThrough,C.endAt(at+5000,1));assert(!JSON.stringify(publicView).includes('AUTH_'));assert.equal(publicView.sellingEnabled,undefined);
 assert(!L.monthlyDue(args(p,{now:p.paidThrough-1})));assert(L.monthlyDue(args(p,{now:p.paidThrough})));
 assert.notEqual(L.prepareMonthly(args(p,{now:p.paidThrough})).request.reference,x.request.reference);
 const c=L.cancel(p,at+6000);assert(L.publicState(uid,approved,c,at+7000).active);assert(!L.monthlyDue(args(c,{now:p.paidThrough})));
});

test('Provider second-precision paid_at is accepted only within the exact uniquely leased request second',()=>{
 const x=create({now:at+750}),verified=L.acceptCardVerification({record:x.record,transaction:txFor(x.request,L.PURPOSE.verify,at),now:at+2000});
 assert.equal(verified.verifiedAt,at);
 assert.throws(()=>L.acceptCardVerification({record:x.record,transaction:txFor(x.request,L.PURPOSE.verify,at-1000),now:at+2000}));
 const r=refunded(),lease=L.prepareMonthly(args(r,{now:at+4750}));
 assert.throws(()=>L.acceptMonthly({uid,account:approved,record:lease.record,transaction:txFor(lease.request,L.PURPOSE.monthly,at+3000),now:at+6000}));
 assert.equal(L.acceptMonthly({uid,account:approved,record:lease.record,transaction:txFor(lease.request,L.PURPOSE.monthly,at+4000),now:at+6000}).status,'active');
});

test('Paystack email case normalization never replaces exact owner, purpose or transaction proof',()=>{
 const x=create({user:{...user,email:'Seller@EXAMPLE.TEST'}});
 assert.equal(x.request.email,'seller@example.test');
 const v=txFor(x.request);
 const record=L.acceptCardVerification({record:x.record,transaction:{...v,customer:{...v.customer,email:'Seller@example.test'}},now:at+2000});
 assert.equal(record.email,'Seller@example.test');
 assert.throws(()=>L.acceptCardVerification({record:x.record,transaction:{...v,customer:{...v.customer,email:'other@example.test'}},now:at+2000}));
 assert.throws(()=>L.acceptCardVerification({record:x.record,transaction:{...v,status:'abandoned'},now:at+2000}));
 assert.throws(()=>L.acceptCardVerification({record:x.record,transaction:{...v,metadata:{...v.metadata,ownerUid:'other'}},now:at+2000}));
});
