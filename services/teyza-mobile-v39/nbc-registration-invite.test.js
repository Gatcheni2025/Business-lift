'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),I=require('./nbc-registration-invite'),P=require('./nbc-pilot-access');
const now=1796200000000,uid='nbc1',seller='seller1',id='prospect1',province='KwaZulu-Natal';
function fixture(){
 const p={name:'Synthetic Shop',address:'12 Test Road',province,city:'Durban',area:'Test area',municipality:'eThekwini',assignedTo:uid,stage:'identified'};
 p.geographyPilotReview=P.reviewLocation(p,province,'admin1','Synthetic location evidence',now-100);
 const rows=new Map([[I.CONTROL,{enabled:true}],[P.ROOT+'/'+uid,{uid,active:true,provinces:[province]}],[P.PROVISION+'/'+uid,{ownerUid:uid,requestedRole:'acquisition_admin',registrationOnly:true,requiresNbcAllocation:true,invitationStatus:'sent'}],[P.CONTROL,{enforce:true,operationalTeam:{enabled:true,geographyPolicy:P.TEAM_POLICY,consultantUids:[uid]}}],['teyzaBusinessProspects/'+id,p]]);
 const db={doc:path=>({path})},tx={get:async ref=>({exists:rows.has(ref.path),data:()=>structuredClone(rows.get(ref.path))})};
 const authUser=async id=>id===uid?{uid,emailVerified:true,customClaims:{teyzaNbcOnboarding:true}}:null;
 const auth=P.adapt({uid,teyzaNbcOnboarding:true},true),account={shopName:p.name,address:p.address,createdAt:new Date(now)},location={address:p.address,province};
 const issue=()=>I.prepareIssue({db,tx,auth,p,id,clock:()=>now,getAuthUser:authUser});
 const save=i=>{rows.set(i.ref.path,i.record);p.registrationInviteId=i.key;rows.set('teyzaBusinessProspects/'+id,p);};
 const claim=(code,extra={},extraLocation={})=>I.prepareClaim({db,tx,auth:{uid:seller},data:{nbcInviteCode:code,nbcReferralConfirmed:true,...extra},account,location:{...location,...extraLocation},clock:()=>now,getAuthUser:authUser});
 return {p,rows,db,tx,account,location,issue,save,claim};
}
test('Owner confirmed code is optional, random, scope-bound, expiring and single use',async()=>{
 const f=fixture(),a=await f.issue();assert.match(a.code,/^[A-Za-z0-9_-]{22}$/);assert.notEqual(a.code,a.key);assert(!JSON.stringify(a.record).includes(a.code));f.save(a);
 const b=await f.issue();f.save(b);await assert.rejects(f.claim(a.code),e=>e.status===422);
 await assert.rejects(f.claim(b.code,{nbcReferralConfirmed:false}),e=>e.status===422);
 await assert.rejects(f.claim(b.code,{}, {province:'Gauteng'}),e=>e.status===422);
 assert.equal(await f.claim(''),null);
 const c=await f.claim(b.code);f.rows.set(c.ref.path,{...b.record,...c.patch});
 await assert.rejects(f.claim(b.code),e=>e.status===422);
 await assert.rejects(f.issue(),e=>e.status===409);
 const account={...f.account,nbcRegistrationInviteId:c.key};
 const verified=await I.verifiedClaim({db:f.db,tx:f.tx,account,location:f.location,uid:seller});assert.equal(verified.consultantUid,uid);assert.equal(verified.prospectId,id);
 assert.equal(await I.verifiedClaim({db:f.db,tx:f.tx,account,location:f.location,uid:'other'}),null);
 assert.equal(await I.verifiedClaim({db:f.db,tx:f.tx,account:{...account,address:'Different street'},location:f.location,uid:seller}),null);
});
test('Invitation flag stays closed and unreviewed business is ineligible',async()=>{
 const f=fixture();f.rows.set(I.CONTROL,{enabled:false});await assert.rejects(f.issue(),e=>e.status===503);
 f.rows.set(I.CONTROL,{enabled:true});delete f.p.geographyPilotReview;await assert.rejects(f.issue(),e=>e.status===409);
});
