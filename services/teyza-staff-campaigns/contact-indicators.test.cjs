'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {derive}=require('./contact-indicators.js');
test('known email and missing WhatsApp',()=>{
 const s=derive({email:'owner@example.com',whatsappNumber:null,emailState:'not_sent'});
 assert.equal(s.email.label,'Email available');
 assert.equal(s.whatsapp.label,'WhatsApp missing');
 assert.equal(s.emailDelivery.label,'Email not sent');
});
test('unknown is not missing; telephone is not verified WhatsApp',()=>{
 const s=derive({phone:'+27821234567'});
 assert.equal(s.whatsapp.label,'WhatsApp not checked');
 assert.equal(s.email.label,'Email not checked');
 assert.equal(derive({whatsappNumber:'+27821234567'}).whatsapp.label,'WhatsApp not verified');
 assert.equal(derive({whatsappNumber:'+27821234567',whatsappVerified:true}).whatsapp.label,'WhatsApp available');
 assert.equal(derive({whatsappNumber:null,whatsappVerified:true}).whatsapp.label,'WhatsApp missing');
});
test('workflow acceptance is not confirmation',()=>{
 assert.equal(derive({emailState:'accepted'}).emailDelivery.label,'Submitted to Zoho');
 assert.equal(derive({emailState:'attempting'}).emailDelivery.label,'Sending email');
 assert.equal(derive({emailState:'confirmed_sent'}).emailDelivery.label,'Email sent');
 assert.equal(derive({actions:['email_sent']}).emailDelivery.label,'Email sent (recorded)');
});
test('opt-out, blocked and bounce take precedence over apparent availability',()=>{
 assert.equal(derive({email:'owner@example.com',emailState:'confirmed_sent',actions:['opt_out']}).emailDelivery.label,'Email opted out');
 assert.equal(derive({emailState:'blocked'}).emailDelivery.label,'Email blocked');
 assert.equal(derive({emailState:'bounced'}).emailDelivery.label,'Email bounced');
 assert.equal(derive({emailState:'permission_required'}).emailDelivery.label,'Email permission required');
});
test('WhatsApp send is independent from email sending',()=>{
 const s=derive({emailState:'confirmed_sent',actions:['whatsapp_sent']});
 assert.equal(s.whatsappDelivery.label,'WhatsApp sent (recorded)');
 assert.equal(derive({emailState:'confirmed_sent',whatsappState:'not_sent'}).whatsappDelivery.label,'WhatsApp not sent');
});
