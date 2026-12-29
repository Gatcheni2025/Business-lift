'use strict';
// Restricted registration card service. Load exclusively inside the approved PCI environment.
// PAN and CVV go to Paystack over HTTPS during this request only. Never log request bodies.
const crypto=require('node:crypto'),http=require('node:http'),fs=require('node:fs');
const {acceptZeroAuthorization,paystack}=require('./membership-worker.cjs');
const site='https://teyza.co.za',route='/membership/card',back=site+'/business-registration-public.html';
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const access=/^ARC_[a-zA-Z0-9_-]{6,180}$/;
const field=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
function processor({db,secret,key,api=paystack(secret)}){
 const call=async(name,params)=>(await db.query('SELECT teyza_registration.member_card_'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') AS value',params)).rows[0]?.value;
 async function begin(data){
  const {ticket,tier,confirm,card,first,last}=data||{};
  if(typeof ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket)||!['listing','plus'].includes(tier)||confirm!==true||
     !field(first,70)||!field(last,70)||!field(card?.cardholder_name,120)||!field(card.number,19)||!/^\d{12,19}$/.test(card.number)||
     !field(card.cvv,4)||!/^\d{3,4}$/.test(card.cvv)||!field(card.expiry_month,2)||!/^(0[1-9]|1[012])$/.test(card.expiry_month)||
     !field(card.expiry_year,4)||!/^20\d\d$/.test(card.expiry_year))return null;
  const s=await call('start',[hash(ticket),tier]);
  if(!s)return null;
  const response=await api('/customer/authorization/initialize',{
   customer:{email:s.email,first_name:first,last_name:last},currency:'ZAR',channel:'card',
   card:{cardholder_name:card.cardholder_name,number:card.number,cvv:card.cvv,expiry_month:card.expiry_month,expiry_year:card.expiry_year},
   purpose:'ADD_CARD',recurring_consent:true,return_url:back,callback_url:site+route+'/event'
  });
  const code=response?.authorizationAccessCode;
  if(typeof code!=='string'||!access.test(code)||response.action!=='redirect'||typeof response.value!=='string')return null;
  const url=new URL(response.value);
  if(url.origin!=='https://api.paystack.co'||url.username||url.password||url.pathname!=='/payments/card/authentication'||
     url.searchParams.get('accessCode')!==code||url.searchParams.size!==1||url.hash)return null;
  if(await call('access',[s.setup,hash(code)])!==true)return null;
  return url.href;
 }
 async function event(raw,signature){
  if(!Buffer.isBuffer(raw)||raw.length>128000||typeof signature!=='string'||!/^[a-f0-9]{128}$/i.test(signature)||
    !crypto.timingSafeEqual(crypto.createHmac('sha512',secret).update(raw).digest(),Buffer.from(signature,'hex')))return false;
  const data=JSON.parse(raw.toString('utf8')),code=data?.data?.accessCode;
  if(data?.event!=='zero_charge_authorization.success'||typeof code!=='string'||!access.test(code))return false;
  const binding=await call('binding',[hash(code)]);
  if(!binding)return false;
  if(binding.complete===true)return true;
  return acceptZeroAuthorization(db,raw,signature,secret,key,{...binding,accessCode:code});
 }
 return {begin,event};
}
function server(options){
 const regular=processor(options);
 const pilot=options.pilotPage?require('./trial-card-181.cjs').createCardPilot(options):null;
 return http.createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Type','application/json');
  function finish(status,data={}){res.writeHead(status);res.end(JSON.stringify(data));}
  const buffers=[];let raw,body;
  try{
   const isPilot=pilot&&req.url.startsWith('/membership/trial-test');
   const path=isPilot?'/membership/trial-test':route,service=isPilot?pilot:regular;
   if(req.method==='GET'&&req.url===path){
    const nonce=crypto.randomBytes(18).toString('base64');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; connect-src 'self'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'");
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end((isPilot?options.pilotPage:options.page).replaceAll('NONCE_VALUE',nonce));return;
   }
   const setup=req.url===path+'/start';
   if(req.method!=='POST'||(!setup&&req.url!==path+'/event'))return finish(404);
   const h=req.headers,len=Number(h['content-length']);
   if((setup&&h.origin!==site)||h['transfer-encoding']||!/^application\/json(?:;\s*charset=utf-8)?$/i.test(h['content-type']||'')||
    !Number.isSafeInteger(len)||len<1||len>(setup?2048:128000))return finish(400);
   for await(const chunk of req)buffers.push(chunk);
   raw=Buffer.concat(buffers);if(raw.length!==len)return finish(400);
   if(!setup){
    const verified=await service.event(raw,h['x-paystack-signature']);
    return finish(verified||(!isPilot&&pilot&&await pilot.event(raw,h['x-paystack-signature']))?200:400);
   }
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
 if(process.env.TEYZA_REGISTRATION_ADD_CARD!=='zero-117')throw Error('Disabled');
 const dir=process.env.CREDENTIALS_DIRECTORY;
 const secret=fs.readFileSync(dir+'/paystack-secret','utf8').trim(),key=fs.readFileSync(dir+'/membership-key');
 if(key.length!==32||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret))throw Error('Invalid service binding');
 const db=new (require('pg').Pool)({host:'/var/run/postgresql',user:'teyza_registration_payment',database:'teyza_staff',max:1,idleTimeoutMillis:2000,connectionTimeoutMillis:4000});
 db.on('error',()=>{});
 const page=fs.readFileSync(__dirname+'/membership-card.html','utf8');
 const socket='/run/teyza-membership-card/verify.sock';
 const pilotPage=process.env.TEYZA_181_ZERO_ONLY==='yes'?fs.readFileSync(__dirname+'/trial-card-181.html','utf8'):null;
 const app=server({db,key,secret,page,pilotPage});
 app.on('error',()=>process.exit(1));
 app.listen(socket,()=>fs.chmodSync(socket,0o660));
}
module.exports={processor,server};
if(require.main===module)main().catch(()=>{console.error('Card service stopped. Check private configuration.');process.exitCode=1;});
