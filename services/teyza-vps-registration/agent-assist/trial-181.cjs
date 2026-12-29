'use strict';
// Isolated pilot. Live R0 only, simulated settlements require a separate test adapter.
// Store transactions must lock the intake and commit changes atomically. Provider
// functions read trusted, server-side records, never owner or agent claims.
const {createHash,randomUUID}=require('node:crypto');
const terms='za-agent-181-72h-99-v1',duration=72*3600000;
const hash=s=>createHash('sha256').update(s).digest('hex');
const exact=(v,keys)=>v&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const fail=status=>({status,result:{schema:1,message:'Registration needs review. No payment was taken.'}});
const ok=(s,extra={})=>({status:200,result:{schema:1,termsVersion:terms,trialState:s.state,
 cardMode:s.cardMode,trialEndsAt:s.endsAt??null,ownerCommerceEnabled:false,paymentEnabled:false,...extra}});
function complete(assets){
 return Array.isArray(assets)&&assets.length===3&&
 [['legal','id','passport'],['selfie','selfie'],['frontage','shop_front']].every(([slot,...kinds])=>
 assets.some(a=>a.slot===slot&&kinds.includes(a.kind)));
}
function checked(snapshot,report,now){
 return complete(snapshot.assets)&&snapshot.details.legalType==='individual'&&
 report?.contextHash===snapshot.contextHash&&report.evidenceRevision===snapshot.evidenceRevision&&
 typeof report.evidenceRevision==='string'&&report.evidenceRevision.length>=16&&
 Number.isSafeInteger(report.validUntil)&&report.validUntil>now&&
 ['phoneVerified','identityVerified','ownerAuthority','businessVerified','addressVerified',
  'duplicateClear','riskClear'].every(k=>report[k]===true);
}
function cardMatches(s,a){
 return !!s.setup&&a?.domain===(s.cardMode==='live_zero_only'?'live':'test')&&a.setup===s.setup&&a.intake===s.id&&a.uid===s.uid&&
 a.verifiedEmail===true&&a.purpose==='ADD_CARD'&&a.currency==='ZAR'&&a.amount===0&&
 a.active===true&&a.reusable===true&&a.recurringConsent===true&&a.terms===terms&&
 a.verified===true&&Number.isSafeInteger(a.at)&&a.at>=s.consentedAt;
}
function createTrial181({store,snapshot,cards,verify,now=Date.now}){
 const live=cards.domain==='live_zero_only';
 if(!live&&cards.domain!=='test')throw Error('Unrecognised adapter');
 async function owner({uid,digest,action,body}){
  const p=await snapshot({uid,digest});
  if(!p||p.uid!==uid||!p.id||!p.agentUid||!p.details||!/^([a-f0-9]{64})$/.test(p.contextHash))return fail(403);
  return store.transaction(p.id,async s=>{
   if(!s.id)Object.assign(s,{id:p.id,uid,agentUid:p.agentUid,contextHash:p.contextHash,state:'card_required',cardMode:cards.domain});
   if(s.cardMode!==cards.domain||s.uid!==uid||s.id!==p.id||s.contextHash!==p.contextHash||s.agentUid!==p.agentUid)return fail(409);
   const t=now();
   if(action==='owner_trial_cancel'){
    if(!exact(body,['confirm'])||body.confirm!==true)return fail(400);
    if(['processing','paid'].includes(s.state))return fail(409);
    if(live&&s.setup)await cards.cancel(s.setup);
    s.state='cancelled';s.cancelledAt=t;
    return ok(s);
   }
   if(action==='owner_trial_begin'){
    if(!exact(body,['termsVersion','consent','contextHash'])||body.termsVersion!==terms||
       body.consent!==true||body.contextHash!==p.contextHash)return fail(400);
    if(s.state!=='card_required')return fail(409);
    s.setup??=randomUUID();s.consentedAt??=t;s.terms=terms;
    const url=await cards.begin({setup:s.setup,intake:s.id,uid,terms,consentedAt:s.consentedAt,
      currency:'ZAR',amount:0,purpose:'ADD_CARD',recurringConsent:true});
    if(!/^https:\/\/teyza\.co\.za\/membership\/trial-test#[a-f0-9]{64}$/.test(url))return fail(503);
    return ok(s,{url});
   }
   const context=action==='owner_review_context';
   if(context&&!exact(body,[]))return fail(400);
   if(!context&&action!=='owner_trial_submit')return fail(403);
   if(context&&['cancelled','paid','processing','payment_failed'].includes(s.state))return ok(s);
   if(live&&s.state==='trial'&&t>=s.endsAt)return ok({...s,state:'cancelled'});
   const a=s.setup?await cards.read(s.setup):null;
   if(cardMatches(s,a)&&a.at<=t){
    if(s.state==='card_required')s.state='documents';
   }else if(s.state!=='card_required')return fail(409);
   if(!context){
    if(!exact(body,[...(live?['premises']:[]),'termsVersion','contextHash','category','businessType','whatsapp','serviceConsent','genuine','publicationConsent','ownerAuthority'])||
       body.termsVersion!==terms||body.contextHash!==p.contextHash||
       !['spaza','retail','wholesale'].includes(body.category)||!/^[a-z_]{2,80}$/.test(body.businessType??'')||
       !['same','none'].includes(body.whatsapp)||typeof body.serviceConsent!=='boolean'||
       (body.whatsapp==='none'&&body.serviceConsent)||body.genuine!==true||
       body.publicationConsent!==true||body.ownerAuthority!==true)return fail(400);
    if(live&&!require('./geo-181.cjs').validGps(body.premises,t))return fail(400);
    if((s.state!=='documents'&&!(live&&s.state==='review'))||!complete(p.assets))return fail(409);
    s.declaration={...body};s.submittedAt=t;s.state='review';
   }
   if(live&&s.state==='trial'&&p.evidenceRevision!==s.evidenceRevision)return fail(409);
   if(s.state==='review'&&(!live||!context)){
    const report=await verify(p,s.declaration);
    if(live?complete(p.assets)&&p.details.legalType==='individual'&&typeof p.evidenceRevision==='string'&&
       report?.contextHash===p.contextHash&&report.evidenceRevision===p.evidenceRevision&&report.validUntil>now()&&
       ['ownerAuthority','phoneVerified','proximityChecked','directoryChecked','duplicateClear'].every(k=>report[k]===true):checked(p,report,t)){
     s.state='trial';s.approvalKind=report.kind;s.approvedAt=now();s.endsAt=s.approvedAt+duration;s.evidenceRevision=p.evidenceRevision;
    }
   }
   return ok(s,{state:'draft',contextHash:p.contextHash,details:p.details,assets:p.assets});
  });
 }
 // Reserve a single simulated debit. Never auto-retry an ambiguous provider result.
 async function reserve(id){
  if(live)return null;
  return store.transaction(id,async s=>{
   const t=now();
   if(s.id!==id||s.state!=='trial'||s.cancelledAt!=null||s.terms!==terms||
      !Number.isSafeInteger(s.endsAt)||t<s.endsAt||s.endsAt!==s.approvedAt+duration)return null;
   const auth=await cards.read(s.setup);
   if(!cardMatches(s,auth)||auth.at>s.approvedAt)return null;
   const p=await snapshot({uid:s.uid,id});
   if(!p||p.id!==id||p.uid!==s.uid||p.agentUid!==s.agentUid||p.contextHash!==s.contextHash||
      p.evidenceRevision!==s.evidenceRevision||!checked(p,await verify(p,s.declaration),t))return null;
   s.state='processing';s.reference=randomUUID();
   return {reference:s.reference,amount:9900,currency:'ZAR',domain:'test'};
  });
 }
 async function reconcile(id){
  if(live)return false;
  return store.transaction(id,async s=>{
   if(s.id!==id||s.state!=='processing')return false;
   const r=await cards.payment(s.reference);
   if(!r||r.domain!=='test'||r.verified!==true||r.reference!==s.reference||r.setup!==s.setup||
      r.intake!==id||r.amount!==9900||r.currency!=='ZAR'||!Number.isSafeInteger(r.at)||r.at<s.endsAt||r.at>now())return false;
   if(r.status==='failed'){s.state='payment_failed';return false;}
   if(r.status!=='success')return false;
   s.state='paid';s.paidAt=r.at;s.renewalCents=9900;
   s.sale={agentUid:s.agentUid,intake:id,reference:s.reference,paidAt:r.at};
   return true;
  });
 }
 return {owner,reserve,reconcile};
}
module.exports={createTrial181,terms,duration};
