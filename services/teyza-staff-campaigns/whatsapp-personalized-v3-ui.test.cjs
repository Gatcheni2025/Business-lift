'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'whatsapp-personalized-v3-ui.js'),'utf8');
function fixture({actions=['whatsapp_consent'],other=false,channel='whatsapp',response=true,detailsFail=false,fail=false,permissionResponse=true,number='+27 31 555 0123',verified=true}={}){
 const nodes=[],requests=[],placeId='ovt_'+'9'.repeat(64),entry={placeId,name:'Fixture business',area:'Fixture Area'},c={placeId,entry,info:{whatsappNumber:number,whatsappVerified:verified},state:{entry,consultantName:'Zanele Ndlovu',actions:[...actions],trackedByOther:other}};
 let confirmations=[],ledger=[...actions],renders=0,refreshes=0,copied='',confirmed=true;const opened=[];
 const doc={createElement(tag){const el={tag,style:{},children:[],disabled:false,textContent:'',append(...a){this.children.push(...a);},setAttribute(){},before(){}};nodes.push(el);return el;}};
 const status=doc.createElement('p'),body=doc.createElement('textarea'),main=doc.createElement('button'),ctx=vm.createContext({document:doc,$:id=>({'compose-status':status,'compose-body':body,'send-disabled':main}[id]),currentContact:c,contactGeneration:1,generation:1,composerChannel:channel,prompt(){throw Error('Unexpected text-entry prompt');},confirm(message){confirmations.push(message);return confirmed;},navigator:{clipboard:{async writeText(v){copied=v;}}},open(...args){opened.push(args);},
 async api(route,data){requests.push({route,data:JSON.parse(JSON.stringify(data))});
  if(route==='operations/event'){
   if(fail)throw Error('Request failed');
   if(data.action==='whatsapp_consent'){if(permissionResponse===true){ledger.push('whatsapp_consent');return {recorded:true};}if(permissionResponse==='ambiguous'){ledger.push('whatsapp_consent');throw Error('Connection interrupted');}return {recorded:false};}
   if(response===true){ledger.push('whatsapp_sent');return {recorded:true};}
   if(response==='ambiguous'){ledger.push('whatsapp_sent');throw Error('Connection interrupted');}
   return {recorded:false};
  }
  assert.equal(route,'operations/details');if(detailsFail)throw Error('Status unavailable');return {entry,actions:[...ledger],trackedByOther:other};
 },renderContactState(){renders++;},async refreshTeyzaVoucherSend(){refreshes++;}});
 vm.runInContext(source,ctx);
 const refresh=()=>vm.runInContext('refreshTeyzaWhatsAppSent()',ctx);
 const button=nodes.find(e=>e.id==='teyza-mark-whatsapp-sent');
 const panel=nodes.find(e=>e.id==='teyza-whatsapp-manual-actions');
 const copy=nodes.find(e=>e.id==='teyza-copy-whatsapp');
 return {c,ctx,button,copy,panel,status,body,main,requests,refresh,open:()=>vm.runInContext('refreshTeyzaWhatsAppSent.open()',ctx),copied:()=>copied,opened,setConfirmed(v){confirmed=v;},confirmations,renders:()=>renders,refreshes:()=>refreshes};
}
test('record actual WhatsApp message once through the existing operations ledger',async()=>{
 const f=fixture();f.refresh();assert.equal(f.button.disabled,false);assert.equal(f.panel.style.display,'block');
 await f.button.onclick();assert.equal(f.button.disabled,true);assert.equal(f.button.textContent,'WhatsApp sent (recorded)');
 assert.equal(f.confirmations.length,1);assert.match(f.confirmations[0],/genuine permission was obtained before sending/);
 assert.deepEqual(f.requests[0],{route:'operations/event',data:{placeId:f.c.placeId,action:'whatsapp_sent',evidence:'Staff attestation: actual sent chat checked in official Teyza account; supporting evidence retained separately.',attested:true}});
 assert.equal(f.requests.filter(r=>r.route==='operations/event').length,1);
 assert.ok(f.c.state.actions.includes('whatsapp_sent'));assert.equal(f.renders(),1);
 await f.button.onclick();assert.equal(f.requests.filter(r=>r.route==='operations/event').length,1);
 assert.ok(f.requests.every(r=>r.route.startsWith('operations/')));
 f.ctx.composerChannel='email';f.refresh();assert.equal(f.panel.style.display,'block');
 f.ctx.composerChannel='whatsapp';f.refresh();assert.equal(f.button.disabled,true);
});
test('existing consent, opt-out, ownership and previous sent record are respected',async()=>{
 for(const opts of [{actions:['whatsapp_consent','opt_out']},{actions:['whatsapp_consent','whatsapp_sent']},{other:true}]){
  const f=fixture(opts);f.refresh();assert.equal(f.button.disabled,true);await f.button.onclick();assert.equal(f.requests.length,0);
 }
});
test('cancel records nothing with or without existing consent',async()=>{
 for(const actions of [[],['whatsapp_consent']]){
  const f=fixture({actions});f.refresh();f.setConfirmed(false);await f.button.onclick();
  assert.equal(f.confirmations.length,1);assert.equal(f.requests.length,0);
 }
});
test('ambiguous response reconciles without sending or retrying',async()=>{
 const f=fixture({response:'ambiguous'});f.refresh();await f.button.onclick();assert.equal(f.button.disabled,true);assert.equal(f.button.textContent,'WhatsApp sent (recorded)');
 assert.equal(f.requests.filter(r=>r.route==='operations/event').length,1);
});
test('unknown status stays locked, rather than claiming a sent message',async()=>{
 const f=fixture({fail:true,detailsFail:true});f.refresh();await f.button.onclick();assert.equal(f.button.disabled,true);assert.equal(f.button.textContent,'Mark WhatsApp as sent');assert.match(f.status.textContent,/Could not verify/);
 await f.button.onclick();assert.equal(f.requests.filter(r=>r.route==='operations/event').length,1);
});

