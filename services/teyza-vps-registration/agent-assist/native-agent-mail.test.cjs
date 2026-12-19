'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createNativeAgentMail}=require('./native-agent-mail.cjs');
const to='agent@example.invalid', token='a'.repeat(43),setupUrl='https://teyza.co.za/agent-setup.html#'+token;
test('mail delivery validates invite and recipient, reserves before provider, never persists raw link or retries',async()=>{
 let claimed=false,finished=0,sent=0;const hash=crypto.createHash('sha256').update(token).digest('hex');
 const repository={claim:async(h,e)=>{assert.equal(h,hash);if(e!==to||claimed)return false;claimed=true;return true;},finish:async(h,state)=>{assert.equal(h,hash);assert.equal(state,'accepted');finished++;return true;}};
 const send=async msg=>{assert.equal(msg.to,to);assert.match(msg.html,/agent-setup\.html#/);assert.equal(claimed,true);sent++;return true;};
 const deliver=createNativeAgentMail({repository,send});
 assert.equal(await deliver({to,setupUrl:'https://evil.example/#'+token}),false);
 assert.equal(await deliver({to:'other@example.invalid',setupUrl}),false);
 assert.equal(await deliver({to,setupUrl,subject:'arbitrary'}),false);
 assert.equal(await deliver({to,setupUrl}),true);
 assert.equal(await deliver({to,setupUrl}),false);
 assert.equal(sent,1);assert.equal(finished,1);
});
test('uncertain provider attempt is not retried and stays unconfirmed',async()=>{
 let reserved=false,calls=0;const deliver=createNativeAgentMail({repository:{claim:async()=>{if(reserved)return false;reserved=true;return true;},finish:async(_,state)=>{assert.equal(state,'unconfirmed');return true;}},send:async()=>{calls++;throw Error('timeout');}});
 assert.equal(await deliver({to,setupUrl}),false);assert.equal(await deliver({to,setupUrl}),false);assert.equal(calls,1);
});

test('private health check returns ready without reserving or sending mail',async()=>{
 const {createNativeAgentMailServer}=require('./native-agent-mail.cjs');
 let calls=0;const server=createNativeAgentMailServer({deliver:async()=>{calls++;return true;}});
 const request=(method,url)=>new Promise(resolve=>{
  let status;const res={writeHead(code){status=code;},end(body){resolve([status,JSON.parse(body)]);}};
  server.emit('request',{method,url},res);
 });
 assert.deepEqual(await request('GET','/health'),[200,{ready:true}]);
 assert.deepEqual(await request('GET','/agent-invitation'),[404,{accepted:false}]);
 assert.equal(calls,0);
});
