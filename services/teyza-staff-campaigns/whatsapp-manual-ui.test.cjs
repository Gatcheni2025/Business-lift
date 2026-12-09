'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'whatsapp-manual-ui.js'),'utf8');
function fixture({actions=['whatsapp_consent'],other=false,channel='whatsapp',response=true,detailsFail=false,fail=false}={}){
 const nodes=[],requests=[],placeId='ovt_'+'9'.repeat(64),entry={placeId,name:'Fixture business'},c={placeId,entry,state:{entry,actions:[...actions],trackedByOther:other}};
 let answer='9 Dec 2026 16:25 SAST',ledger=[...actions],renders=0,refreshes=0;
 const doc={createElement(tag){const el={tag,style:{},children:[],disabled:false,textContent:'',append(...a){this.children.push(...a);},setAttribute(){},before(){}};nodes.push(el);return el;}};
 const status=doc.createElement('p'),ctx=vm.createContext({document:doc,$:()=>status,currentContact:c,contactGeneration:1,generation:1,composerChannel:channel,prompt(){return answer;},
 async api(route,data){requests.push({route,data:JSON.parse(JSON.stringify(data))});
  if(route==='operations/event'){
   if(fail)throw Error('Request failed');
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
 return {c,ctx,button,panel,status,requests,refresh,setAnswer(v){answer=v;},renders:()=>renders,refreshes:()=>refreshes};
}
test('record actual WhatsApp message once through the existing operations ledger',async()=>{
 const f=fixture();f.refresh();assert.equal(f.button.disabled,false);assert.equal(f.panel.style.display,'block');
 await f.button.onclick();assert.equal(f.button.disabled,true);assert.equal(f.button.textContent,'WhatsApp sent (recorded)');
 assert.deepEqual(f.requests[0],{route:'operations/event',data:{placeId:f.c.placeId,action:'whatsapp_sent',evidence:'9 Dec 2026 16:25 SAST',attested:true}});
 assert.equal(f.requests.filter(r=>r.route==='operations/event').length,1);
 assert.ok(f.c.state.actions.includes('whatsapp_sent'));assert.equal(f.renders(),1);
 await f.button.onclick();assert.equal(f.requests.filter(r=>r.route==='operations/event').length,1);
 assert.ok(f.requests.every(r=>r.route.startsWith('operations/')));
 f.ctx.composerChannel='email';f.refresh();assert.equal(f.panel.style.display,'none');
 f.ctx.composerChannel='whatsapp';f.refresh();assert.equal(f.button.disabled,true);
});
test('existing consent, opt-out, ownership and previous sent record are respected',async()=>{
 for(const opts of [{actions:[]},{actions:['whatsapp_consent','opt_out']},{actions:['whatsapp_consent','whatsapp_sent']},{other:true},{channel:'email'}]){
  const f=fixture(opts);f.refresh();assert.equal(f.button.disabled,true);await f.button.onclick();assert.equal(f.requests.length,0);
 }
});
test('cancel and invalid evidence do not record an activity',async()=>{
 for(const answer of [null,'','x','bad\nreference','a'.repeat(161)]){
  const f=fixture();f.refresh();f.setAnswer(answer);await f.button.onclick();assert.equal(f.requests.length,0);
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
