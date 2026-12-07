'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createPaymentHandler,createPaymentClient,PREFIX}=require('./public-payment-transport.cjs');
const {createPaymentRuntime,listenLockedSocket}=require('./public-payment-runtime.cjs');
const {createServer}=require('./real-evidence-gateway.cjs');
const token='fixture-original-firebase-token',identity={firebaseUid:'fixture-owner',emailVerified:true};
const consent={termsVersion:'enhanced-listing-card-verification-v1-20261203',refundVerification:true,recurringAfterApproval:true,cancelFutureCharges:true};
const result={schema:1,state:'checkout',checkoutUrl:'https://checkout.paystack.com/fixture',verificationCents:1000,monthlyCents:9900,currency:'ZAR',businessApproved:false,membershipActive:false};
function req(action,input,auth=token){
 const b=Buffer.from(JSON.stringify(input));
 return {method:'POST',url:PREFIX+action,headers:{authorization:'Bearer '+auth,'content-type':'application/json','content-length':String(b.length)},readBytes:async()=>b};
}
test('checkout requires both live gates and restricted role, disabled state makes no database calls',async()=>{
 const disabled=await createPaymentRuntime({});
 assert.equal((await disabled(req('start',consent))).status,404);
 await assert.rejects(()=>createPaymentRuntime({enabled:true}));
 await assert.rejects(()=>createPaymentRuntime({enabled:true,liveAccepted:true,verify:async()=>identity,checkHistoricalRegistration:async()=>({complete:true,hasRegistration:false,identityConflict:false}),db:{query:async()=>({rows:[{role:'postgres',allowed:true,isolated:true}]})}}));
});
test('server revalidates original token and rejects identity injection, invalid consent and unsafe projections',async()=>{
 let verifies=0,starts=0;
 const h=createPaymentHandler({enabled:true,verify:async t=>{assert.equal(t,token);verifies++;return identity;},service:{start:async(i,c)=>{starts++;assert.equal(i,identity);assert.deepEqual(c,consent);return result;},lookup:async()=>({...result,privateAuthorization:'not-allowed'})}});
 assert.equal((await h(req('start',{...consent,ownerId:'injected'}))).status,400);
 assert.equal((await h(req('start',{...consent,recurringAfterApproval:false}))).status,400);
 assert.equal(verifies,0);assert.equal(starts,0);
 assert.deepEqual((await h(req('start',consent))).body,result);
 assert.equal((await h(req('status',{}))).status,503);
 assert.equal(starts,1);
});
test('real Unix transport sends original token, does not serialize supplied identity', {skip:process.platform==='win32'},async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tzpay-')),sock=path.join(dir,'socket');
 let observed=0;
 const h=createPaymentHandler({enabled:true,verify:async t=>{assert.equal(t,token);return identity;},service:{start:async(i,c)=>{assert.equal(i,identity);assert.deepEqual(c,consent);observed++;return result;},lookup:async()=>{const {checkoutUrl,...r}=result;return r;}}});
 const server=createServer(h);
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(sock,resolve);});
  const client=createPaymentClient({socketPath:sock});
  assert.deepEqual(await client.start({firebaseUid:'untrusted'},consent,token),result);
  assert.equal((await client.lookup({},token)).state,'checkout');
  assert.equal(observed,1);
  await assert.rejects(()=>client.start({},consent,'bad'),e=>e.status===401);
 }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});}
});

test('live runtime never initializes a fresh checkout for known legacy accounts or incomplete history',async()=>{
 let starts=0,lookups=0,verdict={complete:false,hasRegistration:false,identityConflict:false};
 const db={query:async()=>({rows:[{role:'teyza_registration_payment',allowed:true,isolated:true}]})};
 const config={db,verify:async()=>identity,enabled:true,liveAccepted:true,createService:()=>({start:async()=>{starts++;return result;},lookup:async()=>{lookups++;return result;}})};
 await assert.rejects(()=>createPaymentRuntime(config),/historical account protection/);
 const h=await createPaymentRuntime({...config,checkHistoricalRegistration:async()=>verdict});
 assert.equal((await h(req('start',consent))).status,503);
 verdict={complete:true,hasRegistration:true,identityConflict:false};
 assert.equal((await h(req('start',consent))).status,409);
 verdict={complete:true,hasRegistration:false,identityConflict:true};
 assert.equal((await h(req('start',consent))).status,409);
 assert.equal(starts,0);
 assert.equal((await h(req('status',{}))).status,200);
 assert.equal(lookups,1);
 verdict={complete:true,hasRegistration:false,identityConflict:false};
 assert.equal((await h(req('start',consent))).status,200);
 assert.equal(starts,1);
});

test('locked private socket health is not ready and rejects checkout even with a valid-shaped token',{skip:process.platform==='win32'},async()=>{
 const http=require('node:http'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'tz-locked-')),sock=path.join(dir,'payment.sock');
 let server;
 try{
  server=await listenLockedSocket(sock);
  assert.equal(fs.statSync(sock).mode&0o777,0o660);
  const health=await new Promise((resolve,reject)=>{
   const req=http.request({socketPath:sock,path:'/health',method:'GET'},res=>{
    const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>resolve([res.statusCode,JSON.parse(Buffer.concat(chunks).toString())]));res.on('error',reject);
   });req.on('error',reject);req.end();
  });
  assert.deepEqual(health,[200,{schema:1,paymentReady:false}]);
  const client=createPaymentClient({socketPath:sock});
  await assert.rejects(()=>client.start(identity,consent,token),e=>e.status===404);
  await assert.rejects(()=>client.lookup(identity,token),e=>e.status===404);
 }finally{if(server)await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});}
});
