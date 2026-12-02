'use strict';
// Keep the production onboarding claim on the Firebase token. Only the
// trusted request dispatcher may adapt an approved request for legacy
// acquisition internals. Never issue the old broad claim to a new NBC.
const D=require('./domain'),G=require('./acquisition-geography'),crypto=require('node:crypto');
const REVIEW_POLICY='admin-reviewed-province-v1';
const TEAM_POLICY='admin-reviewed-provinces-v2',MAX_TEAM=50;
const hasTeam=control=>control!=null&&Object.hasOwn(control,'operationalTeam');
const approvalKey=control=>hasTeam(control)?'operationalTeam':'operationalPilot';
const approvalLimit=control=>hasTeam(control)?MAX_TEAM:1;
const marker=Symbol('server-verified-nbc-pilot');
const CONTROL='teyzaNbcControl/scope',ROOT='teyzaNbcConsultants',PROVISION='teyzaAdminProvisionedUsers';
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const onboarding=c=>c?.teyzaNbcOnboarding===true&&c.teyzaAcquisitionAdmin!==true&&c.teyzaAdmin!==true&&c.teyzaSupportAgent!==true;
const legacy=c=>c?.teyzaAcquisitionAdmin===true&&c.teyzaNbcOnboarding!==true&&c.teyzaAdmin!==true&&c.teyzaSupportAgent!==true;
const restricted=c=>onboarding(c)||legacy(c);
const validProfile=(uid,p)=>p?.uid===uid&&p.active===true&&Array.isArray(p.provinces)&&p.provinces.length>0&&p.provinces.length<=9&&new Set(p.provinces).size===p.provinces.length&&p.provinces.every(x=>G.provinces.includes(x));
const validRegistration=(uid,p)=>p?.ownerUid===uid&&p.requestedRole==='acquisition_admin'&&p.registrationOnly===true&&p.requiresNbcAllocation===true&&p.invitationStatus!=='provisioning_failed';
function pilotIds(control){
 const ids=control?.[approvalKey(control)]?.consultantUids;
 return Array.isArray(ids)&&ids.length<=(hasTeam(control)?MAX_TEAM:4)&&new Set(ids).size===ids.length&&ids.every(validId)?ids:null;
}
function geographyPilot(control){const p=control?.operationalPilot;return p?.geographyPolicy===REVIEW_POLICY&&G.provinces.includes(p.province)&&Array.isArray(p.consultantUids)&&p.consultantUids.length<=1;}
function teamGeography(control){const t=control?.operationalTeam;return hasTeam(control)&&t?.geographyPolicy===TEAM_POLICY&&control?.operationalPilot?.enabled!==true&&pilotIds(control)!==null;}
function profileInPilot(profile,control){return hasTeam(control)?teamGeography(control)&&validProfile(profile?.uid,profile):geographyPilot(control)&&profile?.provinces?.length===1&&profile.provinces[0]===control.operationalPilot.province;}
function available(control){return control?.enforce===true&&control?.[approvalKey(control)]?.enabled===true&&pilotIds(control)!==null&&(hasTeam(control)?teamGeography(control):geographyPilot(control));}
function locationKey(p){return crypto.createHash('sha256').update(JSON.stringify([p?.name,p?.address,p?.province,p?.municipality,p?.township,p?.area,p?.localityId].map(v=>typeof v==='string'?v:''))).digest('hex');}
function reviewLocation(p,province,uid,note,at){if(p?.province!==province||!G.provinces.includes(province)||!validId(uid)||typeof p.name!=='string'||!p.name.trim()||typeof p.address!=='string'||!p.address.trim()||typeof note!=='string'||!note.trim()||!Number.isSafeInteger(at)||at<=0)D.fail(422,'Full Admin must independently confirm the business address and explicit province.');return {policy:REVIEW_POLICY,province,reviewedBy:uid,reviewedAt:at,locationKey:locationKey(p)};}
function locationReviewed(p,province){const r=p?.geographyPilotReview;return p?.province===province&&r?.policy===REVIEW_POLICY&&r.province===province&&validId(r.reviewedBy)&&Number.isSafeInteger(r.reviewedAt)&&r.reviewedAt>0&&r.locationKey===locationKey(p);}
function approved(uid,profile,provision,control){
 return validId(uid)&&available(control)&&pilotIds(control).includes(uid)&&validProfile(uid,profile)&&profileInPilot(profile,control)&&validRegistration(uid,provision);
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
module.exports={REVIEW_POLICY,TEAM_POLICY,MAX_TEAM,hasTeam,approvalKey,approvalLimit,teamGeography,geographyPilot,profileInPilot,reviewLocation,locationReviewed,CONTROL,ROOT,PROVISION,onboarding,legacy,restricted,validProfile,validRegistration,pilotIds,available,approved,status,staffEligible,adapt,adapted};
