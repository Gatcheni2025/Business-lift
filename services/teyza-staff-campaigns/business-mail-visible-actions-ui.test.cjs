'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const load=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
function fixture(initial='ready',{missing=false,permission=false,actions=[],channelStatus=null,entryStatus=null,manualRecordState=null,oneClickOffer=false}={}){
 const nodes={},all=[],requests=[],timers=new Map(),placements=[];
 let next=0,state=initial,waClicks=0,confirmed=true,copied='',serverSender='support@teyza.co.za';const opened=[],confirmations=[],patches=[];let waRefresh=0;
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
 const recipient=missing?'':'pilot@example.org',placeId='ovt_'+'1'.repeat(64);
 nodes['compose-to'].value=recipient;
 nodes['send-disabled'].parentElement={before(el){placements.push(el);},querySelectorAll(){return [nodes['send-disabled']];}};
 nodes['send-disabled'].onclick=()=>{waClicks++;};
 const ctx=vm.createContext({document:doc,$:id=>nodes[id],currentContact:{placeId,info:{email:recipient,whatsapp:null},entry:{channelStatus:entryStatus},state:{entry:{name:'Fixture shop',area:'Fixture area'},consultantName:'Test Consultant',actions,channelStatus}},
 composerChannel:'email',contactGeneration:1,generation:1,
 confirm(message){confirmations.push(message);return confirmed;},prompt(){throw Error('Unexpected text-entry prompt');},teyzaSyncAcquisitionStatus(id,patch){patches.push(JSON.parse(JSON.stringify(patch)));},refreshTeyzaWhatsAppSent:Object.assign(()=>{waRefresh++;},{open:()=>{waClicks++;}}),open(...args){opened.push(args);},navigator:{clipboard:{async writeText(v){copied=v;}}},
 setTimeout(fn){const id=++next;timers.set(id,fn);return id;},clearTimeout(id){timers.delete(id);},
 async api(route,payload){requests.push(JSON.parse(JSON.stringify(payload)));
  if(['send_requested','send_zoho','send_requested_offer','send_permitted_offer'].includes(payload.action)){state='queued';return {state};}
  if(payload.action==='zoho_test_access')return {allowed:true};
  if(payload.action==='zoho_test_send')return {state:'queued',reference:'12345678-1234-1234-1234-123456789abc'};
  if(payload.action==='zoho_test_status')return {state:'accepted',messageId:'123456789'};
  if(payload.action==='mark_sent'){state='manual_review';return {state};}
  return {state,oneClickOffer,sender:serverSender,replyTo:serverSender,manualRecordState:manualRecordState??(state==='ready'?'ready':state==='manual_review'?'recorded':'locked'),whatsappNumber:null,subject:'Your request - Fixture shop',body:'Thank you for asking us to contact you by email.',previewKind:permission?'permission_request':'welcome_offer',previewSubject:permission?'Connecting with Fixture shop':'Fixture shop: Your listing is live on Teyza (+ 12 months free)',previewBody:permission?'Please reply YES or NO.':'Dear Fixture shop Team, 12 months of completely free business listing, saving R1,188. Reply Unsubscribe.'};
 },handleError(e,id){nodes[id].textContent=e.message;}});
 for(const name of ['contact-indicators.js','first-introduction-email.js','business-introduction-email.js','business-mail-visible-actions-ui.js'])vm.runInContext(load(name),ctx);
 return {nodes,all,requests,ctx,placements,refresh:()=>vm.runInContext('refreshTeyzaVoucherSend()',ctx),setState:s=>{state=s;},
  async tick(){const [id,fn]=timers.entries().next().value||[];if(fn){timers.delete(id);await fn();}},
  whatsappClicks:()=>waClicks,setConfirmed:v=>{confirmed=v;},confirmations,patches,waRefresh:()=>waRefresh,setServerSender:v=>{serverSender=v;},copied:()=>copied,opened};
}
test('canonical business address is restored, normal Zoho reply needs no marketing opt-in',async()=>{
 const f=fixture('ready',{permission:true});f.nodes['compose-to'].value='stale@example.org';
 await f.refresh();assert.equal(f.nodes['compose-to'].value,'pilot@example.org');assert.equal(f.nodes['compose-to'].readOnly,true);
 const check=f.all.find(e=>e.id==='teyza-email-request-confirmed'),request=f.all.find(e=>e.id==='teyza-email-request-reference');
 check.checked=true;request.value='Business requested an individual reply';request.listeners.input();
 assert.equal(f.nodes['send-disabled'].disabled,false);assert.equal(f.nodes['send-disabled'].textContent,'Send via Zoho (1-to-1)');
 await f.nodes['send-disabled'].onclick();assert.equal(f.requests.filter(r=>r.action==='send_zoho').length,1);
 assert.equal(f.requests.filter(r=>r.action==='send_permitted_offer').length,0);
});
test('separate internal test works even if directory email is missing, never sets email sent for business',async()=>{
 const f=fixture('ready',{missing:true});await f.refresh();await Promise.resolve();
 const input=f.all.find(e=>e.id==='teyza-zoho-test-recipient'),button=f.all.find(e=>e.id==='teyza-zoho-test-send');
 input.value='external@example.org';input.listeners.input();assert.equal(button.disabled,true);
 input.value='admin@teyza.co.za';input.listeners.input();assert.equal(button.disabled,false);
 await button.onclick();assert.equal(f.requests.filter(r=>r.action==='zoho_test_send').length,1);assert.equal(f.patches.length,0);
 assert.equal(f.nodes['compose-to'].value,'');assert.match(f.all.find(e=>e.id==='teyza-zoho-test-status').textContent,/123456789/);
});

