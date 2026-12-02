'use strict';
const D=require('./domain'),G=require('./acquisition-geography'),Pilot=require('./nbc-pilot-access');
const SENDER_CONTROL='teyzaNbcControl/manualSenders';
const META_NUMBER='+27798261972',MAX_TEAM_SENDERS=Pilot.MAX_TEAM;
const senderNumber=v=>typeof v==='string'&&/^\+27\d{9}$/.test(v)&&v!==META_NUMBER;
const validProvinces=p=>Array.isArray(p)&&p.length>=1&&p.length<=9&&new Set(p).size===p.length&&p.every(x=>G.provinces.includes(x));
const onboarding=claims=>claims?.teyzaNbcOnboarding===true&&claims.teyzaAcquisitionAdmin!==true&&claims.teyzaAdmin!==true&&claims.teyzaSupportAgent!==true;
const restricted=claims=>onboarding(claims)||(claims?.teyzaAcquisitionAdmin===true&&claims.teyzaNbcOnboarding!==true&&claims.teyzaAdmin!==true&&claims.teyzaSupportAgent!==true);
function senderEntries(control){
  const entries=control?.entries??[];
  if(!Array.isArray(entries)||entries.length>MAX_TEAM_SENDERS||entries.some(e=>!e||typeof e.uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(e.uid)||!senderNumber(e.sender)||typeof e.active!=='boolean')||new Set(entries.map(e=>e.uid)).size!==entries.length||entries.some(e=>entries.filter(v=>v.sender===e.sender).length>1&&e.shared!==true))D.fail(503,'Manual sender directory is invalid. Ask full Admin to review it.');
  return entries;
 }

function parseManualSender(data){
 if(!data||typeof data!=='object'||Array.isArray(data))D.fail(422,'Enter the authorised company WhatsApp sender details.');
 const number=D.text(data.sender??'','company WhatsApp sender',40).replace(/[\s().-]/g,'');
 const sender=/^0\d{9}$/.test(number)?'+27'+number.slice(1):number;
 if(!senderNumber(sender)||data.confirmed!==true)D.fail(422,'Confirm an allocated South African company sender, separate from the official Meta number.');
 if(data.shareConfirmed!==undefined&&typeof data.shareConfirmed!=='boolean')D.fail(422,'Confirm shared linked-device access explicitly.');
 return {sender,shareConfirmed:data.shareConfirmed===true,note:D.text(data.note,'company account ownership verification',300)};
}
function validateSenderSlot(control,target,assignment){
 const entries=senderEntries(control),previous=entries.find(e=>e.uid===target),sharing=entries.filter(e=>e.sender===assignment.sender&&e.uid!==target);
 if(sharing.length&&assignment.shareConfirmed!==true)D.fail(409,'This number is already allocated. Confirm controlled shared-device access before sharing.');
 if(previous&&previous.sender!==assignment.sender)D.fail(409,'Changing an assigned sender requires independent Admin review; its historical attribution is retained.');
 if(!previous&&entries.length>=MAX_TEAM_SENDERS)D.fail(409,'The company WhatsApp reservation directory is full. Ask full Admin to review team capacity.');
 return {entries,previous,sharing};
}
function senderAllocationPlan(control,target,assignment,active,actorUid,at){
 const {entries,previous,sharing}=validateSenderSlot(control,target,assignment);
 const shared=assignment.shareConfirmed||previous?.shared===true,entry={uid:target,sender:assignment.sender,active,...(shared?{shared:true}:{}),updatedAt:at,updatedBy:actorUid};
 return {control:{enabled:control?.enabled===true,entries:[...entries.filter(e=>e.uid!==target).map(e=>e.sender===assignment.sender&&shared?{...e,shared:true}:e),entry]},
  audit:{type:'manual_sender_configured',actorUid,consultantUid:target,previous:previous||null,sender:assignment.sender,active,shared,sharingUids:sharing.map(e=>e.uid),note:assignment.note,at},entry};
}
function manualSenderView(control,uid){
 const entry=senderEntries(control).find(e=>e.uid===uid);
 return entry?{sender:entry.sender,active:entry.active,shared:entry.shared===true,pilotEnabled:control?.enabled===true}:null;
}
async function registrationStatus(db,uid){
 const read=async p=>{const s=await db.doc(p).get();return s.exists?s.data():null;};
 const [state,control]=await Promise.all([Pilot.status(db,uid),read(SENDER_CONTROL)]);
 const {provision,profile}=state;
 if(!Pilot.validRegistration(uid,provision)||!Pilot.validProfile(uid,profile))D.fail(403,'Consultant registration requires full Admin review.');
 const sender=manualSenderView(control,uid);
 // Operational access is a separate bounded server-owned allowlist. Sending
 // still requires its independent controls; this status never activates it.
 return {onboardingOnly:!state.enabled,provinces:profile.provinces,manualSender:sender?.sender||null,shared:sender?.shared===true,sendingEnabled:state.enabled&&sender?.active===true&&sender?.pilotEnabled===true};
}
module.exports={SENDER_CONTROL,validProvinces,parseManualSender,validateSenderSlot,senderAllocationPlan,manualSenderView,registrationStatus,onboarding,restricted};
