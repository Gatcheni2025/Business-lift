'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHmac}=require('node:crypto');
const {createPaymentRuntime,checkRole,ROUTE,HOOK}=require('./payment-runtime.cjs');
const business='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',other='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',ref='TZG-'+'a'.repeat(32),secret='sk_test_'+'x'.repeat(32);
const user={firebaseUid:'owner',providerId:'google.com',providerSubject:'subject',email:'owner@example.invalid',emailVerified:true};
function request(action,data,extra={}){
 const raw=Buffer.from(JSON.stringify({action,business,data,...extra.body}));
 return {method:'POST',url:ROUTE,headers:{authorization:'Bearer '+'x'.repeat(40),'content-type':'application/json','content-length':String(raw.length),...extra.headers},readBytes:async()=>raw};
}
function setup(options={}){
 const calls=[],db={query:async(sql,args)=>{calls.push(['db',args]);return {rows:[{response:{status:200,result:{registrationId:business,sellReference:ref,advertiseReference:ref,listingActive:true,sellingActive:false}}}]};}};
 const service=name=>({start:async(v,data)=>{calls.push([name,'start',v,data]);return {registrationId:business,reference:ref};},
 status:async()=>({registrationId:business,reference:ref}),verify:async()=>({registrationId:business,reference:ref}),
 manage:async()=>({manageUrl:'https://paystack.com/manage/subscriptions/fixture'}),
 verifyProviderReference:async r=>{calls.push(['ad','hook',r]);return null;},webhook:async()=>{calls.push(['sell','hook']);return {accepted:true};}});
 const handle=createPaymentRuntime({db,verify:async()=>user,growth:service('ad'),selling:service('sell'),secret,enabled:true,...options});
 return {calls,handle};
}
test('locked and test services never advertise live checkout',async()=>{
 for(const options of [{enabled:false},{environment:'live',liveAccepted:false}]){
  const {handle,calls}=setup(options);assert.equal((await handle({method:'GET',url:ROUTE+'/health'})).body.checkoutReady,false);
  assert.equal((await handle(request('payment_start',{service:'advertise',revision:1,confirm:true}))).status,503);assert.equal(calls.length,0);
 }
 const {handle}=setup();const h=await handle({method:'GET',url:ROUTE+'/health'});assert.equal(h.body.testReady,true);assert.equal(h.body.checkoutReady,false);
});
test('authenticated owner-bound payment start, no arbitrary amount or business',async()=>{
 const {handle,calls}=setup(),data={service:'advertise',revision:1,confirm:true};
 assert.equal((await handle(request('payment_start',data,{body:{business:other}}))).status,403);
 assert.equal((await handle(request('payment_start',{...data,amount:1}))).status,400);
 assert.equal((await handle(request('payment_start',data,{headers:{authorization:''}}))).status,401);
 assert.equal((await handle(request('payment_start',data))).status,200);
 assert.equal(calls.filter(c=>c[0]==='ad'&&c[1]==='start').length,1);
 assert.equal((await handle(request('payment_verify',{service:'sell',reference:'TZG-'+'b'.repeat(32)}))).status,400);
 assert.equal((await handle(request('selling_manage',{reference:ref}))).body.manageUrl,'https://paystack.com/manage/subscriptions/fixture');
});
test('signed webhook fans out only to the dedicated commerce adapters',async()=>{
 const {handle,calls}=setup(),raw=Buffer.from(JSON.stringify({event:'charge.success',data:{domain:'test',reference:ref}}));
 const req=sig=>({method:'POST',url:HOOK,headers:{'content-type':'application/json','content-length':String(raw.length),'x-paystack-signature':sig},readBytes:async()=>raw});
 assert.equal((await handle(req('0'.repeat(128)))).status,401);assert.equal(calls.length,0);
 const sig=createHmac('sha512',secret).update(raw).digest('hex');
 assert.equal((await handle(req(sig))).status,200);assert.deepEqual(calls,[['ad','hook',ref],['sell','hook']]);
});
test('payment role has function-only access, no merchant catalogue or direct ledger writes',async()=>{
 const good={role:'teyza_commerce_payment',selling:true,advertising:true,catalogue:false,direct:false};
 const db=r=>({query:async()=>({rows:[r]})});
 await checkRole(db(good));for(const patch of [{direct:true},{catalogue:true},{role:'postgres'},{selling:false}])await assert.rejects(checkRole(db({...good,...patch})));
});


test('native bearer dispatch is distinct; it never invokes legacy social authentication',async()=>{
 const bearer='vps1.'+'a'.repeat(43),raw=Buffer.from(JSON.stringify({action:'native_business_status',data:{}})),seen=[];
 const req={method:'POST',url:ROUTE,headers:{authorization:'Bearer '+bearer,'content-type':'application/json','content-length':String(raw.length)},readBytes:async()=>raw};
 const {handle}=setup({verify:async()=>{throw Error('social verifier must not be used');},nativeCommerce:async x=>{seen.push(x);return {status:200,result:{schema:1,listingMonthlyCents:0,sellingMonthlyCents:9900}};}});
 assert.equal((await handle(req)).body.sellingMonthlyCents,9900);assert.deepEqual(seen,[{action:'native_business_status',bearer,body:{}}]);
 const closed=setup({verify:async()=>{throw Error('social verifier must not be used');}});assert.equal((await closed.handle(req)).status,503);
});
