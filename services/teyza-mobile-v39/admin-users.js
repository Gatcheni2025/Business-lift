'use strict';
const crypto=require('node:crypto');
const D=require('./domain');
const P=require('./publication');
const N=require('./nbc-registration'),Pilot=require('./nbc-pilot-access');
const {validProvinces,parseManualSender,validateSenderSlot,senderAllocationPlan,manualSenderView,SENDER_CONTROL}=N;
const {recentAdmin}=require('./seller-experience');

// Only privileged server-side Firebase Admin SDK functions are used. Never
// accept role claims, passwords, or email verification status from the client.
const actions=new Set([
 'ops_users','ops_user_detail','ops_user_create',
 'ops_user_invite','ops_user_set_disabled','ops_user_reserve_sender',
]);
function clean(user,registration=null,allocation=null,sender=null){
 return {
  uid:user.uid,email:user.email||'',displayName:user.displayName||'',
  phone:user.phoneNumber||'',disabled:user.disabled===true,
  verified:user.emailVerified===true,
  admin:user.customClaims?.teyzaAdmin===true,
  acquisitionAdmin:N.restricted(user.customClaims),
  nbcRegistrationOnly:N.onboarding(user.customClaims),
  providers:(user.providerData||[]).map(p=>p.providerId).filter(Boolean),
  createdAt:user.metadata?.creationTime||'',
  registeredRole:registration?.requestedRole||null,
  invitationStatus:registration?.invitationStatus||null,
  ...(N.restricted(user.customClaims)?{nbcAllocation:allocation?.uid===user.uid&&validProvinces(allocation.provinces)?{provinces:allocation.provinces,active:allocation.active===true}:null,nbcManualSender:sender}:{}),
 };
}
function email(value){
 const result=D.text(value,'user email address',254).toLowerCase();
 if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(result))
   D.fail(422,'Enter a valid user email address.');
 return result;
}
function createAdminUsers({db,clock=Date.now,rate,
  listAuthUsers,getAuthUser,getAuthUserByEmail,createAuthUser,
  updateAuthUser,setAuthClaims,revokeAuthTokens,sendPasswordResetEmail}){
 const doc=path=>db.doc(path);
 const allocationFor=async user=>{if(!N.restricted(user.customClaims))return null;const row=await doc('teyzaNbcConsultants/'+D.id(user.uid)).get();return row.exists?row.data():null;};
 async function requireAllocation(user){
  const allocation=await allocationFor(user);
  if(allocation?.uid!==user.uid||allocation.active!==true||!validProvinces(allocation.provinces))D.fail(409,'Allocate and activate a valid province for this consultant first.');
  return allocation;
 }
 const operationalFor=async user=>{const state=await Pilot.status(db,user.uid);return {nbcOperationalEnabled:!user.disabled&&user.emailVerified===true&&state.enabled,nbcOperationalApproved:Pilot.hasTeam(state.control)&&Pilot.pilotIds(state.control)?.includes(user.uid)===true,nbcOperationalAvailable:Pilot.hasTeam(state.control)&&Pilot.available(state.control)};};
 const senderDirectory=async()=>{const row=await doc(SENDER_CONTROL).get();return row.exists?row.data():null;};
 const senderFor=async user=>N.restricted(user.customClaims)?manualSenderView(await senderDirectory(),user.uid):null;
 const requireSupport=fn=>{if(typeof fn!=='function')D.fail(503,'Firebase user administration is not configured.');return fn;};
 async function log(actor,action,target,details={}){
  await doc('teyzaAdminUserAudit/'+crypto.randomUUID()).set({
    actorUid:actor.uid,action,target,details,createdAt:clock()
  });
 }
 async function execute(actor,action,data={}){
  recentAdmin(actor,clock);
  const uid=D.id(actor.uid);
  await rate(uid,'admin-users',45,60000);
  if(action==='ops_users'){
   const pageToken=data.after?D.text(data.after,'user page token',2048):undefined;
   const page=await requireSupport(listAuthUsers)(30,pageToken);
   const rows=await Promise.all((page.users||[]).map(async user=>{
     const record=await doc('teyzaAdminProvisionedUsers/'+user.uid).get();
     return {...clean(user,record.exists?record.data():null,await allocationFor(user),await senderFor(user)),...(N.onboarding(user.customClaims)?await operationalFor(user):{})};
   }));
   return {users:rows,next:page.pageToken||null};
  }
  if(action==='ops_user_detail'){
   const target=D.id(data.userUid),user=await requireSupport(getAuthUser)(target);
   const [provision,seller,verification,onboarding,shop,billing]=await Promise.all([
     doc('teyzaAdminProvisionedUsers/'+target).get(),
     doc('teyzaSellerAccounts/'+target).get(),
     doc('teyzaMobileVerification/'+target).get(),
     doc('teyzaSellerOnboarding/'+target).get(),
     doc('teyzaPublicShops/'+target).get(),
     doc('teyzaBilling/'+target).get()
   ]);
   const account=seller.exists?seller.data():null;
   const selfie=verification.exists?verification.data():null;
   const bill=billing.exists?billing.data():null;
   const publication=account?P.state(target,account,onboarding.exists?onboarding.data():{},
     selfie,shop.exists?shop.data():null,bill,clock()):null;
   return {user:{...clean(user,provision.exists?provision.data():null,await allocationFor(user),await senderFor(user)),...(N.onboarding(user.customClaims)?await operationalFor(user):{})},
     seller:account?{
       shopName:account.shopName||'',
       category:account.category||'',
       approvalStatus:account.approvalStatus||'pending',
       verificationStatus:selfie?.status||'not_submitted',
       verifiedOwner:publication.approved,
       registrationReady:publication.ready,
       sellingUnlocked:publication.canSell,
       membershipPaid:P.entitled(target,account,bill,clock()),
       complimentaryAccess:P.complimentary(target,account,bill,clock()),
     }:null};
  }
  if(action==='ops_user_create'){
   const address=email(data.email);
   const displayName=D.text(data.displayName,'user display name',120);
   const requestedRole=data.requestedRole;
   if(!['shopper','seller','acquisition_admin'].includes(requestedRole))
     D.fail(422,'Choose Shopper, Seller or National Business Development Consultant.');
   const restricted=requestedRole==='acquisition_admin';
   if(!restricted&&data.manualSender!==undefined)D.fail(422,'Company WhatsApp sender allocation is for National Business Development Consultants only.');
   const assignment=restricted&&data.manualSender!==undefined?parseManualSender(data.manualSender):null;
   if(restricted){
    requireSupport(setAuthClaims);requireSupport(updateAuthUser);
    if(!validProvinces(data.provinces))D.fail(422,'Select a primary province and only valid additional provinces for the consultant.');
   }else if(data.provinces!==undefined)D.fail(422,'Province allocation is for National Business Development Consultants only.');
   if(data.confirmed!==true)
     D.fail(422,'Confirm that this person requested an account.');
   if(assignment)validateSenderSlot(await senderDirectory(),null,assignment);
   // Separate bounded staff-invitation quota supports the initial ten-person team.
   await rate(uid,restricted?'admin-nbc-create':'admin-user-create',restricted?12:5,86400000);
   // Do not overwrite existing accounts, take over users or create admins.
   try{
     const found=await requireSupport(getAuthUserByEmail)(address);
     if(found)D.fail(409,'This email already has a Teyza account. Open it in Users instead.');
   }catch(e){
     if(e.status)throw e;
     if(e.code!=='auth/user-not-found')throw e;
   }
   // A random, never disclosed password keeps the account inaccessible until
   // the user receives a Firebase password reset email and chooses their own.
   let user=await requireSupport(createAuthUser)({
     email:address,displayName,emailVerified:false,
     password:crypto.randomBytes(42).toString('base64url'),
     disabled:restricted,
   });
   const ref=doc('teyzaAdminProvisionedUsers/'+user.uid);
   await ref.set({ownerUid:user.uid,email:address,displayName,
     requestedRole,invitedBy:uid,createdAt:clock(),
     invitationStatus:'pending',...(restricted?{requiresNbcAllocation:true,registrationOnly:true}: {})});
   await log(actor,action,user.uid,{requestedRole,...(restricted?{provinces:data.provinces}: {})});
   let allocation=null,sender=null;
   if(restricted){
    // Provision only NEW, initially disabled accounts. Do not copy client
    // claims, elevate existing users, or enable the account before the scope
    // has been installed. A failure leaves no unscoped administrator session.
    try{
     await requireSupport(setAuthClaims)(user.uid,{teyzaNbcOnboarding:true});
     const at=clock();
     allocation={uid:user.uid,displayName,provinces:[...data.provinces],active:true,updatedAt:at,updatedBy:uid};
     // Save the same server-owned allocation consumed by Business Acquisition
     // before enabling credentials or delivering the setup link.
     const audit={actorUid:uid,consultantUid:user.uid,previous:null,provinces:allocation.provinces,active:true,at,source:'user_provisioning'};
     if(assignment){
      // Reserve the company number while Auth is disabled. The sender stays
      // inactive even if the global pilot is already enabled. Full Admin
      // must verify email and linked device access before activating it.
      sender=await db.runTransaction(async tx=>{
       const controlRef=doc(SENDER_CONTROL),old=await tx.get(controlRef),plan=senderAllocationPlan(old.exists?old.data():null,user.uid,assignment,false,uid,at);
       tx.set(doc('teyzaNbcConsultants/'+user.uid),allocation);
       tx.set(doc('teyzaNbcAllocationAudit/'+crypto.randomUUID()),audit);
       tx.set(controlRef,plan.control);
       tx.set(doc('teyzaNbcAllocationAudit/'+crypto.randomUUID()),{...plan.audit,source:'user_provisioning'});
       return manualSenderView(plan.control,user.uid);
      });
     }else{
      await doc('teyzaNbcConsultants/'+user.uid).set(allocation);
      await doc('teyzaNbcAllocationAudit/'+crypto.randomUUID()).set(audit);
     }
     user=await requireSupport(updateAuthUser)(user.uid,{disabled:false});
     if(!N.onboarding(user.customClaims))
      throw Error('Unexpected restricted account claims.');
    }catch(_){
     await requireSupport(updateAuthUser)(user.uid,{disabled:true}).catch(()=>{});
     await ref.update({invitationStatus:'provisioning_failed',updatedAt:clock()}).catch(()=>{});
     D.fail(503,'Account setup was not completed. No invitation sent. Inspect the disabled account with the project owner before retrying.');
    }
   }
   let inviteSent=false;
   try{
     await requireSupport(sendPasswordResetEmail)(address);
     inviteSent=true;
     await ref.update({invitationStatus:'sent',invitationSentAt:clock()});
     await log(actor,'ops_user_invite',user.uid,{sent:true});
   }catch(_){
     await ref.update({invitationStatus:'failed',updatedAt:clock()});
   }
   return {created:true,user:clean(user,{requestedRole,invitationStatus:inviteSent?'sent':'failed'},allocation,sender),
     inviteSent};
  }
  if(action==='ops_user_reserve_sender'){
   const target=D.id(data.userUid),assignment=parseManualSender(data),user=await requireSupport(getAuthUser)(target);
   if(!N.onboarding(user?.customClaims)||user.disabled)D.fail(409,'Choose an active registration-only consultant.');
   await requireAllocation(user);
   return db.runTransaction(async tx=>{
    const controlRef=doc(SENDER_CONTROL),profileRef=doc('teyzaNbcConsultants/'+target),provisionRef=doc('teyzaAdminProvisionedUsers/'+target);
    const [old,p,r]=await Promise.all([tx.get(controlRef),tx.get(profileRef),tx.get(provisionRef)]);
    const profile=p.data(),provision=r.data();
    if(profile?.uid!==target||profile.active!==true||!validProvinces(profile.provinces)||provision?.ownerUid!==target||provision.registrationOnly!==true||provision.invitationStatus==='provisioning_failed')D.fail(409,'Consultant registration is incomplete.');
    const plan=senderAllocationPlan(old.exists?old.data():null,target,assignment,false,uid,clock());
    tx.set(controlRef,plan.control);tx.set(doc('teyzaNbcAllocationAudit/'+crypto.randomUUID()),{...plan.audit,source:'registration_only'});
    return {saved:true,nbcManualSender:manualSenderView(plan.control,target)};
   });
  }
  if(action==='ops_user_invite'){
   const target=D.id(data.userUid);
   if(target===uid)D.fail(403,'Do not send a password setup link to yourself from the admin desk.');
   const user=await requireSupport(getAuthUser)(target);
   if(user.customClaims?.teyzaAdmin===true)D.fail(403,'Administrator accounts are managed by the project owner.');
   if(!user.email)D.fail(409,'This account has no email address.');
   const provision=await doc('teyzaAdminProvisionedUsers/'+target).get();
   if(provision.data()?.requestedRole==='acquisition_admin'&&(!N.restricted(user.customClaims)||user.disabled===true||provision.data()?.invitationStatus==='provisioning_failed'))D.fail(409,'Restricted account setup or activation is incomplete. Review before sending.');
   if(N.onboarding(user.customClaims))await requireAllocation(user);
   await rate(uid,'admin-user-invite',10,86400000);
   await requireSupport(sendPasswordResetEmail)(user.email);
   const ref=doc('teyzaAdminProvisionedUsers/'+target);
   const registration=await ref.get();
   if(registration.exists&&registration.data().ownerUid===target)
     await ref.update({invitationStatus:'sent',invitationSentAt:clock()});
   await log(actor,action,target,{sent:true});
   return {sent:true};
  }
  if(action==='ops_user_set_disabled'){
   const target=D.id(data.userUid),disabled=data.disabled;
   if(typeof disabled!=='boolean'||data.confirmed!==true)
     D.fail(422,'Confirm whether to suspend or reactivate this account.');
   if(target===uid)D.fail(403,'You cannot suspend your own administrator session.');
   const user=await requireSupport(getAuthUser)(target);
   if(user.customClaims?.teyzaAdmin===true)
     D.fail(403,'Administrator access must be managed by the Teyza project owner.');
   if(!disabled){
    const provision=await doc('teyzaAdminProvisionedUsers/'+target).get();
    if(provision.data()?.requestedRole==='acquisition_admin'&&(!N.restricted(user.customClaims)||provision.data()?.invitationStatus==='provisioning_failed'))D.fail(409,'Restricted account setup is incomplete. Contact the project owner.');
    if(N.onboarding(user.customClaims))await requireAllocation(user);
   }
   if(user.disabled===disabled)return {updated:false,disabled};
   await requireSupport(updateAuthUser)(target,{disabled});
   if(disabled)await requireSupport(revokeAuthTokens)(target);
   await log(actor,action,target,{disabled});
   return {updated:true,disabled};
  }
  D.fail(404,'Unknown administrator operation.');
 }
 return {execute};
}
module.exports={actions,createAdminUsers};
