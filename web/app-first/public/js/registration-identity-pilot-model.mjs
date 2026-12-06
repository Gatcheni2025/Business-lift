const prefix='/api/registration/v1/identity-pilot';
const validKey=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export function createPilotApi({fetchImpl=globalThis.fetch,session,clock=Date.now}={}){
 let key=null,expiresAt=0,phoneEnabled=false,whatsappEnabled=false,businessEnabled=false,diagnostic='PILOT-NOT-UNLOCKED';
 function clear(){key=null;expiresAt=0;phoneEnabled=false;whatsappEnabled=false;businessEnabled=false;}
 async function unlock(value){
  clear();
  diagnostic='PILOT-KEY-FORMAT';
  if(!validKey(value))return false;
  try{
   const r=await fetchImpl(prefix+'/readiness',{method:'GET',redirect:'error',cache:'no-store',credentials:'omit',headers:{'X-Teyza-Pilot-Key':value}});
   if(!r.ok){diagnostic='PILOT-HTTP-'+(Number.isInteger(r.status)?r.status:'UNKNOWN');return false;}
   diagnostic='PILOT-INVALID-RESPONSE';
   let x;try{x=await r.json();}catch{return false;}
   if(x?.schema!==1||x.enabled!==true||x.mode!=='identity_only'||x.publicRegistrationEnabled!==false||
      !Number.isSafeInteger(x.expiresAt))return false;
   if(x.expiresAt<=clock()){diagnostic='PILOT-CLIENT-CLOCK';return false;}
   key=value;expiresAt=x.expiresAt;phoneEnabled=x.phonePilotEnabled===true&&x.phoneProvider==='twilio';whatsappEnabled=phoneEnabled&&x.whatsappPilotEnabled===true;businessEnabled=whatsappEnabled&&x.businessPilotEnabled===true;diagnostic='PILOT-OK';return true;
  }catch{diagnostic='PILOT-NETWORK';return false;}
 }
 async function intake(intent){
  if(!key||clock()>=expiresAt||!['new_business','existing_business','unsure'].includes(intent))throw Error('Pilot access expired or invalid. Unlock the pilot again.');
  const user=session?.(),uid=user?.uid;
  if(!uid)throw Error('Sign in again to continue.');
  const token=await user.getIdToken();
  if(session()?.uid!==uid||!key||clock()>=expiresAt)throw Error('Your session changed. Sign in again.');
  const response=await fetchImpl(prefix+'/intake',{method:'POST',redirect:'error',cache:'no-store',credentials:'omit',
   headers:{'X-Teyza-Pilot-Key':key,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({intent})});
  if(session()?.uid!==uid)throw Error('Your account changed. Sign in again to check the result.');
  if(!response.ok)throw Error(response.status===429?'Too many attempts. Try again later.':'Your identity could not be submitted. Check with your Teyza administrator.');
  const x=await response.json();
  if(x?.schema!==1||!['pending_identity_review','linked_identity'].includes(x.status)||x.registrationCreated!==false||x.merchantAccess!==false)
   throw Error('The review status could not be confirmed.');
  return x;
 }
 async function phoneRequest(action,body,group='phone'){
  if(group==='business'&&!businessEnabled)throw Error('Business details pilot unavailable.');
  if(group==='whatsapp'&&!whatsappEnabled)throw Error('WhatsApp preference pilot is unavailable.');
  if(!phoneEnabled||!key||clock()>=expiresAt)throw Error('The private SMS pilot is not open.');
  const user=session?.(),uid=user?.uid;
  if(!uid)throw Error('Use your original social account.');
  const invitation=key,token=await user.getIdToken();
  if(session()?.uid!==uid||key!==invitation||clock()>=expiresAt)throw Error('Your session changed.');
  const r=await fetchImpl(prefix+'/'+group+'/'+action,{method:'POST',redirect:'error',cache:'no-store',credentials:'omit',
    headers:{'X-Teyza-Pilot-Key':invitation,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(session()?.uid!==uid||key!==invitation)throw Error('Your session changed.');
  if(!r.ok){let ref='SMS-HTTP-'+(Number.isInteger(r.status)?r.status:'UNKNOWN');try{const e=await r.json();if(typeof e?.reference==='string'&&/^SMS-TWILIO-[A-Z0-9_-]{3,48}$/.test(e.reference))ref=e.reference;}catch{}throw Error('SMS verification unavailable. Reference: '+ref);}
  const x=await r.json();
  if(x?.schema!==1)throw Error('SMS response could not be verified.');
  if(group==='business'){
   const keys=['name','category','businessType','province','legalType','companyName','registrationNumber'];
   if(x.status!=='business_details'||x.registrationCreated!==false||x.merchantAccess!==false||
     (x.details!==null&&(!x.details||Object.keys(x.details).length!==7||!keys.every(k=>typeof x.details[k]==='string')))||
     (action==='save'&&(!x.details||!keys.every(k=>x.details[k]===body.details[k]))))throw Error('Business details not confirmed.');
  }else if(group==='whatsapp'&&(action==='status'||action==='save')){
   const masked=t=>typeof t==='string'&&/^••••\d{4}$/.test(t);
   if(x.status!=='whatsapp_preference'||!masked(x.primaryPhone)||(x.secondaryPhone!==null&&!masked(x.secondaryPhone))||
      ![null,'same','different','none'].includes(x.choice)||typeof x.serviceContactConsent!=='boolean'||x.registrationCreated!==false||x.merchantAccess!==false||
      (x.choice==='different'&&!masked(x.secondaryPhone))||((x.choice===null||x.choice==='none')&&x.serviceContactConsent)||
      (action==='save'&&(x.choice!==body.choice||x.serviceContactConsent!==body.serviceContactConsent)))throw Error('WhatsApp preference could not be verified.');
  }else if(action==='send'){
   if(!['sms_sent','sms_pending_confirmation'].includes(x.status)||typeof x.challengeId!=='string'||!Number.isSafeInteger(x.expiresAt)||x.expiresAt<=clock())throw Error('SMS challenge could not be verified.');
  }else if(!(action==='status'&&x.status==='phone_required')&&
    !(x.status===(group==='whatsapp'?'whatsapp_number_verified':'phone_verified')&&x.registrationCreated===false&&x.merchantAccess===false))throw Error('Phone proof could not be verified.');
  return x;
 }
 return {unlock,intake,clear,diagnostic:()=>diagnostic,phoneEnabled:()=>phoneEnabled,
  evidenceInvitation:()=>key&&clock()<expiresAt&&businessEnabled?key:null,
  phoneStatus:()=>phoneRequest('status',{}),
  sendPhone:phone=>phoneRequest('send',{phone,consent:true}),
  confirmPhone:(phone,challengeId,code)=>phoneRequest('confirm',{phone,challengeId,code}),
  businessEnabled:()=>businessEnabled,businessStatus:()=>phoneRequest('status',{},'business'),saveBusiness:details=>phoneRequest('save',{details,consent:true},'business'),
  whatsappEnabled:()=>whatsappEnabled,whatsappStatus:()=>phoneRequest('status',{},'whatsapp'),
  saveWhatsapp:(choice,serviceContactConsent)=>phoneRequest('save',{choice,serviceContactConsent},'whatsapp'),
  sendWhatsapp:phone=>phoneRequest('send',{phone,consent:true},'whatsapp'),
  confirmWhatsapp:(phone,challengeId,code)=>phoneRequest('confirm',{phone,challengeId,code},'whatsapp')};
}
