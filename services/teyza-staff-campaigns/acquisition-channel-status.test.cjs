'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {annotateSearch,statusForEntry,missingContact,contactReview}=require('./acquisition-channel-status.cjs');
const entries=['none','email','whatsapp','done','opt'].map(placeId=>({placeId,province:'Gauteng',name:placeId}));
const empty={emailSent:false,whatsappSent:false,optOut:false,noContact:false};
const flags={none:empty,email:{...empty,emailSent:true},whatsapp:{...empty,whatsappSent:true},done:{...empty,emailSent:true,whatsappSent:true},opt:{...empty,optOut:true}};
test('server only returns incomplete unblocked entries, preserves pagination and never exports recipient addresses',async()=>{
 const calls=[];const db={async query(q,args){calls.push({q,args});return {rows:[{r:flags}]};}};
 const r=await annotateSearch(db,'token',{entries,nextCursor:'next',hasMore:true});
 assert.deepEqual(r.entries.map(e=>e.placeId),['none','email','whatsapp']);
 assert.equal(r.nextCursor,'next');assert.equal(r.hasMore,true);assert.equal(calls.length,1);
 assert.match(calls[0].q,/acquisition_channel_review_v1/);assert.equal(calls[0].args[0].length,32);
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
 const [first,second,third]=nodes.results.children;const [a,mail,wa,review]=first.children[0].children;assert.equal(review.textContent,'No Contact');assert.equal(review.hidden,false);
 assert.equal(a.textContent,'View contact');assert.equal(mail.textContent,'Send email');assert.equal(wa.textContent,'Send WhatsApp');
 wa.onclick();assert.equal(opened[0][3],'whatsapp');
 assert.equal(second.children[0].children[0].textContent,'Email sent');assert.equal(second.children[0].children[1].hidden,true);
 assert.equal(third.children[0].children[0].textContent,'WhatsApp only sent');assert.equal(third.children[0].children[2].hidden,true);
 vm.runInContext("teyzaSyncAcquisitionStatus('none',{emailSent:true})",ctx);assert.equal(a.textContent,'Email sent');assert.equal(mail.hidden,true);assert.equal(wa.hidden,false);assert.equal(wa.disabled,false);assert.equal(review.hidden,true);assert.equal(nodes.results.children.length,3);
 a.onclick();assert.equal(opened.at(-1)[3],'whatsapp');assert.equal(opened.at(-1)[0].channelStatus.emailSent,true);assert.equal(opened.at(-1)[0].channelStatus.whatsappSent,false);
 wa.onclick();assert.equal(opened.at(-1)[3],'whatsapp');
 vm.runInContext("teyzaSyncAcquisitionStatus('none',{whatsappSent:true})",ctx);assert.equal(a.textContent,'Email and WhatsApp sent');assert.equal(nodes.results.children.length,2);
 vm.runInContext("teyzaSyncAcquisitionStatus('email',{optOut:true})",ctx);assert.equal(nodes.results.children.length,1);
});

