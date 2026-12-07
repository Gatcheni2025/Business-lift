'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createEvidenceRuntime}=require('./public-evidence-runtime.cjs');
test('installed evidence runtime checks dedicated role and rejects every collection path',async()=>{
 let reads=0,scans=0,verified=0;
 const fixture=role=>({db:{query:async()=>({rows:[{role,denied:{status:403}}]})},verify:async()=>{verified++;},processImage:async()=>{scans++;},key:Buffer.alloc(32)});
 await assert.rejects(()=>createEvidenceRuntime(fixture('postgres')));
 const h=await createEvidenceRuntime(fixture('teyza_public_evidence'));
 assert.deepEqual((await h({method:'GET',url:'/health'})).body,{schema:1,evidenceRuntimeReady:true,publicRegistrationEnabled:false,paymentsEnabled:false});
 for(const a of ['entry-readiness','entry-save','upload','card-start','final-submit']){
  assert.equal((await h({method:'POST',url:'/api/registration/v1/public-evidence/'+a,readBytes:async()=>{reads++;}})).status,404);
 }
 assert.deepEqual([reads,scans,verified],[0,0,0]);
});
