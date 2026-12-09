'use strict';
const http=require('node:http');
const templates=new Set(["classic_teyza","corporate_blue","retail_sale","food_dark","food_bright","training_workshop"]);
const BUILDER='/api/commerce/v1/ad-builder',IMAGE='/api/commerce/v1/ad-image',MAX=800000;
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const deny=status=>({status,body:{ok:false,error:'Advertisement could not be saved. Check your image and account, then retry.'}});
function createAdHandler({db,verify,scan,other,clock=Date.now}){
 let window=-Infinity,count=0,inflight=0;
 return async req=>{
  const path=String(req.url||'').split('?')[0];
  if(path!==BUILDER&&path!==IMAGE)return other(req);
  let reserved=false;
  try{
   const h=req.headers||{};
   if(h.origin!==undefined&&h.origin!=='https://teyza.co.za')return deny(403);
   if(path===IMAGE){
    if(req.method!=='GET')return deny(405);
    const url=new URL(req.url,'http://localhost'),id=url.searchParams.get('id');
    if(url.origin!=='http://localhost'||url.searchParams.getAll('id').length!==1||!uuid(id)||[...url.searchParams.keys()].some(k=>!['id','v'].includes(k))||url.searchParams.getAll('v').length>1||(url.searchParams.has('v')&&!uuid(url.searchParams.get('v'))))return deny(400);
    const image=(await db.query('SELECT teyza_registration.public_paid_ad_image($1) AS image',[id])).rows[0]?.image;
    if(!Buffer.isBuffer(image))return deny(404);
    return {status:200,image};
   }
   if(req.method!=='POST'||req.url!==BUILDER)return deny(405);
   if(typeof h.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization))return deny(401);
   const len=Number(h['content-length']);if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||'')||!Number.isSafeInteger(len)||len<1||len>MAX)return deny(400);
   const now=clock();if(now-window>=60000){window=now;count=0;}if(++count>80||inflight>=2)return deny(429);inflight++;reserved=true;
   const v=await verify(h.authorization.slice(7));if(v?.emailVerified!==true||!['google.com','apple.com','facebook.com'].includes(v.providerId)||!v.firebaseUid||!v.providerSubject||typeof v.email!=='string')return deny(401);
   const raw=await req.readBytes(len);if(!Buffer.isBuffer(raw)||raw.length!==len)return deny(400);
   let b;try{b=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
   if(!uuid(b?.business))return deny(400);
   const ids=[v.firebaseUid,v.providerId,v.providerSubject,v.email,b.business];
   const read=async()=>(await db.query('SELECT teyza_registration.owner_ad_creative_read($1,$2,$3,$4,$5) AS response',ids)).rows[0]?.response;
   let result=await read();if(result?.status!==200)return deny(403);
   if(b.action==='read'){if(!exact(b,['business','action']))return deny(400);}
   else if(b.action==='save'){
    if(!exact(b,['business','action','revision','details','imageBase64','consent'])||!Number.isInteger(b.revision)||b.revision<0||b.revision>999999999||b.consent!==true||!(exact(b.details,['title','message','mode','capped','blocks','offerPrice','area'])||(exact(b.details,['title','message','mode','capped','blocks','offerPrice','area','templateKey'])&&templates.has(b.details.templateKey)))||typeof b.imageBase64!=='string'||b.imageBase64.length>700000||!/^[A-Za-z0-9+/]+={0,2}$/.test(b.imageBase64))return deny(400);
    const input=Buffer.from(b.imageBase64,'base64');if(input.length<128||input.length>524288||input.toString('base64')!==b.imageBase64)return deny(400);
    const mime=input[0]===255&&input[1]===216&&input[2]===255?'image/jpeg':input.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))?'image/png':null;if(!mime)return deny(400);
    const jpeg=await scan(input,mime);if(!Buffer.isBuffer(jpeg)||jpeg.length<128||jpeg.length>524288)return deny(400);
    result=(await db.query('SELECT teyza_registration.owner_ad_creative_save($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9) AS response',[...ids,b.revision,JSON.stringify(b.details),jpeg,true])).rows[0]?.response;
   }else return deny(400);
   if(result?.status!==200)return deny([400,403,409].includes(result?.status)?result.status:503);
   if(result.result?.registrationId!==b.business)return deny(503);
   return {status:200,body:{ok:true,...result.result}};
  }catch(e){return deny([400,401,403,409,429].includes(e?.status)?e.status:503);}
  finally{if(reserved)inflight--;}
 };
}
function createAdServer(handle){
 const server=http.createServer({maxHeaderSize:16384,requestTimeout:20000,headersTimeout:10000},async(req,res)=>{
  let out;try{out=await handle({method:req.method,url:req.url,headers:req.headers,readBytes:async len=>{
   const max=req.url===BUILDER?MAX:16000;let size=0;const chunks=[];
   for await(const c of req){size+=c.length;if(size>len||size>max)throw Object.assign(Error('Body too large'),{status:400});chunks.push(c);}
   if(size!==len)throw Object.assign(Error('Invalid body'),{status:400});return Buffer.concat(chunks,size);
  }});}catch{out=deny(503);}
  const img=out.status===200&&Buffer.isBuffer(out.image);
  res.writeHead(out.status,{'Content-Type':img?'image/jpeg':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'",'Connection':'close'});
  res.end(img?out.image:JSON.stringify(out.body));
 });server.maxConnections=16;return server;
}
module.exports={createAdHandler,createAdServer,BUILDER,IMAGE};
