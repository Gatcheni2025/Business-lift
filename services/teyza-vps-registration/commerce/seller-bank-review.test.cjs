'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createCipheriv,createHmac}=require('node:crypto');
const {createSellerReview}=require('./seller-bank-review.cjs');
const key=Buffer.alloc(32,1),fpKey=Buffer.alloc(32,2),token=Buffer.alloc(32,3),secret='sk_live_'+'a'.repeat(40);
const id='00000000-0000-4000-8000-000000000001',reg='00000000-0000-4000-8000-000000000002',owner='00000000-0000-4000-8000-000000000003',admin='00000000-0000-4000-8000-000000000004',policy='00000000-0000-4000-8000-000000000005';
const data={bankCode:'632005',accountNumber:'0123456789',accountHolder:'Fixture Owner',accountType:'personal',consentVersion:'teyza-bank-intake-v2',policyId:policy,termsAccepted:true};
const nonce=Buffer.alloc(12,5),cipher=createCipheriv('aes-256-gcm',key,nonce);
cipher.setAAD(Buffer.from('teyza-seller-bank-v1\0'+reg+'\0'+id));
const ciphertext=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()]);
const sealed=Buffer.concat([Buffer.from([1]),nonce,cipher.getAuthTag(),ciphertext]).toString('base64');
const claim={requestId:id,registrationId:reg,ownerId:owner,reviewerId:admin,businessName:'Fixture Shop',termsConsentReference:id,policyId:policy,commissionBps:0,feeBearer:'subaccount',validationFeeCents:300,bankCode:data.bankCode,bankLast4:'6789',sealed};
const sub={id:42,subaccount_code:'ACCT_fixture',currency:'ZAR',active:true,domain:'live',is_verified:true,settlement_schedule:'AUTO',product:'collection',integration:1,managed_by_integration:1,bank:2,settlement_bank:'Fixture Bank',account_name:'Fixture Owner',business_name:'Fixture Shop',account_number:data.accountNumber,percentage_charge:0};
const valid={verified:true,accountHolderMatch:true,accountOpen:true,accountAcceptsCredits:true};
const v={action:'validate',id,confirm:true,documentType:'identityNumber',documentNumber:'0000000000000',feeAuthorized:true};
function setup({writes=true,bank=sub,validation=valid,state='pending_review',unknownCreate=false}={}){
 let current=state,providerCalls=[],linked=false,claims=0;
 const db={query:async(sql,args)=>{
  if(sql.includes('seller_bank_review_claim(')){
   claims++;
   const a=args[2];if(a==='validate'&&current==='pending_review')current='validation_claimed';
   else if(a==='create'&&current==='validation_passed')current='subaccount_claimed';
   else if(a==='link'&&current==='provider_review_required'){}
   else return {rows:[{r:{status:409}}]};
   return {rows:[{r:{status:200,result:{...claim,state:current,providerCode:sub.subaccount_code,providerId:sub.id}}}]};
  }
  if(sql.includes('seller_bank_review_result(')){current=args[2];return {rows:[{r:true}]};}
  if(sql.includes('seller_bank_review_link(')){linked=true;current='linked';return {rows:[{r:true}]};}
  throw Error('Unknown query');
 }};
 const fetchImpl=async(url,opts)=>{
  providerCalls.push({url,method:opts.method});
  let payload;
  if(url.endsWith('/bank/validate')){assert.equal(JSON.parse(opts.body).account_number,data.accountNumber);payload=validation;}
  else if(url.endsWith('/subaccount')){if(unknownCreate)throw Error('Uncertain result');payload={...sub,is_verified:false};}
  else if(url.includes('/subaccount/'))payload=bank;
  else if(url.includes('/bank?'))payload=[{active:true,currency:'ZAR',code:data.bankCode,name:'Fixture Bank'}];
  else throw Error('Unexpected request');
  return {ok:true,json:async()=>({status:true,data:payload})};
 };
 return {api:createSellerReview({db,secret,key,fingerprintKey:fpKey,fetchImpl,providerWritesEnabled:writes}),calls:()=>providerCalls,state:()=>current,linked:()=>linked,claims:()=>claims};
}
test('no provider charge unless Admin explicitly authorizes the validation',async()=>{
 const f=setup();await assert.rejects(()=>f.api.handle(token,{...v,feeAuthorized:false}));assert.equal(f.calls().length,0);assert.equal(f.claims(),0);
});
test('disabled provider writes block validation before any durable claim',async()=>{
 const f=setup({writes:false});await assert.rejects(()=>f.api.handle(token,v));assert.equal(f.calls().length,0);
});
test('validation can be attempted once and creation can be claimed once',async()=>{
 const f=setup();assert.equal((await f.api.handle(token,v)).state,'validation_passed');
 await assert.rejects(()=>f.api.handle(token,v));assert.equal(f.calls().length,1);
 const action={action:'create',id,confirm:true};
 assert.equal((await f.api.handle(token,action)).state,'provider_review_required');await assert.rejects(()=>f.api.handle(token,action));assert.equal(f.calls().length,2);
});
test('failed validation never creates a subaccount',async()=>{
 const f=setup({validation:{...valid,accountHolderMatch:false}});
 assert.equal((await f.api.handle(token,v)).state,'validation_failed');
 await assert.rejects(()=>f.api.handle(token,{action:'create',id,confirm:true}));assert.equal(f.calls().length,1);
});
test('uncertain provider creation remains claimed; no second POST',async()=>{
 const f=setup({state:'validation_passed',unknownCreate:true});const a={action:'create',id,confirm:true};
 await assert.rejects(()=>f.api.handle(token,a));assert.equal(f.state(),'subaccount_claimed');
 await assert.rejects(()=>f.api.handle(token,a));assert.equal(f.calls().length,1);
});
test('link requires provider verification and matching bank details',async()=>{
 for(const bank of [{...sub,is_verified:false},{...sub,account_number:'9999999999'}]){
  const f=setup({state:'provider_review_required',bank});await assert.rejects(()=>f.api.handle(token,{action:'link',id,confirm:true}));assert.equal(f.linked(),false);
 }
 const f=setup({state:'provider_review_required'});assert.equal((await f.api.handle(token,{action:'link',id,confirm:true})).state,'linked');assert.equal(f.linked(),true);
});
