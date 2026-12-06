'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createTwilioPhone}=require('./twilio-phone-service.cjs');
const now=Date.now(),phone='+27820000122',identity={firebaseUid:'wa',provider:'google',providerId:'google.com',providerSubject:'subject',email:'owner@example.invalid',emailVerified:true};
function fixture(whatsappReady=true){
 let sends=0,checks=0,choice=null,consent=false,secondary=null;const queries=[];
 const phoneService=createTwilioPhone({whatsappReady,clock:()=>now,allowedUidHash:crypto.createHash('sha256').update(identity.firebaseUid).digest('hex'),
 verify:async()=>identity,twilio:{start:async()=>{sends++;return 'VE'+'a'.repeat(32);},check:async()=>{checks++;return true;}},
 db:{query:async(sql,args)=>{queries.push(sql);
 if(sql.includes('pilot_whatsapp_save')){choice=args[4];consent=args[5];}
 if(sql.includes('twilio_whatsapp_finish')&&args[6]===true)secondary='0122';
 return {rows:[{response:{status:200,expiresAt:now+300000,primaryLast4:'0121',secondaryLast4:secondary,choice,serviceContactConsent:consent}}]};
 }}});
 return {phoneService,queries,counts:()=>({sends,checks})};
}
test('feature opt-in, preference does not send, and purpose-bound secondary confirmation',async()=>{
 assert.equal(fixture(false).phoneService.whatsappStatus,undefined);
 const f=fixture(),s=f.phoneService,t={idToken:'social-fixture-token'};
 assert.equal((await s.whatsappStatus(t)).choice,null);
 assert.equal((await s.whatsappSave({...t,choice:'same',serviceContactConsent:true})).choice,'same');
 assert.equal((await s.whatsappSave({...t,choice:'none',serviceContactConsent:false})).choice,'none');
 assert.deepEqual(f.counts(),{sends:0,checks:0});
 await assert.rejects(()=>s.whatsappSave({...t,choice:'none',serviceContactConsent:true}),e=>e.status===400);
 const sent=await s.whatsappSend({...t,phone,consent:true});
 const args={...t,phone,challengeId:sent.challengeId,code:'123456'};
 await assert.rejects(()=>s.confirm(args),e=>e.status===409);
 assert.equal((await s.whatsappConfirm(args)).status,'whatsapp_number_verified');
 assert(f.queries.some(q=>q.includes('twilio_whatsapp_reserve')));
 assert(f.queries.some(q=>q.includes('twilio_whatsapp_finish')));
 assert.equal((await s.whatsappSave({...t,choice:'different',serviceContactConsent:false})).secondaryPhone,'••••0122');
 assert.deepEqual(f.counts(),{sends:1,checks:1});
});
