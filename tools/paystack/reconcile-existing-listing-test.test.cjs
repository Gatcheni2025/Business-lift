'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),R=require('./reconcile-existing-listing-test.cjs');
function fixture(){
 const common={domain:'test',currency:'ZAR',channel:'card',customer:{customer_code:'CUS_test123',email:'qa@example.test'},authorization:{channel:'card',reusable:true,authorization_code:'AUTH_test123',signature:'SIG_test'}};
 const metadata={ownerUid:'listing-sandbox-abcdef123456',planId:'enhanced_listing_monthly'};
 const v={...common,id:123,reference:R.VERIFY,amount:1000,status:'reversed',paid_at:'2026-12-03T11:25:00Z',metadata:{...metadata,purpose:'enhanced_listing_card_verification'}};
 const m={...common,reference:R.MONTHLY,amount:9900,status:'success',paid_at:'2026-12-03T13:02:00Z',metadata:{...metadata,purpose:'enhanced_listing_monthly'}};
 const refunds=[{domain:'test',currency:'ZAR',amount:1000,status:'processed',reference:R.REFUND,transaction:123}];
 return {v,m,refunds};
}
test('Exact provider evidence cannot invent original approval and lease timestamps',()=>{
 const {v,m,refunds}=fixture(),r=R.assess(v,m,refunds);
 assert(r.providerEvidenceMatches);assert(!r.internalBillingAcceptanceVerified);assert(!r.originalApprovalAndRequestTimestampRecovered);assert.equal(r.newCharges,0);
 for(const changed of [{...m,domain:'live'},{...m,customer:{...m.customer,customer_code:'CUS_other123'}},{...m,amount:1000}])assert(!R.assess(v,changed,refunds).providerEvidenceMatches);
 assert(!R.assess(v,m,[]).providerEvidenceMatches);
});
test('Only TEST key and three GET requests, no mutations',async()=>{
 const {v,m,refunds}=fixture(),calls=[];
 const send=async(url,options)=>{calls.push({url,method:options.method});const data=url.includes(R.VERIFY)?v:url.includes(R.MONTHLY)?m:refunds;return {ok:true,json:async()=>({status:true,data})};};
 await assert.rejects(R.run({key:'sk_live_example',send}));assert.equal(calls.length,0);
 const report=await R.run({key:'sk_test_example',send});assert(report.providerEvidenceMatches);assert.equal(calls.length,3);assert(calls.every(c=>c.method==='GET'&&new URL(c.url).origin==='https://api.paystack.co'));
 assert(!JSON.stringify(report).includes('AUTH_test123'));assert(!JSON.stringify(report).includes('qa@example.test'));
});
