'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {annotateSearch,contactReview}=require('./acquisition-view-status.cjs');
const empty={emailSent:false,whatsappSent:false,optOut:false,noContact:false,viewed:false};
const entry={placeId:'ovt_'+'a'.repeat(64),province:'Gauteng',area:'Alexandra'};
test('search does not write views and preserves existing suppression and cursor',async()=>{
 let calls=[];
 const db={query:async(q,args)=>{calls.push(q);return {rows:[{r:{[entry.placeId]:empty}}]};}};
 const r=await annotateSearch(db,'token',{entries:[entry],nextCursor:'next',hasMore:true});
 assert.equal(r.entries[0].channelStatus.viewed,false);assert.equal(r.nextCursor,'next');
 assert.equal(calls.length,1);assert.match(calls[0],/acquisition_view_status_v1/);
});
test('successful authorized contact response records view, no send or consent',async()=>{
 let calls=[];
 const db={query:async(q,args)=>{calls.push([q,args]);return {rows:[{r:q.includes('mark_viewed')?{...empty,viewed:true}:{[entry.placeId]:empty}}]};}};
 const state={entry};
 const r=await contactReview(db,'token',entry,state,{contacts:{email:null,whatsapp:null}});
 assert.equal(r.channelStatus.viewed,true);assert.equal(r.channelStatus.emailSent,false);assert.equal(r.channelStatus.whatsappSent,false);
 assert.equal(calls.length,2);assert.deepEqual(calls[1][1].slice(1),[entry.placeId,'Gauteng','Alexandra']);
 calls=[];await contactReview(db,'token',entry,state,{});assert.equal(calls.length,1);
 await assert.rejects(contactReview(db,'token',entry,{entry:{placeId:'other'}},{contacts:{}}));
});
function node(){return {dataset:{},children:[],hidden:false,disabled:false,textContent:'',classList:{toggle(){}},append(...ns){for(const n of ns){if(n.parentNode)n.remove();n.parentNode=this;this.children.push(n);}},remove(){if(this.parentNode){this.parentNode.children=this.parentNode.children.filter(x=>x!==this);this.parentNode=null;}},querySelectorAll(){return this.children;}};}
test('groups untouched and viewed by area, moves a viewed row, preserves send controls',()=>{
 const nodes={results:node(),next:node(),'search-status':node()},tasks=[],opened=[];
 const ctx=vm.createContext({document:{createElement:node},$:id=>nodes[id],queueMicrotask:f=>tasks.push(f),viewedContacts:new Set(),currentContact:null,openContact(...a){opened.push(a);}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'acquisition-view-ui.js'),'utf8'),ctx);
 for(const [id,area,flags] of [['a','Alexandra',empty],['b','Soweto',empty],['c','Alexandra',{...empty,viewed:true}],['d','Soweto',{...empty,emailSent:true,viewed:true}]]){
  ctx.args=[{placeId:id,province:'Gauteng',area,channelStatus:flags},node(),node(),node()];
  vm.runInContext('teyzaAcquisitionRow(...args)',ctx);
 }
 const flush=()=>{while(tasks.length)tasks.shift()();};flush();
 const headings=()=>nodes.results.children.filter(r=>r.dataset.teyzaViewGroup).map(r=>r.children[0].textContent);
 assert.deepEqual(headings(),['Not yet viewed — Alexandra, Gauteng (1 on this page)','Not yet viewed — Soweto, Gauteng (1 on this page)','Viewed / previously worked — Alexandra, Gauteng (1 on this page)','Viewed / previously worked — Soweto, Gauteng (1 on this page)']);
 vm.runInContext("teyzaSyncAcquisitionStatus('a',{viewed:true})",ctx);flush();
 assert.equal(headings().length,3);assert.match(headings()[1],/Alexandra.*2 on this page/);
 const a=nodes.results.children.find(r=>r.dataset.teyzaPlaceId==='a'),buttons=a.children[0].children;
 assert.equal(buttons[0].textContent,'Contact viewed');assert.equal(buttons[1].disabled,false);assert.equal(buttons[2].disabled,false);
 vm.runInContext("teyzaSyncAcquisitionStatus('a',{emailSent:true,whatsappSent:true})",ctx);flush();
 assert.equal(nodes.results.children.some(r=>r.dataset.teyzaPlaceId==='a'),false);
 assert.match(nodes['search-status'].textContent,/3 listings/);
});
