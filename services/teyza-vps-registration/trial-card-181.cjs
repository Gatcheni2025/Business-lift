'use strict';
// Loaded only by the existing restricted card processor. No transaction APIs.
const crypto=require('node:crypto');
function seal(key,id,code){
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(Buffer.from(id));
 return Buffer.concat([iv,cipher.update(code),cipher.final(),cipher.getAuthTag()]).toString('base64');
}
function paystack(secret,fetcher=fetch){
 return async(route,body)=>{
  const r=await fetcher('https://api.paystack.co'+route,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(12000),
   headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  const result=await r.json();
  if(!r.ok||result.status!==true||!result.data)throw Error('Paystack did not confirm');
  return result.data;
 };
}

const site='https://teyza.co.za';
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const access=/^ARC_[a-zA-Z0-9_-]{6,180}$/;
const field=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
function createCardPilot({db,secret,key,api=paystack(secret)}){
 if(!/^sk_live_[a-zA-Z0-9]{20,128}$/.test(secret)||!Buffer.isBuffer(key)||key.length!==32)throw Error('R0 credentials unavailable');
 const call=async(name,args)=>(await db.query('SELECT trial181.card_'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS value',args)).rows[0]?.value;
 async function begin(data){
  const {ticket,tier,confirm,card,first,last}=data||{};
  if(typeof ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket)||tier!=='trial181'||confirm!==true||
     !field(first,70)||!field(last,70)||!field(card?.cardholder_name,120)||!field(card.number,19)||!/^\d{12,19}$/.test(card.number)||
     !field(card.cvv,4)||!/^\d{3,4}$/.test(card.cvv)||!field(card.expiry_month,2)||!/^(0[1-9]|1[012])$/.test(card.expiry_month)||
     !field(card.expiry_year,4)||!/^20\d\d$/.test(card.expiry_year))return null;
  const s=await call('start',[hash(ticket)]);
  if(!s)return null;
  const response=await api('/customer/authorization/initialize',{
   customer:{email:s.email,first_name:first,last_name:last},currency:'ZAR',channel:'card',
   card:{cardholder_name:card.cardholder_name,number:card.number,cvv:card.cvv,expiry_month:card.expiry_month,expiry_year:card.expiry_year},
   purpose:'ADD_CARD',recurring_consent:true,return_url:site+'/membership/trial-test',callback_url:site+'/membership/trial-test/event'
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
  const event=JSON.parse(raw),d=event?.data,a=d?.authorization;
  if(event?.event!=='zero_charge_authorization.success'||d?.domain!=='live'||d?.amount!==0||d?.currency!=='ZAR'||
     d.channel!=='zero_charge_authorization'||d.status!=='success'||!access.test(d.accessCode)||
     !Number.isFinite(Date.parse(d.paid_at))||Date.parse(d.paid_at)>Date.now()+30000||
     a?.channel!=='card'||a.reusable!==true||a.active!==true||!/^AUTH_[a-zA-Z0-9]+$/.test(a.authorization_code??''))return false;
  const proof=hash(d.accessCode),binding=await call('binding',[proof]);
  if(!binding||typeof d.customer?.email!=='string'||binding.email!==d.customer.email.toLowerCase()||
     Date.parse(d.paid_at)<binding.consentedAt-1000)return false;
  if(binding.complete===true)return true;
  return await call('finish',[binding.setup,proof,d.paid_at,seal(key,'trial181:'+binding.setup,a.authorization_code)])===true;
 }
 return {begin,event};
}
module.exports={createCardPilot};
