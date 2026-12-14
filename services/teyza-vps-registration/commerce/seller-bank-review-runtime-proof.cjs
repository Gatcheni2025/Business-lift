'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {Pool}=require('pg'),{createSellerReview}=require('./seller-bank-review-proof.cjs');
const ROLE='teyza_seller_bank_reviewer',dir=process.env.CREDENTIALS_DIRECTORY;
const db=new Pool({connectionString:'postgresql://'+ROLE+'@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql',max:3,connectionTimeoutMillis:4000,statement_timeout:8000});
db.on('error',()=>process.stderr.write('Settlement review database interrupted.\n'));
async function main(){
 if(!dir||!path.isAbsolute(dir)||process.env.LISTEN_FDS!=='1'||Number(process.env.LISTEN_PID)!==process.pid)throw Error('Socket or credentials unavailable');
 const r=(await db.query("SELECT current_user AS role,has_function_privilege(current_user,'teyza_registration.seller_bank_review_claim(bytea,uuid,text,boolean)','EXECUTE') AS review,has_function_privilege(current_user,'teyza_registration.seller_bank_submit_v2(text,text,text,text,text,uuid,text,text,bytea,text,uuid)','EXECUTE') AS submit,has_table_privilege(current_user,'teyza_registration.seller_bank_intake','SELECT,INSERT,UPDATE,DELETE') AS direct")).rows[0];
 if(r?.role!==ROLE||r.review!==true||r.submit!==false||r.direct!==false)throw Error('Review role isolation failed');
 const key=fs.readFileSync(path.join(dir,'seller-bank-intake-key')),fingerprintKey=fs.readFileSync(path.join(dir,'seller-settlement-fingerprint-key')),secretBytes=fs.readFileSync(path.join(dir,'paystack-secret'));
 const review=createSellerReview({db,key,fingerprintKey,secret:secretBytes.toString('utf8').trim(),providerWritesEnabled:process.env.TEYZA_SELLER_PROVIDER_WRITES_ACCEPTED==='true'});
 let active=0;
 const server=http.createServer({maxHeaderSize:4096,requestTimeout:45000,headersTimeout:5000},async(req,res)=>{
  const reply=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','Connection':'close','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));};
  if(req.method!=='POST'||req.url!=='/review')return reply(404,{});
  if(active>=3)return reply(429,{});active++;
  let raw;
  try{
   let n=0,parts=[];for await(const c of req){n+=c.length;if(n>4096)return reply(413,{});parts.push(c);}
   raw=Buffer.concat(parts);const b=JSON.parse(raw.toString('utf8'));for(const c of parts)c.fill(0);
   if(!b||Object.keys(b).length!==2||typeof b.tokenHash!=='string'||!/^[a-f0-9]{64}$/.test(b.tokenHash)||!b.request)return reply(400,{});
   const response=await review.handle(Buffer.from(b.tokenHash,'hex'),b.request);
   return reply(200,response);
  }catch(e){return reply(e?.code==='42501'?403:[400,403,409,429].includes(e?.status)?e.status:503,{});}
  finally{raw?.fill(0);active--;}
 });
 server.maxConnections=8;server.listen({fd:3});
 process.once('SIGTERM',()=>server.close(()=>{key.fill(0);fingerprintKey.fill(0);secretBytes.fill(0);db.end().finally(()=>process.exit(0));}));
}
main().catch(()=>db.end().finally(()=>{process.stderr.write('Seller settlement reviewer startup rejected.\n');process.exit(1);}));
