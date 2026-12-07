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

test('combined candidate requires accepted history and a ready isolated payment transport',async()=>{
 let history=false,checks=0,verifies=0,scans=0,starts=0;
 const fixture={db:{query:async sql=>({rows:[sql.includes('combined_history_ready')?{ready:history}:{role:'teyza_public_evidence',denied:{status:403}}]})},verify:async()=>{verifies++;},processImage:async()=>{scans++;},key:Buffer.alloc(32),combinedAccepted:true,paymentService:{start:async()=>{starts++;},lookup:async()=>{}},checkPaymentReady:async()=>{checks++;return true;}};
 await assert.rejects(()=>createEvidenceRuntime(fixture),/Historical coverage/);
 assert.equal(checks,0);
 history=true;
 await assert.rejects(()=>createEvidenceRuntime({...fixture,checkPaymentReady:async()=>false}),/Private checkout/);
 await assert.rejects(()=>createEvidenceRuntime({...fixture,paymentService:null}));
 const h=await createEvidenceRuntime(fixture);
 assert.equal((await h({method:'GET',url:'/health'})).body.paymentsEnabled,true);
 for(const action of ['membership-status','membership-choose','card-start','card-status','final-submit','final-status','billing-status','billing-cancel']){
  const r=await h({method:'POST',url:'/api/registration/v1/public-evidence/'+action,headers:{origin:'https://teyza.co.za','content-length':'2','content-type':'application/json'},readBytes:async()=>{throw Error('Must not read body');}});
  assert.equal(r.status,401);
 }
 assert.deepEqual([verifies,scans,starts],[0,0,0]);
});
test('combined flags are all or none',()=>{
 const {FLAGS,combinedRequested}=require('./combined-registration-gate.cjs');
 assert.equal(combinedRequested({}),false);
 assert.throws(()=>combinedRequested({[FLAGS[0]]:'true'}),/incomplete/);
 assert.equal(combinedRequested(Object.fromEntries(FLAGS.map(k=>[k,'true']))),true);
});

test('evidence socket remains owner-only until both combined release and proxy access are accepted',()=>{
 const {evidenceSocketMode}=require('./public-evidence-runtime.cjs');
 assert.equal(evidenceSocketMode(),0o600);
 assert.equal(evidenceSocketMode({combinedAccepted:true}),0o600);
 assert.throws(()=>evidenceSocketMode({proxyAccepted:true}),/combined release acceptance/);
 assert.equal(evidenceSocketMode({combinedAccepted:true,proxyAccepted:true}),0o660);
});
