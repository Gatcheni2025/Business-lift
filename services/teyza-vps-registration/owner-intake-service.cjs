'use strict';
const crypto=require('node:crypto');
const {PROJECT}=require('./owner-auth-compat.cjs');
const intents=new Set(['new_business','existing_business','unsure']);
const fail=(status,message)=>Object.assign(Error(message),{status});
const safe=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(v);
const providers=Object.freeze({'google.com':'google','apple.com':'apple','facebook.com':'facebook'});
// The only database operation of this adapter is a narrow SQL function.
// No direct account, registration, staff or evidence table grants.
function createIntakeService({db,verify}={}){
 if(!db||typeof verify!=='function')throw Error('Identity service dependencies required');
 return async ({idToken,intent})=>{
  if(typeof idToken!=='string'||idToken.length>12000||!intents.has(intent))throw fail(400,'Invalid identity request');
  const v=await verify(idToken);
  if(!v||!safe(v.firebaseUid)||!safe(v.providerSubject)||!Object.hasOwn(providers,v.providerId)||
    providers[v.providerId]!==v.provider||v.emailVerified!==true||typeof v.email!=='string'||v.email.length>254||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))throw fail(401,'Verified social identity required');
  const out=await db.query('SELECT teyza_registration.record_owner_intake($1::uuid,$2,$3,$4,$5,$6) AS response',
   [crypto.randomUUID(),v.firebaseUid,v.providerId,v.providerSubject,v.email,intent]);
  const result=out.rows[0]?.response;
  if(result?.status!==200)throw fail([400,401,403,409].includes(result?.status)?result.status:503,'Identity review required or service unavailable');
  return result.result;
 };
}
function makeIdentityReview(db){
 return async (id,token,action,input)=>{
  if(id?.role!=='admin'||id.scope!=='full'||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw fail(403,'Administrator access required');
  if(!input||typeof input!=='object'||Array.isArray(input))throw fail(400,'Invalid review request');
  const digest=crypto.createHash('sha256').update(token).digest();
  let q,args;
  if(action==='list'){
   if(Object.keys(input).some(k=>k!=='offset')||!Number.isInteger(input.offset)||input.offset<0||input.offset>1000000)throw fail(400,'Invalid page');
   q='SELECT teyza_registration.admin_owner_intake_queue($1,$2) AS response';args=[digest,input.offset];
  }else if(action==='release_new'){
   if(Object.keys(input).some(k=>!['id','reason','identityReviewed','noExistingOwnerEvidence'].includes(k))||
    typeof input.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.id)||
    typeof input.reason!=='string'||input.reason.trim().length<8||input.reason.trim().length>500||
    input.identityReviewed!==true||input.noExistingOwnerEvidence!==true)throw fail(400,'Independent review required');
   q='SELECT teyza_registration.admin_release_new_owner($1,$2::uuid,$3,$4,$5) AS response';
   args=[digest,input.id,input.reason.trim(),true,true];
  }else throw fail(404,'Review action is not enabled');
  const result=(await db.query(q,args)).rows[0]?.response;
  if(result?.status!==200)throw fail([400,403,404,409].includes(result?.status)?result.status:503,'Identity review unavailable');
  return result.result;
 };
}
module.exports={createIntakeService,makeIdentityReview};