test('self-address test is enabled for administrators and leaves business To and CRM untouched',async()=>{
 const f=fixture('ready',{permission:true});await f.refresh();await Promise.resolve();
 const input=f.all.find(e=>e.id==='teyza-zoho-test-recipient'),button=f.all.find(e=>e.id==='teyza-zoho-test-send');
 input.value='support@teyza.co.za';input.listeners.input();assert.equal(button.disabled,false);
 assert.equal(f.nodes['send-disabled'].disabled,true);await button.onclick();
 assert.deepEqual(f.requests.filter(r=>r.action==='zoho_test_send'),[{action:'zoho_test_send',recipient:'support@teyza.co.za'}]);
 assert.equal(f.nodes['compose-to'].value,'pilot@example.org');assert.equal(f.patches.length,0);
});

test('manual actions stay visible for eligible one-click offers and record only actual attested sends',async()=>{
 const f=fixture('ready',{oneClickOffer:true});await f.refresh();
 const panel=f.all.find(e=>e.id==='teyza-manual-email-actions'),copy=f.all.find(e=>e.id==='teyza-copy-email'),mark=f.all.find(e=>e.id==='teyza-mark-email-sent');
 assert.equal(panel.tag,'div');assert.equal(panel.hidden,false);assert.equal(copy.disabled,false);assert.equal(mark.disabled,false);
 await copy.onclick();assert.match(f.copied(),/Subject:/);assert.equal(f.requests.filter(r=>r.action==='mark_sent').length,0);
 f.setConfirmed(false);await mark.onclick();assert.equal(f.requests.filter(r=>r.action==='mark_sent').length,0);
 f.setConfirmed(true);await mark.onclick();assert.equal(f.requests.filter(r=>r.action==='mark_sent').length,1);assert.equal(mark.disabled,true);
 assert.equal(f.requests.find(r=>r.action==='mark_sent').attested,true);
 assert.equal(f.patches.filter(p=>p.emailSent===true).length>=1,true);
});
test('actions are visible but safe when email is already recorded, blocked or queued',async()=>{
 for(const state of ['blocked','queued','attempting','unconfirmed','recorded']){
  const f=fixture(state);await f.refresh();
  const panel=f.all.find(e=>e.id==='teyza-manual-email-actions'),mark=f.all.find(e=>e.id==='teyza-mark-email-sent');
  assert.equal(panel.hidden,false);assert.equal(mark.disabled,true);await mark.onclick();assert.equal(f.requests.filter(r=>r.action==='mark_sent').length,0);
 }
});
test('switching to WhatsApp hides email controls without changing its state',async()=>{
 const f=fixture();await f.refresh();f.ctx.composerChannel='whatsapp';await f.refresh();
 assert.equal(f.all.find(e=>e.id==='teyza-manual-email-actions').hidden,true);
 assert.equal(f.all.find(e=>e.id==='teyza-mark-email-sent').disabled,true);
});
