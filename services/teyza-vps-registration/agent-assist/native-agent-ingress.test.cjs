'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAgentIngress}=require('./native-agent-ingress.cjs');
const key='a'.repeat(64),prefix='/api/registration/v1/agent-native/';
function req(action,headers={},peer='127.0.0.1'){return {url:prefix+action,socket:{remoteAddress:peer},headers};}
test('public ingress trusts only dedicated local proxy secret and real IP; rejects owner and case actions',async()=>{
 let n=0;const i=createAgentIngress({ingressSecret:key,handle:async()=>{n++;return {status:200,result:{schema:1,native:true,agentLoginEnabled:true,enabled:true,ownerLoginEnabled:true}};}});
 const h={'x-teyza-agent-ingress':key,'x-teyza-agent-source':'192.0.2.11'};
 assert.equal(await i.requestSource(req('agent_login',h)),'public-agent:192.0.2.11');
 assert.equal(await i.requestSource(req('agent_login',{...h,'x-teyza-agent-source':'2001:db8::1'})),'public-agent:2001:db8::1');
 for(const r of [req('agent_login'),req('agent_login',{...h,'x-teyza-agent-ingress':'b'.repeat(64)}),req('agent_login',{...h,'x-teyza-agent-source':'192.0.2.11, 192.0.2.12'}),req('agent_login',h,'192.0.2.12'),req('agent_login?x=1',h),req('create',h),req('owner_otp',h),req('agent_list',h)])assert.equal(await i.requestSource(r),null);
 for(const action of ['create','owner_status','owner_otp','agent_list','owner_logout'])assert.equal((await i.handle({action})).status,404);
 assert.equal(n,0);
 assert.deepEqual((await i.handle({action:'readiness'})).result,{schema:1,native:true,agentLoginEnabled:true,enabled:false,ownerLoginEnabled:false});
 assert.equal(n,1);
});
test('no empty or malformed proxy credentials accepted',()=>{
 for(const ingressSecret of [undefined,'short','G'.repeat(64)])assert.throws(()=>createAgentIngress({handle:async()=>{},ingressSecret}));
});
