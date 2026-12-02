'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAdminUsers:rawCreateAdminUsers}=require('./admin-users');
const createAdminUsers=require('./test-admin-fixtures.cjs').withModuleAdminFixtures(rawCreateAdminUsers);

const now=1_800_000_000_000;
const admin={uid:'admin1',teyzaAdmin:true,email_verified:true,auth_time:now/1000};
const regular={uid:'shopper1',email_verified:true,email:'shopper@example.test',auth_time:now/1000};
class FakeDB{
 constructor({allocationFails=false}={}){this.rows=new Map();this.allocationFails=allocationFails;}
 async runTransaction(fn){const writes=[],tx={get:ref=>ref.get(),set:(ref,data)=>{writes.push([ref,data]);}};const result=await fn(tx);const previous=new Map(this.rows);try{for(const [ref,data] of writes)await ref.set(data);}catch(e){this.rows=previous;throw e;}return result;}
 doc(path){const db=this;return {
   async get(){const record=db.rows.get(path);return {exists:record!==undefined,data:()=>record};},
   async set(data){if(db.allocationFails&&path.startsWith('teyzaNbcConsultants/'))throw Error('Synthetic allocation write failure');db.rows.set(path,structuredClone(data));},
   async update(data){const old=db.rows.get(path);if(!old)throw Error('Missing '+path);
     db.rows.set(path,{...old,...structuredClone(data)});}
 };}
}
function fixture({sendFails=false,claimsFail=false,allocationFails=false}={}){
 const db=new FakeDB({allocationFails}),users=new Map([
  ['admin1',{uid:'admin1',email:'reviewer@teyza.co.za',emailVerified:true,
    disabled:false,customClaims:{teyzaAdmin:true},providerData:[]}],
  ['shopper1',{uid:'shopper1',email:'shopper@example.test',emailVerified:true,
    disabled:false,providerData:[{providerId:'password'}]}]
 ]);
 let counter=0;const sent=[],revoked=[];
 const findEmail=async email=>{const u=[...users.values()].find(x=>x.email===email);
   if(!u)throw Object.assign(Error('not found'),{code:'auth/user-not-found'});return u;};
 const service=createAdminUsers({db,clock:()=>now,
  rate:async()=>{},
  getAuthUser:async uid=>users.get(uid)||Promise.reject(Error('not found')),
  getAuthUserByEmail:findEmail,
  listAuthUsers:async(limit,pageToken)=>{
    const offset=pageToken?Number(pageToken):0;
    const all=[...users.values()].slice(offset,offset+limit);
    return {users:all,pageToken:offset+limit<users.size?String(offset+limit):undefined};
  },
  createAuthUser:async values=>{
    assert(values.password.length>=40);
    assert.equal(values.emailVerified,false);
    assert.equal(typeof values.disabled,'boolean');
    assert(!Object.prototype.hasOwnProperty.call(values,'customClaims'));
    const user={uid:'created'+(++counter),...values,providerData:[]};
    delete user.password;users.set(user.uid,user);return user;
  },
  setAuthClaims:async(uid,claims)=>{if(claimsFail)throw Error('Synthetic claim failure');const old=users.get(uid);assert(old.disabled===true);assert.deepEqual(claims,{teyzaNbcOnboarding:true});users.set(uid,{...old,customClaims:claims});},
  updateAuthUser:async(uid,fields)=>{const old=users.get(uid);
    assert(old);if(fields.disabled===false&&old.customClaims?.teyzaNbcOnboarding===true){assert(db.rows.get('teyzaNbcConsultants/'+uid)?.active===true,'Save allocation before enabling consultant credentials');}const updated={...old,...fields};users.set(uid,updated);return updated;},
  revokeAuthTokens:async uid=>revoked.push(uid),
  sendPasswordResetEmail:async email=>{
    if(sendFails)throw Error('Firebase mail unavailable');
    sent.push(email);
  },
 });
 return {db,service,users,sent,revoked};
}
const reject=(promise,status)=>assert.rejects(promise,err=>err.status===status);

