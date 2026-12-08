'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createLocationHandler,ROUTE}=require('./approved-location-entry.cjs');
const id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',now=Date.now(),gps={latitude:-29.85,longitude:31.02,accuracyM:20,capturedAt:now,onSite:true,publicationConsent:true};
test('only authenticated verified owner GPS submissions reach SQL; old merchant routes delegate',async()=>{
 const calls=[];
 const handle=createLocationHandler({clock:()=>now,verify:async()=>({emailVerified:true,firebaseUid:'owner',providerId:'google.com',providerSubject:'sub',email:'test@example.invalid'}),
  db:{query:async(sql,args)=>{calls.push(args);return {rows:[{response:{status:200,result:{registrationId:id,state:'pending_review'}}}]};}},
  merchant:async()=>({status:202,body:{}})});
 const req=(capture,headers={},business=id)=>{const raw=Buffer.from(JSON.stringify({business,capture}));return {url:ROUTE,method:'POST',headers:{authorization:'Bearer '+'x'.repeat(40),'content-type':'application/json','content-length':String(raw.length),...headers},readBytes:async()=>raw};};
 assert.equal((await handle({url:'/api/commerce/v1/health',method:'GET'})).status,202);
 assert.equal((await handle(req(gps,{authorization:''}))).status,401);
 assert.equal((await handle(req(gps,{origin:'https://other.invalid'}))).status,403);
 for(const c of [{...gps,accuracyM:120},{...gps,onSite:false},{...gps,capturedAt:now-600000},{...gps,longitude:0}])assert.equal((await handle(req(c))).status,400);
 assert.equal(calls.length,0);
 assert.equal((await handle(req(gps))).body.state,'pending_review');
 assert.deepEqual(JSON.parse(calls[0][5]),gps);
 assert.equal((await handle(req(null))).status,200);
 assert.equal(calls[1][5],null);
});
