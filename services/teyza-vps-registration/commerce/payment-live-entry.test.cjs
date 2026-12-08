'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHmac}=require('node:crypto');
const {createLiveHandler,parseAdmission}=require('./payment-live-entry.cjs');
const {createPaymentRuntime,ROUTE,HOOK}=require('./payment-runtime.cjs');
const a='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',reference='TZG-'+'a'.repeat(32),secret='sk_live_'+'x'.repeat(32);
const identity={firebaseUid:'a',providerId:'google.com',providerSubject:'subject',email:'fixture@example.invalid',emailVerified:true};
function fixture(){
 let policy=null,starts=[],hooks=0;
 const db={query:async()=>({rows:[{response:{status:200,result:{registrationId:a,listingActive:true,sellingActive:false,sellReference:reference,advertiseReference:null}}}]})};
 const adapter=name=>({start:async()=>{starts.push(name);return {registrationId:a,reference};},
 status:async()=>({registrationId:a,reference}),verify:async()=>({registrationId:a,reference}),manage:async()=>({manageUrl:'https://paystack.com/fixture'}),
 verifyProviderReference:async()=>{},webhook:async()=>{hooks++;}});
 const handle=createLiveHandler({db,verify:async()=>identity,growth:adapter('advertise'),selling:adapter('sell'),secret,createPaymentRuntime,admission:()=>policy});
 const request=(action,data,business=a,authorization='Bearer '+'a'.repeat(40))=>{
  const raw=Buffer.from(JSON.stringify({action,business,data}));
  return {url:ROUTE,method:'POST',headers:{authorization,'content-type':'application/json','content-length':String(raw.length)},readBytes:async()=>raw};
 };
 return {handle,request,starts,hooks:()=>hooks,set:x=>{policy=x;}};
}
test('admission controls only new purchases, independently for each service',async()=>{
 const f=fixture(),start=s=>f.handle(f.request('payment_start',s==='sell'?{service:s,revision:1,confirm:true,recurringConsent:true,termsVersion:'teyza-selling-r99-monthly-v1'}:{service:s,revision:1,confirm:true}));
 const health=()=>f.handle({method:'GET',url:ROUTE+'/health'});
 assert.equal((await health()).body.checkoutReady,false);
 assert.equal((await start('sell')).status,409);
 assert.equal((await start('advertise')).status,409);
 f.set({schema:1,sell:[a],advertise:[]});
 assert.equal((await health()).body.checkoutReady,true);
 assert.equal((await health()).body.advertisingCheckoutReady,false);
 assert.equal((await start('sell')).status,200);
 assert.equal((await start('advertise')).status,409);
 f.set({schema:1,sell:[a],advertise:[a]});
 assert.equal((await start('advertise')).status,200);
 assert.deepEqual(f.starts,['sell','advertise']);
 assert.equal((await f.handle(f.request('payment_start',{service:'advertise',revision:1,confirm:true},b))).status,403);
 assert.equal((await f.handle(f.request('payment_start',{service:'advertise',revision:1,confirm:true},a,''))).status,401);
 f.set({schema:1,sell:[],advertise:[]});
 assert.equal((await health()).body.checkoutReady,true);
 assert.equal((await start('sell')).status,409);
 assert.equal((await f.handle(f.request('payment_verify',{service:'sell',reference}))).status,200);
 assert.equal((await f.handle(f.request('selling_manage',{reference}))).status,200);
 const raw=Buffer.from(JSON.stringify({event:'charge.success',data:{domain:'live',reference}}));
 const signature=createHmac('sha512',secret).update(raw).digest('hex');
 const hook={url:HOOK,method:'POST',headers:{'content-type':'application/json','content-length':String(raw.length),'x-paystack-signature':signature},readBytes:async()=>raw};
 assert.equal((await f.handle(hook)).status,200);assert.equal(f.hooks(),1);
 assert.equal((await f.handle({...hook,headers:{...hook.headers,'x-paystack-signature':'0'.repeat(128)}})).status,401);
});
test('root admission data is exact and fail closed',()=>{
 assert.deepEqual(parseAdmission(JSON.stringify({schema:1,sell:[a],advertise:[]})),{schema:1,sell:[a],advertise:[]});
 for(const x of [{schema:1,sell:[a,a],advertise:[]},{schema:1,sell:['bad'],advertise:[]},{schema:1,sell:[],advertise:[],unknown:true},null])assert.throws(()=>parseAdmission(JSON.stringify(x)));
});
