'use strict';
const http=require('node:http'),fs=require('node:fs');
const site='https://teyza.co.za',route='/membership/trial-test';
const {createCardPilot}=require('./trial-card-181.cjs');
function server(options){
 const service=createCardPilot(options);
 return http.createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Type','application/json');
  function finish(status,data={}){res.writeHead(status);res.end(JSON.stringify(data));}
  const buffers=[];let raw,body;
  try{
   if(req.method==='GET'&&req.url===route){
    const nonce=crypto.randomBytes(18).toString('base64');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; connect-src 'self'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'");
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(options.page.replaceAll('NONCE_VALUE',nonce));return;
   }
   const setup=req.url===route+'/start';
   if(req.method!=='POST'||(!setup&&req.url!==route+'/event'))return finish(404);
   const h=req.headers,len=Number(h['content-length']);
   if((setup&&h.origin!==site)||h['transfer-encoding']||!/^application\/json(?:;\s*charset=utf-8)?$/i.test(h['content-type']||'')||
    !Number.isSafeInteger(len)||len<1||len>(setup?2048:128000))return finish(400);
   for await(const chunk of req)buffers.push(chunk);
   raw=Buffer.concat(buffers);if(raw.length!==len)return finish(400);
   if(!setup)return finish(await service.event(raw,h['x-paystack-signature'])?200:400);
   body=JSON.parse(raw.toString('utf8'));
   const redirect=await service.begin(body);
   return redirect?finish(200,{redirect}):finish(409);
  }catch{return finish(503);}
  finally{
   if(body?.card&&typeof body.card==='object'){body.card.number='';body.card.cvv='';}
   raw?.fill(0);for(const b of buffers)b.fill(0);
  }
 });
}
async function main(){
 if(process.env.TEYZA_181_ZERO_ONLY!=='yes')throw Error('Disabled');
 const dir=process.env.CREDENTIALS_DIRECTORY;
 const secret=fs.readFileSync(dir+'/paystack-secret','utf8').trim(),key=fs.readFileSync(dir+'/membership-key');
 if(key.length!==32||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret))throw Error('Invalid service binding');
 const db=new (require('pg').Pool)({host:'/var/run/postgresql',user:'teyza_registration_payment',database:'teyza_staff',max:1,idleTimeoutMillis:2000,connectionTimeoutMillis:4000});
 db.on('error',()=>{});
 const page=fs.readFileSync(__dirname+'/trial-card-181.html','utf8');
 const socket='/run/teyza-trial-card-181/verify.sock';
 const app=server({db,key,secret,page});
 app.on('error',()=>process.exit(1));
 app.listen(socket,()=>fs.chmodSync(socket,0o660));
}
module.exports={server};
if(require.main===module)main().catch(()=>{console.error('Card service stopped. Check private configuration.');process.exitCode=1;});
