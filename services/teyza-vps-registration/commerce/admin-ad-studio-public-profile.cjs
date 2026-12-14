'use strict';
const {createHash}=require('node:crypto');
const MAX=524288,CHUNK=4500,TTL=240000;
const templates=new Set(["classic_teyza","corporate_blue","retail_sale","food_dark","food_bright","training_workshop"]);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const fail=status=>Object.assign(Error('Advertisement studio unavailable.'),{status});
const str=(v,min,max)=>typeof v==='string'&&v.trim().length>=min&&v.trim().length<=max&&!/[\x00-\x1f\x7f]/.test(v);
function createAdminAdStudio({db,scan,clock=Date.now}){
 const uploads=new Map();
 const query=async(sql,args)=>{const x=(await db.query(sql,args)).rows[0]?.response;if(x?.status!==200)throw fail([400,403,409].includes(x?.status)?x.status:503);return x.result;};
 const wipe=u=>{for(const b of u.parts)b.fill(0);};
 return async(id,token,input)=>{
  if(id?.role!=='admin'||id.scope!=='full'||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw fail(403);
  const hash=createHash('sha256').update(token).digest(),key=hash.toString('hex'),now=clock();
  try{
   // Recheck the original active session for every operation, including malformed private requests.
   if((await db.query('SELECT teyza_registration.admin_ad_upload_allowed($1) AS allowed',[hash])).rows[0]?.allowed!==true)throw fail(403);
   for(const [k,u] of uploads)if(u.until<=now&&!u.busy){wipe(u);uploads.delete(k);}
   if(input?.action==='list'&&exact(input,['action','offset','search'])&&Number.isInteger(input.offset)&&input.offset>=0&&input.offset<=100000&&typeof input.search==='string'&&input.search.length<=100)
    return await query('SELECT teyza_registration.admin_ad_studio($1,$2,$3) AS response',[hash,input.offset,input.search]);
   if(input?.action==='decide'&&exact(input,['action','id','decision','note','confirmed'])&&uuid(input.id)&&['publish','withdraw'].includes(input.decision)&&str(input.note,12,500)&&input.confirmed===true)
    return await query('SELECT teyza_registration.admin_ad_decide($1,$2,$3,$4,$5) AS response',[hash,input.id,input.decision,input.note.trim(),true]);
   if(input?.action==='map-pin'&&exact(input,['action','business','latitude','longitude','note','confirmed'])&&uuid(input.business)&&Number.isFinite(input.latitude)&&input.latitude>=-35&&input.latitude<=-22&&Number.isFinite(input.longitude)&&input.longitude>=16&&input.longitude<=34&&str(input.note,12,500)&&input.confirmed===true)
    return await query('SELECT teyza_registration.admin_publish_verified_map_pin($1,$2,$3,$4,$5,$6) AS response',[hash,input.business,input.latitude,input.longitude,input.note.trim(),true]);
   if(input?.action==='profile-about'&&exact(input,['action','business','about','note','confirmed'])&&uuid(input.business)&&typeof input.about==='string'&&input.about.trim().length<=1000&&!/[\x00-\x1f\x7f]/.test(input.about)&&str(input.note,12,500)&&input.confirmed===true)
    return await query('SELECT teyza_registration.admin_public_about($1,$2,$3,$4,$5) AS response',[hash,input.business,input.about.trim(),input.note.trim(),true]);
   if(input?.action==='profile-contacts'&&exact(input,['action','business','call','chat','note','confirmed'])&&uuid(input.business)&&typeof input.call==='boolean'&&typeof input.chat==='boolean'&&str(input.note,12,500)&&input.confirmed===true)
    return await query('SELECT teyza_registration.admin_public_contacts($1,$2,$3,$4,$5,$6) AS response',[hash,input.business,input.call,input.chat,input.note.trim(),true]);
   if(input?.action==='begin'&&exact(input,['action','id','size'])&&uuid(input.id)&&Number.isInteger(input.size)&&input.size>=128&&input.size<=MAX){
    const old=uploads.get(key);if(old?.busy)throw fail(409);if(!old&&uploads.size>=8)throw fail(429);if(old)wipe(old);
    uploads.set(key,{id:input.id,size:input.size,parts:[],received:0,until:now+TTL,busy:false});return {state:'uploading'};
   }
   const u=uploads.get(key);if(!u||u.busy||!uuid(input?.id)||u.id!==input.id)throw fail(409);
   if(input.action==='chunk'&&exact(input,['action','id','index','base64'])&&Number.isInteger(input.index)&&input.index>=0&&typeof input.base64==='string'&&input.base64.length<=6000&&/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64)){
    const raw=Buffer.from(input.base64,'base64');if(raw.toString('base64')!==input.base64||raw.length<1||raw.length>CHUNK)throw fail(400);
    if(input.index<u.parts.length){if(!raw.equals(u.parts[input.index]))throw fail(409);return {received:u.received};}
    if(input.index!==u.parts.length||u.received+raw.length>u.size||raw.length!==Math.min(CHUNK,u.size-u.received))throw fail(400);
    u.parts.push(raw);u.received+=raw.length;return {received:u.received};
   }
   const storefront=input.action==='save'&&exact(input,['action','id','business','photo','note','confirmed'])&&uuid(input.business)&&input.photo===true&&str(input.note,12,500)&&input.confirmed===true&&u.received===u.size;
   if(!storefront&&(input.action!=='save'||!(exact(input,['action','id','business','details','note'])||(exact(input,['action','id','business','details','note','publish'])&&input.publish===true))||!(uuid(input.business)||input.business===null)||!str(input.note,12,500)||!(input.business===null?(exact(input.details,['title','message','offerPrice','area','blocks','confirmed','templateKey','advertiserName'])&&templates.has(input.details.templateKey)&&str(input.details.advertiserName,2,100)):(exact(input.details,['title','message','offerPrice','area','blocks','confirmed'])||(exact(input.details,['title','message','offerPrice','area','blocks','confirmed','templateKey'])&&templates.has(input.details.templateKey))))||!str(input.details.title,5,80)||!str(input.details.message,12,240)||!str(input.details.offerPrice,1,40)||!str(input.details.area,2,80)||!Number.isInteger(input.details.blocks)||input.details.blocks<1||input.details.blocks>52||input.details.confirmed!==true||u.received!==u.size))throw fail(400);
   u.busy=true;let raw,jpeg;
   try{
    if((await db.query('SELECT teyza_registration.admin_ad_upload_allowed($1) AS allowed',[hash])).rows[0]?.allowed!==true)throw fail(403);
    raw=Buffer.concat(u.parts,u.size);
    if(raw[0]!==255||raw[1]!==216||raw[2]!==255)throw fail(400);
    jpeg=await scan(raw,'image/jpeg');if(!Buffer.isBuffer(jpeg)||jpeg.length<128||jpeg.length>MAX)throw fail(400);
    if(storefront)return await query('SELECT teyza_registration.admin_public_storefront($1,$2,$3,$4,$5,$6) AS response',[hash,input.business,input.id,jpeg,input.note.trim(),true]);
    return await query(input.publish===true?'SELECT teyza_registration.admin_ad_save_publish($1,$2,$3,$4::jsonb,$5,$6) AS response':'SELECT teyza_registration.admin_ad_create($1,$2,$3,$4::jsonb,$5,$6) AS response',[hash,input.id,input.business,JSON.stringify(input.details),jpeg,input.note.trim()]);
   }finally{raw?.fill(0);jpeg?.fill(0);wipe(u);uploads.delete(key);}
  }finally{hash.fill(0);}
 };
}
module.exports={createAdminAdStudio};
