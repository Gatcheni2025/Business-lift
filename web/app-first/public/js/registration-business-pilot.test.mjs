import test from 'node:test';
import assert from 'node:assert/strict';
import {createPilotApi} from './registration-identity-pilot-model.mjs';
test('business metadata is gated and bound to session, without merchant access',async()=>{
 let enabled=false,details=null,merchantAccess=false;const calls=[];
 const api=createPilotApi({clock:()=>1000,session:()=>({uid:'owner',getIdToken:async()=> 'synthetic'}),fetchImpl:async(url,opts)=>{
 calls.push(url);if(url.endsWith('/readiness'))return new Response(JSON.stringify({schema:1,enabled:true,mode:'identity_only',publicRegistrationEnabled:false,expiresAt:500000,phonePilotEnabled:true,phoneProvider:'twilio',whatsappPilotEnabled:true,businessPilotEnabled:enabled}));
 if(url.endsWith('/save'))details=JSON.parse(opts.body).details;
 return new Response(JSON.stringify({schema:1,status:'business_details',details,registrationCreated:false,merchantAccess}));
 }});
 await api.unlock('ab'.repeat(32));await assert.rejects(()=>api.businessStatus());enabled=true;await api.unlock('ab'.repeat(32));
 assert.equal((await api.businessStatus()).details,null);
 const b={name:'Test shop',category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',companyName:'',registrationNumber:''};
 assert.deepEqual((await api.saveBusiness(b)).details,b);
 assert.deepEqual((await api.businessStatus()).details,b);
 assert(!calls.some(x=>x.endsWith('/send')));
 merchantAccess=true;await assert.rejects(()=>api.businessStatus());api.clear();await assert.rejects(()=>api.businessStatus());
});
