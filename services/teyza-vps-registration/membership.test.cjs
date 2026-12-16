'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {requestFor,verified,seal,open,notice,paystack,notify}=require('./membership-worker.cjs');
const key=Buffer.alloc(32,1),a={reference:'TZM-'+'e'.repeat(32),intake_id:'test1',cents:5900,cycle:0,email:'owner@example.invalid'};
const v={domain:'test',currency:'ZAR',amount:5900,reference:a.reference,customer:{email:a.email},id:123,channel:'card',status:'success',paid_at:new Date().toISOString(),
 authorization:{channel:'card',reusable:true,authorization_code:'AUTH_example'}};
test('R59 checkout with no saved card and no scheduled duplicate plan',()=>{
 const [url,body]=requestFor(a,key);
 assert.equal(url,'/transaction/initialize');assert.equal(body.amount,5900);
 assert.ok(!body.plan);assert.throws(()=>requestFor({...a,cents:9900},key));
});
test('encrypted reusable card is bound to one business',()=>{
 const box=verified(a,v,key,'test').params.at(-1);
 assert.throws(()=>open(key,'other',box));
 assert.equal(requestFor({...a,box},key)[0],'/transaction/charge_authorization');
 assert.equal(requestFor({...a,box,cycle:1,cents:9900},key)[1].amount,9900);
 assert.equal(verified(a,{...v,authorization:{...v.authorization,reusable:false}},key,'test').params.at(-1),null);
 assert.throws(()=>open(Buffer.alloc(32),a.intake_id,seal(key,a.intake_id,'AUTH_example')));
});
test('reject unrelated, unverified or mismatched provider transactions',()=>{
 for(const change of [{domain:'live'},{currency:'USD'},{amount:9900},{reference:'other'},{status:'pending'},{id:0},{customer:{}},{paid_at:null},{channel:'bank'}])
  assert.equal(verified(a,{...v,...change},key,'test'),null);
 assert.deepEqual(verified(a,{...v,status:'failed'},key,'test'),{failed:true});
});
test('uncertain response is never retried by the payment client',async()=>{
 let calls=0;const send=paystack('fake',async()=>{calls++;throw Error('timeout');});
 await assert.rejects(send(...requestFor(a,key)));assert.equal(calls,1);
});
test('replayed outbox writes create one inbox document per event and owner',async()=>{
 const docs=new Map();
 const db={query:async()=>({rows:[{auth_uid:'tester',intake_id:'test',event_key:'e1',kind:'approved',cents:5900}]})};
 const store={doc:k=>({create:async value=>{if(docs.has(k))throw {code:6};docs.set(k,value);}})};
 await notify(db,store);await notify(db,store);
 assert.equal(docs.size,1);assert.equal([...docs.values()][0].category,'reviews');assert.match(notice('paid',9900)[1],/R99/);
});
