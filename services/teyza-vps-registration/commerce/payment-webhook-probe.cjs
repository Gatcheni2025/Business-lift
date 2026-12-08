'use strict';
// Signed provider ping only. The actual payment runtime stays disabled.
// No provider calls, database connection, checkout, or subscription mutation.
const {createHmac,timingSafeEqual}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const ROUTE='/api/commerce/v1/paystack-webhook';
const out=(status,body)=>({status,body});
function createProbe({secret,locked}){
 if(!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret)||typeof locked!=='function')throw Error('Protected live webhook probe required');
 return async req=>{
  if(req.url!==ROUTE)return locked(req);
  if(req.method!=='POST')return out(405,{ok:false});
  const h=req.headers||{},len=Number(h['content-length']),sig=h['x-paystack-signature'];
  if(h.origin!==undefined||h['transfer-encoding']!==undefined||
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||'')||
    !Number.isSafeInteger(len)||len<1||len>128000)return out(400,{ok:false});
  if(typeof sig!=='string'||!/^[a-f0-9]{128}$/i.test(sig))return out(401,{ok:false});
  const raw=await req.readBytes(len);
  if(!Buffer.isBuffer(raw)||raw.length!==len||
    !timingSafeEqual(createHmac('sha512',secret).update(raw).digest(),Buffer.from(sig,'hex')))return out(401,{ok:false});
  let event;try{event=JSON.parse(raw.toString('utf8'));}catch{return out(400,{ok:false});}
  // During staging, never claim successful handling of real payment events.
  // Paystack may retry them; the existing historical endpoint is unchanged.
  if(event?.event!=='ping')return out(503,{ok:false});
  return out(200,{ok:true,verifiedPing:true,checkoutReady:false});
 };
}
async function main(){
 let key;
 try{
  if(process.env.TEYZA_COMMERCE_PAYMENT_ENABLED!=='false'||process.env.TEYZA_COMMERCE_WEBHOOK_PROBE!=='true')throw Error('Checkout must remain locked');
  const dir=process.env.CREDENTIALS_DIRECTORY;
  if(!dir||!path.isAbsolute(dir))throw Error('Protected credential unavailable');
  key=fs.readFileSync(path.join(dir,'paystack-secret'));
  // The original installed runtime is verified against its immutable release.
  const {createPaymentRuntime,createServer}=require('/opt/teyza-commerce/current/commerce/payment-runtime.cjs');
  const server=createServer(createProbe({secret:key.toString('utf8').trim(),locked:createPaymentRuntime({})}));
  server.on('error',()=>{key.fill(0);process.exitCode=1;});
  server.listen(18792,'127.0.0.1',()=>process.stdout.write('Signed Paystack ping probe ready; checkout locked.\n'));
  const stop=()=>server.close(()=>{key.fill(0);process.exit(0);});
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch{key?.fill(0);process.stderr.write('Paystack probe startup rejected.\n');process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createProbe,ROUTE};
