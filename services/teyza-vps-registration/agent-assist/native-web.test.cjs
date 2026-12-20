'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../../../web/app-first/public');
const api=()=>import(path.join(root,'js/agent-native-api.mjs'));
const token='vps1.'+'a'.repeat(43);
test('native browser transport sends only explicit bearer to same-origin native endpoint',async()=>{
 const {action,readiness}=await api();
 let n=0;const fetch=async(url,options)=>{
  n++;
  assert.equal(options.credentials,'omit');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');
  if(n===1){assert.equal(url,'/api/registration/v1/agent-native/readiness');assert.equal(options.headers,undefined);}
  else{assert.equal(url,'/api/registration/v1/agent-native/agent_me');assert.equal(options.headers.Authorization,'Bearer '+token);assert.equal(options.body,'{}');}
  return {ok:true,status:200,json:async()=>n===1?{schema:1,native:true,agentLoginEnabled:true,enabled:false,ownerLoginEnabled:false}:{schema:1,state:'approved'}};
 };
 assert.equal((await readiness(fetch)).enabled,false);
 assert.equal((await action('agent_me',{},token,fetch)).state,'approved');
 await assert.rejects(action('agent_me',{},'old-firebase-token',fetch),{status:401});
 await assert.rejects(action('../admin',{},token,fetch),{status:401});
 assert.equal(n,2);
});
test('native links are restricted to exact owner origin, page and fragment',async()=>{
 const {ownerInvite,normalisePhone,nativeToken}=await api(),fragment='a'.repeat(43);
 const url='https://teyza.co.za/agent-native-owner.html#'+fragment;
 assert.equal(ownerInvite(url),url);
 for(const x of ['https://example.org/agent-native-owner.html#'+fragment,'https://teyza.co.za/agent-native-owner.html?token=bad#'+fragment,'https://teyza.co.za/agent-native-owner.html#bad','https://person@teyza.co.za/agent-native-owner.html#'+fragment])assert.throws(()=>ownerInvite(x));
 assert.equal(normalisePhone('071 234 5678'),'+27712345678');
 assert.throws(()=>normalisePhone('123'));
 assert.equal(nativeToken(token),true);assert.equal(nativeToken('jwt.invalid'),false);
});
test('agent setup and login do not import social SDKs or persist authentication secrets',()=>{
 for(const file of ['agent-native-api.mjs','agent-native-registration.mjs','agent-native-setup.mjs','agent-native-owner.mjs']){
  const source=fs.readFileSync(path.join(root,'js',file),'utf8');
  assert.doesNotMatch(source,/localStorage|sessionStorage|document\.cookie|firebase\/|gstatic\.com/);
 }
 for(const file of ['agent-setup.html','agent-registration.html','agent-native-owner.html']){
  const source=fs.readFileSync(path.join(root,file),'utf8');
  assert.match(source,/name="referrer" content="no-referrer"/);
  assert.match(source,/src="\/js\/agent-native-/);
 }
 assert.match(fs.readFileSync(path.join(root,'js/agent-native-setup.mjs'),'utf8'),/history\.replaceState\(null,'',location\.pathname\)/);
});
test('native registration forms contain no paid plan selector',()=>{
 for(const file of ['agent-registration.html','agent-pilot-registration.html','agent-pilot-registration-evidence-v2.html','agent-pilot-registration-whatsapp-v1.html']){
  const source=fs.readFileSync(path.join(root,file),'utf8');
  assert.doesNotMatch(source,/name="tier"|Membership selection|R59|R99/);
  assert.match(source,/no membership selection or payment during agent registration/);
 }
});
