'use strict';
// Internal OTP confirmation adapter, not a browser route. The future owner
// gateway must authenticate, rate-limit, issue/lock a one-use server challenge
// and bind the Firebase sendVerificationCode session to that challenge.
// No SMS sending method exists in this module. Never log OTPs, sessionInfo,
// provider responses, access tokens or refresh tokens.
const P=require('./registration-policy.cjs');
const {createVerifier,resolveLinkedOwner}=require('./owner-auth-compat.cjs');
const S=require('./registration-store.cjs');
const fail=(status,message)=>Object.assign(new Error(message),{status});
const number=v=>typeof v==='string'&&/^\+27[1-9]\d{8}$/.test(v);
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(v);
const validTime=(v,now)=>Number.isSafeInteger(v)&&v>0&&v<=now;
async function readSmallJson(response){
 const reader=response.body?.getReader();
 if(!reader)throw fail(503,'Phone verification service unavailable.');
 let n=0;const chunks=[];
 try{
  while(true){const {done,value}=await reader.read();if(done)break;
   n+=value.length;if(n>65536){await reader.cancel();throw Error();}chunks.push(Buffer.from(value));}
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error();
  return data;
 }catch(_){throw fail(503,'Phone verification service unavailable.');}
 finally{reader.releaseLock();}
}
function createPhoneConfirmation({apiKey,fetchImpl=globalThis.fetch,clock=Date.now,verify,resolveOwner,writeStep}={}){
 if(typeof apiKey!=='string'||!/^AIza[A-Za-z0-9_-]{30,80}$/.test(apiKey))throw Error('Existing Teyza authentication key required.');
 const verifyIdentity=verify||createVerifier({apiKey,fetchImpl,clock});
 const ownerFor=resolveOwner||resolveLinkedOwner;
 const store=writeStep||S.storeVerifiedStep;
 // All challenge fields and the current record are supplied by trusted server
 // storage, NEVER req.body. The gateway consumes/locks the challenge before
 // calling this function, with a limit on sends and failed attempts.
 return async function confirm({pool,record,challenge,idToken,code}){
  const now=clock();
  if(!record||!validId(record.id)||!challenge||!validId(challenge.id)||
    challenge.purpose!=='primary_phone'||challenge.state!=='claimed_for_confirmation'||
    challenge.businessId!==record.id||challenge.ownerId!==record.ownerId||
    challenge.revision!==record.revision||challenge.evidenceRevision!==record.evidenceRevision||
    !number(challenge.number)||!validTime(challenge.createdAt,now)||
    !Number.isSafeInteger(challenge.expiresAt)||challenge.expiresAt<=now||
    challenge.expiresAt-challenge.createdAt>5*60*1000||
    typeof challenge.sessionInfo!=='string'||challenge.sessionInfo.length<10||challenge.sessionInfo.length>16000||
    typeof code!=='string'||!/^\d{6}$/.test(code))throw fail(400,'Request a new verification code.');
  const verified=await verifyIdentity(idToken);
  const actor=await ownerFor(pool,verified);
  if(actor.ownerId!==record.ownerId||actor.provider!==record.account?.provider||
     actor.providerSubject!==record.account?.subject||
     challenge.firebaseUid!==verified.firebaseUid||
     challenge.providerSubject!==verified.providerSubject||
     challenge.provider!==verified.provider)throw fail(403,'Use the account that started registration.');
  P.authorizeStepWrite(record,actor,{step:'phone',expected:challenge.revision},now);
  // Never replace a different existing linked phone, or create another user.
  // A number change must use an independently reviewed recovery procedure.
  if(verified.linkedPhone!==null&&verified.linkedPhone!==challenge.number)
   throw fail(409,'This account has a different verified phone number. Contact Teyza to update it.');
  const url=new URL('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPhoneNumber');
  url.searchParams.set('key',apiKey);
  let response;
  try{
   response=await fetchImpl(url.toString(),{method:'POST',redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json'},
    body:JSON.stringify({idToken,sessionInfo:challenge.sessionInfo,code})});
  }catch(_){throw fail(503,'Phone verification service unavailable. Refresh before retrying.');}
  if(!response.ok){
   if(response.status===400||response.status===401||response.status===403)
    throw fail(400,'The SMS code or account verification was not accepted. Request a new code if needed.');
   throw fail(503,'Phone verification service unavailable.');
  }
  const result=await readSmallJson(response);
  if(result.localId!==verified.firebaseUid||result.phoneNumber!==challenge.number||
     result.isNewUser!==false||result.temporaryProof||typeof result.idToken!=='string'||!result.idToken)
    throw fail(409,'The verified phone could not be linked to this account. No registration step was completed.');
  // Firebase has directly accepted the OTP with the original social ID token.
  // It may return a new phone-auth token: do not use it as a new social identity
  // and never return it, store it or replace the user's browser session.
  const confirmedAt=clock();
  if(confirmedAt>=challenge.expiresAt)throw fail(409,'Verification expired. Request a new code.');
  const phone={ownerId:record.ownerId,businessId:record.id,revision:record.evidenceRevision,
   recordedAt:confirmedAt,verifiedAt:confirmedAt,channel:'sms',number:challenge.number,
   providerConfirmed:true,provider:'firebase',challengeId:challenge.id};
  // Store checks active identity, revision, current step and proof inside a
  // transaction; a stale challenge cannot overwrite newer registration state.
  return store(pool,actor,{id:record.id,step:'phone',expected:challenge.revision,proofs:{phone}},confirmedAt);
 };
}
module.exports={createPhoneConfirmation};