test('Only recently signed-in verified reviewers can list and create users',async()=>{
 const {service}=fixture();
 await reject(service.execute(regular,'ops_users'),403);
 await reject(service.execute({...admin,auth_time:now/1000-301},'ops_users'),401);
 await reject(service.execute({...admin,email_verified:false},'ops_users'),403);
 await reject(service.execute({...admin,teyzaPhoneBootstrap:true},'ops_users'),401);
 await reject(service.execute(regular,'ops_user_create',{
   email:'new@example.test',displayName:'A User',requestedRole:'shopper',confirmed:true}),403);
 const result=await service.execute(admin,'ops_users');
 assert.equal(result.users.length,2);
 assert(result.users.some(u=>u.admin===true));
 assert(result.users.every(u=>!Object.prototype.hasOwnProperty.call(u,'password')));
});
test('Admin creates a non-privileged shopper and mails a password setup link once',async()=>{
 const {service,users,sent,db}=fixture();
 const input={email:'New@Example.Test',displayName:'First Customer',
   requestedRole:'shopper',confirmed:true,teyzaAdmin:true,emailVerified:true};
 const created=await service.execute(admin,'ops_user_create',input);
 assert.equal(created.created,true);assert.equal(created.inviteSent,true);
 assert.equal(created.user.email,'new@example.test');
 assert.equal(created.user.verified,false);assert.equal(created.user.admin,false);
 assert.equal(created.user.registeredRole,'shopper');
 assert.deepEqual(sent,['new@example.test']);
 assert.equal(users.get(created.user.uid).customClaims,undefined);
 assert(!JSON.stringify(created).includes('password'));
 assert(db.rows.get('teyzaAdminUserAudit/'+created.user.uid)===undefined);
 const detail=await service.execute(admin,'ops_user_detail',{userUid:created.user.uid});
 assert.equal(detail.user.invitationStatus,'sent');
 assert.equal(detail.seller,null);
 await reject(service.execute(admin,'ops_user_create',input),409);
});
test('Seller account invitation does not bypass verification or grant shop approval',async()=>{
 const {service,db}=fixture();
 const result=await service.execute(admin,'ops_user_create',{
   email:'store@example.test',displayName:'Store Owner',requestedRole:'seller',confirmed:true});
 assert.equal(result.user.registeredRole,'seller');
 assert.equal(db.rows.get('teyzaSellerAccounts/'+result.user.uid),undefined);
 assert(!result.user.admin);
});
test('Failed email delivery is visible and reviewer may resend without recreating account',async()=>{
 const {service,db}=fixture({sendFails:true});
 const created=await service.execute(admin,'ops_user_create',{
   email:'owner@example.test',displayName:'Owner',requestedRole:'seller',confirmed:true});
 assert.equal(created.created,true);
 assert.equal(created.inviteSent,false);
 assert.equal(db.rows.get('teyzaAdminProvisionedUsers/'+created.user.uid).invitationStatus,'failed');
 await assert.rejects(service.execute(admin,'ops_user_invite',{userUid:created.user.uid}),/Firebase mail unavailable/);
});
test('Suspend and reinstate regular users, revoke tokens and protect admins and self',async()=>{
 const {service,users,revoked}=fixture();
 await reject(service.execute(admin,'ops_user_set_disabled',{
   userUid:'admin1',disabled:true,confirmed:true}),403);
 await reject(service.execute(admin,'ops_user_set_disabled',{
   userUid:'shopper1',disabled:true}),422);
 await service.execute(admin,'ops_user_set_disabled',{
   userUid:'shopper1',disabled:true,confirmed:true});
 assert.equal(users.get('shopper1').disabled,true);
 assert.deepEqual(revoked,['shopper1']);
 await service.execute(admin,'ops_user_set_disabled',{
   userUid:'shopper1',disabled:false,confirmed:true});
 assert.equal(users.get('shopper1').disabled,false);
 assert.deepEqual(revoked,['shopper1']);
 await reject(service.execute(admin,'ops_user_invite',{userUid:'admin1'}),403);
});