test('personalized approved offer is copied and a verified WhatsApp chat opens without sending or recording',async()=>{
 const f=fixture();f.refresh();
 assert.match(f.body.value,/Hi Fixture business team/);
 assert.match(f.body.value,/Fixture Area/);assert.match(f.body.value,/this is Zanele from/);
 assert.match(f.body.value,/our \*Fixture Area\* local directory/);assert.match(f.body.value,/assistance with your business in \*Fixture Area\*/);assert.doesNotMatch(f.body.value,/growing demand|local support team in|reaching out once/i);
 assert.match(f.body.value,/12-month free listing voucher/);assert.match(f.body.value,/subject to eligibility, approval, and voucher redemption/);
 assert.match(f.body.value,/Google Play Store/);assert.match(f.body.value,/Apple App Store/);assert.doesNotMatch(f.body.value,/https:\/\//);
 assert.match(f.body.value,/12-month free listing voucher\* during business registration/);assert.match(f.body.value,/R99\/month/);assert.match(f.body.value,/Optional selling and advertising are separate paid services/);assert.match(f.body.value,/official business registration link/);assert.doesNotMatch(f.body.value,/\bDONE\b/);assert.match(f.body.value,/Reply YES.*reply STOP/);
 assert.equal(f.main.disabled,false);assert.equal(f.copy.disabled,false);
 await f.copy.onclick();assert.equal(f.copied(),f.body.value);f.open();
 assert.equal(f.opened.length,1);const [url,target,flags]=f.opened[0];
 assert.equal(new URL(url).protocol,'whatsapp:');assert.equal(new URL(url).hostname,'send');assert.equal(new URL(url).searchParams.get('phone'),'27315550123');
 assert.equal(new URL(url).searchParams.get('text'),f.body.value);
 assert.equal(target,'_blank');assert.equal(flags,'noopener,noreferrer');assert.equal(f.requests.length,0);
});
test('opt-out, sent records and other ownership keep copying and chat locked',async()=>{
 for(const opts of [{actions:['whatsapp_consent','opt_out']},{actions:['whatsapp_consent','whatsapp_sent']},{other:true}]){
  const f=fixture(opts);f.refresh();assert.match(f.body.value,/12-month free listing voucher/);assert.equal(f.main.disabled,true);assert.equal(f.copy.disabled,true);
  await f.copy.onclick();f.open();assert.equal(f.opened.length,0);assert.equal(f.copied(),'');assert.equal(f.requests.length,0);
 }
});
test('missing consent permits internal copy but requires actual permission before sent recording',async()=>{
 const f=fixture({actions:[]});f.refresh();assert.equal(f.copy.disabled,false);assert.equal(f.main.disabled,true);assert.equal(f.button.disabled,false);
 f.setConfirmed(false);await f.copy.onclick();assert.equal(f.copied(),'');
 f.setConfirmed(true);await f.copy.onclick();assert.match(f.copied(),/12-month free listing voucher/);
 f.open();f.setConfirmed(false);await f.button.onclick();assert.equal(f.opened.length,0);assert.equal(f.requests.length,0);
});
test('generic telephone and unverified or malformed WhatsApp numbers cannot open a chat',()=>{
 for(const opts of [{verified:false},{number:null},{number:'https://example.org'},{number:'abc'}]){
  const f=fixture(opts);f.c.info.phone='+27315550123';f.refresh();assert.equal(f.main.disabled,true);f.open();assert.equal(f.opened.length,0);
 }
 const f=fixture({number:'031 555 0123'});f.refresh();f.open();assert.equal(new URL(f.opened[0][0]).searchParams.get('phone'),'27315550123');
});

test('WhatsApp has its own preview and tracking controls in the email composer',async()=>{
 const f=fixture({channel:'email'});f.body.value='Keep email body unchanged';f.refresh();
 assert.equal(f.panel.style.display,'block');assert.equal(f.body.value,'Keep email body unchanged');
 const preview=f.panel.children.find(e=>e.id==='teyza-whatsapp-preview');assert.match(preview.value,/12-month free listing voucher/);
 const open=f.panel.children.find(e=>e.id==='teyza-open-whatsapp');assert.equal(open.disabled,false);
 await f.copy.onclick();assert.match(f.copied(),/12-month free listing voucher/);open.onclick();assert.equal(f.opened.length,1);
 await f.button.onclick();assert.equal(f.requests.filter(r=>r.route==='operations/event').length,1);
 assert.equal(f.body.value,'Keep email body unchanged');
});
test('missing WhatsApp number is visible but cannot open a chat',()=>{
 const f=fixture({channel:'email',number:null,verified:false,actions:[]});f.refresh();
 assert.equal(f.panel.style.display,'block');assert.equal(f.button.disabled,false);assert.equal(f.copy.disabled,false);f.open();assert.equal(f.opened.length,0);
});

test('explicit web fallback opens documented prefilled link without sending or recording',()=>{
 const f=fixture({channel:'email'});f.refresh();const web=f.panel.children.find(e=>e.id==='teyza-open-whatsapp-web');assert.equal(web.disabled,false);web.onclick();
 const url=new URL(f.opened[0][0]);assert.equal(url.origin,'https://wa.me');assert.equal(url.pathname,'/27315550123');assert.match(url.searchParams.get('text'),/12-month free listing voucher/);assert.equal(f.requests.length,0);
});

test('one confirmation attests genuine prior permission and actual sent record, no direct sending',async()=>{
 const f=fixture({actions:[],number:null,verified:false});f.refresh();assert.equal(f.button.disabled,false);assert.equal(f.main.disabled,true);
 await f.button.onclick();
 assert.equal(f.confirmations.length,1);assert.match(f.confirmations[0],/supporting evidence is retained/);
 assert.deepEqual(f.requests.filter(x=>x.route==='operations/event').map(x=>x.data.action),['whatsapp_consent','whatsapp_sent']);
 assert.equal(f.requests[0].data.evidence,'Staff attestation: genuine prior WhatsApp permission checked; supporting evidence retained separately.');
 assert.equal(f.requests[2].data.evidence,'Staff attestation: actual sent chat checked in official Teyza account; supporting evidence retained separately.');
 assert.ok(f.requests.every(x=>x.route.startsWith('operations/')));
 assert.equal(f.button.textContent,'WhatsApp sent (recorded)');assert.equal(f.button.disabled,true);
 await f.button.onclick();assert.equal(f.requests.filter(x=>x.route==='operations/event').length,2);
});
test('permission failure or ambiguous consent response never records a send or retries',async()=>{
 for(const response of [false,'ambiguous']){
  const f=fixture({actions:[],permissionResponse:response});f.refresh();await f.button.onclick();
  assert.deepEqual(f.requests.filter(x=>x.route==='operations/event').map(x=>x.data.action),['whatsapp_consent']);
  assert.ok(!f.c.state.actions.includes('whatsapp_sent'));
 }
});

test('recorded email does not disable or close the independent WhatsApp panel',async()=>{
 const f=fixture({channel:'email'});f.c.state.channelStatus={emailSent:true,whatsappSent:false,optOut:false};f.c.teyzaEmailRecorded=true;
 f.refresh();assert.equal(f.panel.style.display,'block');assert.equal(f.button.disabled,false);assert.equal(f.copy.disabled,false);
 assert.equal(f.panel.children.find(e=>e.id==='teyza-open-whatsapp').disabled,false);
 await f.button.onclick();assert.equal(f.button.textContent,'WhatsApp sent (recorded)');
 assert.equal(f.requests.filter(r=>r.route==='operations/event').length,1);
});

test('personalized WhatsApp template sanitizes untrusted directory labels and keeps consent controls',()=>{
 const f=fixture({actions:[]});f.c.state.entry.name='Fixture*\r\nShop';f.c.state.entry.area='Area\u202e';f.refresh();
 assert.match(f.body.value,/Hi Fixture Shop team/);assert.doesNotMatch(f.body.value,/\u202e/);assert.equal(f.main.disabled,true);assert.equal(f.requests.length,0);
});
