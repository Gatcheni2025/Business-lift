'use strict';
const {randomBytes,scrypt,timingSafeEqual}=require('node:crypto');
const {promisify}=require('node:util');
const {phone,phoneDigest}=require('./case-contract.cjs');
const derive=promisify(scrypt),opts={N:32768,r:8,p:3,maxmem:64*1024*1024};
const generic=()=>({status:401,result:{schema:1,message:'Sign-in could not be verified. Try again or use OTP.'}});
function valid(value){return typeof value==='string'&&value.length>=12&&Buffer.byteLength(value,'utf8')<=512;}
async function hashPassword(value){
 if(!valid(value))throw Error('Use a password of at least 12 characters.');
 const salt=randomBytes(16),key=await derive(value,salt,32,opts);
 return {algorithm:'scrypt-32768-8-3-v1',salt:salt.toString('hex'),hash:key.toString('hex')};
}
async function matches(value,stored){
 if(typeof value!=='string'||Buffer.byteLength(value,'utf8')>512)return false;
 if(!stored||stored.algorithm!=='scrypt-32768-8-3-v1'||! /^[0-9a-f]{32}$/.test(stored.salt)||! /^[0-9a-f]{64}$/.test(stored.hash))return false;
 const key=await derive(value,Buffer.from(stored.salt,'hex'),32,opts);
 return timingSafeEqual(key,Buffer.from(stored.hash,'hex'));
}
// Adapter must check the server-side OTP proof for this exact canonical UID,
// current account and onboarding purpose. An auth_time claim alone is not OTP.
function createOwnerPasswords({repository,verifyRecentOwnerOtp,issueSession,accountEnabled,secret,dummyHash,ready=()=>false}){
 if(!repository||typeof verifyRecentOwnerOtp!=='function'||typeof issueSession!=='function'||typeof accountEnabled!=='function'||typeof secret!=='string'||secret.length<32||!dummyHash)throw Error('Credential service not configured.');
 return {
  ready:()=>ready()===true,
  async initial({bearer,password}){
   try{
    if(!valid(password))return {status:400,result:{schema:1,message:'Use a password of at least 12 characters.'}};
    const u=await verifyRecentOwnerOtp(bearer);
    if(!u||!u.uid||!u.otpProofId||!await accountEnabled(u.uid))return generic();
    // Atomically consume the one-time OTP proof and insert only if this UID has
    // no password. An established credential cannot be overwritten by this route.
    const stored=await hashPassword(password);
    if(!await repository.insertInitial({uid:u.uid,otpProofId:u.otpProofId,phoneHash:phoneDigest(secret,u.phoneNumber),stored}))return {status:409,result:{schema:1,message:'Password already set or verification expired. Sign in using OTP.'}};
    return {status:200,result:{schema:1,state:'password_created'}};
   }catch{return {status:503,result:{schema:1,message:'Password could not be created. Try again.'}};}
  },
  async login({mobile,password,requestKey,approvedOnly=false}){
   try{
    const hash=phoneDigest(secret,phone(mobile));
    // requestKey comes from trusted server ingress, not a browser parameter.
    // Reserve durable account + source rate limit and global concurrency
    // before a costly password hash. No user enumeration.
    if(!await repository.reserveLoginAttempt({phoneHash:hash,requestKey}))return generic();
    const record=await repository.findByPhoneHash(hash);
    const ok=await matches(password,record?.stored??dummyHash);
    if(!ok||!record||!await accountEnabled(record.uid,approvedOnly))return generic();
    // Re-check canonical account and credential version immediately before
    // minting the token, so deletion or credential rotation fails closed.
    const token=await issueSession({uid:record.uid,credentialVersion:record.version,...(approvedOnly?{approvedOnly:true}:{})});
    if(typeof token!=='string'||!token)return generic();
    return {status:200,result:{schema:1,customToken:token}};
   }catch{return generic();}
  }
 };
}
module.exports={hashPassword,matches,createOwnerPasswords};
