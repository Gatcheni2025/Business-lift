'use strict';
const {randomBytes,createHash}=require('node:crypto');
const {phone,phoneDigest}=require('./case-contract.cjs');
const digest=x=>createHash('sha256').update(x).digest('hex');
const unavailable=()=>({status:401,result:{schema:1,message:'Sign-in could not be verified. Request a new code or use your password.'}});
// Runtime adapters must reserve durable per-phone/source limits, isolate
// challenges from direct signup, check closure/disabled status and issue a
// token only for the existing canonical UID. This path cannot create an account.
function createOwnerOtpLogin({repository,otp,secret,accountEnabled,issueSession,ready=()=>false}){
 if(!repository||!otp||typeof secret!=='string'||secret.length<32||typeof accountEnabled!=='function'||typeof issueSession!=='function')throw Error('Owner OTP login dependencies required.');
 return {
  ready:()=>ready()===true&&otp.ready()===true,
  async start({mobile,requestKey}){
   if(ready()!==true||otp.ready()!==true)return unavailable();
   try{
    const number=phone(mobile),hash=phoneDigest(secret,number),token=randomBytes(32).toString('base64url'),tokenHash=digest(token);
    // The response intentionally has the same shape for unknown numbers;
    // an adapter must apply quotas even if the account does not exist.
    const r=await repository.reserveOwnerLoginOtp({phoneHash:hash,requestKey,tokenHash});
    if(r?.uid&&await accountEnabled(r.uid)){
     const sent=await otp.start({phoneNumber:number,caseId:r.id});
     if(sent?.sent===true&&typeof sent.challengeId==='string')await repository.recordOwnerLoginOtp({id:r.id,challengeId:sent.challengeId});
    }
    return {status:200,result:{schema:1,challenge:token,message:'If this number has a Teyza business account, a code will be sent.'}};
   }catch{return {status:503,result:{schema:1,message:'Code delivery could not be confirmed. Wait before requesting another code.'}};}
  },
  async confirm({challenge,code}){
   if(ready()!==true||otp.ready()!==true||typeof challenge!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(challenge)||typeof code!=='string'||!/^\d{6}$/.test(code))return unavailable();
   try{
    const r=await repository.reserveOwnerLoginCheck({tokenHash:digest(challenge)});
    if(!r||!await accountEnabled(r.uid))return unavailable();
    const proof=await otp.check({challengeId:r.challengeId,code});
    if(proof?.verified!==true||proof.challengeId!==r.challengeId||phoneDigest(secret,proof.phoneNumber)!==r.phoneHash){
     await repository.releaseOwnerLoginCheck({id:r.id,claimId:r.claimId});return unavailable();
    }
    // Atomically consume the challenge and re-check verified binding.
    const claimed=await repository.consumeOwnerLoginOtp({id:r.id,claimId:r.claimId,uid:r.uid});
    if(!claimed||!await accountEnabled(r.uid))return unavailable();
    const token=await issueSession({uid:r.uid,otpProofId:claimed.proofId});
    if(typeof token!=='string'||!token)return unavailable();
    return {status:200,result:{schema:1,customToken:token}};
   }catch{return unavailable();}
  }
 };
}
module.exports={createOwnerOtpLogin};
