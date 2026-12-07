'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {reconcile}=require('./paystack-reconciliation-worker.cjs');
function fixture({role='teyza_registration_payment',allowed=true,isolated=true,result={examined:3,advanced:1,needsReview:1}}={}){
 let queries=0,sweeps=0,starts=0;
 const db={query:async q=>{queries++;assert(q.includes('card_reconcile_candidates(text)'));return {rows:[{role,allowed,isolated}]};}};
 const createService=options=>{assert.equal(options.db,db);assert.equal(options.enabled,true);return {
  sweep:async()=>{sweeps++;return result;},
  start:async()=>{starts++;throw Error('Never initialize checkout from worker');},
  lookup:async()=>{throw Error('No owner requests in worker');}
 };};
 return {db,createService,counts:()=>({queries,sweeps,starts})};
}
test('disabled or unaccepted live mode does not touch DB or provider',async()=>{
 const f=fixture();
 assert.equal((await reconcile(f)).enabled,false);
 assert.equal((await reconcile({...f,enabled:true,environment:'live'})).enabled,false);
 assert.deepEqual(f.counts(),{queries:0,sweeps:0,starts:0});
});
test('only isolated payment role can sweep durable records',async()=>{
 for(const f of [fixture({role:'postgres'}),fixture({allowed:false}),fixture({isolated:false})]){
  await assert.rejects(()=>reconcile({...f,enabled:true}));assert.deepEqual(f.counts(),{queries:1,sweeps:0,starts:0});
 }
 const f=fixture();
 assert.deepEqual(await reconcile({...f,enabled:true}),{enabled:true,examined:3,advanced:1,needsReview:1});
 assert.deepEqual(f.counts(),{queries:1,sweeps:1,starts:0});
});
test('invalid results fail closed; no checkout initiated',async()=>{
 const f=fixture({result:{examined:1,advanced:1,needsReview:1}});
 await assert.rejects(()=>reconcile({...f,enabled:true}));
 assert.equal(f.counts().starts,0);
});
