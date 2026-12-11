'use strict';
// Only invoke for entries already resolved by the authorized directory gateway.
const {createHash}=require('node:crypto');
function flags(v){
 if(!v||['emailSent','whatsappSent','optOut','noContact','viewed'].some(k=>typeof v[k]!=='boolean'))throw Error('Directory channel status unavailable');
 if(!['unregistered','registered','onboarded'].includes(v.registrationStatus))throw Error('Registration status unavailable');
 return {registrationStatus:v.registrationStatus,emailSent:v.emailSent,whatsappSent:v.whatsappSent,optOut:v.optOut,noContact:v.noContact&&!v.emailSent&&!v.whatsappSent&&!v.optOut,viewed:v.viewed||v.emailSent||v.whatsappSent||v.noContact||v.optOut};
}
async function lookup(db,token,entries){
 if(!Array.isArray(entries)||entries.length>100)throw Error('Invalid directory page');
 if(!entries.length)return {};
 const candidates=entries.map(e=>{
  if(typeof e?.placeId!=='string'||typeof e?.province!=='string')throw Error('Invalid directory entry');
  return {placeId:e.placeId,province:e.province};
 });
 const result=(await db.query('SELECT teyza.acquisition_view_status_v1($1,$2::jsonb) AS r',[createHash('sha256').update(token).digest(),JSON.stringify(candidates)])).rows[0]?.r;
 if(!result||typeof result!=='object'||Array.isArray(result))throw Error('Directory status unavailable');
 return Object.fromEntries(candidates.map(e=>[e.placeId,flags(Object.hasOwn(result,e.placeId)?result[e.placeId]:null)]));
}
async function annotateSearch(db,token,result){
 const status=await lookup(db,token,result.entries);
 // Preserve the upstream cursor even when a whole page is suppressed.
 return {...result,entries:result.entries.map(e=>({...e,channelStatus:status[e.placeId]}))
  .filter(e=>e.channelStatus.registrationStatus!=='unregistered'||(!e.channelStatus.optOut&&!(e.channelStatus.emailSent&&e.channelStatus.whatsappSent)))};
}
async function statusForEntry(db,token,entry){return (await lookup(db,token,[entry]))[entry.placeId];}
const fail=(status,message)=>Object.assign(Error(message),{status});
function missingContact(info){
 if(!info||typeof info!=='object'||Array.isArray(info))return false;
 // An absent/error response is not evidence. Require explicitly returned empty fields.
 const empty=v=>v===null||(typeof v==='string'&&!v.trim());
 if(!Object.hasOwn(info,'email')||!empty(info.email))return false;
 const wa=['whatsapp','whatsappNumber'].filter(k=>Object.hasOwn(info,k));
 // The directory can omit the WhatsApp number while explicitly marking it unverified.
 return info.whatsappVerified!==true&&wa.every(k=>empty(info[k]))&&(wa.length>0||info.whatsappVerified===false||Object.hasOwn(info,'phone')||Object.hasOwn(info,'websiteUrl'));
}
async function contactReview(db,token,entry,state,result,review){
 if(state?.entry?.placeId!==entry?.placeId||!entry?.province)throw fail(403,'Business selection unavailable.');
 let status=await statusForEntry(db,token,entry);
 if(status.registrationStatus!=='unregistered')throw fail(409,'Registered / Onboarded. Acquisition outreach is closed for this business.');
 const canReview=state.trackedByOther!==true&&!status.emailSent&&!status.whatsappSent&&!status.optOut;
 const missing=missingContact(result?.contacts);
 if(review!==undefined){
  if(!['missing','found'].includes(review))throw fail(400,'Invalid contact review.');
  if(!canReview||(review==='missing'&&!missing)||(review==='found'&&!status.noContact))
   throw fail(409,'Contact review unavailable. Reopen the business and check the current contact information.');
  try{
   const v=(await db.query('SELECT teyza.acquisition_review_contact_v1($1,$2,$3,$4) AS r',[createHash('sha256').update(token).digest(),entry.placeId,entry.province,review==='missing'])).rows[0]?.r;
   status=flags({...v,viewed:true,registrationStatus:status.registrationStatus});
  }catch(e){if(e.code==='42501')throw fail(403,'Contact review unavailable for this business.');throw e;}
  if(status.noContact!==(review==='missing'))throw fail(409,'Contact review not confirmed.');
 }
 // The gateway has already authorized and resolved the selected business.
 // Record only an actual successful contact response, not a search or failed lookup.
 if(result?.contacts&&typeof result.contacts==='object'&&!Array.isArray(result.contacts)){
  const area=typeof entry.area==='string'?entry.area.trim().slice(0,160):'';
  const v=(await db.query('SELECT teyza.acquisition_mark_viewed_v1($1,$2,$3,$4) AS r',[createHash('sha256').update(token).digest(),entry.placeId,entry.province,area])).rows[0]?.r;
  status=flags(v);
  if(status.registrationStatus!=='unregistered')throw fail(409,'Registration recorded. Acquisition outreach is closed.');
  if(!status.viewed)throw Error('Contact view not confirmed');
 }
 return {channelStatus:status,contactReviewAllowed:canReview,contactMissing:missing};
}
module.exports={annotateSearch,statusForEntry,missingContact,contactReview};
