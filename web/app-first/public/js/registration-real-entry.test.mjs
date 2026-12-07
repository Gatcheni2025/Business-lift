import test from 'node:test';
import assert from 'node:assert/strict';
import {createRealEntryApi,noticeVersion} from './registration-real-entry.mjs';
test('real declaration client never opens from synthetic readiness',async()=>{
 const calls=[],user={uid:'fixture',getIdToken:async()=>'token'};
 const api=createRealEntryApi({session:()=>user,invitation:()=>'a'.repeat(64),fetchImpl:async(url,init)=>{calls.push({url,init});return new Response(JSON.stringify({schema:1,enabled:true,syntheticOnly:true,publicRegistrationEnabled:false,noticeVersion,retentionDays:7,expiresAt:Date.now()+60000}));}});
 await assert.rejects(()=>api.readiness());await assert.rejects(()=>api.save({},true,true));assert.equal(calls.length,1);
});
