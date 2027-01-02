'use strict';
// VPS payment and booking entry. Nginx proxies the public webhook here.
// The older Cloud Function webhook stays in the repository and is not removed.
const http=require('node:http');
const {createLenderChat,actions:chatActions}=require('./lender-chat');
const {createOrderPaystack,actions:orderActions}=require('./order-paystack');
const billing=require('./billing-paystack');
const {verifyWebhook}=require('./webhook-signature');
const {publicUrl}=require('./public-base-url');
let marketModule=null;
try{marketModule=require('./lender-market');}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
const marketActions=marketModule?marketModule.actions:new Set();
const ROUTE='/api/payments/v1';
const HOOK='/api/payments/v1/paystack-webhook';
function createPaymentVpsRuntime({db,verify,getSecret,getSigningSecret=()=>'',savePrivateFile,send=fetch,forwardCommerce}){
  const chat=createLenderChat({db,getSecret,send});
  const market=marketModule?marketModule.createLenderMarket({db,getSecret,send,savePrivateFile}):null;
  const orders=createOrderPaystack({db,getSecret,getSigningSecret,send,getProjectId:()=>process.env.TEYZA_PAYMENT_PROJECT||'vps-teyza'});
  const sellerBilling=billing.createBilling({db,getSecret,getSigningSecret,getPlanCode:()=>process.env.TEYZA_PAYSTACK_MONTHLY_PLAN_CODE||'',send,getProjectId:()=>process.env.TEYZA_PAYMENT_PROJECT||'vps-teyza'});
  return async function handle(req){
    if(req.method==='GET'&&req.url===ROUTE+'/health')
      return {status:200,body:{ok:true,service:'teyza-payments',webhook:publicUrl('/api/payments/v1/paystack-webhook')}};
    if(req.method!=='POST'||(req.url!==ROUTE&&req.url!==HOOK&&req.url!=='/api/lender/v1'&&req.url!=='/api/lender/v1/paystack-webhook'))
      return {status:404,body:{error:'Not found.'}};
    if(req.url===HOOK||req.url==='/api/lender/v1/paystack-webhook'){
      const raw=req.rawBody;
      const signature=req.headers['x-paystack-signature'];
      const modern=req.headers['paystack-signature'];
      if(!verifyWebhook({raw,legacy:signature,modern,secretKey:getSecret(),signingSecret:getSigningSecret()}))
        return {status:401,body:{error:'Invalid webhook.'}};
      let event;
      try{event=JSON.parse(raw.toString('utf8'));}catch(_){return {status:400,body:{error:'Invalid webhook.'}};}
      const reference=event?.data?.reference;
      try{
        if(typeof reference==='string'&&/^TLX-/.test(reference))await chat.confirmWebhook(reference);
        else if(typeof reference==='string'&&/^TLR-/.test(reference)&&market){
          const bookingId=reference.replace(/[^A-Za-z0-9_-]/g,'').slice(0,80);
          const booking=await db.doc('teyzaLenderBookings/'+bookingId).get();
          if(booking.exists)await market.execute({uid:booking.data().borrowerUid,email:booking.data().borrowerEmail},'lender_market_verify',{reference});
        }else if(typeof reference==='string'&&/^TZO-[a-f0-9]{26}$/.test(reference))
          await orders.webhook(raw,signature,event,modern);
        else if((event?.event&&String(event.event).startsWith('invoice.'))||['subscription.disable','subscription.not_renew','charge.success'].includes(event?.event))
          await sellerBilling.webhook(raw,signature,event,modern);
        if(typeof forwardCommerce==='function'&&typeof reference==='string'&&(/^TZO-[a-f0-9]{32}$/.test(reference)||/^TZG-/.test(reference)))
          await forwardCommerce(raw,signature);
        return {status:200,body:{ok:true}};
      }catch(error){
        return {status:error.status===401?401:503,body:{error:'Webhook verification failed.'}};
      }
    }
    const bearer=/^Bearer (\S+)$/.exec(req.headers.authorization||'');
    if(!bearer)return {status:401,body:{error:'Sign in to continue.'}};
    const verified=await verify(bearer[1]);
    const auth={uid:verified.firebaseUid,email:verified.email,email_verified:verified.emailVerified===true,teyzaAdmin:false};
    const action=req.body?.action,data=req.body?.data||{};
    try{
      const result=chatActions.has(action)?await chat.execute(auth,action,data)
        :market&&marketActions.has(action)?await market.execute(auth,action,data)
        :orderActions.has(action)?await orders.execute(auth,action,data)
        :billing.actions.has(action)?await sellerBilling.execute(auth,action,data)
        :null;
      if(!result)return {status:404,body:{error:'Unknown payment action.'}};
      return {status:200,body:{ok:true,...result}};
    }catch(error){
      return {status:error.status||503,body:{error:error.status?error.message:'Payments are temporarily unavailable.'}};
    }
  };
}
async function readBody(req,limit){
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>limit)throw Object.assign(new Error('Body too large.'),{status:400});chunks.push(chunk);}
  return Buffer.concat(chunks);
}
async function main(){
  const {Pool}=require('pg');
  const {createVerifier}=require('../teyza-vps-registration/owner-auth-compat.cjs');
  const {createLenderStore}=require('./lender-vps-store');
  const {createPrivateFiles}=require('./lender-vps-files');
  const pool=new Pool({connectionString:process.env.TEYZA_LENDER_DATABASE_URL||'postgresql://teyza_lender_api@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql',max:4});
  const handle=createPaymentVpsRuntime({
    db:createLenderStore(pool),
    verify:createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY}),
    getSecret:()=>process.env.TEYZA_PAYSTACK_SECRET_KEY||'',
    getSigningSecret:()=>process.env.TEYZA_PAYSTACK_WEBHOOK_SIGNING_SECRET||'',
    savePrivateFile:createPrivateFiles(process.env.TEYZA_LENDER_PRIVATE_DIR||'/var/lib/teyza-lender/private'),
    forwardCommerce:async(raw,signature)=>{
      await fetch('http://127.0.0.1:18792/api/commerce/v1/paystack-webhook',{method:'POST',headers:{'Content-Type':'application/json','x-paystack-signature':signature||'','content-length':String(raw.length)},body:raw});
    }
  });
  const server=http.createServer(async(req,res)=>{
    let result={status:503,body:{error:'Payments are temporarily unavailable.'}};
    try{
      const hook=req.url===HOOK||req.url==='/api/lender/v1/paystack-webhook';
      const raw=req.method==='POST'?await readBody(req,hook?128000:3000000):Buffer.alloc(0);
      const body=hook?null:JSON.parse(raw.toString('utf8')||'{}');
      result=await handle({method:req.method,url:req.url,headers:req.headers,body,rawBody:raw});
    }catch(error){result={status:error.status||400,body:{error:'Could not read that request.'}};}
    res.writeHead(result.status,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify(result.body));
  });
  server.listen(Number(process.env.TEYZA_PAYMENTS_PORT||18794),'127.0.0.1');
}
if(require.main===module)main().catch(()=>{process.stderr.write('Payment VPS runtime failed to start.\n');process.exitCode=1;});
module.exports={createPaymentVpsRuntime,ROUTE,HOOK};
