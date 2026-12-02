'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const A=require('./nbc-permanent-approval-enable.cjs'),P=require('../../services/teyza-mobile-v39/nbc-pilot-access'),{decode}=require('./nbc-production-readiness.cjs');
test('Permanent approval control starts with no employees; old pilot and routing are not enabled',()=>{
 const s=decode({mapValue:{fields:A.approvalFields()}});
 assert(P.available(s));assert(P.hasTeam(s));assert.deepEqual(P.pilotIds(s),[]);assert.equal(s.operationalPilot,undefined);
 const uid='employee1',profile={uid,active:true,provinces:['Gauteng','Eastern Cape']},provision={ownerUid:uid,requestedRole:'acquisition_admin',registrationOnly:true,requiresNbcAllocation:true,invitationStatus:'sent'};
 assert(!P.approved(uid,profile,provision,s));assert(P.approved(uid,profile,provision,{...s,operationalTeam:{...s.operationalTeam,consultantUids:[uid]}}));
 assert(!A.canInitialize(s));assert(!A.canInitialize({operationalPilot:{enabled:true}}));assert(!A.canInitialize({operationalTeam:{enabled:false,consultantUids:[uid],geographyPolicy:P.TEAM_POLICY}}));
});
test('Scope update has exact field mask and non-overwrite preconditions',()=>{
 const a=A.scopeWrite(null);assert.deepEqual(a.currentDocument,{exists:false});assert.deepEqual(a.updateMask.fieldPaths,['enforce','operationalTeam']);assert.equal(a.update.name,'projects/business-lift-3c19c/databases/(default)/documents/teyzaNbcControl/scope');
 const b=A.scopeWrite({name:a.update.name,updateTime:'2026-12-02T06:00:00Z',fields:{enforce:{booleanValue:false}}});assert.deepEqual(b.currentDocument,{updateTime:'2026-12-02T06:00:00Z'});
 assert.throws(()=>A.scopeWrite({name:a.update.name,updateTime:'x',fields:A.approvalFields()}));assert(!A.finalEvidence({}));
});
test('Unverified or invalid employees are never reported ready; legacy broad access blocks activation',()=>{
 const profile=uid=>({uid,active:true,provinces:['Gauteng','Eastern Cape']}),provision=uid=>({ownerUid:uid,requestedRole:'acquisition_admin',registrationOnly:true,requiresNbcAllocation:true,invitationStatus:'sent'});
 const row=(uid,extra={})=>({user:{uid,emailVerified:true,customClaims:{teyzaNbcOnboarding:true},...extra},profile:profile(uid),provision:provision(uid)});
 const r=A.readiness([row('a'),row('b',{emailVerified:false}),row('c',{disabled:true}),{...row('d'),profile:null},{...row('e',{customClaims:{teyzaAcquisitionAdmin:true}}),profile:null},row('f',{customClaims:{teyzaNbcOnboarding:true,teyzaAdmin:true}})]);
 assert.equal(r.registeredNBCs,4);assert.equal(r.eligibleForIndividualApproval,1);assert.equal(r.emailUnverified,1);assert.equal(r.disabled,1);assert.equal(r.invalidRegistrationOrAllocation,1);assert.equal(r.eligibleByProvince.Gauteng,1);assert.equal(r.eligibleByProvince['Eastern Cape'],1);assert.equal(r.legacyScopeBlockers,1);assert.equal(r.conflictingRoles,1);assert.equal(r.legacyScopeSafe,false);
});
