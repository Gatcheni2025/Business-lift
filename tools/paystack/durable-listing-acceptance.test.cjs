'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{verifyEnvironment,createSession,validSession,proofForPost,inspectOriginal,validOperatorEmail,replacementEligible,captureProviderResponse,inspectRefund}=require('./durable-listing-acceptance.cjs');
const L=require('../../services/teyza-mobile-v39/listing-payment-policy');
test('Isolated acceptance rejects real projects, remote Firestore, live key and overrides',()=>{
 const env={FIRESTORE_EMULATOR_HOST:'127.0.0.1:8787',TEYZA_LISTING_PAYSTACK_TEST_KEY:'sk_test_synthetic'};
 assert.doesNotThrow(()=>verifyEnvironment(env));
 for(const x of [{FIRESTORE_EMULATOR_HOST:'firestore.googleapis.com'},{GCLOUD_PROJECT:'business-lift-3c19c'},{TEYZA_LISTING_PAYSTACK_TEST_KEY:'sk_live_synthetic'},{FIREBASE_CONFIG:'{}'},{FIRESTORE_HOST:'other'}])assert.throws(()=>verifyEnvironment({...env,...x}));
 const j=createSession(1000);assert(validSession(j));assert(!validSession({...j,project:'business-lift-3c19c'}));
});
test('Before real TEST POST the original persisted verification, refund and review leases must match',()=>{
 const j=createSession(1000),ref='TZL-'+'a'.repeat(32),refund='TZLR-'+'b'.repeat(32),monthly='TZL-'+'c'.repeat(32),common={uid:j.uid,environment:'test',email:j.email,reference:ref,consentAt:1000,checkoutDispatchAt:1000};
 const request={reference:ref,amount:1000,currency:'ZAR',email:j.email,metadata:JSON.stringify({ownerUid:j.uid,planId:L.PLAN,purpose:L.PURPOSE.verify})};
 const v={...common,status:'verification_pending'};
 assert(proofForPost('verification',request,v,null,j).recordedBeforeProvider);
 assert.throws(()=>proofForPost('verification',request,{...v,checkoutDispatchAt:null},null,j));
 const f={...common,status:'card_verified',verifiedAt:2000,refundStatus:'required',refundReference:refund,refundDispatchAt:3000};
 assert(proofForPost('refund',{reference:refund,transaction:ref,amount:1000,currency:'ZAR'},f,null,j));
 assert.throws(()=>proofForPost('refund',{reference:refund,transaction:monthly,amount:1000,currency:'ZAR'},f,null,j));
 const r={...f,status:'monthly_pending',refundStatus:'processed',refundProcessedAt:4000,monthlyReference:monthly,monthlyDispatchAt:6000,monthlyRequestedAt:6000,monthlyDueAt:5000};
 const a={sellerUid:j.uid,status:'approved',reviewedBy:j.reviewer,submissionId:j.submission,reviewedAt:5000};
 const m={reference:monthly,amount:9900,currency:'ZAR',email:j.email,metadata:JSON.stringify({ownerUid:j.uid,planId:L.PLAN,purpose:L.PURPOSE.monthly})};
 const p=proofForPost('monthly',m,r,a,j);assert.equal(p.reviewedAt,5000);assert.equal(p.monthlyRequestedAt,6000);
 for(const bad of [{...r,monthlyRequestedAt:null},{...r,refundStatus:'required'},{...r,environment:'live'},{...r,monthlyDispatchAt:4000}])assert.throws(()=>proofForPost('monthly',m,bad,a,j));
 assert.throws(()=>proofForPost('monthly',m,r,{...a,reviewedAt:1000},j));
 assert.throws(()=>proofForPost('monthly',m,r,null,j));
 assert(!JSON.stringify(p).includes(monthly));assert(!JSON.stringify(p).includes(j.email));
});

test('Uncertain initialization inspection uses one GET for exact persisted reference, never repeats POST',async()=>{
 const j=createSession(1000),reference='TZL-'+'a'.repeat(32);
 const r={uid:j.uid,environment:'test',email:j.email,reference,status:'verification_pending',checkoutDispatchAt:1000};
 j.dispatches.verification={referenceSha256:require('node:crypto').createHash('sha256').update(reference).digest('hex'),requestAt:1000};
 let calls=0;
 const result=await inspectOriginal(j,r,async(url,opts)=>{
  calls++;assert.equal(opts.method,'GET');assert.equal(url,'https://api.paystack.co/transaction/verify/'+reference);
  return {status:404,ok:false,json:async()=>({status:false,message:'Transaction reference not found'})};
 });
 assert.equal(calls,1);assert.equal(result.providerCategory,'REFERENCE_NOT_FOUND');assert.equal(result.providerPosts,0);assert.equal(result.newCharges,0);
 const found=await inspectOriginal(j,r,async()=>({status:200,ok:true,json:async()=>({status:true,data:{reference,domain:'test',amount:1000,currency:'ZAR',status:'success',customer:{email:j.email},metadata:{ownerUid:j.uid,planId:L.PLAN,purpose:L.PURPOSE.verify}}})}));
 assert.equal(found.providerIdentityMatches,true);assert.equal(found.providerTransactionStatus,'success');
 await assert.rejects(inspectOriginal(j,{...r,reference:'TZL-'+'b'.repeat(32)},async()=>{throw Error('Unexpected provider call')}));
 assert(!JSON.stringify(found).includes(reference));assert(!JSON.stringify(found).includes(j.email));
});

