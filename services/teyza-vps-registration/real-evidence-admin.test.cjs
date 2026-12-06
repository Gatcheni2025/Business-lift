'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createRealAdmin,checks}=require('./real-evidence-admin.cjs');
const real=require('./real-evidence-crypto.cjs'),synthetic=require('./pilot-evidence-crypto.cjs');
const id=crypto.randomUUID(),assetId=crypto.randomUUID(),key=crypto.randomBytes(32),token=crypto.randomBytes(32);
const context={intakeId:id,assetId,contextHash:'a'.repeat(64),kind:'selfie',keyVersion:1},jpeg=Buffer.from([255,216,255,0,255,217]);
function fixture(cryptoDomain=real,denyAck=false){
 const sealed=cryptoDomain.sealNormalizedImage(jpeg,context,key),calls=[];
 const db={query:async(sql,args)=>{calls.push(args);
 return {rows:[{response:args[1]==='ack_view'?denyAck?{status:403}:{status:200,result:{recorded:true}}:{status:200,result:{...context,iv:sealed.iv.toString('hex'),tag:sealed.tag.toString('hex'),ciphertext:sealed.ciphertext.toString('base64'),bytes:sealed.bytes}}}]};}};
 return {run:createRealAdmin({db,keyForVersion:()=>key}),calls};
}
test('only decrypted current evidence can be delivered after session audit',async()=>{
 const input={id,revision:1,assetId};
 const a=fixture();await assert.rejects(()=>a.run(Buffer.alloc(1),'view',input),e=>e.status===403);
 assert.equal(a.calls.length,0);assert.deepEqual((await a.run(token,'view',input)).bytes,jpeg);assert.equal(a.calls.length,2);
 const b=fixture(real,true);await assert.rejects(()=>b.run(token,'view',input),e=>e.status===403);
 const c=fixture(synthetic);await assert.rejects(()=>c.run(token,'view',input));assert.equal(c.calls.length,1);
 await assert.rejects(()=>a.run(token,'ack_view',input),e=>e.status===404);
});
test('evidence review never grants business approval',async()=>{
 const a=fixture();const input={id,revision:1,decision:'approve',reason:'Review completed',checks:Object.fromEntries(checks.map(k=>[k,true]))};
 await assert.rejects(()=>a.run(token,'review',input),e=>e.status===400);
 await assert.rejects(()=>a.run(token,'review',{...input,decision:'evidence_accepted',checks:{...input.checks,legal:false}}),e=>e.status===400);
 assert.equal(a.calls.length,0);
});
