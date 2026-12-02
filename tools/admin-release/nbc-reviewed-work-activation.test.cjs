'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const A=require('./nbc-reviewed-work-activation.cjs'),P=require('../../services/teyza-mobile-v39/nbc-pilot-access');
const at=1796202000000,scope={enforce:true,operationalTeam:{enabled:true,geographyPolicy:P.TEAM_POLICY,consultantUids:['a','b']}};
const approved=(uid,provinces)=>({user:{uid,emailVerified:true,customClaims:{teyzaNbcOnboarding:true}},profile:{uid,active:true,provinces},provision:{ownerUid:uid,requestedRole:'acquisition_admin',registrationOnly:true,requiresNbcAllocation:true,invitationStatus:'sent'}});
test('CLI requires exact modes and explicit confirmation',()=>{
 assert.equal(A.parseArgs(['--check','folder']).mode,'--check');assert.equal(A.parseArgs(['--check-live','folder']).mode,'--check-live');
 assert.equal(A.parseArgs(['--enable-routing','folder','--confirm-reviewed-work-only']).mode,'--enable-routing');
 for(const a of [[],['--check','folder','extra'],['--enable-routing','folder'],['--enable-routing','folder','yes'],['--check','--enable-routing']])assert.throws(()=>A.parseArgs(a));
});
test('Permanent team and closed messaging are required; no previously enabled routing overwritten',()=>{
 assert.deepEqual(A.checkedControls([scope,{enabled:false},{enabled:false},null],false),['a','b']);
 assert.deepEqual(A.checkedControls([scope,null,{enabled:true,geographyPolicy:P.TEAM_POLICY,enabledAt:at},null],true),['a','b']);
 for(const d of [[scope,{enabled:true},null,null],[scope,null,null,{enabled:true}],[scope,null,null,{introduction:{enabled:true}}],[scope,null,{enabled:false,enabledAt:at},null],[{...scope,operationalTeam:{...scope.operationalTeam,consultantUids:[]}},null,null,null]])assert.throws(()=>A.checkedControls(d,false));
});
test('Approved directory rechecks real role, verification and valid registration',()=>{
 const a=approved('a',['KwaZulu-Natal']),b=approved('b',['Gauteng','KwaZulu-Natal']);
 const d=A.approvedDirectory(scope,[a,b]);assert.equal(d.count,2);assert.equal(d.byProvince['KwaZulu-Natal'],2);assert.equal(d.byProvince.Gauteng,1);
 for(const bad of [{...b,user:{...b.user,disabled:true}},{...b,user:{...b.user,emailVerified:false}},{...b,user:{...b.user,customClaims:{teyzaAcquisitionAdmin:true}}},{...b,profile:{...b.profile,provinces:[]}},{...b,provision:null}])assert.throws(()=>A.approvedDirectory(scope,[a,bad]));
});
test('Only routing fields and an optimistic non-overwrite precondition are produced',()=>{
 const w=A.workWrite(null,at);assert.equal(w.update.name,'projects/business-lift-3c19c/databases/(default)/documents/teyzaNbcControl/workRouting');assert.deepEqual(w.updateMask.fieldPaths,['enabled','enabledAt','geographyPolicy']);assert.deepEqual(w.currentDocument,{exists:false});
 const prev={name:w.update.name,updateTime:'2026-12-02T07:00:00Z',fields:{enabled:{booleanValue:false}}};assert.deepEqual(A.workWrite(prev,at).currentDocument,{updateTime:prev.updateTime});assert.throws(()=>A.workWrite({...prev,fields:w.update.fields},at));
});
test('Sample separates reviewed priority work from portfolio-only and unreviewed rows',()=>{
 const row=(name,province,other={})=>{const p={name,address:'Synthetic address',province,...other};p.geographyPilotReview=P.reviewLocation(p,province,'admin1','Independent source',at);return p;};
 const rows=[row('one','KwaZulu-Natal',{response:'interested',assignedTo:'a'}),row('two','Gauteng',{help:{state:'open'}}),row('three','KwaZulu-Natal'),{name:'four',province:'KwaZulu-Natal',response:'interested'},row('five','Western Cape',{response:'interested'})];
 const d=A.summarizeProspects(rows,new Map([['a',['KwaZulu-Natal']],['b',['Gauteng']]]));
 assert.equal(d.reviewed,4);assert.equal(d.unreviewed,1);assert.equal(d.reviewedWithPriorityWork,3);assert.equal(d.reviewedPortfolioOnly,1);assert.equal(d.reviewedPriorityExistingAssignee,1);assert.equal(d.reviewedPriorityTransferNeeded,1);assert.equal(d.reviewedNoEligibleProvince,1);
 const w=A.summarizeWork([{status:'open',kind:'prospect',assignedTo:'a',province:'KwaZulu-Natal'},{status:'open',kind:'support',assignedTo:'a',province:'Gauteng'},{status:'open',kind:'interest',assignedTo:'',province:'Gauteng'}],new Map([['a',['KwaZulu-Natal']]]));assert.equal(w.assignedToApprovedProvince,1);assert.equal(w.assignmentRequiresReview,1);assert.equal(w.unassigned,1);
});