test('Users and access distinguishes approved account, pending verification and active product selling',async()=>{
  const {service,db}=fixture();
  db.rows.set('teyzaSellerAccounts/shopper1',{
    uid:'shopper1',category:'spaza',shopName:'Pilot Spaza',phone:'+27712345678',
    approvalStatus:'approved',listingPlan:'basic'
  });
  db.rows.set('teyzaMobileVerification/shopper1',{
    ownerUid:'shopper1',status:'pending_review',submissionId:'selfie1'
  });
  db.rows.set('teyzaBilling/shopper1',{
    ownerUid:'shopper1',status:'paid',paymentProvider:'paystack',paymentEnvironment:'live',
    paidUntil:now+86400000
  });
  let result=await service.execute(admin,'ops_user_detail',{userUid:'shopper1'});
  assert.equal(result.seller.approvalStatus,'approved');
  assert.equal(result.seller.verificationStatus,'pending_review');
  assert.equal(result.seller.membershipPaid,true);
  assert.equal(result.seller.verifiedOwner,false);
  assert.equal(result.seller.sellingUnlocked,false);
  db.rows.set('teyzaMobileVerification/shopper1',{
    ownerUid:'shopper1',status:'approved',submissionId:'selfie1'
  });
  db.rows.set('teyzaSellerOnboarding/shopper1',{
    requiredVersion:2,completedAt:now,moderationBlocked:false,
    sellingStatus:'pending_approval',verifiedPhone:'+27712345678',selfieSubmissionId:'selfie1'
  });
  result=await service.execute(admin,'ops_user_detail',{userUid:'shopper1'});
  assert.equal(result.seller.verificationStatus,'approved');
  assert.equal(result.seller.registrationReady,true);
  assert.equal(result.seller.verifiedOwner,true);
  assert.equal(result.seller.sellingUnlocked,true);
});

test('Full Admin can invite only a NEW restricted acquisition administrator, never full administrator',async()=>{
 const {service,users,sent,db}=fixture(),data={email:'acquisition@example.test',displayName:'Acquisition Staff',requestedRole:'acquisition_admin',provinces:['Gauteng','Limpopo'],confirmed:true,teyzaAdmin:true,customClaims:{teyzaAdmin:true},emailVerified:true};
 await reject(service.execute(regular,'ops_user_create',data),403);
 await reject(service.execute(admin,'ops_user_create',{...data,requestedRole:'admin'}),422);
 const r=await service.execute(admin,'ops_user_create',data),u=users.get(r.user.uid);
 assert.deepEqual(u.customClaims,{teyzaNbcOnboarding:true});assert.equal(u.disabled,false);
 assert.equal(u.emailVerified,false);assert.equal(r.user.admin,false);assert.equal(r.user.acquisitionAdmin,true);
 assert.equal(db.rows.get('teyzaAdminProvisionedUsers/'+u.uid).requestedRole,'acquisition_admin');
 assert.equal(db.rows.get('teyzaAdminProvisionedUsers/'+u.uid).requiresNbcAllocation,true);
 assert.deepEqual(r.user.nbcAllocation,{provinces:['Gauteng','Limpopo'],active:true});
 assert.deepEqual((await service.execute(admin,'ops_user_detail',{userUid:u.uid})).user.nbcAllocation,r.user.nbcAllocation);
 assert.equal(db.rows.get('teyzaNbcConsultants/'+u.uid).uid,u.uid);
 assert.deepEqual(sent,['acquisition@example.test']);
 await reject(service.execute(admin,'ops_user_create',data),409);
 await service.execute(admin,'ops_user_set_disabled',{userUid:u.uid,disabled:true,confirmed:true});
 assert.equal(users.get(u.uid).disabled,true);
 await service.execute(admin,'ops_user_set_disabled',{userUid:u.uid,disabled:false,confirmed:true});
 assert.equal(users.get(u.uid).disabled,false);
});

test('Failed restricted claim setup stays disabled and sends no email',async()=>{
 const {service,users,sent,db}=fixture({claimsFail:true});
 await reject(service.execute(admin,'ops_user_create',{email:'failed@example.test',displayName:'Failed Staff',requestedRole:'acquisition_admin',provinces:['Gauteng'],confirmed:true}),503);
 const u=[...users.values()].find(x=>x.email==='failed@example.test');
 assert(u.disabled===true);assert.equal(u.customClaims,undefined);assert.deepEqual(sent,[]);
 assert.equal(db.rows.get('teyzaAdminProvisionedUsers/'+u.uid).invitationStatus,'provisioning_failed');
 await reject(service.execute(admin,'ops_user_set_disabled',{userUid:u.uid,disabled:false,confirmed:true}),409);
 await reject(service.execute(admin,'ops_user_invite',{userUid:u.uid}),409);
});


