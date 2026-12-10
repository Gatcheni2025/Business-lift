'use strict';
// Only invoke for entries already resolved by the authorized directory gateway.
const {createHash}=require('node:crypto');
function flags(v){
 if(!v||['emailSent','whatsappSent','optOut'].some(k=>typeof v[k]!=='boolean'))throw Error('Directory channel status unavailable');
 return {emailSent:v.emailSent,whatsappSent:v.whatsappSent,optOut:v.optOut};
}
async function lookup(db,token,entries){
 if(!Array.isArray(entries)||entries.length>100)throw Error('Invalid directory page');
 if(!entries.length)return {};
 const candidates=entries.map(e=>{
  if(typeof e?.placeId!=='string'||typeof e?.province!=='string')throw Error('Invalid directory entry');
  return {placeId:e.placeId,province:e.province};
 });
 const result=(await db.query('SELECT teyza.acquisition_channel_status_v1($1,$2::jsonb) AS r',[createHash('sha256').update(token).digest(),JSON.stringify(candidates)])).rows[0]?.r;
 if(!result||typeof result!=='object'||Array.isArray(result))throw Error('Directory status unavailable');
 return Object.fromEntries(candidates.map(e=>[e.placeId,flags(Object.hasOwn(result,e.placeId)?result[e.placeId]:null)]));
}
async function annotateSearch(db,token,result){
 const status=await lookup(db,token,result.entries);
 // Preserve the upstream cursor even when a whole page is suppressed.
 return {...result,entries:result.entries.map(e=>({...e,channelStatus:status[e.placeId]}))
  .filter(e=>!e.channelStatus.optOut&&!(e.channelStatus.emailSent&&e.channelStatus.whatsappSent))};
}
async function statusForEntry(db,token,entry){return (await lookup(db,token,[entry]))[entry.placeId];}
module.exports={annotateSearch,statusForEntry};
