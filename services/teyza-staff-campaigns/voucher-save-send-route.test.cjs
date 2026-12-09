'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createRoute}=require('./voucher-save-send-route.cjs');
const placeId='ovt_'+'a'.repeat(64),email='owner@example.org',entry={placeId,name:'Fixture shop',area:'Fixture town',province:'KwaZulu-Natal'},selection={placeId,province:'KwaZulu-Natal',town:'Fixture town'};
const payload={placeId,recipient:email,subject:'Voucher offer',body:'Reviewed invitation',action:'save_send'};
function fixture({admin=true,allowed=true,other=false,changed=false}={}){
 const calls=[],id={role:admin?'admin':'nbc'},token='fixture-token';
 let saved=false,now=0,permitted=false,reserved=false;
 const route=createRoute({clock:()=>now,send:async(db,t,d,expected)=>{
   calls.push(['dispatch',d]);assert.equal(expected,email);
   if(d.action==='status')return {state:reserved?'accepted':permitted?'ready':'permission_required',canRecordPermission:true};
   assert(saved&&permitted);assert(!reserved);reserved=true;return {state:'accepted'};
 }});
 const deps={db:{async query(q,args){calls.push(['prepare',args]);assert.equal(args[1],placeId);assert.equal(args[2],email);assert.deepEqual(JSON.parse(args[3]),entry);
   if(!allowed||(!permitted&&!args[4])||reserved)return {rows:[{r:{status:409,error:'Permission required or already submitted'}}]};
   permitted=permitted||!!args[4];saved=true;return {rows:[{r:{status:200}}]};
 }},token,id,ops:{async run(i,t,action,d){calls.push(['ops',action]);if(action==='saved_details'&&!saved)throw Object.assign(Error('Reopen contact'),{status:404});
   assert.equal(d.placeId,placeId);return {entry,trackedByOther:other};
 }},contacts:{async lookup(i,t,d,s){calls.push(['lookup',!!s]);return {contacts:{email:changed?'changed@example.org':email,whatsapp:null}};}},
 auth:{session:async()=>id},same:(a,b)=>a===b,requireAdmin(i){if(i.role!=='admin')throw Object.assign(Error('Admin only'),{status:403});}};
 route.remember(token,placeId,selection);
 return {calls,run:data=>route.run({...deps,data}),expire:()=>{now+=300001;},route,deps};
}
test('new directory business can read status without saving or provider sending',async()=>{
 const f=fixture(),r=await f.run({placeId,recipient:email,action:'status'});
 assert.equal(r.state,'permission_required');assert.equal(r.canRecordPermission,true);assert.equal(r.whatsappNumber,null);
 assert.deepEqual(f.calls.map(x=>x[0]),['ops','lookup','dispatch']);
});
test('full Admin records genuine permission, saves first, then dispatches once',async()=>{
 const f=fixture(),d={...payload,evidence:'Consent email reference',attested:true};
 assert.equal((await f.run(d)).state,'accepted');
 assert.deepEqual(f.calls.map(x=>x[0]),['ops','lookup','prepare','dispatch']);
 await assert.rejects(f.run(d));assert.equal(f.calls.filter(x=>x[0]==='dispatch').length,1);
});
test('no permission, spoofed evidence, changed recipient and other assignment cannot send',async()=>{
 for(const [f,d] of [[fixture(),payload],[fixture({admin:false}),{...payload,evidence:'Reference',attested:true}],
 [fixture(),{...payload,evidence:'Reference',attested:false}],[fixture({changed:true}),payload],[fixture({other:true}),payload]]){
  await assert.rejects(f.run(d));assert.equal(f.calls.filter(x=>x[0]==='dispatch').length,0);
 }
});
test('permission controls and contact cache are session scoped',async()=>{
 const f=fixture({admin:false});
 assert.equal((await f.run({placeId,recipient:email,action:'status'})).canRecordPermission,false);
 f.expire();await assert.rejects(f.run(payload),/Reopen contact/);
 const g=fixture();
 await assert.rejects(g.route.run({...g.deps,token:'different-session',data:payload}),/Reopen contact/);
});
