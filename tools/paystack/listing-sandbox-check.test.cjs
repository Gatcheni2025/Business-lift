'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {gateway,run,checkPrevious,openWindowsCheckout}=require('./listing-sandbox-check.cjs');
function fixture({refundStatus='processed',refundMismatch=false,stopAt=null,uncertainCharge=false,checkoutStatus='success',settleOnRecheck=false}={}){
 const calls=[],prompts=[],logs=[],transactions=new Map();
 let ms=Date.parse('2026-12-03T10:00:00Z'),refund,verificationReads=0;
 const clock=()=>{ms+=1000;return ms;};
 const response=data=>({ok:true,json:async()=>({status:true,data})});
 function paid(q,id){return {id,reference:q.reference,status:'success',domain:'test',amount:q.amount,currency:'ZAR',channel:'card',paid_at:new Date(clock()).toISOString(),
   metadata:q.metadata,customer:{email:q.email,customer_code:'CUS_TEST1234'},authorization:{channel:'card',reusable:true,authorization_code:'AUTH_TEST1234'}};}
 const send=async(url,opts)=>{
  assert.equal(new URL(url).origin,'https://api.paystack.co');
  assert.equal(opts.headers.Authorization,'Bearer sk_test_synthetic');
  assert.equal(opts.redirect,'error');
  const u=new URL(url),q=opts.body?JSON.parse(opts.body):null;
  calls.push({path:u.pathname,method:opts.method,amount:q?.amount});
  if(u.pathname==='/transaction/initialize'){
   assert.equal(q.amount,1000);assert.equal(q.plan,undefined);
   transactions.set(q.reference,paid(q,111));return response({reference:q.reference,authorization_url:'https://checkout.paystack.com/test-checkout'});
  }
  if(u.pathname.startsWith('/transaction/verify/')){
   const tx=transactions.get(decodeURIComponent(u.pathname.split('/').at(-1)));
   if(tx.amount===1000&&checkoutStatus!=='success'){
    verificationReads++;
    if(!settleOnRecheck||verificationReads===1)return response({...tx,status:checkoutStatus,authorization:null});
   }
   return response(tx);
  }
  if(u.pathname==='/refund'&&opts.method==='POST'){
   assert.equal(q.amount,1000);const tx=transactions.get(q.transaction);
   refund={reference:q.reference,transaction:refundMismatch?999:tx.id,domain:'test',amount:1000,currency:'ZAR',status:refundStatus};return response({id:333});
  }
  if(u.pathname==='/refund'){assert.equal(u.searchParams.get('reference'),refund.reference);return response([refund]);}
  if(u.pathname==='/transaction/charge_authorization'){
   assert.equal(q.amount,9900);assert(prompts.includes('APPROVE-TEST'));assert.equal(q.authorization_code,'AUTH_TEST1234');
   if(uncertainCharge)throw Error('uncertain test transport');
   transactions.set(q.reference,paid(q,222));return response({reference:q.reference});
  }
  throw Error('Unexpected mock request');
 };
 return {calls,prompts,logs,options:{key:'sk_test_synthetic',send,clock,email:'qa@example.test',nonce:'a'.repeat(32),log:s=>logs.push(s),confirm:async(expected)=>{prompts.push(expected);return expected!==stopAt;}}};
}
test('Live key refused before any provider call',async()=>{
 let count=0;assert.throws(()=>gateway('sk_live_synthetic',()=>{count++;}),/TEST key/);
 assert.equal(count,0);
});
test('Test checkout, exact refund and simulated approval trigger one R99 charge with no subscription',async()=>{
 const f=fixture(),r=await run(f.options);
 assert.equal(r.status,'LISTING_PAYSTACK_TEST_VERIFIED');assert.equal(r.productionWrites,0);assert.equal(r.liveEntitlement,false);
 assert.equal(r.verificationCents,1000);assert(r.verificationRefunded);assert.equal(r.monthlyCents,9900);assert(r.cancelled);
 assert.equal(f.calls.filter(c=>c.path==='/transaction/charge_authorization').length,1);
 assert.equal(f.calls.filter(c=>c.path==='/refund'&&c.method==='POST').length,1);
 assert(!f.calls.some(c=>c.path.includes('/subscription')||c.path==='/plan'));
 assert(!JSON.stringify([r,f.logs]).includes('AUTH_TEST1234'));
});
test('Pending or mismatched refund and refusal of approval never issue monthly charge',async()=>{
 const f=fixture({refundStatus:'processing',stopAt:'CHECK'});
 assert.equal((await run(f.options)).status,'refund_pending');assert(!f.calls.some(c=>c.path==='/transaction/charge_authorization'));
 const bad=fixture({refundMismatch:true});await assert.rejects(run(bad.options),/Refund does not match/);
 assert(!bad.calls.some(c=>c.path==='/transaction/charge_authorization'));
 const noApproval=fixture({stopAt:'APPROVE-TEST'});assert.equal((await run(noApproval.options)).status,'card_and_refund_verified');
 assert(!noApproval.calls.some(c=>c.path==='/transaction/charge_authorization'));
});
test('An uncertain charge stops without blindly repeating it',async()=>{
 const f=fixture({uncertainCharge:true});await assert.rejects(run(f.options),/uncertain/);
 assert.equal(f.calls.filter(c=>c.path==='/transaction/charge_authorization').length,1);
});

