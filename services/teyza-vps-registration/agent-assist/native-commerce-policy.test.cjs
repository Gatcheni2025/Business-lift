'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createNativeCommercePolicy}=require('./native-commerce-policy.cjs');
const uid='teyza-vps-phone-10000000-0000-4000-8000-000000000001';
const consent={confirm:true,recurringConsent:true,termsVersion:'teyza-selling-r99-monthly-v1',billingEmail:'buyer@example.invalid'};
function fixture(){
 let ready=true,session={kind:'owner',uid,credentialVersion:1},owner={uid,businessApproved:true,freeListingActive:true,sellingEligible:true,sellingActive:false,billingEmailVerified:true,billingEmail:consent.billingEmail},calls=[];
 let payment={amountCents:9900,currency:'ZAR',reference:'TZG-'+'a'.repeat(32),state:'pending',authorizationUrl:'https://checkout.paystack.com/fixture'};
 const handle=createNativeCommercePolicy({sessions:{verify:async(t,k)=>{assert.equal(k,'owner');return session;}},lookup:async u=>{assert.equal(u,uid);return owner;},ready:()=>ready,startSelling:async o=>{calls.push(o);return payment;}});
 return {handle,calls,owner,session,disable:()=>ready=false,payment};
}
const start=(f,body=consent)=>f.handle({action:'native_selling_start',bearer:'fixture',body});
test('approved owner gets free listing status without initiating payment',async()=>{const f=fixture();const r=await f.handle({action:'native_business_status',bearer:'fixture'});assert.equal(r.status,200);assert.equal(r.result.listingMonthlyCents,0);assert.equal(r.result.sellingMonthlyCents,9900);assert.equal(r.result.sellingActive,false);assert.deepEqual(f.calls,[]);});
test('explicit consent alone cannot bypass approval, inactive listing or existing selling',async()=>{for(const x of [{businessApproved:false,freeListingActive:false,sellingEligible:false},{freeListingActive:false,sellingEligible:false},{sellingEligible:false},{sellingActive:true}]){const f=fixture();Object.assign(f.owner,x);assert.equal((await start(f)).status,409);assert.deepEqual(f.calls,[]);}});
test('reject agent, proof-only owner, different native owner and disabled integration',async()=>{for(const x of [{kind:'agent'},{credentialVersion:null},{uid:'social-user'}]){const f=fixture();Object.assign(f.session,x);assert.equal((await start(f)).status,401);assert.deepEqual(f.calls,[]);}const other=fixture();other.owner.uid='other';assert.equal((await start(other)).status,403);const disabled=fixture();disabled.disable();assert.equal((await start(disabled)).status,503);});
test('reject client price, wrong terms, missing recurring consent and business id',async()=>{const f=fixture();for(const x of [{amountCents:5900},{amountCents:9900},{registrationId:'unrelated'},{recurringConsent:false},{termsVersion:'old'},{confirm:false}])assert.equal((await start(f,{...consent,...x})).status,400);assert.deepEqual(f.calls,[]);});
test('only R99 server-owned checkout, no seller entitlement from a checkout URL',async()=>{const f=fixture();const r=await start(f);assert.equal(r.status,200);assert.equal(r.result.sellingActive,false);assert.equal(r.result.amountCents,9900);assert.deepEqual(f.calls,[{uid,billingEmail:'buyer@example.invalid',termsVersion:consent.termsVersion,amountCents:9900,recurringConsent:true}]);});
test('invalid checkout response or paid assertion cannot enable selling',async()=>{for(const x of [{amountCents:5900},{currency:'USD'},{state:'paid'},{authorizationUrl:'https://checkout.paystack.com.attacker.invalid/a'}]){const f=fixture();Object.assign(f.payment,x);assert.equal((await start(f)).status,503);}});

test('billing destination must be independently verified and match the owner record',async()=>{for(const x of [{billingEmailVerified:false},{billingEmailVerified:undefined},{billingEmail:'other@example.invalid'},{billingEmail:'invalid'}]){const f=fixture();Object.assign(f.owner,x);assert.equal((await start(f)).status,409);assert.deepEqual(f.calls,[]);}const f=fixture();assert.equal((await start(f,{...consent,billingEmail:'other@example.invalid'})).status,409);assert.deepEqual(f.calls,[]);});
