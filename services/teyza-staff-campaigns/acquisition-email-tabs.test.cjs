'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const empty={emailSent:false,whatsappSent:false,optOut:false,noContact:false,viewed:false};
function node(){return {dataset:{},children:[],attrs:{},hidden:false,disabled:false,textContent:'',classList:{toggle(){}},setAttribute(k,v){this.attrs[k]=v;},append(...ns){for(const n of ns){if(n.parentNode)n.remove();n.parentNode=this;this.children.push(n);}},before(n){if(this.parentNode)this.parentNode.append(n);},remove(){if(this.parentNode){this.parentNode.children=this.parentNode.children.filter(x=>x!==this);this.parentNode=null;}},querySelectorAll(){return this.children;}};}
test('Untouched Emails is independent of viewed and WhatsApp sent; real recorded email removes it immediately',()=>{
 const tasks=[],opened=[],parent=node(),table=node(),results=node(),nodes={results,next:node(),'search-status':node()};parent.append(table);table.append(results);results.closest=()=>table;
 const ctx=vm.createContext({document:{createElement:node},$:id=>nodes[id],queueMicrotask:f=>tasks.push(f),viewedContacts:new Set(),currentContact:null,openContact(...a){opened.push(a);}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'acquisition-email-tabs-ui.js'),'utf8'),ctx);
 for(const [id,area,flags] of [['a','Alexandra',empty],['b','Alexandra',{...empty,viewed:true}],['c','Soweto',{...empty,whatsappSent:true}],['d','Soweto',{...empty,emailSent:true}],['e','Alexandra',{...empty,noContact:true}],['f','Alexandra',{...empty,optOut:true}],['g','Soweto',{...empty,emailSent:true,whatsappSent:true}]]){
  ctx.args=[{placeId:id,province:'Gauteng',area,channelStatus:flags},node(),node(),node()];vm.runInContext('teyzaAcquisitionRow(...args)',ctx);
 }
 const flush=()=>{while(tasks.length)tasks.shift()();};flush();
 const panel=parent.children.find(x=>x.id==='teyza-email-tabs'),b=panel.teyzaButtons.get('untouched');
 assert.equal(b.textContent,'Untouched Emails (3)');b.onclick();
 const visible=()=>results.children.filter(r=>r.dataset.teyzaPlaceId&&!r.hidden).map(r=>r.dataset.teyzaPlaceId).sort();
 assert.deepEqual(visible(),['a','b','c']);assert.equal(b.attrs['aria-pressed'],'true');
 assert.ok(results.children.filter(r=>r.dataset.teyzaViewGroup).some(r=>r.children[0].textContent.includes('Soweto')));
 vm.runInContext("teyzaSyncAcquisitionStatus('a',{viewed:true})",ctx);flush();assert.deepEqual(visible(),['a','b','c']);
 vm.runInContext("teyzaSyncAcquisitionStatus('b',{emailSent:true})",ctx);flush();assert.deepEqual(visible(),['a','c']);assert.equal(b.textContent,'Untouched Emails (2)');
 panel.teyzaButtons.get('all').onclick();assert.deepEqual(visible(),['a','b','c','d','e']);
 assert.equal(opened.length,0);
});