test('New consultant requires a valid province before any identity is created',async()=>{
 const {service,users,sent}=fixture();
 const input={email:'newstaff@example.test',displayName:'New Staff',requestedRole:'acquisition_admin',confirmed:true};
 for(const provinces of [undefined,[],['Unknown'],['Gauteng','Gauteng'],'Gauteng'])
  await reject(service.execute(admin,'ops_user_create',{...input,provinces}),422);
 assert.equal(users.size,2);assert.deepEqual(sent,[]);
 await reject(service.execute(admin,'ops_user_create',{...input,requestedRole:'shopper',provinces:['Gauteng']}),422);
});
test('Allocation storage failure leaves new consultant disabled and cannot invite or reactivate',async()=>{
 const {service,users,sent,db}=fixture({allocationFails:true});
 await reject(service.execute(admin,'ops_user_create',{email:'noallocation@example.test',displayName:'Failed Allocation',requestedRole:'acquisition_admin',provinces:['KwaZulu-Natal'],confirmed:true}),503);
 const user=[...users.values()].find(u=>u.email==='noallocation@example.test');
 assert.equal(user.disabled,true);assert.equal(db.rows.get('teyzaNbcConsultants/'+user.uid),undefined);
 assert.deepEqual(sent,[]);
 await reject(service.execute(admin,'ops_user_set_disabled',{userUid:user.uid,disabled:false,confirmed:true}),409);
 await reject(service.execute(admin,'ops_user_invite',{userUid:user.uid}),409);
});
test('Missing allocation prevents password reset and reactivation for existing consultant',async()=>{
 const {service,db,sent}=fixture();
 const r=await service.execute(admin,'ops_user_create',{email:'staff@example.test',displayName:'Staff',requestedRole:'acquisition_admin',provinces:['Western Cape'],confirmed:true});
 const uid=r.user.uid;
 await service.execute(admin,'ops_user_set_disabled',{userUid:uid,disabled:true,confirmed:true});
 db.rows.delete('teyzaNbcConsultants/'+uid);
 await reject(service.execute(admin,'ops_user_set_disabled',{userUid:uid,disabled:false,confirmed:true}),409);
 await reject(service.execute(admin,'ops_user_invite',{userUid:uid}),409);
 assert.equal(sent.length,1);
});

test('New NBC registration atomically reserves a shared sender but cannot enable sending before verification',async()=>{
 const {service,users,sent,db}=fixture(),N=require('./nbc-registration');
 const base={displayName:'Synthetic Consultant',requestedRole:'acquisition_admin',provinces:['KwaZulu-Natal'],confirmed:true};
 const sender={sender:'0700000001',note:'Synthetic company ownership and device authorisation',confirmed:true,shareConfirmed:false};
 for(const invalid of [{...sender,sender:'0798261972'},{...sender,confirmed:false},{...sender,note:''},{...sender,shareConfirmed:'yes'}]){
  await reject(service.execute(admin,'ops_user_create',{...base,email:'invalid@example.test',manualSender:invalid}),422);
 }
 await reject(service.execute(admin,'ops_user_create',{...base,requestedRole:'shopper',email:'invalid@example.test',manualSender:sender}),422);
 assert.equal(users.size,2);assert.equal(sent.length,0);
 // An enabled existing pilot must not turn the new reserved sender on.
 db.rows.set(N.SENDER_CONTROL,{enabled:true,entries:[]});
 const first=await service.execute(admin,'ops_user_create',{...base,email:'first-nbc@example.test',manualSender:sender});
 assert.deepEqual(first.user.nbcManualSender,{sender:'+27700000001',active:false,shared:false,pilotEnabled:true});
 assert.equal(first.user.verified,false);assert.equal(first.user.acquisitionAdmin,true);
 assert.equal(db.rows.get('teyzaNbcConsultants/'+first.user.uid).provinces[0],'KwaZulu-Natal');
 await reject(service.execute(admin,'ops_user_create',{...base,email:'second-nbc@example.test',provinces:['Gauteng'],manualSender:sender}),409);
 assert.equal(users.size,3);
 const second=await service.execute(admin,'ops_user_create',{...base,email:'second-nbc@example.test',provinces:['Gauteng'],manualSender:{...sender,shareConfirmed:true}});
 assert.equal(second.user.nbcManualSender.shared,true);assert.equal(second.user.nbcManualSender.active,false);
 const directory=db.rows.get(N.SENDER_CONTROL);
 assert.equal(directory.entries.length,2);assert(directory.entries.every(e=>e.shared===true&&e.active===false));
 assert.equal((await service.execute(admin,'ops_user_detail',{userUid:first.user.uid})).user.nbcManualSender.shared,true);
 await service.execute(admin,'ops_user_reserve_sender',{userUid:first.user.uid,...sender,shareConfirmed:true,active:true});
 assert(db.rows.get(N.SENDER_CONTROL).entries.every(e=>e.active===false));
 assert.deepEqual(sent,['first-nbc@example.test','second-nbc@example.test']);
});
test('Failed atomic province/sender reservation leaves the new consultant disabled and sends no invitation',async()=>{
 const {service,users,sent,db}=fixture({allocationFails:true}),N=require('./nbc-registration');
 await reject(service.execute(admin,'ops_user_create',{email:'failed-sender@example.test',displayName:'Synthetic failure',requestedRole:'acquisition_admin',provinces:['Gauteng'],confirmed:true,manualSender:{sender:'0700000001',note:'Synthetic company account review',confirmed:true}}),503);
 const user=[...users.values()].find(u=>u.email==='failed-sender@example.test');
 assert.equal(user.disabled,true);assert.equal(db.rows.get(N.SENDER_CONTROL),undefined);assert.equal(db.rows.get('teyzaNbcConsultants/'+user.uid),undefined);assert.deepEqual(sent,[]);
});

