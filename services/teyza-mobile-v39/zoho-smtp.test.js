'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {smtpConfig,createZohoSmtp}=require('./zoho-smtp');

test('Zoho SMTP config stays empty until host, user, password and from address are set',()=>{
 assert.equal(smtpConfig({}),null);
 assert.throws(()=>smtpConfig({ZOHO_SMTP_HOST:'smtp.example.com',ZOHO_SMTP_USER:'a',ZOHO_SMTP_PASS:'b',MAIL_FROM:'support@teyza.co.za'}),/Zoho SMTP host/);
 const config=smtpConfig({ZOHO_SMTP_HOST:'smtp.zoho.eu',ZOHO_SMTP_PORT:'587',ZOHO_SMTP_USER:'support@teyza.co.za',ZOHO_SMTP_PASS:'secret',MAIL_FROM:'support@teyza.co.za'});
 assert.equal(config.host,'smtp.zoho.eu');assert.equal(config.port,587);assert.equal(config.secure,false);
});

test('Zoho SMTP sends a Teyza message and never logs the password',async()=>{
 const replies=['250 hello','334 user','334 pass','235 ok','250 from','250 rcpt','354 data','250 queued'];
 const written=[];
 const socket=new EventEmitter();
 socket.write=(line,cb)=>{written.push(String(line));queueMicrotask(()=>socket.emit('data',Buffer.from((replies.shift()||'250 ok')+'\r\n')));cb&&cb();return true;};
 socket.end=()=>{};socket.destroy=()=>{};socket.setTimeout=()=>{};
 const sender=createZohoSmtp({config:{host:'smtp.zoho.com',port:465,user:'support@teyza.co.za',pass:'secret-pass',from:'support@teyza.co.za',secure:true},
  connect:()=>{queueMicrotask(()=>socket.emit('data',Buffer.from('220 smtp.zoho.com ready\r\n')));return socket;}});
 // First reply is consumed by the greeting waiter started after connect resolves.
 const result=await sender.send({to:'seller@example.test',subject:'Teyza payment received',text:'Booking paid.'});
 assert.equal(result.sent,true);
 assert(written.some(line=>line.startsWith('MAIL FROM:<support@teyza.co.za>')));
 assert(written.some(line=>line.startsWith('RCPT TO:<seller@example.test>')));
 assert(!written.join('\n').includes('secret-pass'));
});
