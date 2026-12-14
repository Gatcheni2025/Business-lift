'use strict';
// Separate bank onboarding service; no shopper payment or subscription routes.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {Pool}=require('pg');
const {createVerifier}=require('/opt/teyza-commerce/current/owner-auth-compat.cjs');
const {createSellerBankIntake}=require('./seller-bank-intake-proof.cjs');
const {createProcessor}=require('./real-evidence-worker-client.cjs');
const ROLE='teyza_seller_bank_api',ROUTE='/api/commerce/v1/banking';
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const credentials=process.env.CREDENTIALS_DIRECTORY;
const db=new Pool({connectionString:'postgresql://'+ROLE+'@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql',max:3,connectionTimeoutMillis:4000,statement_timeout:8000});
db.on('error',()=>process.stderr.write('Banking database interrupted.\n'));
let key,secretBytes;
async function main(){
 if(!credentials||!path.isAbsolute(credentials))throw Error('Credentials unavailable');
 const row=(await db.query("SELECT current_user AS role,has_function_privilege(current_user,'teyza_registration.seller_bank_submit_with_proof(text,text,text,text,text,uuid,text,text,bytea,text,uuid,bytea,text)','EXECUTE') AS submit,has_function_privilege(current_user,'teyza_registration.seller_bank_review_claim(bytea,uuid,text,boolean)','EXECUTE') AS review,has_table_privilege(current_user,'teyza_registration.seller_bank_intake','SELECT,INSERT,UPDATE,DELETE') AS direct")).rows[0];
 if(row?.role!==ROLE||row.submit!==true||row.review!==false||row.direct!==false)throw Error('Bank intake role isolation failed');
 secretBytes=fs.readFileSync(path.join(credentials,'paystack-secret'));
 key=fs.readFileSync(path.join(credentials,'seller-bank-intake-key'));
 const intake=createSellerBankIntake({db,secret:secretBytes.toString('utf8').trim(),key,enabled:true,scan:createProcessor('/run/teyza-real-evidence/image.sock',{timeout:15000})});
 const verify=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
 let window=0,count=0,inflight=0;
 const server=http.createServer({maxHeaderSize:16384,requestTimeout:30000,headersTimeout:10000},async(req,res)=>{
  const reply=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','Connection':'close','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"});res.end(JSON.stringify(body));};
  let claimed=false;
  try{
   if(req.method==='GET'&&req.url===ROUTE+'/health')return reply(200,{ok:true,schema:1,bankingServiceReady:true,proofOfAccountRequired:true});
   if(req.method!=='POST'||req.url!==ROUTE)return reply(404,{ok:false});
   const h=req.headers;
   if(h.origin!==undefined&&h.origin!=='https://teyza.co.za')return reply(403,{ok:false});
   if(typeof h.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization))return reply(401,{ok:false});
   const len=Number(h['content-length']);
   if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||'')||!Number.isSafeInteger(len)||len<1||len>4096)return reply(400,{ok:false});
   const now=Date.now();if(now-window>=60000){window=now;count=0;}if(++count>120||inflight>=4)return reply(429,{ok:false});inflight++;claimed=true;
   const v=await verify(h.authorization.slice(7));
   if(v?.emailVerified!==true)return reply(401,{ok:false});
   let size=0;const parts=[];for await(const c of req){size+=c.length;if(size>len)return reply(400,{ok:false});parts.push(c);}
   if(size!==len)return reply(400,{ok:false});
   const raw=Buffer.concat(parts);let b;try{b=JSON.parse(raw.toString('utf8'));}finally{raw.fill(0);for(const c of parts)c.fill(0);}
   if(!exact(b,['action','data']))return reply(400,{ok:false});
   if(b.action==='seller_bank_status'&&exact(b.data,[]))return reply(200,{ok:true,...await intake.status(v)});
   if(b.action==='seller_bank_list'&&exact(b.data,[]))return reply(200,{ok:true,...await intake.banks(v)});
   if(b.action==='seller_bank_proof_begin')return reply(200,{ok:true,...await intake.proofBegin(v,b.data)});
   if(b.action==='seller_bank_proof_chunk')return reply(200,{ok:true,...await intake.proofChunk(v,b.data)});
   if(b.action==='seller_bank_submit')return reply(200,{ok:true,...await intake.submit(v,b.data)});
   return reply(400,{ok:false});
  }catch(e){return reply([400,401,403,409,429].includes(e?.status)?e.status:503,{ok:false,error:'Seller banking unavailable or requires review.'});}
  finally{if(claimed)inflight--;}
 });
 server.maxConnections=16;
 server.on('error',()=>db.end().finally(()=>process.exit(1)));
 server.listen(18795,'127.0.0.1',()=>process.stdout.write('Seller banking loopback ready.\n'));
 const stop=()=>server.close(()=>{key?.fill(0);secretBytes?.fill(0);db.end().finally(()=>process.exit(0));});
 process.once('SIGTERM',stop);process.once('SIGINT',stop);
}
main().catch(()=>{key?.fill(0);secretBytes?.fill(0);db.end().finally(()=>{process.stderr.write('Seller banking startup rejected.\n');process.exit(1);});});
