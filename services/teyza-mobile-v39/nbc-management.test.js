'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),N=require('./nbc-management');
test('Drafts, generic contact, and queued messages never count as sends',()=>{
 for(const t of ['manual_whatsapp_opened','contact','message_queued'])assert.deepEqual(N.metricFor(t,{channel:'whatsapp'}),[]);
 assert.deepEqual(N.metricFor('manual_whatsapp_sent'),['whatsappStaff']);
 assert.deepEqual(N.metricFor('message_accepted',{channel:'email',providerId:'id'}),['emailAccepted']);
 assert.deepEqual(N.metricFor('email_sent',{status:'staff_confirmed_in_zoho_sent',reference:'sent-id'}),['emailStaff']);
 assert.equal(N.day(Date.parse('2026-11-30T22:00:00Z')),'2026-12-01');
});
test('Consultants are isolated by province and assigned ownership',async()=>{
 const rows=new Map([['teyzaNbcConsultants/nbc1',{uid:'nbc1',active:true,provinces:['Gauteng']}],['teyzaNbcControl/scope',{enforce:true}]]);
 const db={doc:path=>({get:async()=>({exists:rows.has(path),data:()=>rows.get(path)})})};
 const n=N.createNbc({db}),actor={uid:'nbc1',teyzaAcquisitionAdmin:true},s=await n.scope(actor);
 assert(n.allowed(s,{assignedTo:'nbc1',province:'Gauteng'}));
 assert(!n.allowed(s,{assignedTo:'nbc2',province:'Gauteng'}));
 assert(!n.allowed(s,{assignedTo:'nbc1',province:'KwaZulu-Natal'}));
 await assert.rejects(n.checkProspect(actor,{assignedTo:'nbc2',province:'Gauteng'}),e=>e.status===403);
 await assert.rejects(n.scope({uid:'unknown',teyzaAcquisitionAdmin:true}),e=>e.status===403);
 await assert.rejects(n.execute(actor,'ops_acquisition_nbc_configure',{}),e=>e.status===403);
});
test('Duplicate response and accepted provider ID do not inflate daily activity',()=>{
 const rows=new Map(),db={doc:path=>path},tx={set:(p,v)=>rows.set(p,v)};
 const e={uid:'staff',id:'business',eventId:'first',at:Date.parse('2026-12-01T06:00:00Z'),type:'response'};
 N.recordActivity(db,tx,e);N.recordActivity(db,tx,{...e,eventId:'second'});
 assert.equal(rows.size,1);
 const mail={...e,type:'message_accepted',details:{channel:'email',providerId:'provider1',acceptedAt:e.at}};
 N.recordActivity(db,tx,mail);N.recordActivity(db,tx,{...mail,eventId:'retry'});
 assert.equal(rows.size,2);
});


test('A newly provisioned consultant never falls back to legacy access without an allocation',async()=>{
 const rows=new Map([['teyzaAdminProvisionedUsers/newstaff',{requiresNbcAllocation:true}]]);
 const db={doc:path=>({get:async()=>({exists:rows.has(path),data:()=>rows.get(path)})})};
 const n=N.createNbc({db});
 await assert.rejects(n.scope({uid:'newstaff',teyzaAcquisitionAdmin:true}),e=>e.status===403);
 assert.equal(await n.scope({uid:'legacy',teyzaAcquisitionAdmin:true}),null);
 rows.set('teyzaNbcConsultants/newstaff',{uid:'newstaff',active:true,provinces:['KwaZulu-Natal','Eastern Cape']});
 assert.deepEqual(await n.scope({uid:'newstaff',teyzaAcquisitionAdmin:true}),{uid:'newstaff',primary:'KwaZulu-Natal',provinces:['KwaZulu-Natal','Eastern Cape']});
});
