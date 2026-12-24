'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {makeStagedSidecar,stagingProvider}=require('./supplier-sidecar-161.cjs');
function fixture({role={},flags={},mode='test'}={}){
 let providerCalls=0;
 const db={query:async query=>({rows:[query.startsWith('SELECT current_user')?{login:true,supplier_role:true,safe_role:true,isolated:true,flags_read_only:true,allowed:true,...role}:{checkout_enabled:false,live_payments_enabled:false,fulfilment_enabled:false,...flags}]})};
 return {args:{db,verifyIdentity:async()=>{throw Error('no auth fixture');},provider:{mode,initialize:async()=>{providerCalls++;throw Error('must not initialize');}},cjLookup:async()=>{throw Error('must not quote');}},calls:()=>providerCalls};
}
test('staging rejects live mode, elevated roles, or any checkout activation flag',async()=>{
 for(const f of [fixture({mode:'live'}),fixture({role:{isolated:false}}),fixture({flags:{checkout_enabled:true}}),fixture({flags:{live_payments_enabled:true}}),fixture({flags:{fulfilment_enabled:true}})])await assert.rejects(makeStagedSidecar(f.args));
});
test('staged listener composition succeeds with restricted role and all flags off',async()=>{
 const f=fixture();const server=await makeStagedSidecar(f.args);assert.equal(server.listening,false);assert.equal(f.calls(),0);server.close();
});

test('staging public listener holds no payment credential and denies every provider operation',()=>{
 const p=stagingProvider();assert.equal(p.mode,'test');
 for(const f of ['initialize','verify','parseWebhook'])assert.throws(()=>p[f](),/operations disabled/);
});
