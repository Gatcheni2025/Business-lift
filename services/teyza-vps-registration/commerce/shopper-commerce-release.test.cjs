'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {createShopperCardCheckout,canonical}=require('./shopper-card-checkout.cjs');
const {createSellerBankIntake}=require('./seller-bank-intake.cjs');
const key=Buffer.alloc(32,7),secret='sk_live_'+'a'.repeat(40);
const id='00000000-0000-4000-8000-000000000001',reg='00000000-0000-4000-8000-000000000002';
const identity={firebaseUid:'fixture-owner',emailVerified:true,email:'fixture@example.test',providerId:'google.com',providerSubject:'fixture-subject'};
const bank={id:25,subaccount_code:'ACCT_fixture',domain:'live',currency:'ZAR',active:true,is_verified:true,
 settlement_schedule:'AUTO',product:'collection',integration:1,managed_by_integration:1,bank:2,account_number:'0123456789',
 settlement_bank:'Fixture Bank',account_name:'Fixture Owner',business_name:'Fixture Shop',percentage_charge:0};
const fp=createHmac('sha256',key).update('provider-v1\0').update(canonical({domain:'live',currency:'ZAR',id:25,code:'ACCT_fixture',integration:1,bank:2,bankName:'fixture bank',holder:'fixture owner',account:'0123456789',business:'fixture shop',commissionBps:0,settlement:'AUTO'})).digest('hex');
const ref='TZO-'+'a'.repeat(32),url='https://checkout.paystack.com/fixture';
const base={orderId:id,registrationId:reg,reference:ref,environment:'live',email:identity.email,amountCents:10000,currency:'ZAR',
 subaccount:bank.subaccount_code,subaccountId:25,settlementFingerprint:fp,platformCents:0,feeBearer:'subaccount',
 state:'initializing',checkoutUrl:null,orderStatus:'confirmed',stockReserved:true,sellerVerified:true,initializationClaimed:true};
const result=response=>({rows:[{response}]});
const ok=result=>({status:200,result});
function fixture({enabled=true,release=true,providerBank=bank,claimed=true}={}){
 let state={...base,initializationClaimed:claimed,checkoutUrl:claimed?null:url,state:claimed?'initializing':'pending'};
 let providerPosts=0;
 const db={query:async(sql,args)=>{
  if(sql.includes('shopper_card_release_ready('))return result(release);
  if(sql.includes('shopper_card_claim('))return result(ok(state));
  if(sql.includes('shopper_card_save_checkout(')){state={...state,state:'pending',checkoutUrl:url,initializationClaimed:false};return result(true);}
  if(sql.includes('shopper_card_read('))return result(ok(state));
  if(sql.includes('shopper_card_record(')){state={...state,state:args[2]};return result(ok(state));}
  throw Error('Unknown query');
 }};
 const fetchImpl=async(route,opts)=>{
  if(route.includes('/subaccount/'))return {ok:true,json:async()=>({status:true,data:providerBank})};
  if(route.endsWith('/transaction/initialize')){
   providerPosts++;const request=JSON.parse(opts.body);
   assert.equal(request.reference,ref);assert.equal(request.amount,10000);assert.equal(request.subaccount,bank.subaccount_code);
   return {ok:true,json:async()=>({status:true,data:{reference:ref,authorization_url:url}})};
  }
  if(route.includes('/transaction/verify/'))return {ok:true,json:async()=>({status:true,data:{reference:ref,domain:'live',status:'success',
    amount:10000,currency:'ZAR',channel:'card',customer:{email:identity.email},id:42,paid_at:'2026-12-13T12:00:00Z',
    subaccount:{id:25,subaccount_code:bank.subaccount_code}}})};
  throw Error('Unknown provider route');
 };
 return {adapter:createShopperCardCheckout({db,secret,fingerprintKey:key,fetchImpl,enabled}),posts:()=>providerPosts};
}
test('release gate denies new payments before provider initialization',async()=>{
 const f=fixture({release:false});assert.equal(await f.adapter.ready(),false);
 await assert.rejects(()=>f.adapter.start(identity,id),e=>e.status===503);assert.equal(f.posts(),0);
});
test('new checkout is initialized once; existing checkout is reused',async()=>{
 const f=fixture();const a=await f.adapter.start(identity,id),b=await f.adapter.start(identity,id);
 assert.equal(a.checkoutUrl,url);assert.equal(b.checkoutUrl,url);assert.equal(f.posts(),1);
});
test('changed destination is rejected even when previous checkout exists',async()=>{
 const f=fixture({claimed:false,providerBank:{...bank,account_number:'9999999999'}});
 await assert.rejects(()=>f.adapter.start(identity,id),e=>e.status===409);assert.equal(f.posts(),0);
});
test('provider success is recorded only after verification',async()=>{
 const f=fixture();await f.adapter.start(identity,id);
 const v=await f.adapter.verify(identity,ref);assert.equal(v.status,'paid');assert.equal(v.verified,true);
});
test('bank intake is owner scoped and sealed before persistence',async()=>{
 let stored;
 const db={query:async(sql,args)=>{
  if(sql.includes('shopper_card_bank_status'))return result(ok({registrationId:reg,bankStatus:'not_submitted'}));
  if(sql.includes('seller_bank_policy'))return result(ok({registrationId:reg,policy:{id,commissionBps:0,feeBearer:'subaccount',validationFeeCents:300}}));
  if(sql.includes('seller_bank_submit_v2')){stored=args;return result(ok({registrationId:reg,bankStatus:'pending_review',bankLast4:'6789'}));}
  throw Error('Unknown SQL');
 }};
 const fetchImpl=async()=>({ok:true,json:async()=>({status:true,data:[{active:true,currency:'ZAR',code:'632005',name:'Fixture Bank'}]})});
 const intake=createSellerBankIntake({db,secret,key,enabled:true,fetchImpl});
 const payload={registrationId:reg,requestId:id,bankCode:'632005',accountNumber:'0123456789',accountHolder:'Fixture Owner',accountType:'business',consent:true,policyId:id,termsAccepted:true};
 const out=await intake.submit(identity,payload);
 assert.equal(out.bankLast4,'6789');assert.equal(out.bankStatus,'pending_review');
 assert.ok(Buffer.isBuffer(stored[8]));assert.equal(stored[8].includes(Buffer.from(payload.accountNumber)),false);
 assert.equal(stored[7],'6789');assert.equal(JSON.stringify(out).includes(payload.accountNumber),false);
 await assert.rejects(()=>intake.submit(identity,{...payload,registrationId:id}),e=>e.status===403);
});
