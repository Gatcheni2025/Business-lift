'use strict';
const http=require('node:http'),crypto=require('node:crypto');
const PREFIX='/api/registration/v1/private-evidence',ORIGIN='https://teyza.co.za',MAX=10*1024*1024;
const deny=status=>({status,body:{schema:1,status:'unavailable'}}),ok=body=>({status:200,body});
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const fields=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
function createGateway({verify,allowedUidHash,invitation,service,clock=Date.now,enabled=false,entryEnabled=false,attestation=null}={}){
 if(typeof verify!=='function'||!hex(allowedUidHash)||typeof invitation!=='function'||!service||['status','reviewStatus','upload','search','saveClaim','submit','withdraw'].some(k=>typeof service[k]!=='function'))throw Error('Missing real evidence dependencies');
 if(entryEnabled===true&&typeof attestation!=='function')throw Error('Missing real attestation dependency');
 let until=0,count=0,busy=false;
 return async req=>{
  let locked=false;
  try{
   const action=req.url?.startsWith(PREFIX+'/')?req.url.slice(PREFIX.length+1):'';
   const entry=['entry-availability','entry-readiness','entry-status','entry-save','entry-withdraw'].includes(action);
   const availability=action==='entry-availability';
   const readOnly=availability||action==='entry-readiness'||action==='readiness';
   if(entry?entryEnabled!==true:(!enabled||!['readiness','status','review-status','upload','search','claim','submit','withdraw'].includes(action)))return deny(404);
   const h=req.headers||{},key=h['x-teyza-pilot-key'];
   if(!hex(key))return deny(404);
   if(req.method!==(readOnly?'GET':'POST'))return deny(405);
   if(readOnly?h.origin!==undefined&&h.origin!==ORIGIN:h.origin!==ORIGIN)return deny(403);
   if(h['transfer-encoding']!==undefined)return deny(400);
   const len=Number(h['content-length']||0);
   if(!Number.isSafeInteger(len)||len<0||len>(action==='upload'?MAX:4096)|| (readOnly?len!==0:len===0))return deny(400);
   const bearer=h.authorization;if(!availability&&(typeof bearer!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(bearer)))return deny(401);
   const now=clock();if(now>=until){until=now+60000;count=0;}if(++count>24||busy)return deny(429);
   busy=true;locked=true;
   const ready=await invitation(key);
   if(ready?.schema!==1||ready.enabled!==true||ready.businessPilotEnabled!==true||ready.publicRegistrationEnabled!==false||!Number.isSafeInteger(ready.expiresAt)||ready.expiresAt<=clock())return deny(404);
   if(entry&&(ready.phonePilotEnabled!==true||ready.phoneProvider!=='twilio'||ready.whatsappPilotEnabled!==true))return deny(404);
   const entryReady={schema:1,enabled:true,syntheticOnly:false,publicRegistrationEnabled:false,noticeVersion:'real-evidence-pilot-v1',retentionDays:7,phoneProvider:'twilio',expiresAt:ready.expiresAt};
   if(availability)return ok(entryReady);
   const idToken=bearer.slice(7),v=await verify(idToken);
   if(typeof v?.firebaseUid!=='string'||v.emailVerified!==true||!crypto.timingSafeEqual(crypto.createHash('sha256').update(v.firebaseUid).digest(),Buffer.from(allowedUidHash,'hex')))return deny(403);
   if(entry){
    if(clock()>=ready.expiresAt)return deny(404);
    if(action==='entry-readiness'){
     const status=await attestation('status',idToken,{});
     if(status?.schema!==1||status.businessApproved!==false||status.publicRegistrationEnabled!==false)return deny(503);
     return ok(entryReady);
    }
    if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||''))return deny(400);
    let body;try{const bytes=await req.readBytes(len);if(!Buffer.isBuffer(bytes)||bytes.length!==len)return deny(400);body=JSON.parse(bytes.toString('utf8'));}catch{return deny(400);}
    const expected={'entry-status':[],'entry-save':['details','noticeVersion','genuine','consent'],'entry-withdraw':['confirm']}[action];
    if(!fields(body,expected)||clock()>=ready.expiresAt)return deny(400);
    return ok(await attestation(action.slice(6),idToken,body));
   }
   if(action==='readiness'){
    // This requires the real DB permit; an accepted synthetic test does not grant it.
    const draft=await service.status({idToken});
    if(draft?.syntheticOnly!==false)return deny(403);
    return ok({schema:1,enabled:true,syntheticOnly:false,publicRegistrationEnabled:false,expiresAt:ready.expiresAt});
   }
   if(action==='upload'){
    // Authenticate AND authorize before the body is read.
    const draft=await service.status({idToken});if(draft?.syntheticOnly!==false)return deny(403);
    const slot=h['x-teyza-evidence-slot'],kind=h['x-teyza-evidence-kind'],mime=h['content-type'];
    if(!['selfie','frontage','legal'].includes(slot)||typeof kind!=='string'||h['x-teyza-evidence-consent']!=='true'||!['image/jpeg','image/png'].includes(mime))return deny(400);
    const bytes=await req.readBytes(len);if(!Buffer.isBuffer(bytes)||bytes.length!==len||clock()>=ready.expiresAt)return deny(400);
    try{return ok(await service.upload({idToken,slot,kind,mime,bytes,consent:true}));}finally{bytes.fill(0);}
   }
   if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||''))return deny(400);
   let body;try{body=JSON.parse((await req.readBytes(len)).toString('utf8'));}catch{return deny(400);}
   const expected={status:[],'review-status':[],search:['location'],claim:['searchId','kind','placeId','ownerAuthorityDeclared'],submit:['confirm'],withdraw:['confirm']}[action];
   if(!fields(body,expected)||clock()>=ready.expiresAt)return deny(400);
   const method={'review-status':'reviewStatus',claim:'saveClaim'}[action]||action;
   return ok(await service[method]({idToken,...body}));
  }catch(e){return deny([400,401,403,404,409,429].includes(e?.status)?e.status:503);}
  finally{if(locked)busy=false;}
 };
}
function createServer(handle){
 const server=http.createServer({maxHeaderSize:16384,requestTimeout:20000,headersTimeout:10000},async(req,res)=>{
  let result;
  try{result=await handle({method:req.method,url:req.url,headers:req.headers,readBytes:async len=>{
   const chunks=[];let size=0;
   for await(const c of req){size+=c.length;if(size>len||size>MAX)throw Object.assign(Error('Invalid body'),{status:400});chunks.push(c);}
   if(size!==len)throw Object.assign(Error('Invalid body'),{status:400});return Buffer.concat(chunks,size);
  }});}catch{result=deny(503);}
  res.writeHead(result.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, max-age=0','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'",'Connection':'close'});
  res.end(JSON.stringify(result.body));
 });server.maxConnections=8;return server;
}
module.exports={createGateway,createServer,PREFIX};
