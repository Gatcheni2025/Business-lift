import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ids=new Map(),node=id=>{
 if(!ids.has(id))ids.set(id,{hidden:true,textContent:'',reset(){this.cleared=true},classList:{toggle(k,v){this[k]=v}}});
 return ids.get(id);
};
const original={document:globalThis.document,window:globalThis.window,location:globalThis.location,history:globalThis.history,fetch:globalThis.fetch,FormData:globalThis.FormData};
let reply={status:409,ok:false,json:async()=>({schema:1,state:'assisted_review',message:'Teyza needs to review an existing account.'})};
let otpCalls=0;
globalThis.document={getElementById:node,querySelectorAll:()=>[]};
globalThis.window={addEventListener(){}};
globalThis.location={hash:'#'+'a'.repeat(43),pathname:'/agent-native-owner.html'};
globalThis.history={replaceState(){}};
globalThis.fetch=async(url,options)=>{
 if(url.endsWith('/readiness'))return {ok:true,status:200,json:async()=>({schema:1,native:true,agentLoginEnabled:true,enabled:false,ownerLoginEnabled:false,pilotEnabled:true})};
 if(url.endsWith('/owner_otp')){otpCalls++;return reply;}
 throw Error('Unexpected route');
};
globalThis.FormData=class {get(k){return k==='code'?'123456':k==='consent'?'on':null}};
const {confirmOwnerInvitation}=await import('./agent-native-pilot-owner-evidence-v3.mjs');
test('only the authenticated OTP conflict produces the existing account result',async()=>{
 const fetcher=(status,state,schema=1)=>async()=>({status,ok:status===200,json:async()=>({schema,state})});
 assert.deepEqual(await confirmOwnerInvitation({},fetcher(409,'assisted_review')),{state:'assisted_review'});
 for(const [status,state,schema] of [[409,'unknown',1],[401,'assisted_review',1],[409,'assisted_review',2]])await assert.rejects(confirmOwnerInvitation({},fetcher(status,state,schema)));
});
test('verified conflict hides the OTP form and shows clear existing-account confirmation',async()=>{
 assert.equal(node('verify').hidden,false);
 await node('verifyForm').onsubmit({preventDefault(){},currentTarget:node('verifyForm')});
 // onsubmit kicks off async run without returning the promise.
 for(let i=0;i<20&&node('existing').hidden;i++)await new Promise(r=>setTimeout(r,5));
 assert.equal(node('verify').hidden,true);
 assert.equal(node('existing').hidden,false);
 assert.equal(node('setup').hidden,true);
 assert.equal(node('status').hidden,true);
 assert.equal(node('notice').classList.error,false);
 assert.match(node('notice').textContent,/mobile number is verified/);
 node('verifyForm').onsubmit({preventDefault(){},currentTarget:node('verifyForm')});
 await new Promise(r=>setTimeout(r,10));assert.equal(otpCalls,1,'used invitation must not be retried');
});
test('existing account card never promises business approval or asks for another code',()=>{
 const html=readFileSync(new URL('../agent-pilot-owner-evidence-v3.html',import.meta.url),'utf8');
 assert.match(html,/id="existing"/);
 assert.match(html,/not created a duplicate account/);
 assert.match(html,/not the approval status of your business/);
 assert.match(html,/mailto:support@teyza.co.za/);
});
