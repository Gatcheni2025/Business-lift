import test from 'node:test';
import assert from 'node:assert/strict';
import {createRealEntryApi,noticeVersion,checkRealEntryAvailability} from './registration-real-entry.mjs';
test('real declaration client never opens from synthetic readiness',async()=>{
 const calls=[],user={uid:'fixture',getIdToken:async()=>'token'};
 const api=createRealEntryApi({session:()=>user,invitation:()=>'a'.repeat(64),fetchImpl:async(url,init)=>{calls.push({url,init});return new Response(JSON.stringify({schema:1,enabled:true,syntheticOnly:true,publicRegistrationEnabled:false,noticeVersion,retentionDays:7,expiresAt:Date.now()+60000}));}});
 await assert.rejects(()=>api.readiness());await assert.rejects(()=>api.save({},true,true));assert.equal(calls.length,1);
});

test('real website unlocks only for an unexpired explicitly real Twilio invitation',async()=>{
 const key='a'.repeat(64),now=Date.now(),calls=[];
 const ready={schema:1,enabled:true,syntheticOnly:false,publicRegistrationEnabled:false,noticeVersion,retentionDays:7,phoneProvider:'twilio',expiresAt:now+60000};
 const check=(response,k=key)=>checkRealEntryAvailability(k,{clock:()=>now,fetchImpl:async(url,init)=>{calls.push({url,init});return new Response(JSON.stringify(response));}});
 assert.equal(await check(ready,'invalid'),false);assert.equal(calls.length,0);
 for(const bad of [{syntheticOnly:true},{publicRegistrationEnabled:true},{phoneProvider:'firebase'},{expiresAt:now},{retentionDays:30}])assert.equal(await check({...ready,...bad}),false);
 assert.equal(await check(ready),true);
 assert(calls.every(c=>c.url.endsWith('/entry-availability')&&c.init.method==='GET'&&!c.init.headers.Authorization&&c.init.credentials==='omit'));
});
