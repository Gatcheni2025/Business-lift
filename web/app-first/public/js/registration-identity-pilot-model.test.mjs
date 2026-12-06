import test from 'node:test';
import assert from 'node:assert/strict';
import {createPilotApi} from './registration-identity-pilot-model.mjs';
const key='ab'.repeat(32),valid={schema:1,enabled:true,mode:'identity_only',publicRegistrationEnabled:false,expiresAt:9000};
const response=data=>({ok:true,json:async()=>data});
test('cannot collect identities before private gate acceptance or after expiry',async()=>{
 let now=1000,requests=0,ready=valid;
 const api=createPilotApi({clock:()=>now,session:()=>({uid:'u',getIdToken:async()=>{throw Error('must not call');}}),fetchImpl:async()=>{requests++;return response(ready);}});
 await assert.rejects(()=>api.intake('new_business'));assert.equal(requests,0);
 assert.equal(await api.unlock('bad'),false);assert.equal(requests,0);
 ready={...valid,publicRegistrationEnabled:true};assert.equal(await api.unlock(key),false);
 ready=valid;assert.equal(await api.unlock(key),true);
 now=9001;await assert.rejects(()=>api.intake('new_business'));assert.equal(requests,2);
});
test('only intention is transmitted, never identity assertions; session changes fail closed',async()=>{
 let user={uid:'u',getIdToken:async()=> 'token'},calls=[];
 const api=createPilotApi({clock:()=>1000,session:()=>user,fetchImpl:async(url,options)=>{
  calls.push({url,options});
  return response(url.endsWith('/readiness')?valid:{schema:1,status:'pending_identity_review',registrationCreated:false,merchantAccess:false});
 }});
 assert.equal(await api.unlock(key),true);
 assert.equal((await api.intake('new_business')).status,'pending_identity_review');
 assert.equal(calls[1].options.headers.Authorization,'Bearer token');
 assert.deepEqual(JSON.parse(calls[1].options.body),{intent:'new_business'});
 assert.equal(calls[1].options.credentials,'omit');
 user={uid:'u',getIdToken:async()=>{user={uid:'other'};return 'token';}};
 await assert.rejects(()=>api.intake('new_business'));assert.equal(calls.length,2);
 api.clear();await assert.rejects(()=>api.intake('new_business'));
});

test('safe pilot readiness diagnostic separates HTTP, network, response and clock failures',async()=>{
 let result={ok:false,status:404};
 const api=createPilotApi({clock:()=>1000,fetchImpl:async()=>{if(result instanceof Error)throw result;return result;}});
 assert.equal(await api.unlock('not a code'),false);assert.equal(api.diagnostic(),'PILOT-KEY-FORMAT');
 assert.equal(await api.unlock(key),false);assert.equal(api.diagnostic(),'PILOT-HTTP-404');
 result={ok:false,status:429};assert.equal(await api.unlock(key),false);assert.equal(api.diagnostic(),'PILOT-HTTP-429');
 result=new Error('private diagnostic detail');assert.equal(await api.unlock(key),false);assert.equal(api.diagnostic(),'PILOT-NETWORK');
 result=response({...valid,expiresAt:999});assert.equal(await api.unlock(key),false);assert.equal(api.diagnostic(),'PILOT-CLIENT-CLOCK');
 result=response({schema:2});assert.equal(await api.unlock(key),false);assert.equal(api.diagnostic(),'PILOT-INVALID-RESPONSE');
 result=response(valid);assert.equal(await api.unlock(key),true);assert.equal(api.diagnostic(),'PILOT-OK');
});
