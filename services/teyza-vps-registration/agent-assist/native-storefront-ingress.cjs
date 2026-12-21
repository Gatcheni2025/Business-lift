'use strict';
const {createHash}=require('node:crypto');
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const deny=status=>({status,body:{ok:false,schema:1,error:'Business profile request unavailable.'}});
const MAX=800000;
function createNativeStorefrontIngress({db,scan,other,clock=Date.now}={}){
 if(typeof db?.query!=='function'||typeof scan!=='function'||typeof other!=='function')throw Error('Storefront dependencies required');
 let window=-Infinity,total=0,inflight=0;
 return async req=>{
  const h=req?.headers||{};
  if(req?.url!=='/api/commerce/v1'||h['x-teyza-native-profile']!=='1')return other(req);
  if(req.method!=='POST')return deny(405);
  if(typeof h.authorization!=='string'||!/^Bearer vps1\.[A-Za-z0-9_-]{43}$/.test(h.authorization))return deny(401);
  if(h.origin!==undefined&&h.origin!=='https://teyza.co.za')return deny(403);
  const n=Number(h['content-length']);
  if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||'')||!Number.isSafeInteger(n)||n<1||n>MAX||typeof req.readBytes!=='function')return deny(400);
  const now=clock();if(now-window>=60000){window=now;total=0;}
  if(++total>120||inflight>=3)return deny(429);
  inflight++;
  try{
   const raw=await req.readBytes(n);if(!Buffer.isBuffer(raw)||raw.length!==n)return deny(400);
   let b;try{b=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
   const hash=createHash('sha256').update(h.authorization.slice(7)).digest('hex');
   const query=(op,rev=null,about=null,jpeg=null)=>db.query('SELECT teyza_registration.native_storefront_135($1,$2,$3,$4,$5) AS response',[hash,op,rev,about,jpeg]).then(x=>x.rows[0]?.response);
   const error=r=>deny([400,401,403,409,429].includes(r?.status)?r.status:503);
   if(!b||!['read','about','logo','cover'].includes(b.op))return deny(400);
   if(b.op==='read'){if(!exact(b,['op']))return deny(400);}
   else if(typeof b.revision!=='string'||b.revision.length<1||b.revision.length>110)return deny(400);
   let result;
   if(b.op==='read')result=await query('read');
   else if(b.op==='about'){
    if(!exact(b,['op','revision','aboutBusiness'])||typeof b.aboutBusiness!=='string'||b.aboutBusiness.length<10||b.aboutBusiness.length>1000||b.aboutBusiness.trim()!==b.aboutBusiness||/[\x00-\x1f\x7f]/.test(b.aboutBusiness))return deny(400);
    result=await query('about',b.revision,b.aboutBusiness);
   }else{
    if(!exact(b,['op','revision','imageBase64','consent'])||b.consent!==true||typeof b.imageBase64!=='string'||b.imageBase64.length>700000||!/^[A-Za-z0-9+/]+={0,2}$/.test(b.imageBase64))return deny(400);
    const input=Buffer.from(b.imageBase64,'base64');
    if(input.length<128||input.length>524288||input.toString('base64')!==b.imageBase64)return deny(400);
    const mime=input[0]===255&&input[1]===216&&input[2]===255?'image/jpeg':input.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))?'image/png':null;
    if(!mime)return deny(400);
    const prior=await query('read');if(prior?.status!==200)return error(prior);
    if(prior.result?.[b.op+'Revision']!==b.revision)return deny(409);
    const jpeg=await scan(input,mime);
    if(!Buffer.isBuffer(jpeg)||jpeg.length<128||jpeg.length>1048576||jpeg[0]!==255||jpeg[1]!==216||jpeg[2]!==255||jpeg.at(-2)!==255||jpeg.at(-1)!==217)return deny(400);
    result=await query(b.op,b.revision,null,jpeg);
   }
   if(result?.status!==200)return error(result);
   if(result.result?.editable!==true)return deny(503);
   return {status:200,body:{...result.result,ok:true,schema:1}};
  }catch(e){return deny([400,401,403,409,429].includes(e?.status)?e.status:503);}finally{inflight--;}
 };
}
module.exports={createNativeStorefrontIngress};
