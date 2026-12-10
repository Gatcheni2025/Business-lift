'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {teyzaBusinessIntroduction}=require('./business-introduction-personalized-v3.js');
const {teyzaFirstIntroduction}=require('./first-introduction-consent-v3.js');
const state={entry:{name:'Mpondweni Laundry',area:'Alexandra'},consultantName:'Zanele Ndlovu',drafts:{whatsapp:'unchanged'}};
test('personalized listing email reflects approved commercial terms and actual registration path',()=>{
 const d=teyzaBusinessIntroduction(state);
 assert.equal(d.emailSubject,'Mpondweni Laundry — your listing for customers in Alexandra');
 for(const text of ['Dear Mpondweni Laundry Team,','My name is Zanele Ndlovu','searching in Alexandra','12-month free listing voucher','R99/month','R1,188','eligibility, approval and redemption','Google Play Store','Apple App Store','teyza.co.za','Reply NO or STOP'])assert.ok(d.emailBody.includes(text),text);
 assert.equal(d.whatsapp,'unchanged');
 assert.doesNotMatch(d.emailBody,/residents in your area are searching|Alexandra support team|register inside the app|I give my consent|click here/i);
});
test('first-contact draft is neutral and only asks for an explicit email choice',()=>{
 const d=teyzaFirstIntroduction(state);
 assert.match(d.emailSubject,/Mpondweni Laundry/);
 assert.match(d.emailBody,/Zanele Ndlovu/);
 assert.match(d.emailBody,/Alexandra/);
 assert.match(d.emailBody,/reply YES/i);
 assert.match(d.emailBody,/or NO if you do not give your consent/);
 assert.match(d.emailBody,/withdraw consent/);
 assert.match(d.emailBody,/WhatsApp marketing requires a separate choice/);
 assert.doesNotMatch(d.emailBody,/voucher|R1,188|R99|free listing|download|Bring in more nearby customers|I give my consent \]/i);
});
test('unknown or hostile labels cannot create extra headers or overlong subjects',()=>{
 for(const fn of [teyzaBusinessIntroduction,teyzaFirstIntroduction]){
  const d=fn({entry:{name:'X\r\nBcc: injected@example.org'+'a'.repeat(500),area:'a'.repeat(500)},consultantName:'\u202e'});
  assert.doesNotMatch(d.emailSubject,/[\r\n\u202e]/);
  assert.ok(d.emailSubject.length<=240);
  assert.ok(d.emailBody.length<=3000);
  assert.match(fn({}).emailBody,/Dear Business Owner/);
 }
});
