'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {createServer}=require('./business-services-sidecar-158.cjs');
const {createBusinessServicesHandler}=require('./business-services-158.cjs');
test('isolated HTTP route: health, unauthenticated rejection, no commerce or payment routes',async t=>{
 let dbCalls=0;
 const server=createServer(createBusinessServicesHandler({db:{query:async()=>{dbCalls++;throw Error('unexpected query');}},verify:async()=>null,enabled:true}));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const origin='http://127.0.0.1:'+server.address().port;
 const get=await fetch(origin+'/api/commerce/v1/services');
 assert.equal(get.status,200);assert.deepEqual(await get.json(),{ok:true,schema:1,checkoutEnabled:false,serviceRequestsEnabled:true});
 assert.equal(get.headers.get('cache-control'),'no-store');
 const post=await fetch(origin+'/api/commerce/v1/services',{method:'POST',headers:{'content-type':'application/json'},body:'{"action":"service_my_requests","data":{}}'});
 assert.equal(post.status,401);
 for(const p of ['/api/commerce/v1','/api/commerce/v1/payment','/api/commerce/v1/catalogue','/api/commerce/v1/services?x=1']){
  assert.equal((await fetch(origin+p)).status,404);
 }
 assert.equal(dbCalls,0);
});
