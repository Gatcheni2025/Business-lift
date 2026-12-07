import test from 'node:test';
import assert from 'node:assert/strict';
import {createPublicEvidenceApi} from './registration-public-evidence.mjs';
test('public browser never sends invitation and stops without the genuine evidence readiness gate',async()=>{
 const calls=[],user={uid:'a',getIdToken:async()=>'original-token'},now=Date.now();
 let u=user,ready={schema:1,enabled:false,syntheticOnly:false,publicRegistrationEnabled:false,noticeVersion:'real-evidence-pilot-v1',retentionDays:7,expiresAt:now+300000};
 const a=createPublicEvidenceApi({session:()=>u,clock:()=>now,fetchImpl:async(url,init)=>{
  calls.push({url,init});return new Response(JSON.stringify(url.endsWith('readiness')?ready:{schema:1,businessApproved:false,publicRegistrationEnabled:false,state:'awaiting_review'}));
 }});
 await assert.rejects(()=>a.entry.readiness());await assert.rejects(()=>a.entry.save({},true,true));assert.equal(calls.length,1);
 ready={...ready,enabled:true};await a.entry.readiness();assert.equal((await a.entry.status()).state,'awaiting_review');
 assert(calls.every(c=>!Object.keys(c.init.headers).some(k=>/pilot|invitation/i.test(k))));
 u={...user,uid:'b'};await assert.rejects(()=>a.entry.status());
 await assert.rejects(()=>a.evidence.upload(new Blob(['test'],{type:'image/png'}),'selfie','selfie',true));
});
