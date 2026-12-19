'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {createBillingMail}=require('./native-billing-mail.cjs');
test('billing mail requires independent destination-bound one-time reservation and never repeats an ambiguous send',async()=>{
 let locked=false,calls=[],messages=[];const to='owner@example.invalid',token='a'.repeat(43);
 const db={query:async(s,a)=>{calls.push([s,a]);if(s.includes('mail_claim')){assert.equal(a[0],createHash('sha256').update(token).digest('hex'));if(locked||a[1]!==to)return {rows:[{response:false}]};locked=true;}return {rows:[{response:true}]};}};
 const deliver=createBillingMail({db,send:async m=>{messages.push(m);throw Error('uncertain');}});
 assert.equal(await deliver({to:'other@example.invalid',token}),false);assert.equal(messages.length,0);
 assert.equal(await deliver({to,token}),false);assert.equal(messages.length,1);
 assert.equal(calls.at(-1)[1][1],'unconfirmed');assert.equal(await deliver({to,token}),false);assert.equal(messages.length,1);
 assert.equal(await deliver({to,token,subject:'arbitrary'}),false);
});
