'use strict';
// A separate, single-owner, built-in-fixture-only pilot. No real file picker,
// canonical registration, merchant access, SMS, approval or payment route.
const http=require('node:http'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {AsyncLocalStorage}=require('node:async_hooks');
const {createVerifier}=require('./owner-auth-compat.cjs');
const {createEvidenceLocation}=require('./pilot-evidence-location.cjs');
const PREFIX='/api/registration/v1/identity-pilot/evidence-location',ORIGIN='https://teyza.co.za',MAX=65536;
const slots=['selfie','frontage','legal'];
const fail=status=>Object.assign(Error('Private synthetic verification unavailable'),{status});
const ok=body=>({status:200,body});
const denied=status=>({status,body:{schema:1,status:'unavailable'}});
const keyPattern=/^[a-f0-9]{64}$/;
function createGateway({verify,allowedUidHash,invitation,service,fixtures,clock=Date.now,maxPerMinute=24}={}){
 if(typeof verify!=='function'||!keyPattern.test(allowedUidHash||'')||typeof invitation!=='function'||!service||
  ['status','upload','search','saveClaim'].some(k=>typeof service[k]!=='function')||!fixtures||
  slots.some(s=>!Buffer.isBuffer(fixtures[s]?.raw)||fixtures[s].raw.length<1||fixtures[s].raw.length>MAX))throw Error('Missing synthetic pilot dependencies');
 let until=0,count=0,busy=false;
 function rate(){const now=clock();if(now>=until){until=now+60000;count=0;}return ++count<=maxPerMinute;}
 return async req=>{
  let locked=false;
  try{
   if(req.url==='/health'&&req.method==='GET')return ok({schema:1,service:'teyza-evidence-pilot',syntheticOnly:true,publicRegistrationEnabled:false});
   const action=req.url?.startsWith(PREFIX+'/')?req.url.slice(PREFIX.length+1):'';
   if(!['readiness','status','sample','upload','search','claim'].includes(action))return denied(404);
   const headers=req.headers||{},key=headers['x-teyza-pilot-key'];
   if(!keyPattern.test(typeof key==='string'?key:''))return denied(404);
   if(!rate())return denied(429);
   // Ask the already installed identity gateway to check the CURRENT
   // invitation, including expiry/rotation. No copy of its key or Twilio
   // secrets is stored in this separate service.
   const ready=await invitation(key);
   if(!ready||ready.schema!==1||ready.enabled!==true||ready.businessPilotEnabled!==true||
      ready.publicRegistrationEnabled!==false||!Number.isSafeInteger(ready.expiresAt)||ready.expiresAt<=clock())return denied(404);
   if(req.method!==(action==='readiness'?'GET':'POST'))return denied(405);
   if((action==='readiness'&&headers.origin!==undefined&&headers.origin!==ORIGIN)||
      (action!=='readiness'&&headers.origin!==ORIGIN))return denied(403);
   const bearer=headers.authorization;
   if(typeof bearer!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(bearer))return denied(401);
   const idToken=bearer.slice(7),identity=await verify(idToken);
   if(typeof identity?.firebaseUid!=='string'||identity.emailVerified!==true||
      !crypto.timingSafeEqual(crypto.createHash('sha256').update(identity.firebaseUid).digest(),Buffer.from(allowedUidHash,'hex')))return denied(403);
   if(headers['transfer-encoding']!==undefined)return denied(400);
   const len=Number(headers['content-length']||0);
   if(action==='readiness'){
    if(len!==0)return denied(400);
    return ok({schema:1,enabled:true,syntheticOnly:true,publicRegistrationEnabled:false,expiresAt:ready.expiresAt});
   }
   if(!Number.isSafeInteger(len)||len<1||len>(action==='upload'?MAX:4096))return denied(400);
   if(busy)return denied(429);
   busy=true;locked=true;
   if(action==='upload'){
    const slot=headers['x-teyza-evidence-slot'],kind=headers['x-teyza-evidence-kind'];
    if(!slots.includes(slot)||typeof kind!=='string'||headers['x-teyza-evidence-consent']!=='true'||headers['content-type']!=='image/png'||
       len!==fixtures[slot].raw.length)return denied(400);
    // Authenticate before reading the body; accept only the exact immutable
    // pre-scanned synthetic fixture for this slot. Never store arbitrary bytes.
    const bytes=await req.readBytes(len);
    if(!Buffer.isBuffer(bytes)||!bytes.equals(fixtures[slot].raw))return denied(400);
    if(clock()>=ready.expiresAt)return denied(404);
    return ok(await service.upload({idToken,slot,kind,mime:'image/png',bytes,consent:true}));
   }
   if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(headers['content-type']||''))return denied(400);
   let body;try{body=JSON.parse((await req.readBytes(len)).toString('utf8'));}catch{return denied(400);}
   if(!body||typeof body!=='object'||Array.isArray(body))return denied(400);
   const fields={status:[],sample:['slot'],search:['location'],claim:['searchId','kind','placeId','ownerAuthorityDeclared']}[action];
   if(Object.keys(body).length!==fields.length||fields.some(k=>!Object.hasOwn(body,k)))return denied(400);
   if(clock()>=ready.expiresAt)return denied(404);
   if(action==='sample'){
    if(!slots.includes(body.slot))return denied(400);
    await service.status({idToken});
    return ok({schema:1,syntheticOnly:true,slot:body.slot,mime:'image/png',base64:fixtures[body.slot].raw.toString('base64')});
   }
   if(action==='status')return ok(await service.status({idToken}));
   if(action==='search'){
    if(!body.location||Object.keys(body.location).length!==1||body.location.testFixture!==true)return denied(400);
    const draft=await service.status({idToken});
    if(draft.province!=='KwaZulu-Natal')return denied(409);
    // Never receive actual coordinates or addresses in the synthetic-only pilot.
    const location={latitude:-29.8587,longitude:31.0218,accuracyM:20,capturedAt:clock(),
     address:'Synthetic acceptance address',area:'Synthetic test area',city:'Durban',onSiteDeclared:true,locationPublicationConsent:true};
    return ok(await service.search({idToken,location}));
   }
   return ok(await service.saveClaim({idToken,...body}));
  }catch(e){return denied([400,401,403,404,409,429].includes(e?.status)?e.status:503);}
  finally{if(locked)busy=false;}
 };
}
function createServer(handle){
 return http.createServer({maxHeaderSize:16384,requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
  let result;
  try{result=await handle({url:req.url,method:req.method,headers:req.headers,readBytes:async expected=>{
   let n=0;const chunks=[];
   for await(const c of req){n+=c.length;if(n>expected||n>MAX)throw fail(400);chunks.push(c);}
   if(n!==expected)throw fail(400);
   return Buffer.concat(chunks,n);
  }});}catch{result=denied(503);}
  res.writeHead(result.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, max-age=0',
   'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Connection':'close',
   'Content-Security-Policy':"default-src 'none'"});
  res.end(JSON.stringify(result.body));
 });
}
if(require.main===module){
 const {Pool}=require('pg');
 const env=process.env,hash=env.TEYZA_EVIDENCE_UID_SHA256;
 if(!keyPattern.test(hash||'')||!keyPattern.test(env.TEYZA_EVIDENCE_KEY||'')||
    env.TEYZA_EVIDENCE_DB_URL!=='postgresql://teyza_evidence_pilot@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql')
  throw Error('Invalid synthetic pilot configuration');
 const fixtures=Object.fromEntries(slots.map(slot=>[slot,{raw:fs.readFileSync(path.join(__dirname,'fixtures',slot+'.png')),
  clean:fs.readFileSync(path.join(__dirname,'fixtures',slot+'.jpg'))}]));
 const db=new Pool({connectionString:env.TEYZA_EVIDENCE_DB_URL,max:2,connectionTimeoutMillis:5000,statement_timeout:8000});
 const verifyCurrent=createVerifier({apiKey:env.TEYZA_FIREBASE_WEB_API_KEY}),context=new AsyncLocalStorage();
 // Reuse only the verification within this request. No session token cache.
 async function verify(token){
  const state=context.getStore();
  if(!state)throw fail(401);
  if(!state.verified){state.token=token;state.verified=verifyCurrent(token);}
  if(state.token!==token)throw fail(401);
  return state.verified;
 }
 async function invitation(key){
  const r=await fetch('http://127.0.0.1:8790/api/registration/v1/identity-pilot/readiness',
   {headers:{'X-Teyza-Pilot-Key':key},redirect:'error',signal:AbortSignal.timeout(5000)});
  if(r.status===429)throw fail(429);
  if(!r.ok)return null;
  return r.json();
 }
 let queue=Promise.resolve(),last=0;
 const fetchDirectory=(url,init)=>{
  const task=queue.then(async()=>{
   if(url.origin!=='https://api.teyza.co.za'||url.pathname!=='/v1/directory-search'||init.signal?.aborted)throw fail(503);
   const delay=Math.max(0,1250-(Date.now()-last));if(delay)await new Promise(r=>setTimeout(r,delay));
   if(init.signal?.aborted)throw fail(503);last=Date.now();
   return fetch(url,init);
  });
  queue=task.then(()=>{},()=>{});return task;
 };
 const service=createEvidenceLocation({db,verify,allowedUidHash:hash,encryptionKey:Buffer.from(env.TEYZA_EVIDENCE_KEY,'hex'),
  processImage:async(bytes,mime)=>{
   // Images were scanned and normalized as an isolated unprivileged worker
   // during installation. This pilot only accepts those exact known samples.
   const fixture=Object.values(fixtures).find(x=>x.raw.equals(bytes));
   if(!fixture||mime!=='image/png')throw fail(400);
   return fixture.clean;
  },fetchImpl:fetchDirectory});
 const handle=createGateway({verify,allowedUidHash:hash,invitation,service,fixtures});
 const server=createServer(req=>context.run({},()=>handle(req)));
 server.listen(8791,'127.0.0.1',()=>process.stdout.write('Teyza synthetic-only evidence pilot active.\n'));
 process.once('SIGTERM',()=>server.close(()=>db.end().finally(()=>process.exit(0))));
}
module.exports={createGateway,createServer,PREFIX};
