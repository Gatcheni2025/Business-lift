'use strict';
// Opaque, server-only, one-time referral codes. Not approval, access or marketing consent.
const crypto=require('node:crypto'),D=require('./domain'),G=require('./acquisition-geography'),Pilot=require('./nbc-pilot-access');
const CONTROL='teyzaNbcControl/registrationInvitations',ROOT='teyzaNbcRegistrationInvites',PROSPECT='teyzaBusinessProspects',TTL=14*86400000;
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const norm=v=>String(v||'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
const identity=(name,address,province)=>hash(JSON.stringify([name,address,province].map(norm)));
const read=async(db,tx,path)=>{const s=await tx.get(db.doc(path));return s.exists?s.data():null;};
const enabled=async(db,tx)=>(await read(db,tx,CONTROL))?.enabled===true;
const targetIdentity=p=>identity(p.name,p.address,G.projectedGeography(p).province);
const liveTarget=p=>!!p&&typeof p.name==='string'&&!!p.name.trim()&&typeof p.address==='string'&&!!p.address.trim()&&!p.sellerUid&&!p.optedOut&&!['not_interested','closed'].includes(p.stage)&&p.response!=='declined'&&Pilot.locationReviewed(p,G.projectedGeography(p).province);
function bad(){D.fail(422,'This invitation code is unavailable or does not match your business. Check it with your consultant, or remove the optional code and register normally.');}
async function prepareIssue({db,tx,auth,p,id,clock,getAuthUser}){
 if(!Pilot.adapted(auth)||p?.assignedTo!==auth.uid)D.fail(403,'Only the allocated approved NBC can prepare an invitation code.');
 if(!await enabled(db,tx))D.fail(503,'NBC registration invitation codes are not enabled.');
 if(!liveTarget(p))D.fail(409,'Use a reviewed, unregistered business that has not opted out.');
 const user=await getAuthUser(auth.uid),profile=await read(db,tx,Pilot.ROOT+'/'+auth.uid);
 if(!await Pilot.staffEligible(db,user,profile,tx)||!profile.provinces.includes(p.province))D.fail(403,'Your operational province allocation is not active.');
 const at=clock(),code=crypto.randomBytes(16).toString('base64url'),key=hash(code),prior=p.registrationInviteId;
 if(typeof prior==='string'&&/^[a-f0-9]{64}$/.test(prior)){
  const old=await read(db,tx,ROOT+'/'+prior);
  if(old?.state==='claimed')D.fail(409,'The owner already used this invitation. Ask Admin to review the registration.');
 }
 const ref=db.doc(ROOT+'/'+key);
 if((await tx.get(ref)).exists)D.fail(409,'Generate a fresh invitation code.');
 return {code,key,ref,record:{state:'issued',prospectId:id,consultantUid:auth.uid,identity:targetIdentity(p),issuedAt:at,expiresAt:at+TTL}};
}
async function prepareClaim({db,tx,auth,data,account,location,clock,getAuthUser}){
 const code=data.nbcInviteCode;
 if(code===undefined||code==='')return null;
 if(typeof code!=='string'||!/^[A-Za-z0-9_-]{22}$/.test(code.trim())||data.nbcReferralConfirmed!==true)bad();
 if(!await enabled(db,tx))bad();
 const key=hash(code.trim()),ref=db.doc(ROOT+'/'+key),inv=await read(db,tx,ROOT+'/'+key),at=clock();
 if(!inv||inv.state!=='issued'||!valid(inv.prospectId)||!valid(inv.consultantUid)||inv.consultantUid===auth.uid||!Number.isSafeInteger(inv.issuedAt)||inv.issuedAt>at||!Number.isSafeInteger(inv.expiresAt)||inv.expiresAt<=at)bad();
 const p=await read(db,tx,PROSPECT+'/'+inv.prospectId);
 if(!liveTarget(p)||p.registrationInviteId!==key||inv.identity!==targetIdentity(p)||inv.identity!==identity(account.shopName,location.address,location.province))bad();
 // A transfer does not overwrite the original invitation. Require an active
 // consultant at redemption; historical confirmed attribution survives transfers.
 let consultant;
 try{consultant=await getAuthUser(inv.consultantUid);}catch(e){if(e.code==='auth/user-not-found')bad();throw e;}
 const profile=await read(db,tx,Pilot.ROOT+'/'+inv.consultantUid);
 if(!await Pilot.staffEligible(db,consultant,profile,tx)||!profile.provinces.includes(p.province))bad();
 return {ref,key,patch:{state:'claimed',sellerUid:auth.uid,claimedAt:at,ownerConfirmed:true}};
}
async function verifiedClaim({db,tx,account,location,uid}){
 const key=account?.nbcRegistrationInviteId;
 if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||!location)return null;
 const inv=await read(db,tx,ROOT+'/'+key);
 if(inv?.state!=='claimed'||inv.ownerConfirmed!==true||inv.sellerUid!==uid||!valid(inv.prospectId)||!valid(inv.consultantUid)||!Number.isSafeInteger(inv.claimedAt)||!Number.isSafeInteger(inv.issuedAt)||!Number.isSafeInteger(inv.expiresAt)||inv.claimedAt<inv.issuedAt||inv.claimedAt>=inv.expiresAt||inv.identity!==identity(account.shopName,account.address,location.province))return null;
 const stamp=account.createdAt instanceof Date?account.createdAt.getTime():typeof account.createdAt?.toMillis==='function'?account.createdAt.toMillis():account.createdAt;
 if(!Number.isSafeInteger(stamp)||stamp<inv.issuedAt||Math.abs(stamp-inv.claimedAt)>60000)return null;
 return {prospectId:inv.prospectId,consultantUid:inv.consultantUid,confirmedAt:inv.claimedAt,source:'owner_registration_code'};
}
module.exports={CONTROL,ROOT,TTL,identity,prepareIssue,prepareClaim,verifiedClaim};
