'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'voucher-save-send-ui.js'),'utf8');
const indicatorSource=fs.readFileSync(path.join(__dirname,'contact-indicators.js'),'utf8');
function fixture({initial='ready',admin=true,failure=false,email='owner@example.org',whatsapp=null}={}){
 const elements={},all=[];
 function element(tag,id){
   const el={tag,id,hidden:false,disabled:false,textContent:'',value:'',checked:false,style:{},dataset:{},children:[],listeners:{},
      ownerDocument:null,checkValidity:()=>true,setAttribute(){},append(...children){this.children.push(...children);},
      appendChild(child){this.children.push(child);return child;},replaceChildren(...children){this.children=children;},
      before(child){all.push(child);},addEventListener(event,fn){this.listeners[event]=fn;}};
   all.push(el);return el;
 }
 const doc={createElement(tag){const el=element(tag);el.ownerDocument=doc;return el;},createTextNode(text){return {textContent:text};},
 createDocumentFragment(){return this.createElement('fragment');}};
 for(const id of ['send-disabled','live-send-fields','campaign-open','compose-to','compose-subject','compose-body','compose-status']){
   elements[id]=doc.createElement('div');elements[id].id=id;
 }
 elements['compose-to'].value=email||'';
 elements['compose-subject'].value='Voucher';
 elements['compose-body'].value='Reviewed message.';
 const requests=[];let state=initial;
 const placeId='ovt_'+'a'.repeat(64);
 const ctx=vm.createContext({document:doc,$:id=>elements[id],currentContact:{placeId,info:{email,whatsapp},state:{actions:[]}},composerChannel:'email',contactGeneration:1,generation:1,
   async api(route,payload){requests.push(JSON.parse(JSON.stringify(payload)));
      if(payload.action==='status')return {state,canRecordPermission:admin,whatsappNumber:whatsapp};
      if(failure){state='unconfirmed';throw Error('Check Zoho');}
      state='accepted';return {state,whatsappNumber:whatsapp};},
   handleError(e,id){elements[id].textContent=e.message;}});
 vm.runInContext(indicatorSource,ctx);vm.runInContext(source,ctx);
 const find=id=>all.find(e=>e.id===id);
 return {elements,all,requests,find,ctx,refresh:()=>vm.runInContext('refreshTeyzaVoucherSend()',ctx)};
}
test('ready contact displays indicators, Save & Send and persistent submission lock',async()=>{
 const f=fixture(),b=f.elements['send-disabled'];await f.refresh();
 assert.equal(b.textContent,'Save & Send email');assert.equal(b.disabled,false);
 const model=f.find('teyza-contact-indicators').children[0].children;
 assert.ok(model.some(e=>e.textContent==='Email available'));
 assert.ok(model.some(e=>e.textContent==='WhatsApp missing'));
 await b.onclick();assert.equal(f.requests.filter(x=>x.action==='save_send').length,1);
 assert.equal(b.textContent,'Submitted to Zoho');assert.equal(b.disabled,true);
 await b.onclick();assert.equal(f.requests.filter(x=>x.action==='save_send').length,1);
});
test('permission must be attested by Admin before Save & Send',async()=>{
 const f=fixture({initial:'permission_required'}),b=f.elements['send-disabled'];await f.refresh();
 assert.equal(b.disabled,true);
 const field=f.all.find(x=>x.placeholder==='Reference to actual email permission');
 const checkbox=f.all.find(x=>x.type==='checkbox');
 field.value='Verified permission reference';field.listeners.input();assert.equal(b.disabled,true);
 checkbox.checked=true;checkbox.listeners.change();assert.equal(b.disabled,false);
 await b.onclick();
 const sent=f.requests.find(x=>x.action==='save_send');
 assert.equal(sent.evidence,'Verified permission reference');assert.equal(sent.attested,true);
 const n=fixture({initial:'permission_required',admin:false});await n.refresh();assert.equal(n.elements['send-disabled'].disabled,true);
});
test('missing email and unconfirmed submission remain disabled',async()=>{
 const missing=fixture({email:null});await missing.refresh();assert.equal(missing.elements['send-disabled'].textContent,'Email missing');
 assert.equal(missing.requests.length,0);
 const f=fixture({failure:true});await f.refresh();await f.elements['send-disabled'].onclick();
 assert.equal(f.elements['send-disabled'].textContent,'Verification required');
 assert.equal(f.elements['send-disabled'].disabled,true);
});