test('Full initial NBC team can register with inactive shared company sender reservations',async()=>{
 const {service,db,users,sent}=fixture();
 const number='+27821234567';
 const provinces=['KwaZulu-Natal','Eastern Cape','Western Cape','Gauteng','Free State','Limpopo','Mpumalanga','Northern Cape','North West','KwaZulu-Natal'];
 for(let i=0;i<10;i++){
  const result=await service.execute(admin,'ops_user_create',{email:'staff'+i+'@example.test',displayName:'Consultant '+i,requestedRole:'acquisition_admin',confirmed:true,provinces:[provinces[i]],manualSender:{sender:number,confirmed:true,shareConfirmed:true,note:'Synthetic company linked-device approval'}});
  assert.equal(result.created,true);assert.equal(result.user.verified,false);assert.deepEqual(users.get(result.user.uid).customClaims,{teyzaNbcOnboarding:true});assert.equal(result.user.nbcManualSender.active,false);assert.deepEqual(result.user.nbcAllocation.provinces,[provinces[i]]);
 }
 const directory=db.rows.get('teyzaNbcControl/manualSenders');
 assert.equal(directory.enabled,false);assert.equal(directory.entries.length,10);assert(directory.entries.every(e=>e.active===false&&e.shared===true));assert.equal(sent.length,10);
});

test('Expanded sender directory retains bounds, explicit sharing and immutable sender attribution',()=>{
 const N=require('./nbc-registration');const number='+27821234567';const entries=Array.from({length:50},(_,i)=>({uid:'staff'+i,sender:number,active:false,shared:true}));const control={enabled:false,entries};
 const assignment={sender:number,shareConfirmed:true,note:'Synthetic review'};
 assert.equal(N.manualSenderView(control,'staff49').active,false);
 assert.throws(()=>N.validateSenderSlot(control,'extra',assignment),e=>e.status===409&&/directory is full/.test(e.message));
 assert.throws(()=>N.validateSenderSlot(control,'staff1',{...assignment,shareConfirmed:false}),e=>e.status===409);
 assert.throws(()=>N.validateSenderSlot(control,'staff1',{...assignment,sender:'+27821234568'}),e=>e.status===409);
 assert.equal(N.senderAllocationPlan(control,'staff1',assignment,false,'admin1',now).control.entries.length,50);
});

test('Existing NBC directory reports production operational approval independently of current service availability',async()=>{
 const {service,db,users}=fixture();const c=await service.execute(admin,'ops_user_create',{email:'verified-nbc@example.test',displayName:'Synthetic NBC',requestedRole:'acquisition_admin',confirmed:true,provinces:['Gauteng','Eastern Cape']});
 const uid=c.user.uid;users.get(uid).emailVerified=true;
 const ctl={enforce:true,operationalTeam:{enabled:true,geographyPolicy:'admin-reviewed-provinces-v2',consultantUids:[uid]}};
 db.rows.set('teyzaNbcControl/scope',ctl);
 let u=(await service.execute(admin,'ops_user_detail',{userUid:uid})).user;
 assert.equal(u.nbcOperationalApproved,true);assert.equal(u.nbcOperationalAvailable,true);assert.equal(u.nbcOperationalEnabled,true);
 db.rows.set('teyzaNbcControl/scope',{...ctl,operationalTeam:{...ctl.operationalTeam,enabled:false}});
 u=(await service.execute(admin,'ops_user_detail',{userUid:uid})).user;
 assert.equal(u.nbcOperationalApproved,true);assert.equal(u.nbcOperationalAvailable,false);assert.equal(u.nbcOperationalEnabled,false);
});
