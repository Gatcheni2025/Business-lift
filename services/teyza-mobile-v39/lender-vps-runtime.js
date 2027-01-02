'use strict';
// VPS HTTP entry for lender bookings. Nginx proxies https://teyza.co.za/api/lender/v1
// to this loopback process. Paystack webhooks use the same public host.
const http=require('node:http');
const {createHmac,timingSafeEqual}=require('node:crypto');
const {createLenderChat,actions:chatActions}=require('./lender-chat');
let marketModule=null;
try{marketModule=require('./lender-market');}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
const marketActions=marketModule?marketModule.actions:new Set();
const ROUTE='/api/lender/v1';
const HOOK='/api/lender/v1/paystack-webhook';
function createLenderRuntime({db,verify,getSecret,savePrivateFile,send=fetch}){
  const chat=createLenderChat({db,getSecret,send});
  const market=marketModule?marketModule.createLenderMarket({db,getSecret,send,savePrivateFile}):null;
  return async function handle(req){
    if(req.method==='GET'&&req.url===ROUTE+'/health')return {status:200,body:{ok:true,service:'teyza-lender'}};
    if(req.method!=='POST'||(req.url!==ROUTE&&req.url!==HOOK))return {status:404,body:{error:'Not found.'}};
    if(req.url===HOOK){
      const secret=getSecret();
      const signature=req.headers['x-paystack-signature'];
      const raw=req.rawBody;
      if(!secret||typeof signature!=='string'||!Buffer.isBuffer(raw))return {status:401,body:{error:'Invalid webhook.'}};
      const expected=createHmac('sha512',secret).update(raw).digest();
      const given=Buffer.from(signature,'hex');
      if(given.length!==expected.length||!timingSafeEqual(given,expected))return {status:401,body:{error:'Invalid webhook.'}};
      const event=JSON.parse(raw.toString('utf8'));
      const reference=event?.data?.reference;
      if(event?.event==='charge.success'&&typeof reference==='string'&&/^TL[RX]-/.test(reference)){
        await db.doc('teyzaLenderPaystackEvents/'+reference.replace(/[^A-Za-z0-9_-]/g,'').slice(0,80)).set({
          reference,status:'received',amount:event.data.amount||null,receivedAt:Date.now()
        },{merge:true});
      }
      return {status:200,body:{ok:true}};
    }
    const bearer=/^Bearer (\S+)$/.exec(req.headers.authorization||'');
    if(!bearer)return {status:401,body:{error:'Sign in to continue.'}};
    const verified=await verify(bearer[1]);
    const auth={uid:verified.firebaseUid,email:verified.email,teyzaAdmin:false};
    const action=req.body?.action,data=req.body?.data||{};
    try{
      const result=chatActions.has(action)?await chat.execute(auth,action,data)
        :market&&marketActions.has(action)?await market.execute(auth,action,data)
        :null;
      if(!result)return {status:404,body:{error:'Unknown lender action.'}};
      return {status:200,body:{ok:true,...result}};
    }catch(error){
      return {status:error.status||503,body:{error:error.status?error.message:'Lender bookings are temporarily unavailable.'}};
    }
  };
}
async function readBody(req,limit){
  const chunks=[];let size=0;
  for await(const chunk of req){
    size+=chunk.length;
    if(size>limit)throw Object.assign(new Error('Body too large.'),{status:400});
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function main(){
  const {Pool}=require('pg');
  const {createVerifier}=require('../teyza-vps-registration/owner-auth-compat.cjs');
  const {createLenderStore}=require('./lender-vps-store');
  const {createPrivateFiles}=require('./lender-vps-files');
  const pool=new Pool({connectionString:process.env.TEYZA_LENDER_DATABASE_URL||'postgresql://teyza_lender_api@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql',max:4});
  const verify=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
  const handle=createLenderRuntime({
    db:createLenderStore(pool),
    verify,
    getSecret:()=>process.env.TEYZA_PAYSTACK_SECRET_KEY||'',
    savePrivateFile:createPrivateFiles(process.env.TEYZA_LENDER_PRIVATE_DIR||'/var/lib/teyza-lender/private')
  });
  const server=http.createServer(async(req,res)=>{
    let result={status:503,body:{error:'Lender bookings are temporarily unavailable.'}};
    try{
      const raw=req.method==='POST'?await readBody(req,req.url===HOOK?128000:3000000):Buffer.alloc(0);
      const body=req.url===HOOK?null:JSON.parse(raw.toString('utf8')||'{}');
      result=await handle({method:req.method,url:req.url,headers:req.headers,body,rawBody:raw});
    }catch(error){
      result={status:error.status||400,body:{error:'Could not read that request.'}};
    }
    res.writeHead(result.status,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify(result.body));
  });
  server.listen(Number(process.env.TEYZA_LENDER_PORT||18793),'127.0.0.1');
}
if(require.main===module)main().catch(()=>{process.stderr.write('Lender VPS runtime failed to start.\n');process.exitCode=1;});
module.exports={createLenderRuntime,ROUTE,HOOK};
