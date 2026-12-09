'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'voucher-composer.js'),'utf8');
function fixture({failure=false,recipient='owner@example.org'}={}){
 const ids=['send-disabled','live-send-fields','campaign-open','compose-to','compose-subject','compose-body','compose-status'];
 const elements=Object.fromEntries(ids.map(id=>[id,{hidden:false,disabled:false,textContent:'',value:'',checkValidity:()=>true}]));
 elements['compose-to'].value=recipient;
 elements['compose-subject'].value='Voucher';
 elements['compose-body'].value='Download Teyza first.';
 const requests=[];
 const placeId='ovt_'+'a'.repeat(64);
 vm.runInNewContext(source,{
  $:id=>elements[id],
  currentContact:{placeId,info:{email:'owner@example.org'}},
  composerChannel:'email',contactGeneration:1,generation:1,
  async api(route,payload){requests.push({route,payload:JSON.parse(JSON.stringify(payload))});if(failure)throw Error('Email permission unavailable');return {state:'accepted',reference:'job'};},
  handleError(e,id){elements[id].textContent=e.message;}
 });
 return {elements,requests,placeId};
}
test('one click submits without evidence fields or a second review step',async()=>{
 const f=fixture(),b=f.elements['send-disabled'];
 assert.equal(b.textContent,'Send');
 assert.equal(f.elements['live-send-fields'].hidden,true);
 await b.onclick();
 assert.deepEqual(f.requests,[{route:'communications/queue',payload:{placeId:f.placeId,recipient:'owner@example.org',subject:'Voucher',body:'Download Teyza first.'}}]);
 assert.equal(b.textContent,'Submitted to Zoho');
 assert.equal(b.disabled,true);
 assert.match(f.elements['compose-status'].textContent,/Sending confirmation is pending/);
 await b.onclick();
 assert.equal(f.requests.length,1);
});
test('address mismatch and failed dispatch never report success',async()=>{
 const invalid=fixture({recipient:'other@example.org'});
 await invalid.elements['send-disabled'].onclick();
 assert.equal(invalid.requests.length,0);
 const failed=fixture({failure:true});
 await failed.elements['send-disabled'].onclick();
 assert.equal(failed.requests.length,1);
 assert.equal(failed.elements['send-disabled'].textContent,'Send');
 assert.equal(failed.elements['send-disabled'].disabled,false);
 assert.equal(failed.elements['compose-status'].textContent,'Email permission unavailable');
});
