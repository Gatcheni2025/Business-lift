'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const load=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
function fixture(initial='ready'){
 const nodes={},all=[],requests=[],timers=new Map();
 let next=0,state=initial,waClicks=0;
 const doc={
  createElement(tag){const el={tag,style:{},dataset:{},children:[],listeners:{},ownerDocument:doc,checked:false,hidden:false,disabled:false,value:'',readOnly:false,textContent:'',
    setAttribute(){},append(...c){this.children.push(...c);},appendChild(c){this.children.push(c);return c;},replaceChildren(...c){this.children=c;},
    before(c){all.push(c);},checkValidity(){return true;},addEventListener(n,f){this.listeners[n]=f;}};
   all.push(el);return el;},
  createTextNode(textContent){return {textContent};},
  createDocumentFragment(){return this.createElement('fragment');}
 };
 for(const id of ['send-disabled','compose-status','live-send-fields','compose-body','compose-subject','compose-to','campaign-open']){
  nodes[id]=doc.createElement('div');nodes[id].id=id;
 }
 const recipient='pilot@example.org',placeId='ovt_'+'1'.repeat(64);
 nodes['compose-to'].value=recipient;
 nodes['send-disabled'].onclick=()=>{waClicks++;};
 const ctx=vm.createContext({document:doc,$:id=>nodes[id],currentContact:{placeId,info:{email:recipient,whatsapp:null},state:{entry:{name:'Fixture shop',area:'Fixture area'},consultantName:'Test Consultant'}},
 composerChannel:'email',contactGeneration:1,generation:1,
 setTimeout(fn){const id=++next;timers.set(id,fn);return id;},clearTimeout(id){timers.delete(id);},
 async api(route,payload){requests.push(JSON.parse(JSON.stringify(payload)));
  if(payload.action==='send_requested'){state='queued';return {state};}
  return {state,whatsappNumber:null,subject:'Your request - Fixture shop',body:'Thank you for asking us to contact you by email.',previewSubject:'Connecting with Fixture shop',previewBody:'Please reply YES or NO.'};
 },handleError(e,id){nodes[id].textContent=e.message;}});
 for(const name of ['contact-indicators.js','first-introduction-email.js','business-mail-final-ui.js'])vm.runInContext(load(name),ctx);
 return {nodes,all,requests,ctx,refresh:()=>vm.runInContext('refreshTeyzaVoucherSend()',ctx),setState:s=>{state=s;},
  async tick(){const [id,fn]=timers.entries().next().value||[];if(fn){timers.delete(id);await fn();}},
  whatsappClicks:()=>waClicks};
}
test('autofilled introduction preview, genuine request confirmation, queued state and persistent acceptance lock',async()=>{
 const f=fixture(),b=f.nodes['send-disabled'];await f.refresh();
 assert.match(f.nodes['compose-subject'].value,/Fixture shop/);
 assert.match(f.nodes['compose-body'].value,/reply YES/);
 assert.doesNotMatch(f.nodes['compose-body'].value,/voucher/i);
 assert.equal(b.textContent,'Send email');assert.equal(b.disabled,true);
 const check=f.all.find(e=>e.type==='checkbox'),request=f.all.find(e=>e.type==='text');check.checked=true;check.listeners.change();assert.equal(b.disabled,true);request.value='9 Dec: business owner requested email';request.listeners.input();assert.match(f.nodes['compose-body'].value,/Thank you for asking/);
 assert.equal(b.disabled,false);await b.onclick();assert.equal(b.textContent,'Email queued');assert.equal(b.disabled,true);
 await b.onclick();assert.equal(f.requests.filter(r=>r.action==='send_requested').length,1);
 f.setState('attempting');await f.tick();assert.match(b.textContent,/Sending email/);
 f.setState('confirmed_sent');await f.tick();assert.equal(b.textContent,'Email sent');assert.equal(b.disabled,true);
 await f.refresh();assert.equal(b.disabled,true);assert.equal(b.textContent,'Email sent');
 vm.runInContext("composerChannel='whatsapp'",f.ctx);await f.refresh();await b.onclick();assert.equal(f.whatsappClicks(),1);
});
test('non-pilot and previous manual record are locked, without sending',async()=>{
 for(const initial of ['pilot_only','manual_review','pilot_admin','unconfirmed','blocked','locked']){
  const f=fixture(initial);await f.refresh();
  assert.equal(f.nodes['send-disabled'].disabled,true);await f.nodes['send-disabled'].onclick();
  assert.equal(f.requests.filter(r=>r.action==='send_requested').length,0);
 }
});
