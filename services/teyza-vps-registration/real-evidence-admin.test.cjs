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

test('Admin assistance binds pin and directory result to a pending revision; does not approve evidence',async()=>{
 const calls=[],placeId='ovt_'+'b'.repeat(64);let candidates=[],available=true;
 const db={query:async(sql,args)=>{calls.push(args);return {rows:[{response:args[1]==='location_context'?{status:200,result:{id,revision:1,snapshotHash:'a'.repeat(64),name:'Fixture',claimKind:'new',placeId:null}}:{status:200,result:{state:'pending_review',revision:2,locationResolved:true,businessApproved:false}}}]};}};
 const run=createRealAdmin({db,keyForVersion:()=>key,searchDirectory:async()=>{if(!available)throw Object.assign(Error('Unavailable'),{status:503});return {searchCompleted:true,candidates};}});
 const lookup={id,revision:1,decision:'location_lookup',latitude:-29.85,longitude:31.02};
 const save={...lookup,decision:'location_resolve',kind:'new',placeId:null,ownerConfirmedClaim:false,reason:'Verified actual premises'};
 await assert.rejects(()=>run(token,'review',{...save,latitude:0}),e=>e.status===400);
 assert.equal(calls.length,0);
 assert.deepEqual((await run(token,'review',lookup)).candidates,[]);
 available=false;await assert.rejects(()=>run(token,'review',save),e=>e.status===503);available=true;
 candidates=[{placeId,suggested:true}];await assert.rejects(()=>run(token,'review',save),e=>e.status===409);
 await assert.rejects(()=>run(token,'review',{...save,kind:'existing',placeId}),e=>e.status===409);
 assert.equal(calls.filter(c=>c[1]==='resolve_location').length,0);
 const done=await run(token,'review',{...save,kind:'existing',placeId,ownerConfirmedClaim:true});
 assert.equal(done.businessApproved,false);assert.equal(done.revision,2);
 const args=calls.at(-1);assert.equal(args[1],'resolve_location');assert.equal(args[6],true);assert.equal(JSON.parse(args[7]).snapshotHash,'a'.repeat(64));
});

test('saved address acceptance requires all checks and a valid province and note',async()=>{
 const a=fixture();const x={id,revision:1,decision:'accept_saved_address',checks:Object.fromEntries(checks.map(k=>[k,true])),province:'KwaZulu-Natal',note:'Confirmed the saved business address'};
 await assert.rejects(()=>a.run(token,'review',{...x,note:'short'}),e=>e.status===400);
 await assert.rejects(()=>a.run(token,'review',{...x,checks:{...x.checks,location:false}}),e=>e.status===400);
 assert.equal(a.calls.length,0);await a.run(token,'review',x);assert.equal(a.calls[0][1],'accept_saved_address');assert.equal(JSON.parse(a.calls[0][7]).province,x.province);
});
