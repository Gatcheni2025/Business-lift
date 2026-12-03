'use strict';
// Isolated Paystack TEST adapter. This module refuses every live key and
// uses no Firebase records or production entitlement. Never deploy as API.
const L=require('../../services/teyza-mobile-v39/listing-payment-policy');
const C=require('../../services/teyza-mobile-v39/listing-credit');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {createInterface}=require('node:readline/promises');
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const validRef=v=>typeof v==='string'&&/^TZL-[a-f0-9]{32}$/.test(v);
const checkoutUrl=v=>{try{const u=new URL(v);return u.origin==='https://checkout.paystack.com'&&!u.username&&!u.password&&u.pathname.length>1;}catch(_){return false;}};
function gateway(key,send=fetch){
 check(/^sk_test_[A-Za-z0-9_]+$/.test(String(key||'')),'A Paystack TEST key is required; live keys are refused.');
 async function request(path,method='GET',body){
  const url=new URL(path,'https://api.paystack.co');
  check(url.origin==='https://api.paystack.co'&&!url.username&&!url.password,'Unexpected provider origin.');
  let response,payload;
  try{
   response=await send(url.toString(),{method,headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(30000)});
   payload=await response.json();
  }catch(_){throw Error('Paystack test request uncertain. Inspect the exact reference in the TEST dashboard; do not repeat a payment or refund blindly.');}
  check(response.ok&&payload?.status===true&&payload.data!=null,'Paystack did not confirm the test request. Inspect the exact reference in the TEST dashboard.');
  return payload.data;
 }
 async function verify(reference){
  check(validRef(reference),'Unexpected listing transaction reference.');
  const tx=await request('/transaction/verify/'+encodeURIComponent(reference));
  if(typeof tx.metadata==='string'){
   try{tx.metadata=JSON.parse(tx.metadata);}catch(_){throw Error('Provider transaction metadata could not be verified.');}
  }
  return tx;
 }
 return {
  async initialize(intent){
   check(intent?.amount===L.VERIFY&&intent.currency==='ZAR'&&validRef(intent.reference)&&intent.metadata?.purpose===L.PURPOSE.verify&&
    !intent.plan&&Array.isArray(intent.channels)&&intent.channels.length===1&&intent.channels[0]==='card','Unexpected test card-verification request.');
   const result=await request('/transaction/initialize','POST',{...intent,metadata:JSON.stringify(intent.metadata)});
   check(result.reference===intent.reference&&checkoutUrl(result.authorization_url),'Unexpected test checkout response.');
   return result.authorization_url;
  },
  verify,
  async refund(record,verifiedTransaction){
   const intent=L.refundRequest(record);
   check(verifiedTransaction?.reference===record.reference&&verifiedTransaction.domain==='test'&&verifiedTransaction.amount===L.VERIFY&&verifiedTransaction.currency==='ZAR'&&
    Number.isSafeInteger(verifiedTransaction.id)&&verifiedTransaction.id>0,'Exact verified R10 transaction required for test refund.');
   await request('/refund','POST',intent);
   return this.refundStatus(record,verifiedTransaction);
  },
  async refundStatus(record,verifiedTransaction){
   const rows=await request('/refund?reference='+encodeURIComponent(record.refundReference));
   check(Array.isArray(rows)&&rows.length===1,'Refund not yet uniquely confirmed. Review TEST dashboard.');
   const row=rows[0],txId=typeof row.transaction==='object'?row.transaction.id:row.transaction;
   check(row.reference===record.refundReference&&row.domain==='test'&&row.amount===L.VERIFY&&row.currency==='ZAR'&&
    Number.isSafeInteger(txId)&&txId===verifiedTransaction.id,'Refund does not match the original TEST transaction.');
   return {status:row.status,reference:row.reference,transactionReference:record.reference,amount:row.amount,currency:row.currency};
  },
  async charge(lease){
   const r=lease?.record,q=lease?.request;
   check(r?.environment==='test'&&r.status==='monthly_pending'&&r.refundStatus==='processed'&&validRef(r.monthlyReference)&&q?.reference===r.monthlyReference&&q.amount===L.MONTHLY&&q.currency==='ZAR'&&q.metadata?.purpose===L.PURPOSE.monthly&&q.authorization_code===r.authorizationCode&&q.email===r.email&&!r.cancelledAt,'Only a prepared, approved TEST listing lease may be charged.');
   const result=await request('/transaction/charge_authorization','POST',{...q,metadata:JSON.stringify(q.metadata),channels:['card']});
   check(result.reference===q.reference,'Unexpected monthly TEST charge reference.');
   if(result.paused===true){check(checkoutUrl(result.authorization_url),'Unexpected test card challenge URL.');return {challenge:result.authorization_url};}
   return {challenge:null};
  }
 };
}
async function run({key,send=fetch,confirm,log=()=>{},clock=Date.now,email,nonce=crypto.randomBytes(16).toString('hex')}){
 check(typeof confirm==='function','Interactive test consent required.');
 check(typeof email==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),'Use a dedicated QA email controlled by the operator.');
 const api=gateway(key,send),uid='listing-sandbox-'+nonce.slice(0,12);
 const account={uid,shopName:'Synthetic Teyza listing QA',address:'10 Test Road',category:'spaza',approvalStatus:'pending'};
 const consent={accepted:true,termsVersion:L.TERMS,planId:L.PLAN,verificationCents:L.VERIFY,monthlyCents:L.MONTHLY,currency:'ZAR',refundVerification:true,recurringAfterApproval:true,cancelFutureCharges:true};
 if(!await confirm('BEGIN','Confirm this is TEST mode only, with a synthetic business and a test card. No real payment.'))return {status:'stopped',productionWrites:0};
 const intent=L.createCardIntent({uid,account,user:{uid,email,emailVerified:true},consent,environment:'test',now:clock(),nonce,requiredForNew:true});
 log('TEST verification reference: '+intent.record.reference);
 const link=await api.initialize(intent.request);
 if(!await confirm('DONE','OPEN this link in your browser and actually submit the R10 TEST card payment (never a real card). Return to PowerShell only after the success screen.\n'+link+'\nOfficial test cards: https://paystack.com/docs/payments/test-payments/'))return {status:'checkout_not_confirmed',reference:intent.record.reference,productionWrites:0};
 let tx=await api.verify(intent.record.reference);
 while(['abandoned','pending','ongoing','processing','queued'].includes(tx?.status)){
  check(tx.reference===intent.record.reference&&tx.domain==='test'&&tx.amount===L.VERIFY&&tx.currency==='ZAR','Unexpected transaction while waiting for checkout.');
  const status=tx.status;
  if(!await confirm('CHECK','Paystack reports '+status+'. No card verified. Finish the existing TEST checkout if still available, then type CHECK to verify the SAME reference, or STOP. No new transaction will be created.'))return {status:'checkout_incomplete',providerStatus:status,reference:intent.record.reference,productionWrites:0};
  tx=await api.verify(intent.record.reference);
 }
 check(tx?.status==='success','TEST card payment did not succeed; review this reference in Paystack before retrying. No refund or monthly debit initiated.');
 // The policy handles the provider's second-precision timestamp and
 // requires the exact unique reference, amount, purpose and owner.
 let record=L.acceptCardVerification({record:intent.record,transaction:tx,now:clock()});
 check(!L.monthlyDue({uid,account,record,approval:null,now:clock()}),'Preapproval billing guard failed.');
 log('TEST R10 card authorization verified; monthly debit before approval blocked.');
 log('TEST refund reference: '+record.refundReference);
 if(!await confirm('REFUND','Initiate the full R10 TEST refund?'))return {status:'card_verified_refund_not_requested',reference:record.reference,productionWrites:0};
 let refund=await api.refund(record,tx);
 while(refund.status==='pending'||refund.status==='processing'){
  if(!await confirm('CHECK','The TEST refund is '+refund.status+'. Type CHECK to re-read it, or STOP to finish this check without monthly billing.'))return {status:'refund_pending',reference:record.reference,refundReference:record.refundReference,productionWrites:0};
  refund=await api.refundStatus(record,tx);
 }
 record=L.acceptRefund(record,refund);
 check(!L.monthlyDue({uid,account,record,approval:null,now:clock()}),'Preapproval billing guard failed after refund.');
 if(!await confirm('APPROVE-TEST','Refund processed. Simulate Admin approval of this synthetic business and test the first R99 debit?'))return {status:'card_and_refund_verified',productionWrites:0};
 const approved={...account,approvalStatus:'approved'},approval={sellerUid:uid,status:'approved',reviewedAt:clock()};
 // In-memory lease written before the one and only charge in this run.
 // Production requires a durable transaction/worker; this is not that worker.
 const lease=L.prepareMonthly({uid,account:approved,record,approval,now:clock()});
 record=lease.record;
 check(!L.monthlyDue({uid,account:approved,record,approval,now:clock()}),'Duplicate debit guard failed.');
 log('TEST monthly reference: '+lease.request.reference);
 const charge=await api.charge(lease);
 if(charge.challenge&&!await confirm('DONE','Complete the additional TEST card challenge:\n'+charge.challenge))return {status:'monthly_challenge_pending',reference:lease.request.reference,productionWrites:0};
 const payment=await api.verify(lease.request.reference);
 record=L.acceptMonthly({uid,account:approved,record,transaction:payment,now:clock()});
 const entitlement=L.publicState(uid,approved,record,clock());
 check(entitlement?.active&&entitlement.paidThrough===C.endAt(record.lastPaidAt,1),'TEST listing period did not activate.');
 record=L.cancel(record,clock());
 check(!L.monthlyDue({uid,account:approved,record,approval,now:entitlement.paidThrough}),'Cancellation failed.');
 return {status:'LISTING_PAYSTACK_TEST_VERIFIED',verificationCents:L.VERIFY,verificationRefunded:true,monthlyCents:L.MONTHLY,preApprovalMonthlyCharges:0,paidThrough:new Date(entitlement.paidThrough).toISOString(),cancelled:true,environment:'test',productionWrites:0,liveEntitlement:false,messagesSent:0,note:'No recurring provider subscription created. Synthetic approval and lease exist only in memory.'};
}
// Retry only after the exact earlier TEST verification requests were checked.
async function checkPrevious(api,references){
 for(const reference of references){
  check(validRef(reference),'Invalid previous TEST reference.');
  const tx=await api.verify(reference);
  check(tx?.reference===reference&&tx.domain==='test'&&tx.amount===L.VERIFY&&tx.currency==='ZAR'&&tx.metadata?.purpose===L.PURPOSE.verify,'Previous reference is not the expected R10 listing TEST transaction.');
  check(['abandoned','failed'].includes(tx.status)&&!tx.paid_at&&!tx.authorization?.authorization_code,'Previous TEST payment is successful, pending, or uncertain. Do not create another checkout; reconcile it first in the TEST dashboard.');
 }
}
function openWindowsCheckout(url,{platform=process.platform,launch=spawnSync,environment=process.env}={}){
 if(platform!=='win32'||!checkoutUrl(url))return false;
 const env={...environment,TEYZA_TEST_CHECKOUT_URL:url};
 // The browser launcher must not inherit the secret key.
 delete env.TEYZA_LISTING_PAYSTACK_TEST_KEY;
 try{
  const result=launch('powershell.exe',['-NoProfile','-NonInteractive','-Command','Start-Process -FilePath $env:TEYZA_TEST_CHECKOUT_URL'],{env,stdio:'ignore',timeout:15000,windowsHide:true});
  return result.status===0;
 }catch(_){return false;}
}
async function main(){
 const key=process.env.TEYZA_LISTING_PAYSTACK_TEST_KEY;
 check(/^sk_test_[A-Za-z0-9_]+$/.test(String(key||'')),'Set the TEST key in the process environment only; no live key accepted.');
 const args=process.argv.slice(2);
 check(args.every((v,i)=>i%2===0?v==='--previous':validRef(v))&&args.length%2===0,'Use --previous followed by the exact prior TEST reference.');
 const previous=args.filter((_,i)=>i%2===1);
 await checkPrevious(gateway(key),previous);
 if(previous.length)console.log('Previous TEST references checked: no successful payment or reusable authorization found. Close old checkout tabs.');
 const rl=createInterface({input:process.stdin,output:process.stdout});
 try{
  const email=(await rl.question('Dedicated QA email you control: ')).trim();
  const result=await run({key,email,log:console.log,confirm:async(expected,message)=>{
   console.log(message);
   if(expected==='DONE'){
    const url=message.split('\n').find(line=>checkoutUrl(line.trim()))?.trim();
    if(url){
     if(openWindowsCheckout(url))console.log('Checkout opened in your default browser. Complete the test card payment before returning here.');
     else console.log('Open the checkout link above manually in your browser.');
    }
   }
   return (await rl.question('Type '+expected+' to continue, or STOP: ')).trim()===expected;
  }});
  console.log(JSON.stringify(result,null,2));
 }finally{rl.close();}
}
module.exports={gateway,run,checkPrevious,openWindowsCheckout};
if(require.main===module)main().catch(e=>{console.error('Listing TEST check stopped: '+e.message);process.exitCode=1;});
