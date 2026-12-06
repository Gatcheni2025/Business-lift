'use strict';
const crypto=require('node:crypto');
const fail=status=>Object.assign(Error('Synthetic completion unavailable'),{status});
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const revision=x=>Number.isSafeInteger(x)&&x>=0&&x<2147483647;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const modes=['voucher','card','request_voucher'];
const decisions=['test_accepted','test_needs_correction','test_rejected'];
async function query(db,sql,params){
 const r=(await db.query(sql,params)).rows[0]?.response;
 if(r?.status!==200||r.result?.syntheticOnly!==true)throw fail([400,403,404,409].includes(r?.status)?r.status:503);
 return r.result;
}
function createCompletion({db,verify,allowedUidHash}){
 if(!db||typeof verify!=='function'||!/^[a-f0-9]{64}$/.test(allowedUidHash||''))throw Error('Missing private completion dependencies');
 return async(action,{idToken,input})=>{
  const v=await verify(idToken);
  if(typeof v?.firebaseUid!=='string'||v.emailVerified!==true||!['google.com','apple.com','facebook.com'].includes(v.providerId)||
   typeof v.providerSubject!=='string'||typeof v.email!=='string'||
   !crypto.timingSafeEqual(crypto.createHash('sha256').update(v.firebaseUid).digest(),Buffer.from(allowedUidHash,'hex')))throw fail(403);
  let mode=null,code=null,confirm=false,rev=null;
  if(action==='status'){if(!exact(input,[]))throw fail(400);}
  else if(action==='membership'){
   if(!exact(input,['mode','code','testOnly','revision'])||!modes.includes(input.mode)||input.testOnly!==true||!revision(input.revision)||
      (input.mode==='voucher'?input.code!=='TEYZA-TEST-1188':input.code!==null))throw fail(400);
   ({mode,code,revision:rev}=input);confirm=true;
  }else if(action==='submit'){
   if(!exact(input,['testOnly','revision'])||input.testOnly!==true||!revision(input.revision))throw fail(400);
   confirm=true;rev=input.revision;
  }else throw fail(404);
  return query(db,'SELECT teyza_registration.pilot_completion_owner($1,$2,$3,$4,$5,$6,$7,$8,$9) AS response',
   [v.firebaseUid,v.providerId,v.providerSubject,v.email,action,mode,code,confirm,rev]);
 };
}
function makeCompletionAdmin(db){
 return async(id,token,action,input)=>{
  if(id?.role!=='admin'||id.scope!=='full'||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw fail(403);
  let who=null,rev=null,decision=null,checks=false;
  if(action==='list'){if(!exact(input,[]))throw fail(400);}
  else if(action==='review'){
   if(!exact(input,['id','revision','decision','checks'])||!uuid(input.id)||!revision(input.revision)||!decisions.includes(input.decision)||
    !exact(input.checks,['evidence','claim','membership','syntheticOnly'])||Object.values(input.checks).some(x=>x!==true))throw fail(400);
   ({id:who,revision:rev,decision}=input);checks=true;
  }else throw fail(404);
  return query(db,'SELECT teyza_registration.pilot_completion_admin($1,$2,$3::uuid,$4,$5,$6) AS response',
   [crypto.createHash('sha256').update(token).digest(),action,who,rev,decision,checks]);
 };
}
module.exports={createCompletion,makeCompletionAdmin};
