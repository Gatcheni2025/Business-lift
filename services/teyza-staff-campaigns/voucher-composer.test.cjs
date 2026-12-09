'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'voucher-composer.js'),'utf8');
function fixture({initial='ready',failure=false,recipient='owner@example.org'}={}){
 const ids=['send-disabled','live-send-fields','campaign-open','compose-to','compose-subject','compose-body','compose-status'];
 const elements=Object.fromEntries(ids.map(id=>[id,{hidden:false,disabled:false,textContent:'',value:'',checkValidity:()=>true}]));
 elements['compose-to'].value=recipient;
 elements['compose-subject'].value='Voucher';
 elements['compose-body'].value='Download Teyza first.';
 const requests=[];let state=initial;
 const placeId='ovt_'+'a'.repeat(64);
 const ctx=vm.createContext({
  $:id=>elements[id],
  currentContact:{placeId,info:{email:'owner@example.org'}},
  composerChannel:'email',contactGeneration:1,generation:1,
  async api(route,payload){
   requests.push({route,payload:JSON.parse(JSON.stringify(payload))});
   if(payload.action==='status')return {state};
   state=failure?'unconfirmed':'accepted';
   if(failure)throw Error('Verification required');
   return {state,reference:'job'};
  },
  handleError(e,id){elements[id].textContent=e.message;}
 });
 vm.runInContext(source,ctx);
 return {elements,requests,placeId,refresh:()=>vm.runInContext('refreshTeyzaVoucherSend()',ctx)};
}
test('one click submits without review and locks persistently on reload',async()=>{
 const f=fixture(),b=f.elements['send-disabled'];
 assert.equal(b.disabled,true);
 await f.refresh();assert.equal(b.textContent,'Send');assert.equal(b.disabled,false);
 assert.equal(f.elements['live-send-fields'].hidden,true);
 await b.onclick();
 assert.deepEqual(f.requests.filter(x=>!x.payload.action),[{route:'communications/queue',payload:{placeId:f.placeId,recipient:'owner@example.org',subject:'Voucher',body:'Download Teyza first.'}}]);
 assert.equal(b.textContent,'Submitted to Zoho');assert.equal(b.disabled,true);
 await f.refresh();await b.onclick();
 assert.equal(f.requests.filter(x=>!x.payload.action).length,1);
 const newSession=fixture({initial:'accepted'});await newSession.refresh();
 assert.equal(newSession.elements['send-disabled'].disabled,true);
 assert.equal(newSession.elements['send-disabled'].textContent,'Submitted to Zoho');
});
test('unknown outcome and invalid addresses cannot send again',async()=>{
 const invalid=fixture({recipient:'other@example.org'});await invalid.refresh();await invalid.elements['send-disabled'].onclick();
 assert.equal(invalid.requests.length,0);
 const failed=fixture({failure:true});await failed.refresh();await failed.elements['send-disabled'].onclick();
 assert.equal(failed.elements['send-disabled'].textContent,'Verification required');
 assert.equal(failed.elements['send-disabled'].disabled,true);
 await failed.elements['send-disabled'].onclick();assert.equal(failed.requests.filter(x=>!x.payload.action).length,1);
});
test('previously recorded send remains locked and length limit is enforced',async()=>{
 const f=fixture({initial:'recorded'});await f.refresh();assert.equal(f.elements['send-disabled'].textContent,'Email sent (recorded)');assert.equal(f.elements['send-disabled'].disabled,true);
 const ready=fixture();await ready.refresh();ready.elements['compose-body'].value='x'.repeat(2001);await ready.elements['send-disabled'].onclick();
 assert.equal(ready.requests.filter(x=>!x.payload.action).length,0);
});
