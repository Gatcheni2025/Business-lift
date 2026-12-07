const prefix='/api/registration/v1/public-intake',NOTICE='public-contact-v1';
export function createPublicContactApi({session,fetchImpl=globalThis.fetch}={}){
 let ready=false;
 async function readiness(){
  ready=false;
  try{
   const r=await fetchImpl(prefix+'/readiness',{method:'GET',cache:'no-store',credentials:'omit',redirect:'error'});
   if(!r.ok)return false;const x=await r.json();
   ready=x?.schema===1&&x.publicContactEnabled===true&&x.publicRegistrationEnabled===false&&x.phoneProvider==='twilio'&&x.noticeVersion===NOTICE;
   return ready;
  }catch{return false;}
 }
 async function call(action,body){
  if(!ready)throw Error('Secure registration is not open.');
  const u=session?.(),uid=u?.uid;if(!uid)throw Error('Sign in with your original account.');
  const token=await u.getIdToken();if(session()?.uid!==uid)throw Error('Session changed.');
  const r=await fetchImpl(prefix+'/'+action,{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(session()?.uid!==uid||!ready)throw Error('Session changed.');
  if(!r.ok){let ref='SMS-HTTP-'+r.status;try{const e=await r.json();if(/^SMS-TWILIO-[A-Z0-9_-]{3,48}$/.test(e?.reference||''))ref=e.reference;}catch{}throw Error('SMS verification unavailable. Reference: '+ref);}
  const x=await r.json();if(x?.schema!==1||x.registrationCreated===true||x.merchantAccess===true)throw Error('Registration response not confirmed.');
  return x;
 }
 async function intake(intent){
  const x=await call('intake',{intent,noticeVersion:NOTICE,consent:true});
  if(!['pending_identity_review','linked_identity','assisted_review'].includes(x.status)||x.registrationCreated!==false||x.merchantAccess!==false)throw Error('Identity request not confirmed.');
  return x;
 }
 async function phone(action,body,group='phone'){
  const x=await call(group+'/'+action,body),masked=v=>typeof v==='string'&&/^••••\d{4}$/.test(v);
  if(group==='whatsapp'&&['status','save'].includes(action)){
   if(x.status!=='whatsapp_preference'||!masked(x.primaryPhone)||(x.secondaryPhone!==null&&!masked(x.secondaryPhone))||![null,'same','different','none'].includes(x.choice)||typeof x.serviceContactConsent!=='boolean'||x.registrationCreated!==false||x.merchantAccess!==false||(x.choice==='different'&&!masked(x.secondaryPhone))||((x.choice===null||x.choice==='none')&&x.serviceContactConsent)||(action==='save'&&(x.choice!==body.choice||x.serviceContactConsent!==body.serviceContactConsent)))throw Error('Contact preference not confirmed.');
  }else if(action==='send'){
   if(!['sms_sent','sms_pending_confirmation'].includes(x.status)||!masked(x.phone)||typeof x.challengeId!=='string'||!Number.isSafeInteger(x.expiresAt)||x.expiresAt<=Date.now())throw Error('SMS challenge not confirmed.');
  }else if(!(group==='phone'&&action==='status'&&x.status==='phone_required')&&!(x.status===(group==='phone'?'phone_verified':'whatsapp_number_verified')&&masked(x.phone)&&x.registrationCreated===false&&x.merchantAccess===false))throw Error('Mobile verification not confirmed.');
  return x;
 }
 return {readiness,intake,clear:()=>{ready=false;},phoneEnabled:()=>ready,whatsappEnabled:()=>ready,businessEnabled:()=>false,
  phoneStatus:()=>phone('status',{}),sendPhone:phoneNumber=>phone('send',{phone:phoneNumber,consent:true}),confirmPhone:(number,challengeId,code)=>phone('confirm',{phone:number,challengeId,code}),
  whatsappStatus:()=>phone('status',{},'whatsapp'),saveWhatsapp:(choice,serviceContactConsent)=>phone('save',{choice,serviceContactConsent},'whatsapp'),
  sendWhatsapp:number=>phone('send',{phone:number,consent:true},'whatsapp'),confirmWhatsapp:(number,challengeId,code)=>phone('confirm',{phone:number,challengeId,code},'whatsapp')};
}
