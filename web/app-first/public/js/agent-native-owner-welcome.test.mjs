import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const session='vps1.'+'s'.repeat(43);
const reply=(status,body)=>({status,ok:status>=200&&status<300,json:async()=>body});
let count=0;
async function fixture(response,hash='#'+'a'.repeat(43)) {
 const ids=new Map(),calls=[];
 const node=id=>{
  if(!ids.has(id))ids.set(id,{hidden:true,textContent:'',reset(){},classList:{toggle(k,v){this[k]=v}}});
  return ids.get(id);
 };
 globalThis.document={getElementById:node,querySelectorAll:()=>[]};
 globalThis.window={addEventListener(){}};
 globalThis.location={hash,pathname:'/agent-native-owner.html'};
 globalThis.history={replaceState(){}};
 globalThis.fetch=async(url,options)=>{
  const route=url.split('/').pop();calls.push({route,options});
  if(route==='readiness')return reply(200,{schema:1,native:true,agentLoginEnabled:true,enabled:false,ownerLoginEnabled:false,pilotEnabled:true});
  if(route==='owner_otp')return response;
  if(route==='owner_password_ticket')return reply(200,{schema:1,state:'password_created'});
  if(route==='owner_password_setup')return reply(200,{schema:1,state:'password_created'});
  if(route==='owner_status')return reply(200,{schema:1,state:'not_submitted',businessApproved:false,membershipActive:false});
  if(route==='owner_evidence_status')return reply(503,{schema:1});
  throw Error('Unexpected route '+route);
 };
 globalThis.FormData=class {get(k){return ({code:'123456',consent:'on',password:'fixture-password-123',confirmation:'fixture-password-123'})[k]??null;}};
 await import('./agent-native-pilot-owner-evidence-v4.mjs?fixture='+count++);
 const submit=async(id)=>{node(id).onsubmit({preventDefault(){},currentTarget:node(id)});await new Promise(r=>setTimeout(r,20));};
 return {node,calls,submit};
}
test('welcome is shown only on verified new-owner admission; password setup explicitly uses native session',async()=>{
 const {node,calls,submit}=await fixture(reply(200,{schema:1,state:'draft',passwordRequired:true,sessionToken:session}));
 assert.equal(node('setup').hidden,true);
 await submit('verifyForm');
 assert.equal(node('verify').hidden,true);
 assert.equal(node('setup').hidden,false);
 assert.match(node('notice').textContent,/Welcome to Teyza/);
 await submit('setupForm');
 assert.equal(node('setup').hidden,true);
 assert.equal(node('status').hidden,false);
 assert.match(node('notice').textContent,/Next time, sign in with your mobile number and password/);
 assert.equal(calls.find(x=>x.route==='owner_password_setup').options.headers.Authorization,'Bearer '+session);
 assert.deepEqual(calls.map(x=>x.route),['readiness','owner_otp','owner_password_setup','owner_status','owner_evidence_status']);
});
test('verified existing-account conflict never shows welcome/password setup',async()=>{
 const {node,calls,submit}=await fixture(reply(409,{schema:1,state:'assisted_review'}));
 await submit('verifyForm');
 assert.equal(node('existing').hidden,false);assert.equal(node('setup').hidden,true);
 assert.doesNotMatch(node('notice').textContent,/Welcome to Teyza/);
 assert.deepEqual(calls.map(x=>x.route),['readiness','owner_otp']);
});
test('invalid OTP or malformed success cannot expose password setup',async()=>{
 for(const response of [reply(401,{schema:1,message:'Code not verified.'}),reply(200,{schema:1,state:'draft',passwordRequired:true,sessionToken:'invalid'})]){
  const {node,submit}=await fixture(response);await submit('verifyForm');
  assert.equal(node('verify').hidden,false);assert.equal(node('setup').hidden,true);
  assert.doesNotMatch(node('notice').textContent,/Welcome to Teyza/);
 }
});
test('private welcome clearly distinguishes agent registration from existing social sign-in',()=>{
 const html=readFileSync(new URL('../agent-pilot-owner-evidence-v4.html',import.meta.url),'utf8');
 const setup=html.match(/<section id="setup"[^>]*>[\s\S]*?<\/section>/)[0];
 assert.match(setup,/hidden/);
 assert.match(setup,/Welcome to Teyza/);
 assert.match(setup,/Next time, sign in with this mobile number and password/);
 assert.match(setup,/do not need Google or Apple/);
 assert.match(setup,/No card verification or payment is required/);
 assert.match(setup,/after business approval/);
 assert.match(html,/not created a duplicate account/);
});

test('setup URL works in an independent browser without transmitting a bearer or OTP',async()=>{
 const ticket='t'.repeat(43);
 const {node,calls,submit}=await fixture(null,'#setup.'+ticket);
 assert.equal(node('setup').hidden,false);
 assert.equal(node('verify').hidden,true);
 assert.deepEqual(calls.map(x=>x.route),['readiness']);
 await submit('setupForm');
 const req=calls.find(x=>x.route==='owner_password_ticket');
 assert.equal(req.options.headers.Authorization,undefined);
 assert.deepEqual(JSON.parse(req.options.body),{ticket,password:'fixture-password-123'});
 assert.equal(node('login').hidden,false);
 assert.equal(node('setup').hidden,true);
});
