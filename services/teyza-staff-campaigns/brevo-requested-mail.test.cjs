'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {provider}=require('./brevo-requested-mail.cjs');
const id='12345678-abcd-4abc-9abc-123456789012',messageId='<202612101410.26699226567@smtp-relay.mailin.fr>';
const job={id,recipient:'authorized@example.invalid',subject:'Reviewed request [Teyza '+id+']',body:'Requested information',artwork:false};
const key='not-a-real-brevo-key';
const res=(status,obj)=>({status,text:async()=>JSON.stringify(obj)});
test('read-only check verifies active sender and preserves Zoho inbox',async()=>{
 const calls=[];let checked=0;const inbox={inboxId:'123',check:async()=>checked++,list:async()=>['reply'],header:async x=>x,content:async x=>x};
 const mail=provider(key,inbox,async(url,o)=>{calls.push([url,o]);return res(200,url.endsWith('/senders')?{senders:[{email:'support@teyza.co.za',active:true}]}:{});});
 await mail.check();assert.equal(checked,1);assert.equal(calls.length,2);assert.ok(calls.every(([,o])=>o.method==='GET'&&o.redirect==='error'));
 assert.deepEqual(await mail.list(),['reply']);assert.equal(await mail.header('12'),'12');assert.equal(mail.inboxId,'123');
});
test('single exact recipient and actual message ID, fixed sender and reply address',async()=>{
 const calls=[];const mail=provider(key,{},async(url,o)=>{calls.push([url,o]);return res(201,{messageId});});
 assert.deepEqual(await mail.send(job,null),{messageId,mailId:messageId});
 assert.equal(calls.length,1);const [url,o]=calls[0];assert.equal(url,'https://api.brevo.com/v3/smtp/email');
 assert.deepEqual(JSON.parse(o.body),{sender:{name:'Teyza SA',email:'support@teyza.co.za'},to:[{email:job.recipient}],replyTo:{email:'support@teyza.co.za'},subject:job.subject,textContent:job.body,tags:['teyza-requested-email']});
 assert.equal(o.headers['api-key'],key);assert.equal(o.redirect,'error');
});
test('invalid jobs never reach provider, no legacy artwork or multiple addresses',async()=>{
 let calls=0;const mail=provider(key,{},async()=>{calls++;return res(201,{messageId});});
 for(const patch of [{recipient:'support@teyza.co.za'},{recipient:'one@example.invalid,two@example.invalid'},{artwork:true},{subject:'unbound'},{body:''},{id:'other'}])await assert.rejects(mail.send({...job,...patch},null));
 await assert.rejects(mail.send(job,{}));await assert.rejects(mail.upload());assert.equal(calls,0);
});
test('uncertain response, rejection or timeout is not retried',async()=>{
 for(const reply of [()=>res(201,{}),()=>res(201,{messageId:'123'}),()=>res(429,{}),()=>{throw Error('timeout');}]){
  let calls=0;const mail=provider(key,{},async()=>{calls++;return reply();});
  await assert.rejects(mail.send(job,null));assert.equal(calls,1);
 }
});
