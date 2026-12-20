'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {createOwnerReviewRoute}=require('./native-owner-review-route.cjs');
const bearer='vps1.'+'a'.repeat(43),digest=createHash('sha256').update(bearer).digest('hex');
const body={contextHash:'b'.repeat(64),category:'spaza',businessType:'spaza_shop',whatsapp:'none',serviceConsent:false,termsVersion:'agent-free-owner-review-v1',genuine:true,publicationConsent:true,ownerAuthority:true};
function fixture(){let enabled=true,session={kind:'owner',credentialVersion:1,proofId:null},reply={status:200,result:{schema:1,state:'pending_review',businessApproved:false,listingMonthlyCents:0,paymentEnabled:false}};const calls=[];
 const route=createOwnerReviewRoute({ready:()=>enabled,sessions:{verify:async()=>session},pool:{query:async(q,args)=>{calls.push([q,args]);return {rows:[{response:reply}]};}}});
 return {route,calls,enable:v=>enabled=v,session:v=>session=v,reply:v=>reply=v};}
test('review is closed by default and rejects agent or OTP-only sessions',async()=>{
 const f=fixture(),call=()=>f.route({action:'owner_review_context',bearer});f.enable(false);assert.equal((await call()).status,503);f.enable(true);
 f.session({kind:'agent',credentialVersion:1,proofId:null});assert.equal((await call()).status,401);
 f.session({kind:'owner',credentialVersion:null,proofId:'proof'});assert.equal((await call()).status,401);assert.equal(f.calls.length,0);
});
test('exact confirmed declaration reaches parametrized SQL with only digest',async()=>{
 const f=fixture(),call=b=>f.route({action:'owner_review_submit',bearer,body:b});
 for(const b of [{...body,genuine:false},{...body,publicationConsent:false},{...body,ownerAuthority:false},{...body,serviceConsent:true},{...body,ownerId:'other'},{...body,price:9900}])assert.equal((await call(b)).status,400);
 assert.equal(f.calls.length,0);assert.equal((await call(body)).status,200);assert.equal(f.calls.length,1);assert.equal(f.calls[0][1][0],digest);assert.ok(!JSON.stringify(f.calls).includes(bearer));
});
test('final submission requires separate explicit free terms and can never approve or charge',async()=>{
 const f=fixture(),call=b=>f.route({action:'owner_free_final_submit',bearer,body:b}),good={revision:2,termsVersion:'agent-free-listing-v1',confirm:true};
 assert.equal((await call({...good,confirm:false})).status,400);assert.equal((await call({...good,termsVersion:'paid'})).status,400);
 assert.equal((await call(good)).status,200);assert.match(f.calls[0][0],/native_free_final_submit/);
 f.reply({status:200,result:{schema:1,state:'approved',businessApproved:true,listingMonthlyCents:0}});assert.equal((await call(good)).status,503);
 f.reply({status:200,result:{schema:1,state:'pending_review',businessApproved:false,listingMonthlyCents:9900}});assert.equal((await call(good)).status,503);
});
