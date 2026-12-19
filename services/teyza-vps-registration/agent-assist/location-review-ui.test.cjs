'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const installer=fs.readFileSync(path.resolve(__dirname,'../../../tools/vps-deployment/install-location-review-125.py'),'utf8');
const src=installer.split('UI=r"""')[1].split('"""')[0];
class Element{
 constructor(tag,label){this.tag=tag;this.textContent=label;this.children=[];this.disabled=false;this.checked=false;this.value='';}
 append(n){if(n instanceof Element){n.parentElement=this;this.children.push(n);}}
 remove(){if(this.parentElement){const p=this.parentElement;p.children=p.children.filter(n=>n!==this);this.parentElement=null;}}
 setAttribute(){}
 get isConnected(){return !!this.parentElement;}
 all(tag){return this.children.flatMap(n=>[...(n.tag===tag?[n]:[]),...n.all(tag)]);}
}
const id='00000000-0000-0000-0000-000000000001';
function fixture({listingActive=true,request=id,resultId=id,error=null}={}){
 const body=new Element('div'),side=new Element('div'),calls=[],messages=[];
 const row={location:'pending',request,name:'Test business'};
 const x={id:resultId,business:'Test business',address:'Fixture address',latitude:-29.85,longitude:31.02,accuracyM:14,listingActive};
 let live=true;
 const el=(tag,parent,label)=>{const n=new Element(tag,label);parent.append(n);return n;};
 const btn=(parent,label,onclick)=>{const b=el('button',parent,label);b.onclick=onclick;return b;};
 const context=vm.createContext({});
 vm.runInContext(src,context);
 context.teyzaLocationReview125({row,body,side,el,btn,current:()=>live,done:async msg=>{messages.push(msg);},
  api:async(route,data)=>{
   calls.push({route,data});
   if(route.endsWith('growth-list'))return {schema:1,locations:[x]};
   if(error)throw error;
   return {state:data.decision==='approve'?'approved':'needs_correction'};
  }});
 return {body,side,calls,messages,expire:()=>{live=false;},find:label=>body.all('button').find(b=>b.textContent===label)};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('no decision on opening; exact owner pin; evidence and independent verification required',async()=>{
 const f=fixture();assert.equal(f.calls.length,0);
 await f.side.all('button')[0].onclick();
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].route,'registrations/real/growth-list');
 assert.match(f.body.all('a')[0].href,/^https:\/\/www\.openstreetmap\.org\/\?mlat=-29\.85&mlon=31\.02/);
 const approve=f.find('Approve location'),note=f.body.all('textarea')[0],check=f.body.all('input')[0];
 assert.ok(approve.disabled);
 note.value='Independently checked the premises and local directory.';note.oninput();
 assert.ok(approve.disabled);
 check.checked=true;check.onchange();assert.equal(approve.disabled,false);
 approve.onclick();await tick();
 assert.equal(f.calls.length,2);assert.equal(f.calls[1].route,'registrations/real/growth-location-decide');
 assert.equal(f.calls[1].data.id,id);assert.equal(f.calls[1].data.decision,'approve');assert.equal(f.calls[1].data.confirmed,true);
 assert.equal(f.messages[0],'Location approved successfully.');
 approve.onclick();await tick();assert.equal(f.calls.length,2);
});
test('correction requires a reason; stale session and nonmatching request never write',async()=>{
 const f=fixture();await f.side.all('button')[0].onclick();
 const correct=f.find('Request correction');assert.ok(correct.disabled);
 const note=f.body.all('textarea')[0];note.value='Pin appears on a different property.';note.oninput();assert.equal(correct.disabled,false);
 correct.onclick();await tick();assert.equal(f.calls[1].data.decision,'needs_correction');
 const stale=fixture();await stale.side.all('button')[0].onclick();stale.expire();
 const t=stale.body.all('textarea')[0];t.value='Checked owner location against directory.';t.oninput();
 stale.body.all('input')[0].checked=true;stale.find('Approve location').onclick();await tick();assert.equal(stale.calls.length,1);
 const unrelated=fixture({resultId:'00000000-0000-0000-0000-000000000002'});await unrelated.side.all('button')[0].onclick();assert.equal(unrelated.find('Approve location'),undefined);assert.equal(unrelated.calls.length,1);
});
test('inactive listing and invalid request never permit a decision, unconfirmed outcome requires refresh',async()=>{
 const inactive=fixture({listingActive:false});await inactive.side.all('button')[0].onclick();assert.equal(inactive.find('Approve location'),undefined);
 const invalid=fixture({request:'not-an-id'});assert.equal(invalid.side.all('button').length,0);
 const rejected=fixture({error:Object.assign(Error('Conflict'),{status:409})});await rejected.side.all('button')[0].onclick();
 const note=rejected.body.all('textarea')[0];note.value='Compared business address and directory.';note.oninput();
 const check=rejected.body.all('input')[0];check.checked=true;check.onchange();
 const approve=rejected.find('Approve location');approve.onclick();await tick();assert.ok(approve.disabled);
 assert.equal(rejected.messages.length,0);assert.equal(rejected.calls.length,2);assert.ok(rejected.body.all('p').some(p=>p.textContent.includes('blocked')));
 approve.onclick();await tick();assert.equal(rejected.calls.length,2);
});
