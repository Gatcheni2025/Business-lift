'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const installer=fs.readFileSync(path.resolve(__dirname,'../../../tools/vps-deployment/install-native-agent-admin-ui-125.py'),'utf8');
const src=installer.split('UI=r"""')[1].split('"""')[0];
class Element{
 constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.hidden=false;this.disabled=false;}
 append(n){n.parentElement=this;this.children.push(n);}
 remove(){if(this.parentElement){const p=this.parentElement;p.children=p.children.filter(n=>n!==this);this.parentElement=null;}}
 replaceChildren(){for(const x of this.children)x.parentElement=null;this.children=[];}
 setAttribute(){}
 reportValidity(){return true;}
 reset(){}
 get isConnected(){return !!this.parentElement;}
 querySelectorAll(tag){return this.children.flatMap(n=>[...(n.tag===tag?[n]:[]),...n.querySelectorAll(tag)]);}
}
const id='00000000-0000-0000-0000-000000000001',profile={id,name:'Fixture agent',area:'Durban',province:'KwaZulu-Natal',last4:'1234',state:'awaiting_password_setup',email:'agent@example.invalid'};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(role='admin'){
 const workspace=new Element('section'),overview=new Element('section');workspace.append(overview);
 const find=(n,id)=>n.id===id?n:n.children.map(c=>find(c,id)).find(Boolean);
 overview.id='overview';workspace.id='workspace';const calls=[];
 let agents=[],confirm=false,mailReady=true;
 const c=vm.createContext({document:{createElement:tag=>new Element(tag)},$:id=>find(workspace,id),window:{confirm:()=>confirm},token:'fixture-session',generation:1,identity:{role,scope:'full'},FormData:class{ *[Symbol.iterator](){yield*Object.entries({name:'Fixture agent',email:'agent@example.invalid',phone:'0712345678',province:'KwaZulu-Natal',area:'Durban'});}},api:async(route,data,token)=>{calls.push({route,data,token});if(route.endsWith('agent-list'))return {schema:1,agents,nativeInviteEnabled:mailReady};if(route.endsWith('agent-create')){agents=[profile];return {schema:1,state:'awaiting_password_setup'};}if(route.endsWith('agent-invite'))return {schema:1,state:'invited'};throw Error('Unexpected route');}});
 vm.runInContext(src,c);
 const panel=c.nativeAgent125Ensure();panel.hidden=false;c.nativeAgent125Open();
 return {c,panel,calls,enableConfirm:()=>{confirm=true;},setMailReady:x=>{mailReady=x;}};
}
test('Admin UI creates separately, only sends after explicit confirmation, cleans up and uses captured session',async()=>{
 const f=fixture();await tick();assert.equal(f.calls.length,1);
 const form=f.panel.querySelectorAll('form')[0];await form.onsubmit({preventDefault(){}});
 assert.equal(f.calls.length,3);assert.equal(f.calls[1].route,'agent-management/agent-create');
 const invite=f.panel.querySelectorAll('button').find(b=>b.dataset.agentId===id);assert.ok(invite);
 await invite.onclick();assert.equal(f.calls.length,3);
 f.enableConfirm();await invite.onclick();assert.equal(f.calls.length,4);
 assert.equal(f.calls[3].route,'agent-management/agent-invite');assert.equal(f.calls[3].data.id,id);
 assert.ok(f.calls.every(x=>x.token==='fixture-session'));assert.ok(invite.disabled);
 await invite.onclick();assert.equal(f.calls.length,4);
 f.c.nativeAgent125Close();assert.equal(f.panel.children.length,0);
 await invite.onclick();assert.equal(f.calls.length,4);
});
test('Non-admin and stale session never request agent records or invitations',async()=>{
 const denied=fixture('nbc');await tick();assert.equal(denied.calls.length,0);assert.equal(denied.panel.children.length,0);
 const f=fixture();await tick();const form=f.panel.querySelectorAll('form')[0];f.c.generation++;
 await form.onsubmit({preventDefault(){}});assert.equal(f.calls.length,1);
});
test('Unavailable relay disables invitations without disabling directory creation',async()=>{
 const f=fixture();await tick();f.setMailReady(false);
 await f.panel.querySelectorAll('form')[0].onsubmit({preventDefault(){}});
 const invite=f.panel.querySelectorAll('button').find(b=>b.dataset.agentId===id);assert.ok(invite.disabled);
 f.enableConfirm();await invite.onclick();assert.equal(f.calls.length,3);
});
