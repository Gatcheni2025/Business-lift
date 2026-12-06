'use strict';
// VPS-first identity intake. A current social sign-in is verified using
// the existing Auth integration only. No accounts:list, Firestore,
// Google Cloud admin, historical import, Places or legacy backend calls.
const crypto=require('node:crypto');
const {PROJECT,resolveLinkedOwner}=require('./owner-auth-compat.cjs');
const providerIds=Object.freeze({'google.com':'google','apple.com':'apple','facebook.com':'facebook'});
const intents=new Set(['new_business','existing_business','unsure']);
const safe=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(v);
const failure=(message,status=409)=>Object.assign(new Error(message),{status});
const pending=()=>({schema:1,status:'pending_identity_review',registrationCreated:false,merchantAccess:false,requiresIndependentReview:true});
function validateIdentity(v){
 if(!v||!safe(v.firebaseUid)||!safe(v.providerSubject)||!Object.hasOwn(providerIds,v.providerId)||
    providerIds[v.providerId]!==v.provider||v.emailVerified!==true||
    typeof v.email!=='string'||v.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))
  throw failure('A verified social identity is required.',401);
}
// No email-only account linking. Never interpret lack of a historical
// database row as proof that this person/business is new.
async function recordVerifiedIntake(pool,identity,intent){
 validateIdentity(identity);
 if(!intents.has(intent))throw failure('Select your registration intention.',400);
 const issuer='firebase:'+PROJECT+':'+identity.providerId;
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  // Only existing exact verified provider-subject links can resolve a
  // canonical owner. A mismatched/inactive link cannot be bypassed.
  const known=await c.query('SELECT account_id FROM teyza.identity_links WHERE issuer=$1 AND subject=$2',[issuer,identity.providerSubject]);
  if(known.rows.length){
   await resolveLinkedOwner(c,identity);
   await c.query('COMMIT');
   return {schema:1,status:'linked_identity',registrationCreated:false,merchantAccess:false,requiresIndependentReview:true};
  }
  // Email may flag a collision for staff review; it NEVER links accounts.
  // The intake table is separate from the account/registration tables.
  // UNIQUE constraints serialize both stable Firebase UID and provider ID.
  await c.query(`INSERT INTO teyza_registration.owner_intake(intake_id,auth_project,auth_uid,provider_id,provider_subject,verified_email,declared_intent)
    VALUES($1::uuid,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
    [crypto.randomUUID(),PROJECT,identity.firebaseUid,identity.providerId,identity.providerSubject,identity.email,intent]);
  const matches=await c.query(`SELECT auth_uid,provider_id,provider_subject,verified_email,declared_intent
   FROM teyza_registration.owner_intake
   WHERE auth_project=$1 AND (auth_uid=$2 OR (provider_id=$3 AND provider_subject=$4)) FOR UPDATE`,
   [PROJECT,identity.firebaseUid,identity.providerId,identity.providerSubject]);
  const r=matches.rows[0];
  if(matches.rows.length!==1||r.auth_uid!==identity.firebaseUid||r.provider_id!==identity.providerId||
     r.provider_subject!==identity.providerSubject||r.verified_email.trim().toLowerCase()!==identity.email.trim().toLowerCase()||
     r.declared_intent!==intent)throw failure('Your identity needs independent review. Use your original sign-in account.');
  await c.query('COMMIT');
  return pending();
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Internal adapter only: the HTTP gateway must authenticate and rate-limit
// requests before calling it. Do not pass browser-supplied identity proofs.
function createOwnerIntake({pool,verify}={}){
 if(!pool||typeof verify!=='function')throw Error('Verified identity dependencies required.');
 return async ({idToken,intent})=>{
  if(typeof idToken!=='string'||idToken.length>12000||!intents.has(intent))throw failure('Invalid identity intake request.',400);
  return recordVerifiedIntake(pool,await verify(idToken),intent);
 };
}
module.exports={createOwnerIntake};
