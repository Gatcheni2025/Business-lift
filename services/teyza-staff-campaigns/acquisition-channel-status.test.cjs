'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {annotateSearch,statusForEntry}=require('./acquisition-channel-status.cjs');
const entries=['none','email','whatsapp','done','opt'].map(placeId=>({placeId,province:'Gauteng',name:placeId}));
const empty={emailSent:false,whatsappSent:false,optOut:false};
const flags={none:empty,email:{...empty,emailSent:true},whatsapp:{...empty,whatsappSent:true},done:{...empty,emailSent:true,whatsappSent:true},opt:{...empty,optOut:true}};
test('server only returns incomplete unblocked entries, preserves pagination and never exports recipient addresses',async()=>{
 const calls=[];const db={async query(q,args){calls.push({q,args});return {rows:[{r:flags}]};}};
 const r=await annotateSearch(db,'token',{entries,nextCursor:'next',hasMore:true});
 assert.deepEqual(r.entries.map(e=>e.placeId),['none','email','whatsapp']);
 assert.equal(r.nextCursor,'next');assert.equal(r.hasMore,true);assert.equal(calls.length,1);
 assert.match(calls[0].q,/acquisition_channel_status_v1/);assert.equal(calls[0].args[0].length,32);
 assert.deepEqual(JSON.parse(calls[0].args[1]),entries.map(({placeId,province})=>({placeId,province})));
 assert.equal((await statusForEntry(db,'token',entries[1])).emailSent,true);
 const result=await annotateSearch(db,'token',{entries:entries.slice(3),nextCursor:'further',hasMore:true});
 assert.deepEqual(result.entries,[]);assert.equal(result.nextCursor,'further');
 await assert.rejects(annotateSearch({query:async()=>({rows:[{r:{}}]})},'token',{entries}));
});
test('both row shortcuts, immediate partial labels and final suppression on actual saved status',()=>{
 const node=()=>({dataset:{},children:[],hidden:false,disabled:false,textContent:'',classList:{toggle(){}},append(...nodes){for(const n of nodes){n.parentNode=this;this.children.push(n);}},remove(){if(this.parentNode){this.parentNode.children=this.parentNode.children.filter(x=>x!==this);this.parentNode=null;}},querySelectorAll(){return this.children;}});
 const nodes={results:node(),next:node(),'search-status':node()},opened=[];
 const ctx=vm.createContext({document:{createElement:node},$:id=>nodes[id],viewedContacts:new Set(),currentContact:null,openContact(...args){opened.push(args);}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'acquisition-channel-ui.js'),'utf8'),ctx);
 for(const e of entries){const tr=node(),td=node(),btn=node();ctx.args=[{...e,channelStatus:flags[e.placeId]},tr,td,btn];vm.runInContext('teyzaAcquisitionRow(...args)',ctx);}
 assert.equal(nodes.results.children.length,3);
 const [first,second,third]=nodes.results.children;const [a,mail,wa]=first.children[0].children;
 assert.equal(a.textContent,'View contact');assert.equal(mail.textContent,'Send email');assert.equal(wa.textContent,'Send WhatsApp');
 wa.onclick();assert.equal(opened[0][3],'whatsapp');
 assert.equal(second.children[0].children[0].textContent,'Email sent');assert.equal(second.children[0].children[1].hidden,true);
 assert.equal(third.children[0].children[0].textContent,'WhatsApp only sent');assert.equal(third.children[0].children[2].hidden,true);
 vm.runInContext("teyzaSyncAcquisitionStatus('none',{emailSent:true})",ctx);assert.equal(a.textContent,'Email sent');assert.equal(mail.hidden,true);assert.equal(wa.hidden,false);assert.equal(wa.disabled,false);assert.equal(nodes.results.children.length,3);
 a.onclick();assert.equal(opened.at(-1)[3],'whatsapp');assert.equal(opened.at(-1)[0].channelStatus.emailSent,true);assert.equal(opened.at(-1)[0].channelStatus.whatsappSent,false);
 wa.onclick();assert.equal(opened.at(-1)[3],'whatsapp');
 vm.runInContext("teyzaSyncAcquisitionStatus('none',{whatsappSent:true})",ctx);assert.equal(a.textContent,'Email and WhatsApp sent');assert.equal(nodes.results.children.length,2);
 vm.runInContext("teyzaSyncAcquisitionStatus('email',{optOut:true})",ctx);assert.equal(nodes.results.children.length,1);
});
