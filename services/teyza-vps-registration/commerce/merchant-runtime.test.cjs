'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createRuntime,createServer,checkRole}=require('./merchant-runtime.cjs');
function setup(enabled=false){
 const calls=[],db={query:async(sql,args)=>{calls.push({sql,args});return {rows:[{response:{status:200,result:{entries:[],ads:[]}}}]};}};
 return {calls,handle:createRuntime({db,verify:async()=>{throw Error('Not signed in');},enabled})};
}
test('locked runtime has health only and no provider calls',async()=>{
 const {handle,calls}=setup();
 const h=await handle({method:'GET',url:'/api/commerce/v1/health'});
 assert.equal(h.status,200);assert.equal(h.body.merchantEnabled,false);assert.equal(h.body.paymentsEnabled,false);
 assert.equal((await handle({method:'GET',url:'/api/commerce/v1/catalogue?latitude=-29.74&longitude=30.99&radius=3000'})).status,503);
 assert.equal(calls.length,0);
});
test('public catalogue and ads are radius-bound, reject duplicate and invalid coordinates',async()=>{
 const {handle,calls}=setup(true),prefix='/api/commerce/v1/';
 const query='?latitude=-29.74&longitude=30.99&radius=3000';
 assert.equal((await handle({method:'GET',url:prefix+'catalogue'+query})).status,200);
 assert.match(calls[0].sql,/commerce_local_catalogue/);assert.deepEqual(calls[0].args,[-29.74,30.99,3000]);
 assert.equal((await handle({method:'GET',url:prefix+'ads'+query})).status,200);
 for(const suffix of ['?latitude=-29.74&longitude=30.99&radius=90000',query+'&radius=3000','?latitude=NaN&longitude=30.99&radius=3000',query+'&owner=other'])
  assert.equal((await handle({method:'GET',url:prefix+'catalogue'+suffix})).status,400);
 assert.equal(calls.length,2);
});
test('runtime refuses roles with direct table or payment privileges',async()=>{
 const good={role:'teyza_commerce_api',catalogue:true,payment:false,direct:false};
 const db=r=>({query:async()=>({rows:[r]})});
 await checkRole(db(good));
 for(const patch of [{role:'postgres'},{payment:true},{direct:true},{catalogue:false}])await assert.rejects(checkRole(db({...good,...patch})));
});
test('actual HTTP transport rejects anonymous writes and never mounts payment transport',async()=>{
 const {handle}=setup(true),server=createServer(handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const base='http://127.0.0.1:'+server.address().port+'/api/commerce/v1';
  const r=await fetch(base,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'growth_start',data:{}})});
  assert.equal(r.status,401);assert.equal(r.headers.get('cache-control'),'no-store');
  const h=await (await fetch(base+'/health')).json();assert.equal(h.recurringSellingEnabled,false);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
