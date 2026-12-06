import test from 'node:test';
import assert from 'node:assert/strict';
import {createPilotApi} from './registration-identity-pilot-model.mjs';
test('WhatsApp gated by readiness; same/none use consent only, no OTP; secondary cannot masquerade as primary',async()=>{
 let enabled=false,choice=null,consent=false;const requests=[];
 const api=createPilotApi({clock:()=>1000,session:()=>({uid:'owner',getIdToken:async()=> 'synthetic'}),
 fetchImpl:async(url,opts)=>{requests.push(url);if(url.endsWith('/readiness'))return new Response(JSON.stringify({schema:1,enabled:true,mode:'identity_only',publicRegistrationEnabled:false,expiresAt:500000,phonePilotEnabled:true,phoneProvider:'twilio',whatsappPilotEnabled:enabled}));
 if(url.endsWith('/save')){const x=JSON.parse(opts.body);choice=x.choice;consent=x.serviceContactConsent;}
 return new Response(JSON.stringify({schema:1,status:'whatsapp_preference',primaryPhone:'••••0121',secondaryPhone:null,choice,serviceContactConsent:consent,registrationCreated:false,merchantAccess:false}));
 }});
 await api.unlock('ab'.repeat(32));assert.equal(api.whatsappEnabled(),false);await assert.rejects(()=>api.whatsappStatus());
 enabled=true;await api.unlock('ab'.repeat(32));assert.equal(api.whatsappEnabled(),true);
 assert.equal((await api.whatsappStatus()).choice,null);
 assert.equal((await api.saveWhatsapp('same',true)).choice,'same');
 assert.equal((await api.saveWhatsapp('none',false)).choice,'none');
 await assert.rejects(()=>api.saveWhatsapp('different',false));
 assert.equal(requests.filter(x=>x.endsWith('/send')).length,0);
 api.clear();await assert.rejects(()=>api.whatsappStatus());
});
