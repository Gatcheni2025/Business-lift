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
  if(['send_requested','send_requested_offer','send_permitted_offer'].includes(payload.action)){state='queued';return {state};}
  if(payload.action==='mark_sent'){state='manual_review';return {state};}
  return {state,oneClickOffer,sender:serverSender,replyTo:serverSender,manualRecordState:manualRecordState??(state==='ready'?'ready':state==='manual_review'?'recorded':'locked'),whatsappNumber:null,subject:'Your request - Fixture shop',body:'Thank you for asking us to contact you by email.',previewKind:permission?'permission_request':'welcome_offer',previewSubject:permission?'Connecting with Fixture shop':'Fixture shop: Your listing is live on Teyza (+ 12 months free)',previewBody:permission?'Please reply YES or NO.':'Dear Fixture shop Team, 12 months of completely free business listing, saving R1,188. Reply Unsubscribe.'};
 },handleError(e,id){nodes[id].textContent=e.message;}});
 for(const name of ['contact-indicators.js','first-introduction-email.js','business-introduction-email.js','business-mail-one-click-ui.js'])vm.runInContext(load(name),ctx);
 return {nodes,all,requests,ctx,placements,refresh:()=>vm.runInContext('refreshTeyzaVoucherSend()',ctx),setState:s=>{state=s;},
  async tick(){const [id,fn]=timers.entries().next().value||[];if(fn){timers.delete(id);await fn();}},
  whatsappClicks:()=>waClicks,setConfirmed:v=>{confirmed=v;},confirmations,patches,waRefresh:()=>waRefresh,setServerSender:v=>{serverSender=v;},copied:()=>copied,opened};
}
test('autofilled introduction preview, genuine request confirmation, queued state and persistent acceptance lock',async()=>{
 const f=fixture(),b=f.nodes['send-disabled'];await f.refresh();
 assert.match(f.nodes['compose-subject'].value,/12 months free/);
 assert.match(f.nodes['compose-body'].value,/Reply Unsubscribe/);
 assert.match(f.nodes['compose-body'].value,/free business listing/i);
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

test('copy and manual marking are distinct actions, with a permanent staff-recorded lock',async()=>{
 const f=fixture();await f.refresh();
 const copy=f.all.find(e=>e.tag==='button'&&e.textContent==='Copy email');
 const mark=f.all.find(e=>e.tag==='button'&&e.textContent==='Mark email as sent');
 const zoho=f.all.find(e=>e.tag==='button'&&e.textContent==='Open Zoho Mail');
 assert.ok(copy&&mark&&zoho);assert.equal(copy.disabled,false);assert.equal(mark.disabled,false);assert.equal(zoho.disabled,false);
 assert.match(f.all.find(e=>e.id==='teyza-official-mail-sender').textContent,/From: Teyza SA <support@teyza\.co\.za> \| Reply-To: support@teyza\.co\.za/);
 zoho.onclick();assert.deepEqual(f.opened,[['https://mail.zoho.com/','_blank','noopener,noreferrer']]);
 await copy.onclick();assert.match(f.copied(),/Subject: Fixture shop: Your listing is live on Teyza \(\+ 12 months free\)/);
 assert.equal(f.requests.filter(r=>r.action!=='status').length,0);
 f.setConfirmed(false);await mark.onclick();assert.equal(f.requests.filter(r=>r.action==='mark_sent').length,0);
 f.setConfirmed(true);const prior=f.confirmations.length;await mark.onclick();assert.equal(f.confirmations.length,prior+1);assert.match(f.confirmations.at(-1),/support@teyza\.co\.za/);assert.deepEqual(f.patches.at(-1),{emailSent:true});assert.ok(f.waRefresh()>0);
 const records=f.requests.filter(r=>r.action==='mark_sent');
 assert.equal(records.length,1);assert.equal(records[0].subject,'Fixture shop: Your listing is live on Teyza (+ 12 months free)');
 assert.equal(records[0].sender,'support@teyza.co.za');assert.equal(records[0].attested,true);assert.equal(f.requests.filter(r=>r.action==='send_requested').length,0);
 assert.equal(mark.disabled,true);assert.equal(copy.disabled,true);assert.equal(mark.textContent,'Email sent (recorded)');
 await f.refresh();await mark.onclick();assert.equal(f.requests.filter(r=>r.action==='mark_sent').length,1);
 assert.equal(mark.disabled,true);assert.equal(f.nodes['send-disabled'].disabled,true);
 vm.runInContext("composerChannel='whatsapp'",f.ctx);await f.refresh();
 await f.nodes['send-disabled'].onclick();assert.equal(f.whatsappClicks(),1);
});
test('manual record and copy stay disabled on blocked, pending, and historical states',async()=>{
 for(const state of ['blocked','queued','attempting','accepted','confirmed_sent','unconfirmed','manual_review','locked']){
  const f=fixture(state);await f.refresh();
  const buttons=f.all.filter(e=>e.tag==='button');
  assert.equal(buttons.length,4);
  for(const b of buttons){assert.equal(b.disabled,true);await b.onclick();}
  assert.equal(f.requests.filter(r=>r.action!=='status').length,0);
 }
});

test('unverified official sender locks all email actions, including the Zoho shortcut',async()=>{
 const f=fixture();f.setServerSender('personal@example.org');await f.refresh();
 const b=f.nodes['send-disabled'];assert.equal(b.disabled,true);
 assert.match(f.nodes['compose-status'].textContent,/Official sender could not be verified/);
 for(const action of f.all.filter(e=>e.tag==='button')){assert.equal(action.disabled,true);await action.onclick();}
 assert.equal(f.opened.length,0);assert.equal(f.requests.filter(r=>r.action!=='status').length,0);
});

test('missing email displays latest draft and allows actual manual recording but never direct sending',async()=>{
 const f=fixture('ready',{missing:true});await f.refresh();
 const copy=f.all.find(e=>e.textContent==='Copy email'),mark=f.all.find(e=>e.textContent==='Mark email as sent'),zoho=f.all.find(e=>e.textContent==='Open Zoho Mail');
 assert.match(f.nodes['compose-body'].value,/Fixture shop Team/);
 assert.match(f.nodes['compose-body'].value,/Fixture area/);
 assert.match(f.nodes['compose-body'].value,/R1,188/);
 assert.equal(copy.disabled,false);assert.equal(mark.disabled,true);assert.equal(zoho.disabled,false);
 f.nodes['compose-to'].value='external@example.org';f.nodes['compose-to'].listeners.input();assert.equal(mark.disabled,false);
 f.setConfirmed(false);await copy.onclick();assert.equal(f.copied(),'');
 f.setConfirmed(true);await copy.onclick();assert.match(f.copied(),/R1,188/);
 f.setConfirmed(false);await mark.onclick();assert.equal(f.requests.length,0);
});
test('missing address does not enable copying for opted-out or previously contacted business',async()=>{
 for(const action of ['opt_out','email_sent']){
  const f=fixture('ready',{missing:true,actions:[action]});await f.refresh();assert.equal(f.all.find(e=>e.textContent==='Copy email').disabled,true);
 }
});
test('permission-only contact displays new offer for internal review and copies separate permission request',async()=>{
 const f=fixture('ready',{permission:true});await f.refresh();
 assert.match(f.nodes['compose-body'].value,/R1,188/);
 const p=f.all.find(e=>e.textContent==='Copy permission request');
 assert.equal(p.hidden,false);assert.equal(p.disabled,false);await p.onclick();assert.match(f.copied(),/Connecting with Fixture shop/);assert.doesNotMatch(f.copied(),/R1,188/);
 const copy=f.all.find(e=>e.textContent==='Copy email');f.setConfirmed(false);await copy.onclick();assert.doesNotMatch(f.copied(),/R1,188/);
 f.setConfirmed(true);await copy.onclick();assert.match(f.copied(),/R1,188/);
 await p.onclick();
 const mark=f.all.find(e=>e.textContent==='Mark email as sent');await mark.onclick();assert.equal(f.requests.find(x=>x.action==='mark_sent').subject,'Connecting with Fixture shop');
});

test('changed recipient after a successful lookup cannot copy or record as an authorized address',async()=>{
 const f=fixture();await f.refresh();f.nodes['compose-to'].value='different@example.org';
 const copy=f.all.find(e=>e.textContent==='Copy email'),mark=f.all.find(e=>e.textContent==='Mark email as sent');
 await copy.onclick();await mark.onclick();assert.equal(f.copied(),'');assert.equal(f.requests.filter(x=>x.action!=='status').length,0);
});

test('copy works for a selected missing-email contact even if legacy activity history is absent',async()=>{
 const f=fixture('ready',{missing:true});delete f.ctx.currentContact.state.actions;await f.refresh();
 const copy=f.all.find(e=>e.textContent==='Copy email'),mark=f.all.find(e=>e.textContent==='Mark email as sent');
 assert.equal(copy.disabled,false);await copy.onclick();assert.match(f.copied(),/R1,188/);assert.equal(mark.disabled,true);assert.equal(f.requests.length,0);
});
test('unavailable email lookup permits internal draft copy but not sending or recording',async()=>{
 const f=fixture('unavailable');await f.refresh();
 const copy=f.all.find(e=>e.textContent==='Copy email');assert.equal(copy.disabled,false);
 await copy.onclick();assert.match(f.copied(),/R1,188/);
 assert.equal(f.all.find(e=>e.textContent==='Mark email as sent').disabled,true);
 assert.equal(f.requests.filter(x=>x.action!=='status').length,0);
});

test('record actual independently verified missing directory recipient, never send',async()=>{
 const f=fixture('ready',{missing:true});await f.refresh();
 const mark=f.all.find(e=>e.textContent==='Mark email as sent');assert.equal(mark.disabled,true);
 f.nodes['compose-to'].value='external@example.org';f.nodes['compose-to'].listeners.input();assert.equal(mark.disabled,false);
 const count=f.confirmations.length;await mark.onclick();assert.equal(f.confirmations.length,count+1);const records=f.requests.filter(x=>x.action==='mark_sent');
 assert.equal(records.length,1);assert.equal(records[0].recipient,'external@example.org');assert.equal(records[0].externalRecipient,true);assert.equal(records[0].sender,'support@teyza.co.za');
 assert.equal(f.requests.filter(x=>x.action==='send_requested').length,0);assert.equal(mark.disabled,true);
 await mark.onclick();assert.equal(f.requests.filter(x=>x.action==='mark_sent').length,1);
});

test('email success does not requery status, clear the selection, or set WhatsApp sent',async()=>{
 const f=fixture();await f.refresh();const selected=f.ctx.currentContact;
 const mark=f.all.find(e=>e.textContent==='Mark email as sent');
 await mark.onclick();
 assert.equal(f.requests.filter(x=>x.action==='status').length,1);
 assert.equal(f.ctx.currentContact,selected);assert.equal(f.ctx.composerChannel,'email');
 assert.ok(f.patches.length>0);assert.ok(f.patches.every(x=>x.emailSent===true&&x.whatsappSent===undefined));
 assert.equal(f.waRefresh(),1);
});

test('fresh browser restores saved email before any missing-recipient or stale status checks',async()=>{
 for(const options of [{missing:true,channelStatus:{emailSent:true,whatsappSent:false}},{channelStatus:{emailSent:true,whatsappSent:false}},{missing:true,actions:['email_sent']},{missing:true,entryStatus:{emailSent:true,whatsappSent:false}}]){
  const f=fixture('unavailable',options);await f.refresh();
  const mark=f.all.find(e=>e.textContent==='Email sent (recorded)');
  assert.ok(mark);assert.equal(mark.disabled,true);assert.equal(f.nodes['send-disabled'].textContent,'Email sent');
  assert.match(f.nodes['compose-status'].textContent,/saved communication record has been restored/);
  assert.equal(f.requests.length,0);assert.equal(f.ctx.currentContact.teyzaEmailRecorded,true);
  assert.ok(f.patches.every(x=>x.emailSent===true&&x.whatsappSent===undefined));
  await mark.onclick();assert.equal(f.requests.length,0);
 }
});
test('server manual ledger confirmation wins over unrelated locked mail-worker status',async()=>{
 const f=fixture('locked',{manualRecordState:'recorded'});await f.refresh();
 assert.equal(f.nodes['send-disabled'].textContent,'Email sent');assert.equal(f.all.find(e=>e.textContent==='Email sent (recorded)').disabled,true);
 assert.equal(f.requests.filter(x=>x.action==='status').length,1);
});
test('an unavailable or duplicate-address lock alone never becomes a saved sent record',async()=>{
 for(const state of ['unavailable','locked','unconfirmed','accepted','queued']){
  const f=fixture(state);await f.refresh();assert.notEqual(f.nodes['send-disabled'].textContent,'Email sent');assert.equal(f.patches.length,0);
 }
 const f=fixture('ready',{channelStatus:{emailSent:false,whatsappSent:true}});await f.refresh();
 assert.equal(f.all.find(e=>e.textContent==='Mark email as sent').disabled,false);
});

test('send directly is visible and confirms exact requested listing offer once',async()=>{
 const f=fixture();const b=f.nodes['send-disabled'];b.hidden=true;await f.refresh();assert.equal(b.hidden,false);
 const purpose=f.all.find(e=>e.id==='teyza-email-purpose'),check=f.all.find(e=>e.type==='checkbox'),request=f.all.find(e=>e.type==='text');
 purpose.value='offer';purpose.listeners.change();assert.equal(b.disabled,true);
 assert.match(f.nodes['compose-body'].value,/free business listing/);
 check.checked=true;check.listeners.change();request.value='Owner asked for the listing offer in an email';request.listeners.input();
 assert.equal(b.disabled,false);
 f.setConfirmed(false);await b.onclick();assert.equal(f.requests.filter(r=>r.action.startsWith('send_requested')).length,0);
 f.setConfirmed(true);await b.onclick();
 assert.equal(f.requests.filter(r=>r.action==='send_requested_offer').length,1);
 assert.equal(b.disabled,true);assert.equal(b.textContent,'Email queued');
 f.setState('confirmed_sent');await f.tick();assert.equal(b.textContent,'Email sent');assert.deepEqual(f.patches.at(-1),{emailSent:true});
});
test('unverified offer permission does not enable sending the listing offer',async()=>{
 const f=fixture('ready',{permission:true});await f.refresh();
 const purpose=f.all.find(e=>e.id==='teyza-email-purpose');
 assert.equal(purpose.children.find(e=>e.value==='offer').disabled,true);
 purpose.value='offer';purpose.listeners.change();assert.equal(purpose.value,'reply');
 assert.equal(f.requests.filter(r=>r.action!=='status').length,0);
});

test('required controls and accessible disabled explanation appear immediately before Send email without inline styles',async()=>{
 const f=fixture(),b=f.nodes['send-disabled'];await f.refresh();
 const panel=f.all.find(e=>e.id==='teyza-requested-correspondence'),hint=f.all.find(e=>e.id==='teyza-send-email-hint');
 assert.deepEqual(f.placements,[panel,hint]);assert.equal(panel.hidden,false);assert.equal(hint.hidden,false);
 assert.equal(panel.className,'notice info');
 assert.match(hint.textContent,/enter the genuine request reference.*tick the confirmation/);
 assert.equal(b.disabled,true);
 const purpose=f.all.find(e=>e.id==='teyza-email-purpose'),check=f.all.find(e=>e.id==='teyza-email-request-confirmed'),request=f.all.find(e=>e.id==='teyza-email-request-reference');
 purpose.value='offer';purpose.listeners.change();assert.match(f.nodes['compose-subject'].value,/12 months free/);
 request.value='Genuine request reference';request.listeners.input();assert.equal(b.disabled,true);
 check.checked=true;check.listeners.change();assert.equal(b.disabled,false);assert.match(hint.textContent,/Ready to send the reviewed listing offer/);
 f.nodes['compose-to'].value='other@example.org';f.nodes['compose-to'].listeners.input();assert.equal(b.disabled,true);assert.match(hint.textContent,/verified business recipient/);
 assert.doesNotMatch(load('business-mail-one-click-ui.js'),/\.style\./);
 vm.runInContext("composerChannel='whatsapp'",f.ctx);await f.refresh();assert.equal(panel.hidden,true);assert.equal(hint.hidden,true);
});
test('locked or unverified transport displays reason beside Send email and never submits',async()=>{
 for(const [initial,reason] of [['blocked',/blocked/],['unconfirmed',/uncertain/],['queued',/queued/],['manual_review',/already recorded/]]){
  const f=fixture(initial),b=f.nodes['send-disabled'];await f.refresh();
  assert.equal(f.all.find(e=>e.id==='teyza-requested-correspondence').hidden,true);
  assert.match(f.all.find(e=>e.id==='teyza-send-email-hint').textContent,reason);
  assert.equal(b.disabled,true);await b.onclick();assert.equal(f.requests.filter(r=>r.action!=='status').length,0);
 }
});

test('verified listing offer enables one-click sending without form or popup',async()=>{
 const f=fixture('ready',{oneClickOffer:true}),b=f.nodes['send-disabled'];await f.refresh();
 assert.equal(b.disabled,false);assert.equal(f.all.find(e=>e.id==='teyza-requested-correspondence').hidden,true);assert.equal(f.all.find(e=>e.id==='teyza-manual-email-actions').hidden,true);
 f.setConfirmed(false);await b.onclick();assert.equal(f.confirmations.length,0);
 const req=f.requests.filter(r=>r.action==='send_permitted_offer');assert.equal(req.length,1);assert.deepEqual(Object.keys(req[0]).sort(),['action','placeId','recipient']);
 assert.equal(b.textContent,'Email queued');assert.equal(b.disabled,true);await b.onclick();assert.equal(f.requests.filter(r=>r.action==='send_permitted_offer').length,1);
 f.setState('confirmed_sent');await f.tick();assert.equal(b.textContent,'Email sent');assert.equal(b.disabled,true);
});
test('directory address without stored permission never enables one-click',async()=>{
 const f=fixture('ready',{permission:true,oneClickOffer:false});await f.refresh();assert.equal(f.nodes['send-disabled'].disabled,true);await f.nodes['send-disabled'].onclick();assert.equal(f.requests.filter(r=>r.action==='send_permitted_offer').length,0);
});