test('No Contact remains visible and red after fresh search; actual sent and opt-out states take priority',async()=>{
 const entry={placeId:'missing',province:'Gauteng',name:'Fixture'};
 const db={async query(){return {rows:[{r:{missing:{...empty,noContact:true}}}]};}};
 const r=await annotateSearch(db,'token',{entries:[entry]});
 assert.equal(r.entries.length,1);assert.equal(r.entries[0].channelStatus.noContact,true);
 const node=()=>({dataset:{},children:[],hidden:false,disabled:false,textContent:'',classes:new Set(),get classList(){const self=this;return {toggle(k,v){if(v)self.classes.add(k);else self.classes.delete(k);}};},append(...nodes){for(const n of nodes){n.parentNode=this;this.children.push(n);}},remove(){if(this.parentNode){this.parentNode.children=this.parentNode.children.filter(x=>x!==this);this.parentNode=null;}},querySelectorAll(){return this.children;}});
 const nodes={results:node(),next:node(),'search-status':node()},opened=[];
 const ctx=vm.createContext({document:{createElement:node},$:id=>nodes[id],viewedContacts:new Set(),currentContact:null,openContact(...args){opened.push(args);}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'acquisition-channel-ui.js'),'utf8'),ctx);
 ctx.args=[r.entries[0],node(),node(),node()];vm.runInContext('teyzaAcquisitionRow(...args)',ctx);
 const [btn,email,wa]=ctx.args[2].children;
 assert.equal(btn.textContent,'No Contact');assert.ok(btn.classes.has('teyza-no-contact'));assert.equal(btn.disabled,false);assert.ok(email.hidden&&wa.hidden);
 btn.onclick();assert.equal(opened.length,1);assert.equal(opened[0][3],null);
 vm.runInContext("teyzaSyncAcquisitionStatus('missing',{})",ctx);assert.equal(btn.textContent,'No Contact');
 vm.runInContext("teyzaSyncAcquisitionStatus('missing',{noContact:false})",ctx);assert.equal(btn.textContent,'View contact');assert.ok(!email.hidden&&!wa.hidden);assert.ok(!btn.classes.has('teyza-no-contact'));
 vm.runInContext("teyzaSyncAcquisitionStatus('missing',{noContact:true})",ctx);
 vm.runInContext("teyzaSyncAcquisitionStatus('missing',{emailSent:true})",ctx);assert.equal(btn.textContent,'Email sent');assert.equal(wa.hidden,false);
 vm.runInContext("teyzaSyncAcquisitionStatus('missing',{whatsappSent:true})",ctx);assert.equal(nodes.results.children.length,0);
});
test('only a successful explicit empty contact response is eligible; no phone-to-WhatsApp inference',()=>{
 assert.equal(missingContact({email:null,whatsapp:null,phone:'0315550123'}),true);
 assert.equal(missingContact({email:'',whatsappNumber:null}),true);assert.equal(missingContact({email:null,whatsappVerified:false,phone:'0315550123'}),true);assert.equal(missingContact({email:null,phone:null}),true);assert.equal(missingContact({email:null,whatsappVerified:true}),false);
 for(const c of [null,{}, {email:null},{whatsapp:null},{email:'x@example.org',whatsapp:null},{email:null,whatsapp:'+27315550123'},{email:null,whatsapp:null,whatsappNumber:'+27315550123'}])assert.equal(missingContact(c),false);
});
test('contact review preserves permission, ownership and send status; rejects unknown or available contact and confirms persisted update',async()=>{
 const entry={placeId:'missing',province:'Gauteng'},state={entry,trackedByOther:false},calls=[];
 let noContact=false,extra={};
 const db={async query(q,args){calls.push(q);if(q.includes('acquisition_review_contact_v1')){noContact=args[3];return {rows:[{r:{...empty,noContact}}]};}return {rows:[{r:{missing:{...empty,noContact,...extra}}}]};}};
 const result={contacts:{email:null,whatsapp:null}};
 const preview=await contactReview(db,'token',entry,state,result);
 assert.equal(preview.contactMissing,true);assert.equal(preview.contactReviewAllowed,true);assert.equal(calls.length,1);
 assert.equal((await contactReview(db,'token',entry,state,result,'missing')).channelStatus.noContact,true);
 assert.equal((await contactReview(db,'token',entry,state,result,'found')).channelStatus.noContact,false);
 for(const [st,contact,review] of [[state,{contacts:{email:'x@example.org',whatsapp:null}},'missing'],[state,{},'missing'],[{...state,trackedByOther:true},result,'missing'],[state,result,'forged'],[state,result,'found']]){
  const n=calls.filter(q=>q.includes('acquisition_review_contact_v1')).length;await assert.rejects(contactReview(db,'token',entry,st,contact,review));assert.equal(calls.filter(q=>q.includes('acquisition_review_contact_v1')).length,n);
 }
 extra={emailSent:true};await assert.rejects(contactReview(db,'token',entry,state,result,'missing'));
});

test('modal offers a red No Contact confirmation only for explicitly missing contact data',async()=>{
 const nodes={},writes=[],c={placeId:'shop',state:{channelStatus:{...empty},contactReviewAllowed:true,contactMissing:true,trackedByOther:false}};
 const node=()=>({children:[],hidden:false,disabled:false,append(...ns){this.children.push(...ns);},replaceChildren(){this.children=[];},setAttribute(){},after(n){nodes[n.id]=n;},querySelectorAll(){return this.children;}});
 nodes['contact-state']=node();nodes.results=node();nodes.next=node();nodes['search-status']=node();
 let confirmed=false;
 const ctx=vm.createContext({document:{createElement:node},$:id=>nodes[id],currentContact:c,token:'t',generation:1,contactGeneration:1,contactBusy:false,confirm:()=>confirmed,api:async(route,data)=>{writes.push([route,data.noContactReview]);return {outreach:{entry:{placeId:'shop'},channelStatus:{...empty,noContact:data.noContactReview==='missing'},contactReviewAllowed:true,contactMissing:true}};}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'acquisition-channel-ui.js'),'utf8'),ctx);
 const refresh=()=>vm.runInContext('teyzaContactReviewControls(currentContact)',ctx);
 refresh();let panel=nodes['teyza-contact-review'];assert.equal(panel.hidden,false);
 assert.equal(panel.children[0].textContent,'No Contact');assert.equal(panel.children[0].className,'teyza-no-contact');
 panel.children[0].onclick();await new Promise(resolve=>setImmediate(resolve));assert.equal(writes.length,0);
 confirmed=true;panel.children[0].onclick();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(writes,[['directory/contact','missing']]);assert.equal(c.state.channelStatus.noContact,true);
 assert.equal(panel.children[0].disabled,true);assert.equal(panel.children[1].textContent,'Contact found');
 panel.children[1].onclick();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(c.state.channelStatus.noContact,false);assert.equal(panel.children[0].disabled,false);
 c.state.contactMissing=false;refresh();assert.equal(panel.hidden,false);assert.equal(panel.children[0].disabled,true);
});