test('Only first uninitialised TEST session with exact absent reference may be replaced after dashboard confirmation',()=>{
 const j=createSession(1000);j.dispatches.verification={recordedBeforeProvider:true};
 const r={uid:j.uid,environment:'test',status:'verification_pending'};
 const result={status:'ORIGINAL_TEST_VERIFICATION_READ_ONLY',localLeasePersisted:true,localCheckoutUrlSaved:false,providerHttpStatus:400,providerCategory:'REFERENCE_NOT_FOUND',providerLookupConfirmed:false,providerPosts:0};
 assert(replacementEligible(j,r,result));
 assert(!replacementEligible(j,{...r,checkoutUrl:'https://checkout.paystack.com/existing'},result));
 assert(!replacementEligible(j,{...r,verifiedAt:1000},result));
 assert(!replacementEligible(j,r,{...result,providerCategory:'KEY_OR_AUTHENTICATION'}));
 assert(!replacementEligible(j,r,{...result,providerLookupConfirmed:true}));
 assert(!replacementEligible({...j,version:2},r,result));
 assert(!replacementEligible({...j,dispatches:{...j.dispatches,refund:{}}},r,result));
 assert(validOperatorEmail('qa@teyza.co.za'));assert(!validOperatorEmail(j.email));assert(!validOperatorEmail('qa@example.com'));
 const next=createSession(2000,'QA@teyza.co.za');next.replacementOf='a'.repeat(64);assert(validSession(next));assert.notEqual(next.uid,j.uid);
});
test('Provider diagnostic exposes HTTP category but never raw error or credentials',async()=>{
 const resp=new Response(JSON.stringify({status:false,message:'Invalid email address passed: hidden@example.test'}),{status:400});
 assert.deepEqual(await captureProviderResponse(resp),{httpStatus:400,category:'EMAIL_REJECTED'});
 assert.equal((await resp.json()).status,false);
 const accepted=new Response(JSON.stringify({status:true,data:{authorization_url:'https://checkout.paystack.com/private'}}),{status:200});
 assert.deepEqual(await captureProviderResponse(accepted),{httpStatus:200,category:'PROVIDER_ACCEPTED_RESPONSE'});
});

test('Refund inspection uses only GET on both original indexes and requires exact processed evidence',async()=>{
 const j=createSession(1000),reference='TZL-'+'a'.repeat(32),refundReference='TZLR-'+'b'.repeat(32),hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex');
 j.dispatches={verification:{referenceSha256:hash(reference)},refund:{referenceSha256:hash(refundReference),requestAt:3000}};
 const r={uid:j.uid,email:j.email,environment:'test',status:'card_verified',refundStatus:'required',reference,refundReference,verificationTransactionId:123,refundDispatchAt:3000};
 let calls=[];
 const row={reference:refundReference,transaction:123,domain:'test',amount:1000,currency:'ZAR',status:'processed'};
 const check=async f=>inspectRefund(j,r,async(url,opts)=>{
  const u=new URL(url);assert.equal(u.origin,'https://api.paystack.co');assert.equal(u.pathname,'/refund');assert.equal(opts.method,'GET');calls.push(u.search);
  return {ok:true,status:200,json:async()=>({status:true,data:f(u)})};
 });
 const good=await check(()=>[row]);assert.equal(good.readyForNormalReconciliation,true);assert.equal(good.providerPosts,0);assert.equal(calls.length,2);assert(calls.includes('?reference='+refundReference));assert(calls.includes('?transaction=123'));
 assert(!JSON.stringify(good).includes(refundReference));
 assert.equal((await check(()=>[{...row,status:'pending'}])).readyForNormalReconciliation,false);
 assert.equal((await check(u=>u.searchParams.has('reference')?[]:[{...row,reference:'different'}])).exactProviderRefundConfirmed,false);
 assert.equal((await check(()=>[{...row,domain:'live'}])).readyForNormalReconciliation,false);
 await assert.rejects(inspectRefund(j,{...r,refundDispatchAt:4000},async()=>{throw Error('No provider request allowed')}));
});
