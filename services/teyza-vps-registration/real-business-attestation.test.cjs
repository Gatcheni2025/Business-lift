'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createAttestation,createAdminBridge,NOTICE}=require('./real-business-attestation.cjs');
const uid='fixture',allowedUidHash=crypto.createHash('sha256').update(uid).digest('hex'),token='a'.repeat(64);
const verify=async()=>({firebaseUid:uid,providerId:'google.com',providerSubject:'subject',email:'fixture@example.invalid',emailVerified:true});
test('owner declaration is disabled by default; consent and identity required',async()=>{
 const calls=[],db={query:async(q,args)=>{calls.push({q,args});return {rows:[{response:{status:200,result:{businessApproved:false,state:'awaiting_review'}}}]};}};
 const deps={db,verify,allowedUidHash};
 await assert.rejects(()=>createAttestation(deps)('status','token',{}),e=>e.status===404);
 const run=createAttestation({...deps,enabled:true});
 const details={name:'Fixture Shop',category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',companyName:'',registrationNumber:''};
 const input={details,noticeVersion:NOTICE,genuine:true,consent:true};
 await assert.rejects(()=>run('save','token',{...input,consent:false}),e=>e.status===400);
 await assert.rejects(()=>run('save','token',{...input,syntheticOnly:true}),e=>e.status===400);
 await assert.rejects(()=>createAttestation({...deps,enabled:true,allowedUidHash:'b'.repeat(64)})('status','token',{}),e=>e.status===403);
 assert.equal(calls.length,0);
 await run('save','token',input);assert.equal(calls.length,1);assert.equal(calls[0].args[0],uid);assert.equal(calls[0].args[6],NOTICE);
});
test('Admin bridge rejects disabled mode and restricted NBC before database access',async()=>{
 const calls=[],db={query:async(q,args)=>{calls.push({q,args});return {rows:[{response:{status:200,result:{items:[],businessApprovalEnabled:false}}}]};}};
 const id={role:'admin',scope:'full'},deps={db,keyForVersion:()=>Buffer.alloc(32)};
 await assert.rejects(()=>createAdminBridge(deps)(id,token,'attestations',{}),e=>e.status===404);
 const run=createAdminBridge({...deps,enabled:true});
 await assert.rejects(()=>run({role:'nbc',scope:'province'},token,'attestations',{}),e=>e.status===403);
 await assert.rejects(()=>run(id,token,'ack_view',{}),e=>e.status===404);
 assert.equal(calls.length,0);
 assert.deepEqual(await run(id,token,'attestations',{}),{items:[],businessApprovalEnabled:false});
 assert.deepEqual(calls[0].args[0],crypto.createHash('sha256').update(token).digest());
});
