'use strict';
// Separate business listing credit. Never a wallet, selling membership, advertising
// payment, or a recurring mandate. The account record is written only by the backend.
const CAMPAIGN='teyza-listing-12m-v1',PLAN='enhanced_listing_monthly',MONTHLY=9900,MONTHS=12,VALUE=118800;
const CODE=/^[A-Za-z0-9_-]{22}$/;
const crypto=require('node:crypto');
const identity=account=>crypto.createHash('sha256').update(JSON.stringify([account?.shopName,account?.address].map(v=>String(v||'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ')))).digest('hex');
const LINK='https://teyza.co.za/claim.html#';
function parseReference(value){
 if(typeof value!=='string')return null;
 const v=value.trim(),code=v.startsWith(LINK)?v.slice(LINK.length):v;
 return CODE.test(code)?code:null;
}
function endAt(start,months=MONTHS){
 if(!Number.isSafeInteger(start)||start<=0||!Number.isSafeInteger(months)||months<0||months>MONTHS)return null;
 const l=new Date(start+7200000),m=l.getUTCMonth()+months,y=l.getUTCFullYear();
 const day=Math.min(l.getUTCDate(),new Date(Date.UTC(y,m+1,0)).getUTCDate());
 return Date.UTC(y,m,day,l.getUTCHours(),l.getUTCMinutes(),l.getUTCSeconds(),l.getUTCMilliseconds())-7200000;
}
function pending(uid,key,claimedAt,account){
 return {ownerUid:uid,inviteId:key,businessIdentity:identity(account),campaign:CAMPAIGN,planId:PLAN,monthlyCents:MONTHLY,valueCents:VALUE,months:MONTHS,currency:'ZAR',claimedAt,status:'pending_verification'};
}
function approved(uid,key,claimedAt,startsAt,account){
 return {...pending(uid,key,claimedAt,account),status:'approved',startsAt,endsAt:endAt(startsAt)};
}
function state(uid,account,now=Date.now()){
 const g=account?.businessListingCredit;
 if(!g||account?.uid!==uid||g.ownerUid!==uid||g.inviteId!==account.nbcRegistrationInviteId||g.businessIdentity!==identity(account)||
    !/^[a-f0-9]{64}$/.test(g.inviteId||'')||g.campaign!==CAMPAIGN||g.planId!==PLAN||g.monthlyCents!==MONTHLY||
    g.valueCents!==VALUE||g.months!==MONTHS||g.currency!=='ZAR'||!Number.isSafeInteger(g.claimedAt)||g.claimedAt<=0||g.claimedAt>now)return null;
 const base={campaign:CAMPAIGN,planId:PLAN,monthlyCents:MONTHLY,valueCents:VALUE,months:MONTHS,currency:'ZAR',automaticRenewal:false,cashRedeemable:false};
 if(g.status==='pending_verification')return {...base,status:g.startsAt||g.endsAt?'unavailable':'pending_verification',active:false};
 if(g.status!=='approved'||!Number.isSafeInteger(g.startsAt)||g.startsAt<g.claimedAt||g.endsAt!==endAt(g.startsAt)||g.startsAt>now)return null;
 const status=now>=g.endsAt?'expired':account.approvalStatus!=='approved'||account.deletionPending===true?'paused':'active';
 let completedMonths=0;
 for(let n=1;n<=MONTHS;n++)if(now>=endAt(g.startsAt,n))completedMonths=n;
 return {...base,status,active:status==='active',startsAt:g.startsAt,endsAt:g.endsAt,remainingMonths:MONTHS-completedMonths,remainingValueCents:(MONTHS-completedMonths)*MONTHLY};
}
module.exports={CAMPAIGN,PLAN,MONTHLY,MONTHS,VALUE,LINK,parseReference,endAt,pending,approved,state};
