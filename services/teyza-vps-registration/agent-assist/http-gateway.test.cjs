'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),{createAgentHttp}=require('./http-gateway.cjs');
test('HTTP transport rejects unsigned admin actions and untrusted origins',async t=>{
 let calls=[];
 const s=createAgentHttp({requestSource:async()=> 'fixture-source',handle:async r=>{calls.push(r);return {status:200,result:{schema:1,enabled:false}};}});
 await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>s.close(resolve)));
 const base='http://127.0.0.1:'+s.address().port+'/api/registration/v1/agent-assist/';
 assert.equal((await fetch(base+'admin_list_agents',{method:'POST',body:'{}',headers:{'Content-Type':'application/json'}})).status,401);
 assert.equal((await fetch(base+'readiness',{headers:{Origin:'https://other.invalid'}})).status,403);
 assert.equal((await fetch(base+'readiness')).status,200);
 assert.equal(calls.length,1);
 assert.equal(calls[0].requestKey,'fixture-source');
 assert.equal((await fetch(base+'unknown')).status,404);
 assert.equal((await fetch(base+'owner_login_otp_start',{method:'POST',body:'bad',headers:{'Content-Type':'application/json'}})).status,400);
 assert.equal(calls.length,1);
});
