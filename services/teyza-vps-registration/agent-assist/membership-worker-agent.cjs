'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const checkout=/^https:\/\/checkout\.paystack\.com\/[a-zA-Z0-9_-]{5,180}$/;
function seal(key,id,code){
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(Buffer.from(id));
 return Buffer.concat([iv,cipher.update(code),cipher.final(),cipher.getAuthTag()]).toString('base64');
}
function open(key,id,box){
 const data=Buffer.from(box,'base64'),cipher=crypto.createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
 cipher.setAAD(Buffer.from(id));cipher.setAuthTag(data.subarray(-16));
 return Buffer.concat([cipher.update(data.subarray(12,-16)),cipher.final()]).toString();
}
// Called only by a trusted, PCI-approved registration adapter. 'binding' is the
// adapter's immutable server-side record of the ADD_CARD response and consent.
// Never accept it from a browser, a callback URL, or the webhook sender.
async function acceptZeroAuthorization(db,raw,signature,secret,key,binding){
 if(!Buffer.isBuffer(raw)||!raw.length||raw.length>128000||typeof signature!=='string'||
    !/^[a-f0-9]{128}$/i.test(signature)||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret)||
    !crypto.timingSafeEqual(crypto.createHmac('sha512',secret).update(raw).digest(),Buffer.from(signature,'hex')))return false;
 let event;try{event=JSON.parse(raw.toString('utf8'));}catch{return false;}
 const d=event?.data,a=d?.authorization;
 if(binding?.purpose!=='ADD_CARD'||binding.recurringConsent!==true||binding.firstChargeOnApproval!==true||
    binding.firstCents!==5900||!['plus','listing'].includes(binding.tier)||
    binding.renewalCents!==(binding.tier==='plus'?9900:5900)||typeof binding.intake!=='string'||
    typeof binding.email!=='string'||!binding.email||!Number.isFinite(Date.parse(binding.consentedAt))||
    event?.event!=='zero_charge_authorization.success'||d?.channel!=='zero_charge_authorization'||
    d.status!=='success'||d.domain!=='live'||d.currency!=='ZAR'||d.amount!==0||
    typeof d.accessCode!=='string'||!/^ARC_[a-zA-Z0-9_-]{6,180}$/.test(d.accessCode)||
    d.accessCode!==binding.accessCode||d.customer?.email?.toLowerCase()!==binding.email||
    !Number.isFinite(Date.parse(d.paid_at))||Date.parse(d.paid_at)<Date.parse(binding.consentedAt)||
    a?.channel!=='card'||a.reusable!==true||a.active!==true||typeof a.authorization_code!=='string'||
    !/^AUTH_[a-zA-Z0-9]+$/.test(a.authorization_code))return false;
 const proof=crypto.createHash('sha256').update(d.accessCode).digest('hex');
 const box=seal(key,binding.intake,a.authorization_code);
 const result=await db.query('SELECT teyza_registration.member_bind_zero($1,$2,$3,$4,$5,$6,$7) AS ok',
  [binding.intake,binding.email,binding.tier,binding.consentedAt,d.paid_at,proof,box]);
 return result.rows[0]?.ok===true;
}
function requestFor(a,key){
 const agent=a.collection_mode==='agent_approval_first';
 if(!/^TZM-[a-f0-9]{32}$/.test(a.reference)||![5900,9900].includes(a.cents)||a.cycle===0&&!agent&&a.cents!==5900)throw Error('Invalid attempt');
 const body={reference:a.reference,email:a.email,amount:a.cents,currency:'ZAR'};
 if(a.box)return ['/transaction/charge_authorization',{...body,authorization_code:open(key,a.intake_id,a.box)}];
 if(a.cycle===0&&!agent)throw Error('First collection requires the verified R0 authorization');
 return ['/transaction/initialize',{...body,channels:['card'],callback_url:agent?'https://teyza.co.za/business-membership-activation.html':'https://teyza.co.za/business-registration-public.html'}];
}
function verified(a,v,key,domain){
 if(!['live','test'].includes(domain)||v?.domain!==domain||v.reference!==a.reference||v.currency!=='ZAR'||v.amount!==a.cents||
    v.customer?.email?.toLowerCase()!==a.email||v.channel!=='card')return null;
 if(v.status==='failed')return {failed:true};
 if(v.status!=='success'||!Number.isSafeInteger(v.id)||v.id<1||!Number.isFinite(Date.parse(v.paid_at)))return null;
 const auth=v.authorization;
 const box=auth?.reusable===true&&auth.channel==='card'&&/^AUTH_[a-zA-Z0-9]+$/.test(auth.authorization_code)
  ?seal(key,a.intake_id,auth.authorization_code):null;
 return {params:[a.reference,a.cents,a.email,String(v.id),v.paid_at,box]};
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
async function sweep(db,api,key){
 const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
 const dispatch=async a=>{
  const [route,body]=requestFor(a,key);
  const data=await api(route,body);
  if(!a.box&&data.reference===a.reference&&checkout.test(data.authorization_url)){
   await rows("UPDATE teyza_registration.membership_attempts SET state='checkout',checkout_url=$2 WHERE reference=$1 AND state='processing'",[a.reference,data.authorization_url]);
  }
 };
 const retry=await rows(`UPDATE teyza_registration.membership_attempts a SET state='processing',checked_at=now()
 FROM teyza_registration.member_eligible e JOIN teyza_registration.memberships m USING(intake_id)
 WHERE a.intake_id=e.intake_id AND a.cycle=m.cycle AND a.state='queued' AND m.cancelled_at IS NULL RETURNING a.*,e.collection_mode`);
 let errors=0;
 for(const a of retry)try{await dispatch(a);}catch{errors++;}
 for(let i=0;i<8;i++){
  const a=(await rows('SELECT teyza_registration.member_claim() AS a'))[0].a;
  if(!a)break;
  // Once dispatched, even a timeout can only cause a read by reference.
  try{await dispatch(a);}catch{errors++;}
 }
 const pending=await rows(`UPDATE teyza_registration.membership_attempts SET checked_at=now() WHERE reference IN
  (SELECT reference FROM teyza_registration.membership_attempts WHERE state IN ('processing','checkout')
   AND checked_at<now()-interval '10 seconds' ORDER BY checked_at LIMIT 30 FOR UPDATE SKIP LOCKED) RETURNING *`);
 for(const a of pending)try{
  const v=verified(a,await api('/transaction/verify/'+encodeURIComponent(a.reference)),key,'live');
  if(v?.failed){
   await rows(`WITH failed AS (UPDATE teyza_registration.membership_attempts SET state='failed',checkout_url=NULL
    WHERE reference=$1 AND state IN ('processing','checkout') RETURNING *)
    INSERT INTO teyza_registration.membership_events(event_key,intake_id,kind,cents)
    SELECT reference||'-failed',intake_id,'failed',cents FROM failed ON CONFLICT DO NOTHING`,[a.reference]);
  }else if(v?.params){
   if(!(await rows('SELECT teyza_registration.member_paid($1,$2,$3,$4,$5,$6) AS ok',v.params))[0].ok)errors++;
  }
 }catch{errors++;}
 await rows(`INSERT INTO teyza_registration.membership_events(event_key,intake_id,kind,cents)
 SELECT m.intake_id||'-'||m.cycle||'-'||d,m.intake_id,'reminder',CASE WHEN tier='plus' THEN 9900 ELSE 5900 END
 FROM teyza_registration.memberships m JOIN teyza_registration.member_eligible USING(intake_id)
 CROSS JOIN (VALUES (1),(3),(7)) AS offsets(d)
 WHERE cycle>0 AND cancelled_at IS NULL AND (due_at AT TIME ZONE 'Africa/Johannesburg')::date-(now() AT TIME ZONE 'Africa/Johannesburg')::date=d
 ON CONFLICT DO NOTHING`);
 return errors;
}
function notice(kind,cents,agent=false){
 const amount='R'+cents/100;
 return ({
  approved:['Congratulations! Your business is approved',agent?'Open Teyza to activate your approved membership. Your first payment is '+amount+'.':'Your first R59 membership payment is collected automatically using your verified card.'],
  paid:['Membership payment confirmed',amount+' received. Open your business dashboard for your receipt.'],
  failed:['Membership payment failed','Your membership collection was unsuccessful. Check the status in Teyza or contact support before making another payment.'],
  reminder:['Membership renewal coming up','Your next membership payment is '+amount+'. Open Teyza to manage renewal.'],
  cancelled:['Renewal cancelled','Any current paid period remains available until its end date.']
 })[kind];
}
async function notify(db,store){
 const {rows}=await db.query(`SELECT n.*,e.auth_uid,e.collection_mode FROM teyza_registration.membership_events n JOIN teyza_registration.member_eligible e USING(intake_id)
 WHERE delivered_at IS NULL ORDER BY created_at LIMIT 50`);
 for(const n of rows){
  if(!/^[A-Za-z0-9_.:-]{1,128}$/.test(n.auth_uid))continue;
  const [title,body]=notice(n.kind,n.cents,n.collection_mode==='agent_approval_first');
  const id=crypto.createHash('sha256').update('membership:'+n.event_key).digest('hex');
  const ref=store.doc('teyzaSellerNotifications/'+n.auth_uid+'/items/'+id);
  // The existing Firestore creation trigger delivers to devices with reviews enabled.
  try{await ref.create({title,body,ownerUid:n.auth_uid,reference:n.intake_id,category:'reviews',target:'verification',read:false,createdAt:Date.now(),pushStatus:'pending'});}
  catch(e){if(e.code!==6)throw e;}
  await db.query('UPDATE teyza_registration.membership_events SET delivered_at=now() WHERE event_key=$1',[n.event_key]);
 }
}
async function main(){
 if(process.env.TEYZA_MEMBERSHIP_LIVE!=='accepted-v1')throw Error('Disabled');
 const read=n=>fs.readFileSync(path.join(process.env.CREDENTIALS_DIRECTORY,n));
 const key=read('membership-key'),secret=read('paystack-secret').toString().trim();
 if(key.length!==32||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret))throw Error('Missing credentials');
 const {Client}=require('pg'),db=new Client({user:'teyza_registration_payment',database:'teyza_staff',host:'/var/run/postgresql',connectionTimeoutMillis:5000});
 await db.connect();
 try{
  if(!(await db.query("SELECT pg_try_advisory_lock(7348627,59) ok")).rows[0].ok)return;
  const errors=await sweep(db,paystack(secret),key);
  if(process.env.TEYZA_MEMBERSHIP_PUSH==='true'){
   const admin=require('firebase-admin');
   const app=admin.initializeApp({projectId:'business-lift-3c19c',credential:admin.credential.applicationDefault()});
   try{await notify(db,admin.firestore());}finally{await app.delete();}
  }
  if(errors)throw Error('Reconciliation required');
 }finally{key.fill(0);await db.end();}
}
module.exports={acceptZeroAuthorization,seal,open,verified,requestFor,paystack,sweep,notice,notify};
if(require.main===module)main().catch(()=>{console.error('Membership sweep incomplete. Reconcile existing references before any retry.');process.exitCode=1;});
