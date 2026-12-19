'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {createNativeCommerceRoute}=require('./native-commerce-route.cjs');
const bearer='vps1.'+'a'.repeat(43),hash=createHash('sha256').update(bearer).digest('hex'),termsVersion='teyza-selling-r99-monthly-v1',reference='TZG-'+'c'.repeat(32);
function fixture({enabled=true,denied=false,mailOk=true}={}){
 const dbCalls=[],sent=[],sellingCalls=[];
 const db={query:async(q,a)=>{dbCalls.push([q,a]);assert.equal(a[0],hash);
  return {rows:[{response:denied?{status:401}:{status:200,result:{schema:1,...(q.includes('status_route')?{listingMonthlyCents:0,sellingMonthlyCents:9900,currency:'ZAR',termsVersion}:q.includes('confirm_route')?{billingEmailVerified:true}:{})}}}]};
 }};
 const selling=Object.fromEntries(['startNative','statusNative','verifyNative','manageNative'].map(k=>[k,async(...a)=>{sellingCalls.push([k,a]);assert.equal(a[0],hash);return {reference,amountCents:9900};}]));
 const handle=createNativeCommerceRoute({db,selling,sendBillingProof:async m=>{sent.push(m);return mailOk;},ready:()=>enabled});
 const call=(action,body={},token=bearer)=>handle({action,body,bearer:token});
 return {call,dbCalls,sent,sellingCalls};
}
test('status is free listing, optional R99; disabled and malformed sessions denied',async()=>{
 const f=fixture();assert.equal((await f.call('native_business_status')).result.listingMonthlyCents,0);
 assert.equal((await f.call('native_business_status',{},'bad')).status,401);
 const g=fixture({enabled:false});assert.equal((await g.call('native_billing_begin',{email:'x@example.invalid'})).status,503);assert.equal(g.dbCalls.length,0);
});
test('billing proof is only sent after independent reservation and never returned to client',async()=>{
 const f=fixture(),r=await f.call('native_billing_begin',{email:'X@example.invalid'});
 assert.equal(r.status,200);assert.deepEqual(r.result,{schema:1,deliveryAccepted:true});
 assert.equal(f.sent[0].to,'x@example.invalid');assert.equal(f.dbCalls[0][1][2],createHash('sha256').update(f.sent[0].token).digest('hex'));
 assert.equal((await f.call('native_billing_confirm',{token:f.sent[0].token})).result.billingEmailVerified,true);
 const g=fixture({denied:true});assert.equal((await g.call('native_billing_begin',{email:'x@example.invalid'})).status,401);assert.equal(g.sent.length,0);
});
test('optional selling passes only private session and explicit recurring consent',async()=>{
 const f=fixture(),c={confirm:true,recurringConsent:true,termsVersion};
 assert.equal((await f.call('native_selling_start',{...c,amountCents:5900})).status,400);
 assert.equal((await f.call('native_selling_start',{...c,recurringConsent:false})).status,400);
 assert.equal((await f.call('native_selling_start',c)).result.amountCents,9900);
 assert.deepEqual(f.sellingCalls[0],['startNative',[hash,c]]);
 for(const a of ['native_selling_status','native_selling_verify','native_selling_manage'])assert.equal((await f.call(a,{reference})).status,200);
 assert.equal((await f.call('native_selling_manage',{reference,registrationId:'other'})).status,400);
});
