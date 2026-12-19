'use strict';
const http=require('node:http'),crypto=require('node:crypto');
const MAX=10*1024*1024,origin='https://teyza.co.za',prefix='/api/registration/v1/agent-native/';
const hex=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const kinds={legal:new Set(['id','passport']),selfie:new Set(['selfie']),frontage:new Set(['shop_front'])};
const fail=(status,message)=>Object.assign(Error(message),{status});
const response=(status,result)=>({status,result:{schema:1,...result}});
function createEvidenceHandler({pool,processImage,seal,encryptionKey}){
 if(!pool||typeof processImage!=='function'||typeof seal!=='function'||!Buffer.isBuffer(encryptionKey)||encryptionKey.length!==32)throw Error('Private evidence dependencies required');
 let busy=false;
 const call=async(fn,args)=>(await pool.query('SELECT teyza_agent_assist.'+fn+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS response',args)).rows[0]?.response;
 function digest(bearer){if(typeof bearer!=='string'||!/^vps1\.[A-Za-z0-9_-]{43}$/.test(bearer))throw fail(401,'Sign in as the verified owner.');return crypto.createHash('sha256').update(bearer).digest('hex');}
 async function context(hash){const g=await call('native_pilot_evidence_context',[hash]);if(!g)throw fail(403,'The restricted owner evidence test is unavailable.');if(!uuid.test(g.intakeId)||!hex.test(g.contextHash)||!['company','individual'].includes(g.legalType)||!Array.isArray(g.assets)||g.assets.length>3||new Set(g.assets.map(x=>x.slot)).size!==g.assets.length||g.assets.some(x=>!Object.hasOwn(kinds,x.slot)||!kinds[x.slot].has(x.kind)))throw fail(503,'Evidence status unavailable.');return g;}
 const status=g=>({assets:g.assets,legalType:g.legalType,complete:g.assets.length===3,approvalEnabled:false,paymentEnabled:false});
 return async({action,bearer,slot,kind,mime,length,consent,readBytes})=>{
  let raw,normalized,owned=false;
  try{
   const hash=digest(bearer),g=await context(hash);
   if(action==='owner_evidence_status')return response(200,status(g));
   if(action!=='owner_evidence_upload')throw fail(404,'Unavailable.');
   if(!Object.hasOwn(kinds,slot)||!kinds[slot].has(kind)||!['image/jpeg','image/png'].includes(mime)||consent!==true||!Number.isInteger(length)||length<1||length>MAX||typeof readBytes!=='function')throw fail(400,'Choose a JPEG or PNG image up to 10 MB and confirm permission.');
   if(busy)throw fail(429,'An image is already being processed. Try again shortly.');busy=true;owned=true;
   raw=await readBytes(length);if(!Buffer.isBuffer(raw)||raw.length!==length)throw fail(400,'Invalid image.');
   normalized=await processImage(raw,mime);
   const c={intakeId:g.intakeId,contextHash:g.contextHash,assetId:crypto.randomUUID(),kind,keyVersion:1};
   const enc=seal(normalized,c,encryptionKey);
   try{if(await call('native_pilot_evidence_save',[hash,g.contextHash,c.assetId,slot,kind,enc.iv,enc.tag,enc.ciphertext,true])!==true)throw fail(409,'Evidence was not saved; sign in again.');}
   finally{enc.ciphertext.fill(0);}
   return response(200,{saved:true,...status(await context(hash))});
  }catch(e){const code=[400,401,403,404,409,429].includes(e?.status)?e.status:503;return response(code,{message:code===503?'Secure image processing unavailable. Choose a clear JPEG or PNG (320 pixels or larger) and try again.':e.message});}
  finally{raw?.fill(0);normalized?.fill(0);if(owned)busy=false;}
 };
}
function createEvidenceServer({handle,ingressSecret}){
 if(typeof handle!=='function'||!hex.test(ingressSecret))throw Error('Private ingress required');
 const expected=Buffer.from(ingressSecret,'hex');
 const server=http.createServer({requestTimeout:30000,headersTimeout:8000,maxHeaderSize:8192},async(req,res)=>{
  let reply;
  try{
   const h=req.headers,key=h['x-teyza-agent-ingress'],action=req.url?.startsWith(prefix)?req.url.slice(prefix.length):'';
   if(req.socket.remoteAddress!=='127.0.0.1'||typeof key!=='string'||!hex.test(key)||!crypto.timingSafeEqual(Buffer.from(key,'hex'),expected))reply=response(403,{message:'Unavailable.'});
   else if(!['owner_evidence_status','owner_evidence_upload'].includes(action))reply=response(404,{message:'Unavailable.'});
   else if(req.method!=='POST')reply=response(405,{message:'Unavailable.'});
   else if(h.origin!==origin)reply=response(403,{message:'Unavailable.'});
   else if(h['transfer-encoding']!==undefined)reply=response(400,{message:'Invalid request.'});
   else{
    const bearer=typeof h.authorization==='string'&&/^Bearer vps1\.[A-Za-z0-9_-]{43}$/.test(h.authorization)?h.authorization.slice(7):null;
    const length=Number(h['content-length']||0);
    if(action==='owner_evidence_status'&&length!==0)reply=response(400,{message:'Invalid request.'});
    else reply=await handle({action,bearer,length,slot:h['x-teyza-evidence-slot'],kind:h['x-teyza-evidence-kind'],mime:h['content-type'],consent:h['x-teyza-evidence-consent']==='true',readBytes:async n=>{
      const bytes=Buffer.alloc(n);let offset=0;try{for await(const chunk of req){if(offset+chunk.length>n)throw fail(400,'Invalid image.');chunk.copy(bytes,offset);offset+=chunk.length;}if(offset!==n)throw fail(400,'Invalid image.');return bytes;}catch(e){bytes.fill(0);throw e;}
     }});
   }
  }catch{reply=response(503,{message:'Secure evidence unavailable.'});}
  const body=JSON.stringify(reply.result);res.writeHead(reply.status,{'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(body),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Connection':'close'});res.end(body);
 });server.maxConnections=8;return server;
}
module.exports={createEvidenceHandler,createEvidenceServer};
