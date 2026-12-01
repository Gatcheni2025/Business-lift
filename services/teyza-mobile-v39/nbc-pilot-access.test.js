'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),P=require('./nbc-pilot-access');
const uid='nbcSynthetic',profile={uid,active:true,provinces:['Gauteng']},provision={ownerUid:uid,requestedRole:'acquisition_admin',registrationOnly:true,requiresNbcAllocation:true,invitationStatus:'sent'},control={enforce:true,operationalPilot:{enabled:true,consultantUids:[uid]}};
test('Operational approval requires explicit bounded allowlist, registration, active scope and enforce gate',()=>{
 assert(P.approved(uid,profile,provision,control));
 for(const c of [null,{}, {...control,enforce:false},{...control,operationalPilot:{enabled:false,consultantUids:[uid]}},{...control,operationalPilot:{enabled:true,consultantUids:['other']}},{...control,operationalPilot:{enabled:true,consultantUids:[uid,uid]}},{...control,operationalPilot:{enabled:true,consultantUids:[uid,'a','b','c','d']}}])assert(!P.approved(uid,profile,provision,c));
 assert(!P.approved(uid,{...profile,active:false},provision,control));assert(!P.approved(uid,{...profile,provinces:[]},provision,control));assert(!P.approved(uid,profile,{...provision,registrationOnly:false},control));assert(!P.approved(uid,profile,{...provision,invitationStatus:'provisioning_failed'},control));
});
test('Only a verified server adaptation marks an onboarding actor, never the token or stored claims',()=>{
 const token={uid,teyzaNbcOnboarding:true};assert(P.onboarding(token));assert(!P.adapted(token));
 assert.throws(()=>P.adapt(token,false));assert.throws(()=>P.adapt({...token,teyzaAdmin:true},true));assert.throws(()=>P.adapt({...token,teyzaAcquisitionAdmin:true},true));
 const actor=P.adapt(token,true);assert(P.adapted(actor));assert.equal(actor.teyzaAcquisitionAdmin,true);assert.equal(actor.teyzaNbcOnboarding,undefined);assert.deepEqual(token,{uid,teyzaNbcOnboarding:true});assert(!P.adapted(JSON.parse(JSON.stringify(actor))));
});
test('Workers do not allocate onboarding accounts until live approval and verified active Auth',async()=>{
 const rows=new Map([[P.PROVISION+'/'+uid,provision],[P.CONTROL,control]]);
 const db={doc:p=>({get:async()=>({exists:rows.has(p),data:()=>rows.get(p)})})};
 const u={uid,emailVerified:true,disabled:false,customClaims:{teyzaNbcOnboarding:true}};
 assert(await P.staffEligible(db,u,profile));assert(!await P.staffEligible(db,{...u,disabled:true},profile));assert(!await P.staffEligible(db,{...u,emailVerified:false},profile));
 rows.delete(P.CONTROL);assert(!await P.staffEligible(db,u,profile));
 assert(await P.staffEligible(db,{...u,customClaims:{teyzaAcquisitionAdmin:true}},profile));
});

test('Full Admin approval is separately gated, bounded, audited and can be revoked while global pilot is paused',async()=>{
 const {createNbc}=require('./nbc-management');
 const rows=new Map([[P.PROVISION+'/'+uid,provision],[P.ROOT+'/'+uid,profile],[P.CONTROL,{enforce:true,operationalPilot:{enabled:false,consultantUids:[]}}]]);
 const db={doc:p=>({path:p,get:async()=>({exists:rows.has(p),data:()=>rows.get(p)})}),runTransaction:async fn=>{const writes=[];const r=await fn({get:r=>r.get(),set:(ref,v)=>writes.push([ref.path,v])});for(const [p,v] of writes)rows.set(p,v);return r;}};
 const actor={uid:'admin1',teyzaAdmin:true},user={uid,emailVerified:true,disabled:false,customClaims:{teyzaNbcOnboarding:true}};
 const nbc=createNbc({db,getAuthUser:async id=>id===uid?user:null});
 const action='ops_acquisition_nbc_pilot_approval',d={consultantUid:uid,enabled:true,confirmed:true,note:'Synthetic pilot review'};
 await assert.rejects(nbc.execute(actor,action,d),e=>e.status===409);
 rows.set(P.CONTROL,{enforce:true,operationalPilot:{enabled:true,consultantUids:[]}});
 await assert.rejects(nbc.execute({uid,teyzaNbcOnboarding:true},action,d),e=>e.status===403);
 await nbc.execute(actor,action,d);assert.deepEqual(rows.get(P.CONTROL).operationalPilot.consultantUids,[uid]);
 assert.equal((await nbc.execute(actor,action,d)).unchanged,true);
 assert.equal([...rows.keys()].filter(k=>k.startsWith('teyzaNbcAllocationAudit/')).length,1);
 rows.set(P.CONTROL,{enforce:true,operationalPilot:{enabled:false,consultantUids:[uid]}});
 await nbc.execute(actor,action,{...d,enabled:false});assert.deepEqual(rows.get(P.CONTROL).operationalPilot.consultantUids,[]);
});
