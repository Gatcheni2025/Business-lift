'use strict';
const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {createReferralGateway,MAX_BODY}=require('./referral-gateway.cjs');
const {createVerifier}=require('../owner-auth-compat.cjs');
const {createProcessor}=require('../real-evidence-worker-client.cjs');
const DB='postgresql://teyza_referral_api@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
async function checkRole(db){
 const r=(await db.query("SELECT current_user AS role,has_function_privilege(current_user,'teyza_referrals.request(text,text,timestamptz,text,jsonb,bytea,text)','EXECUTE') AS api,has_function_privilege(current_user,'teyza_referrals.review(uuid,text,text,text,text,text,text)','EXECUTE') AS review,has_function_privilege(current_user,'teyza_referrals.review_image(uuid)','EXECUTE') AS image,has_table_privilege(current_user,'teyza_referrals.claims','SELECT') AS raw,has_function_privilege(current_user,'teyza_referrals.challenge_request(text,text,timestamptz,text,jsonb,bytea,text)','EXECUTE') AS challenge_api,has_function_privilege(current_user,'teyza_referrals.challenge_review(uuid,text,text,text,text,text,text)','EXECUTE') AS challenge_review,has_function_privilege(current_user,'teyza_referrals.challenge_review_image(uuid)','EXECUTE') AS challenge_image,has_table_privilege(current_user,'teyza_referrals.challenge_claims','SELECT') AS challenge_raw,has_function_privilege(current_user,'teyza_referrals.continuing_review(uuid,text,text,text)','EXECUTE') AS continuing_review,has_table_privilege(current_user,'teyza_referrals.continuing_credits','SELECT') AS continuing_raw,has_function_privilege(current_user,'teyza_referrals.continuing_request(text,jsonb)','EXECUTE') AS continuing_direct")).rows[0];
 if(r?.role!=='teyza_referral_api'||r.api!==true||r.review!==false||r.image!==false||r.raw!==false||r.challenge_api!==true||r.challenge_review!==false||r.challenge_image!==false||r.challenge_raw!==false||r.continuing_review!==false||r.continuing_raw!==false||r.continuing_direct!==false)throw Error('Referral role isolation failed');
}
function createServer(handler){
 const s=http.createServer({maxHeaderSize:16384,requestTimeout:90000,headersTimeout:10000},async(req,res)=>{
  let out;
  try{out=await handler({method:req.method,url:req.url,headers:req.headers,readBytes:async len=>{
   const chunks=[];let n=0;
   for await(const c of req){n+=c.length;if(n>len||n>MAX_BODY)throw Object.assign(Error('Too large'),{status:400});chunks.push(c);}
   if(n!==len)throw Object.assign(Error('Invalid length'),{status:400});
   return Buffer.concat(chunks,n);
  }});}catch{out={status:503,body:{ok:false}};}
  res.writeHead(out.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'",'Connection':'close'});res.end(JSON.stringify(out.body));
 });s.maxConnections=8;return s;
}
async function main(){
 const {Pool}=require('pg');const db=new Pool({connectionString:DB,max:2,connectionTimeoutMillis:4000,statement_timeout:10000});
 let key;
 try{
  await checkRole(db);
  const enabled=process.env.TEYZA_REFERRALS_ACCEPTED==='true';
  const dir=process.env.CREDENTIALS_DIRECTORY;
  if(!dir||!path.isAbsolute(dir))throw Error('Referral credential missing');
  key=fs.readFileSync(path.join(dir,'referral-key'));if(key.length!==32)throw Error('Invalid key');
  const verify=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY,includeAccountCreatedAt:true});
  const processor=createProcessor('/run/teyza-real-evidence/image.sock');
  const socket='/run/teyza-referrals/api.sock';if(fs.existsSync(socket))throw Error('Unexpected socket');
  const server=createServer(createReferralGateway({db,verify,processImage:processor,key,enabled}));
  server.on('error',()=>{key.fill(0);db.end().finally(()=>process.exit(1));});
  server.listen(socket,()=>{fs.chmodSync(socket,0o660);process.stdout.write('Referral runtime ready; no automatic payouts.\n');});
  const stop=()=>server.close(()=>{key.fill(0);db.end().finally(()=>process.exit(0));});
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch{key?.fill(0);await db.end();process.stderr.write('Referral runtime startup rejected.\n');process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createServer,checkRole};
