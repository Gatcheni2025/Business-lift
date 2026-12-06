'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createTwilioPhone}=require('./twilio-phone-service.cjs');
test('business methods require original allowed identity and never send SMS',async()=>{
 const v={firebaseUid:'fixture',provider:'google',providerId:'google.com',providerSubject:'sub',email:'fixture@example.invalid',emailVerified:true};
 let saved=null,calls=0;
 const b={name:'Test shop',category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',companyName:'',registrationNumber:''};
 const deps={verify:async()=>v,allowedUidHash:crypto.createHash('sha256').update(v.firebaseUid).digest('hex'),twilio:{start:async()=>{throw Error('SMS forbidden')},check:async()=>{throw Error('OTP forbidden')}},
 db:{query:async(sql,args)=>{calls++;if(sql.includes('pilot_business_save'))saved=JSON.parse(args[4]);return {rows:[{response:{status:200,details:saved}}]};}}};
 assert.equal(createTwilioPhone({...deps,whatsappReady:true}).businessStatus,undefined);
 const s=createTwilioPhone({...deps,whatsappReady:true,businessReady:true});
 await assert.rejects(()=>s.businessSave({idToken:'token',details:b,consent:false}),e=>e.status===400);
 assert.equal(calls,0);
 assert.equal((await s.businessStatus({idToken:'token'})).details,null);
 assert.deepEqual((await s.businessSave({idToken:'token',details:b,consent:true})).details,b);
 v.firebaseUid='other';await assert.rejects(()=>s.businessStatus({idToken:'token'}),e=>e.status===403);
 assert.equal(calls,2);
});
