import test from 'node:test';
import assert from 'node:assert/strict';
import {createPublicContactApi} from './registration-public-contact.mjs';
test('public contact browser fails closed without explicit readiness, never sends invitation',async()=>{
 const calls=[],u={uid:'owner',getIdToken:async()=>'verified-token'},ok={schema:1,publicContactEnabled:true,publicRegistrationEnabled:false,phoneProvider:'twilio',noticeVersion:'public-contact-v1'};
 let readiness={...ok,publicContactEnabled:false};
 const api=createPublicContactApi({session:()=>u,fetchImpl:async(url,init)=>{calls.push({url,init});return new Response(JSON.stringify(url.endsWith('/readiness')?readiness:{schema:1,status:'pending_identity_review',registrationCreated:false,merchantAccess:false}));}});
 assert.equal(await api.readiness(),false);await assert.rejects(()=>api.intake('new_business'));assert.equal(calls.length,1);
 readiness={...ok,phoneProvider:'firebase'};assert.equal(await api.readiness(),false);
 readiness=ok;assert.equal(await api.readiness(),true);
 assert.equal((await api.intake('new_business')).status,'pending_identity_review');
 assert.deepEqual(JSON.parse(calls.at(-1).init.body),{intent:'new_business',noticeVersion:'public-contact-v1',consent:true});
 assert.equal(calls.at(-1).init.headers.Authorization,'Bearer verified-token');
 assert(calls.every(c=>!Object.keys(c.init.headers||{}).some(k=>/pilot|invitation/i.test(k))));
 api.clear();await assert.rejects(()=>api.intake('new_business'));
});
