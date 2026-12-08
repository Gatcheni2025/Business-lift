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

test('owner-selected pins require verified identity, both consents and valid bounds, never fake GPS',async()=>{
 const calls=[],pin={method:'owner_pin',latitude:-29.85,longitude:31.02,addressConfirmed:true,publicationConsent:true};
 const handle=createLocationHandler({clock:()=>now,verify:async()=>({emailVerified:true,firebaseUid:'owner',providerId:'google.com',providerSubject:'sub',email:'test@example.invalid'}),db:{query:async(sql,args)=>{calls.push({sql,args});return {rows:[{response:{status:200,result:{registrationId:id,state:'not_required'}}}]};}},merchant:async()=>({status:202})});
 const req=(capture,headers={})=>{const raw=Buffer.from(JSON.stringify({business:id,capture}));return {url:ROUTE,method:'POST',headers:{authorization:'Bearer '+'x'.repeat(40),'content-type':'application/json','content-length':String(raw.length),...headers},readBytes:async()=>raw};};
 assert.equal((await handle(req(pin,{authorization:''}))).status,401);
 for(const c of [{...pin,addressConfirmed:false},{...pin,publicationConsent:false},{...pin,latitude:0},{...pin,accuracyM:1}])assert.equal((await handle(req(c))).status,400);
 assert.equal(calls.length,0);
 assert.equal((await handle(req(pin))).body.state,'not_required');
 assert.match(calls[0].sql,/owner_confirm_shop_pin/);assert.deepEqual(JSON.parse(calls[0].args[5]),pin);
});

test('address confirmation accepts only a boolean from an authenticated owner',async()=>{
 const calls=[],handle=createLocationHandler({clock:()=>now,verify:async()=>({emailVerified:true,firebaseUid:'owner',providerId:'google.com',providerSubject:'sub',email:'test@example.invalid'}),db:{query:async(sql,args)=>{calls.push({sql,args});return {rows:[{response:{status:200,result:{registrationId:id,state:args[5]?'not_required':'capture_required'}}}]};}},merchant:async()=>({status:202})});
 const req=capture=>{const raw=Buffer.from(JSON.stringify({business:id,capture}));return {url:ROUTE,method:'POST',headers:{authorization:'Bearer '+'x'.repeat(40),'content-type':'application/json','content-length':String(raw.length)},readBytes:async()=>raw};};
 assert.equal((await handle(req({method:'confirm_address',confirm:'true'}))).status,400);
 assert.equal((await handle(req({method:'confirm_address',confirm:true,latitude:1}))).status,400);
 assert.equal((await handle(req({method:'confirm_address',confirm:false}))).body.state,'capture_required');
 assert.equal((await handle(req({method:'confirm_address',confirm:true}))).body.state,'not_required');
 assert.match(calls[1].sql,/owner_confirm_ad_address/);assert.equal(calls[1].args[5],true);
});
