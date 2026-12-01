'use strict';
// Keep the production onboarding claim on the Firebase token. Only the
// trusted request dispatcher may adapt an approved request for legacy
// acquisition internals. Never issue the old broad claim to a new NBC.
const D=require('./domain'),G=require('./acquisition-geography');
const marker=Symbol('server-verified-nbc-pilot');
const CONTROL='teyzaNbcControl/scope',ROOT='teyzaNbcConsultants',PROVISION='teyzaAdminProvisionedUsers';
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const onboarding=c=>c?.teyzaNbcOnboarding===true&&c.teyzaAcquisitionAdmin!==true&&c.teyzaAdmin!==true&&c.teyzaSupportAgent!==true;
const legacy=c=>c?.teyzaAcquisitionAdmin===true&&c.teyzaNbcOnboarding!==true&&c.teyzaAdmin!==true&&c.teyzaSupportAgent!==true;
const restricted=c=>onboarding(c)||legacy(c);
const validProfile=(uid,p)=>p?.uid===uid&&p.active===true&&Array.isArray(p.provinces)&&p.provinces.length>0&&p.provinces.length<=9&&new Set(p.provinces).size===p.provinces.length&&p.provinces.every(x=>G.provinces.includes(x));
const validRegistration=(uid,p)=>p?.ownerUid===uid&&p.requestedRole==='acquisition_admin'&&p.registrationOnly===true&&p.requiresNbcAllocation===true&&p.invitationStatus!=='provisioning_failed';
function pilotIds(control){
 const ids=control?.operationalPilot?.consultantUids;
 return Array.isArray(ids)&&ids.length<=4&&new Set(ids).size===ids.length&&ids.every(validId)?ids:null;
}
function available(control){return control?.enforce===true&&control?.operationalPilot?.enabled===true&&pilotIds(control)!==null;}
function approved(uid,profile,provision,control){
 return validId(uid)&&available(control)&&pilotIds(control).includes(uid)&&validProfile(uid,profile)&&validRegistration(uid,provision);
}
async function read(db,p,tx){const s=await(tx?tx.get(db.doc(p)):db.doc(p).get());return s.exists?s.data():null;}
async function status(db,uid,tx=null,knownProfile=undefined){
 const [profile,provision,control]=await Promise.all([knownProfile===undefined?read(db,ROOT+'/'+uid,tx):knownProfile,read(db,PROVISION+'/'+uid,tx),read(db,CONTROL,tx)]);
 return {profile,provision,control,enabled:approved(uid,profile,provision,control)};
}
async function staffEligible(db,user,profile,tx){
 if(!user||user.disabled===true||user.emailVerified!==true||!validProfile(user.uid,profile))return false;
 if(legacy(user.customClaims))return true;
 return onboarding(user.customClaims)&&(await status(db,user.uid,tx,profile)).enabled;
}
function adapt(auth,verified){
 if(!onboarding(auth)||verified!==true)D.fail(403,'Operational NBC access is not enabled.');
 const copy={...auth,teyzaAcquisitionAdmin:true,[marker]:true};
 delete copy.teyzaNbcOnboarding;
 return copy;
}
const adapted=auth=>auth?.[marker]===true;
module.exports={CONTROL,ROOT,PROVISION,onboarding,legacy,restricted,validProfile,validRegistration,pilotIds,available,approved,status,staffEligible,adapt,adapted};