test('Abandoned checkout stops without refund or debit and does not initialize a second payment',async()=>{
 const f=fixture({checkoutStatus:'abandoned',stopAt:'CHECK'}),result=await run(f.options);
 assert.equal(result.status,'checkout_incomplete');assert.equal(result.providerStatus,'abandoned');
 assert.equal(f.calls.filter(c=>c.path==='/transaction/initialize').length,1);
 assert(!f.calls.some(c=>c.path==='/refund'||c.path==='/transaction/charge_authorization'));
});
test('Recheck of the original pending transaction completes without new checkout',async()=>{
 const f=fixture({checkoutStatus:'pending',settleOnRecheck:true}),result=await run(f.options);
 assert.equal(result.status,'LISTING_PAYSTACK_TEST_VERIFIED');
 assert.equal(f.calls.filter(c=>c.path==='/transaction/initialize').length,1);
 assert.equal(f.calls.filter(c=>c.path==='/transaction/charge_authorization').length,1);
 assert(f.prompts.includes('CHECK'));
});

test('Retry rechecks prior TEST R10 references and refuses paid or uncertain payments',async()=>{
 const ref='TZL-'+'a'.repeat(32),tx={reference:ref,domain:'test',status:'abandoned',amount:1000,currency:'ZAR',metadata:{purpose:'enhanced_listing_card_verification'},paid_at:null,authorization:null};
 let reads=0;
 await checkPrevious({verify:async r=>{assert.equal(r,ref);reads++;return tx;}},[ref]);assert.equal(reads,1);
 for(const patch of [{status:'success'},{status:'pending'},{paid_at:'2026-12-03T10:00:00Z'},{authorization:{authorization_code:'AUTH_TEST1234'}},{domain:'live'},{amount:9900}]){
  await assert.rejects(checkPrevious({verify:async()=>({...tx,...patch})},[ref]));
 }
});
test('Windows launches the validated checkout without passing the TEST secret into the launcher',()=>{
 let calls=0;const url='https://checkout.paystack.com/synthetic-test-checkout';
 const opts={platform:'win32',environment:{Path:'test',TEYZA_LISTING_PAYSTACK_TEST_KEY:'sk_test_synthetic'},launch:(cmd,args,config)=>{
  calls++;assert.equal(cmd,'powershell.exe');assert(args.includes('Start-Process -FilePath $env:TEYZA_TEST_CHECKOUT_URL'));
  assert.equal(config.env.TEYZA_TEST_CHECKOUT_URL,url);assert.equal(config.env.TEYZA_LISTING_PAYSTACK_TEST_KEY,undefined);return {status:0};
 }};
 assert(openWindowsCheckout(url,opts));assert.equal(calls,1);
 assert.equal(openWindowsCheckout('https://checkout.paystack.com.evil.example/synthetic',opts),false);assert.equal(calls,1);
 assert.equal(openWindowsCheckout(url,{...opts,platform:'linux'}),false);
});
