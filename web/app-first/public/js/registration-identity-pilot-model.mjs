const prefix='/api/registration/v1/identity-pilot';
const validKey=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export function createPilotApi({fetchImpl=globalThis.fetch,session,clock=Date.now}={}){
 let key=null,expiresAt=0;
 function clear(){key=null;expiresAt=0;}
 async function unlock(value){
  clear();
  if(!validKey(value))return false;
  try{
   const r=await fetchImpl(prefix+'/readiness',{method:'GET',redirect:'error',cache:'no-store',credentials:'omit',headers:{'X-Teyza-Pilot-Key':value}});
   if(!r.ok)return false;
   const x=await r.json();
   if(x?.schema!==1||x.enabled!==true||x.mode!=='identity_only'||x.publicRegistrationEnabled!==false||
      !Number.isSafeInteger(x.expiresAt)||x.expiresAt<=clock())return false;
   key=value;expiresAt=x.expiresAt;return true;
  }catch{return false;}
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
 return {unlock,intake,clear};
}
