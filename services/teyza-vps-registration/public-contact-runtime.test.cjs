'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createRuntime,PREFIX}=require('./public-contact-runtime.cjs');
function fixture({role='teyza_public_contact',ready=true}={}){
 let preflight=0,sends=0,verify=0;
 const db={query:async()=>({rows:[{role,admitted:false}]})};
 const twilio={preflight:async()=>{preflight++;return ready;},start:async()=>{sends++;},check:async()=>{sends++;}};
 return {db,twilio,verify:async()=>{verify++;},counts:()=>({preflight,sends,verify})};
}
test('startup checks only the restricted database and provider configuration; no SMS',async()=>{
 const f=fixture(),h=await createRuntime(f);
 assert.equal((await h({url:'/health',method:'GET'})).body.contactReady,false);
 assert.equal((await h({url:PREFIX+'/readiness',method:'GET'})).status,404);
 assert.deepEqual(f.counts(),{preflight:1,sends:0,verify:0});
 for(const g of [fixture({role:'postgres'}),fixture({ready:false})])await assert.rejects(()=>createRuntime(g));
});
test('explicit contact activation exposes only contact readiness, rejects unauthenticated intake and never full registration',async()=>{
 const f=fixture(),h=await createRuntime({...f,enabled:true});
 const r=await h({url:PREFIX+'/readiness',method:'GET',headers:{},remoteAddress:'127.0.0.1'});
 assert.equal(r.status,200);assert.equal(r.body.publicContactEnabled,true);assert.equal(r.body.publicRegistrationEnabled,false);
 assert.equal((await h({url:PREFIX+'/intake',method:'POST',headers:{origin:'https://teyza.co.za','content-length':'2','content-type':'application/json'},readJson:async()=>{throw Error('Must not read');}})).status,401);
 for(const url of ['/api/registration/v1/public-evidence/entry-readiness',PREFIX+'/payment',PREFIX+'/approve'])assert.equal((await h({url,method:'GET'})).status,404);
 assert.deepEqual(f.counts(),{preflight:1,sends:0,verify:0});
});
