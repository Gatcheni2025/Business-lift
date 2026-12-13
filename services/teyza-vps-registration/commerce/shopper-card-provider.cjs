'use strict';
// Staged shopper-order payment adapter. No route, persistence or live activation.
// All arguments must come from a server-owned, locked order/payment ledger.
// Do not reuse this adapter for subscriptions or automatically retry initialization.
const {createHmac,timingSafeEqual}=require('node:crypto');
const fail=()=>{throw Error('Shopper payment requires reconciliation');};
const ref=x=>typeof x==='string'&&/^TZO-[a-f0-9]{32}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const email=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
function validate(p){
 if(!p||!ref(p.reference)||!uuid(p.orderId)||!uuid(p.registrationId)||!email(p.email)||
 !Number.isSafeInteger(p.amountCents)||p.amountCents<1||p.amountCents>5000000||
 !['test','live'].includes(p.environment)||p.currency!=='ZAR'||
 typeof p.subaccount!=='string'||!/^ACCT_[A-Za-z0-9]{1,100}$/.test(p.subaccount)||
 !Number.isSafeInteger(p.subaccountId)||p.subaccountId<1||
 !Number.isSafeInteger(p.platformCents)||p.platformCents<0||p.platformCents>=p.amountCents||
 !['account','subaccount'].includes(p.feeBearer))fail();
 return p;
}
function initialization(p){
 validate(p);
 if(p.orderStatus!=='confirmed'||p.stockReserved!==true||p.sellerVerified!==true||p.initializationClaimed!==true)fail();
 return {reference:p.reference,email:p.email,amount:p.amountCents,currency:'ZAR',channels:['card'],
 subaccount:p.subaccount,transaction_charge:p.platformCents,bearer:p.feeBearer,
 metadata:JSON.stringify({teyzaOrderId:p.orderId,teyzaPaymentType:'shopper_order'})};
}
function checkoutResponse(p,data){
 validate(p);
 if(data?.reference!==p.reference||typeof data.authorization_url!=='string'||data.authorization_url.length>300||
 !/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9/_-]+$/.test(data.authorization_url))fail();
 return {reference:p.reference,checkoutUrl:data.authorization_url,paymentEnvironment:p.environment};
}
function verification(p,x){
 validate(p);
 if(!x||x.reference!==p.reference||x.domain!==p.environment) return {status:'review_required'};
 if(x.status!=='success')return {status:['failed','abandoned','reversed'].includes(x.status)?'payment_failed':'pending'};
 const sub=x.subaccount;
 // Provider response must identify the intended subaccount, not merely metadata.
 if(x.amount!==p.amountCents||x.currency!=='ZAR'||x.channel!=='card'||
 !email(x.customer?.email)||x.customer.email.toLowerCase()!==p.email.toLowerCase()||
 !Number.isSafeInteger(x.id)||x.id<1||typeof x.paid_at!=='string'||!Number.isFinite(Date.parse(x.paid_at))||
 !sub||sub.id!==p.subaccountId||sub.subaccount_code!==p.subaccount||
 (x.plan!==null&&x.plan!==undefined&&x.plan!=='')||
 (x.requested_amount!==undefined&&x.requested_amount!==p.amountCents))return {status:'review_required'};
 // Successful payment does NOT establish settlement. Persist this result atomically,
 // enforce unique provider transaction id, and send cancelled orders to refund review.
 return {status:p.orderStatus==='cancelled'?'refund_review':p.environment==='test'?'test_paid':'paid',
 reference:p.reference,transactionId:String(x.id),amountCents:p.amountCents,paidAt:new Date(x.paid_at).toISOString()};
}
function webhookReference(raw,signature,secret){
 if(!Buffer.isBuffer(raw)||raw.length>128000||typeof signature!=='string'||!/^[a-f0-9]{128}$/i.test(signature)||
 typeof secret!=='string'||!/^sk_(test|live)_[A-Za-z0-9]{20,128}$/.test(secret))return null;
 if(!timingSafeEqual(createHmac('sha512',secret).update(raw).digest(),Buffer.from(signature,'hex')))return null;
 try{const e=JSON.parse(raw.toString('utf8'));return e?.event==='charge.success'&&ref(e.data?.reference)?e.data.reference:null;}catch{return null;}
}
module.exports={initialization,checkoutResponse,verification,webhookReference};
