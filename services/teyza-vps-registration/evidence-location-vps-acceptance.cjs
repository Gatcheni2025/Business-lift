'use strict';
// Explicit disposable-database acceptance only. Never call a real identity,
// Twilio, or production registration service. Images are synthetic fixtures
// scanned by the separate restricted worker before this test.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {Pool}=require('pg');
const {createEvidenceLocation}=require('./pilot-evidence-location.cjs');
const {openEvidence}=require('./pilot-evidence-crypto.cjs');
let stage='INITIALIZATION';
async function main(){
 const database=process.env.TEYZA_ACCEPTANCE_DB;
 if(!/^teyza_evidence_accept_[0-9a-f]{16}$/.test(database||''))throw Error('Disposable database required');
 const folder=process.env.TEYZA_ACCEPTANCE_FIXTURES;
 if(!folder||!/^\/run\/teyza-evidence-accept-[a-zA-Z0-9_/-]+$/.test(folder))throw Error('Synthetic fixture directory required');
 const db=new Pool({host:'/var/run/postgresql',user:'postgres',database,max:1,connectionTimeoutMillis:5000,statement_timeout:10000});
 const client=await db.connect();
 const key=crypto.randomBytes(32);
 try{
  const q=async(sql,params=[])=>client.query(sql,params);
  assert.equal((await q('SELECT current_database() AS name')).rows[0].name,database);
  for(const table of ['owner_intake','pilot_phone_challenges','pilot_business_details','pilot_evidence_assets','pilot_location_requests','applications']){
   assert.equal((await q('SELECT count(*)::int AS n FROM teyza_registration.'+table)).rows[0].n,0,'Acceptance DB must be empty');
  }
  stage='SYNTHETIC IDENTITY AND CONTACT FIXTURES';
  const uid='synthetic-evidence-'+crypto.randomUUID(),who=crypto.randomUUID(),subject='fixture-subject',email='fixture@example.invalid',id=[uid,'google.com',subject,email];
  const proof=crypto.randomUUID(),token='synthetic-acceptance-token';
  await q("INSERT INTO teyza_registration.owner_intake(intake_id,auth_project,auth_uid,provider_id,provider_subject,verified_email,declared_intent) VALUES($1,'business-lift-3c19c',$2,$3,$4,$5,'new_business')",[who,...id]);
  await q("INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at,verified_at,verification_provider,consent_recorded_at) VALUES($1,$2,'+27820000999','verified',now()-interval '3 minutes',now()+interval '2 minutes',now()-interval '2 minutes','twilio',now()-interval '3 minutes')",[proof,who]);
  const fn=async(name,params)=>(await q('SELECT teyza_registration.'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') AS response',params)).rows[0].response;
  const b={name:'Teyza Synthetic Acceptance',category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',companyName:'',registrationNumber:''};
  assert.equal((await fn('pilot_whatsapp_save',[...id,'same',false])).status,200);
  assert.equal((await fn('pilot_business_save',[...id,JSON.stringify(b),true])).status,200);
  const slots=[['selfie','selfie'],['frontage','shop_front'],['legal','id']];
  const fixtures=slots.map(([slot,kind])=>({slot,kind,raw:fs.readFileSync(path.join(folder,slot+'.png')),clean:fs.readFileSync(path.join(folder,slot+'.jpg'))}));
  let lookupCount=0,scanReceiptsUsed=0,lastRequestAt=0,queue=Promise.resolve();
  const service=createEvidenceLocation({db:client,allowedUidHash:crypto.createHash('sha256').update(uid).digest('hex'),encryptionKey:key,
   verify:async t=>{if(t!==token)throw Object.assign(Error('Synthetic identity mismatch'),{status:401});return {firebaseUid:uid,providerId:'google.com',providerSubject:subject,email,emailVerified:true};},
   processImage:async(bytes,mime)=>{
    const x=fixtures.find(x=>x.raw.equals(bytes));
    if(!x||mime!=='image/png')throw Error('Only pre-scanned synthetic fixture bytes accepted');
    scanReceiptsUsed++;return x.clean;
   },
   fetchImpl:async(url,init)=>{
    assert.equal(url.origin,'https://api.teyza.co.za');assert.equal(url.pathname,'/v1/directory-search');
    assert(['spaza','variety','wholesale'].includes(url.searchParams.get('category')));
    // Pace the diagnostic harness so it does not burst repeated queries
    // against the public directory. No quota overrides or blind retries.
    const task=queue.then(async()=>{
     if(init.signal?.aborted)throw Error('Directory request expired');
     const delay=Math.max(0,1250-(Date.now()-lastRequestAt));
     if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
     if(init.signal?.aborted)throw Error('Directory request expired');
     lastRequestAt=Date.now();lookupCount++;
     const response=await fetch(url,init);
     if(!response.ok)console.error('DIRECTORY HTTP STATUS: '+response.status+' CATEGORY '+url.searchParams.get('category').toUpperCase());
     return response;
    });
    queue=task.then(()=>{},()=>{});
    return task;
   }});
  const location=()=>({latitude:-29.8587,longitude:31.0218,accuracyM:20,capturedAt:Date.now(),
   address:'Synthetic acceptance address',area:'Synthetic test area',city:'Durban',onSiteDeclared:true,locationPublicationConsent:true});
  await assert.rejects(()=>service.search({idToken:token,location:location()}),e=>e.status===409);
  stage='ENCRYPTED IMAGE STORAGE';
  for(const x of fixtures){
   const result=await service.upload({idToken:token,slot:x.slot,kind:x.kind,mime:'image/png',bytes:x.raw,consent:true});
   assert(result.assets.some(a=>a.slot===x.slot&&a.kind===x.kind));
  }
  assert.equal(scanReceiptsUsed,3);
  const stored=(await q('SELECT * FROM teyza_registration.pilot_evidence_assets WHERE intake_id=$1',[who])).rows;
  assert.equal(stored.length,3);
  assert.equal(new Set(stored.map(x=>x.iv.toString('hex'))).size,3);
  for(const row of stored){
   const clean=fixtures.find(x=>x.slot===row.slot).clean;
   assert(!row.ciphertext.equals(clean));
   const ctx={intakeId:who,assetId:row.asset_id,contextHash:row.context_hash,kind:row.kind,keyVersion:row.key_version};
   assert.deepEqual(openEvidence({version:1,iv:row.iv,tag:row.auth_tag,ciphertext:row.ciphertext,bytes:row.ciphertext.length},ctx,key),clean);
   assert.throws(()=>openEvidence({version:1,iv:row.iv,tag:row.auth_tag,ciphertext:row.ciphertext,bytes:row.ciphertext.length},{...ctx,intakeId:crypto.randomUUID()},key));
  }
  console.log('THREE SYNTHETIC EVIDENCE SLOTS / ENCRYPTION / CONTEXT BINDING: PASSED');
  stage='DATABASE ACCESS CONTROLS';
  for(const role of ['teyza_registration_intake','teyza_staff_app']){
   const rights=(await q("SELECT has_function_privilege($1,'teyza_registration.pilot_evidence_context(text,text,text,text)','EXECUTE') AS fn, has_table_privilege($1,'teyza_registration.pilot_evidence_assets','SELECT,INSERT,UPDATE,DELETE') AS evidence,has_table_privilege($1,'teyza_registration.pilot_location_requests','SELECT,INSERT,UPDATE,DELETE') AS location",[role])).rows[0];
   assert.deepEqual(rights,{fn:false,evidence:false,location:false});
  }
  console.log('EXISTING STAFF / INTAKE DIRECT EVIDENCE ACCESS: DENIED IN SANDBOX');
  // Public fixed geographic fixture, not the user's actual position.
  stage='LIVE DIRECTORY LOOKUP';
  const found=await service.search({idToken:token,location:location()});
  assert.equal(found.status,'directory_suggestions');assert.equal(found.reviewRequired,true);assert.equal(lookupCount,3);
  console.log('LIVE VPS DIRECTORY: ALL THREE CATEGORY QUERIES PASSED');
  console.log('NEARBY CANDIDATES AT FIXED TEST LOCATION: '+found.candidates.length);
  if(found.candidates.length){
   stage='EXISTING BUSINESS CLAIM RECHECK';
   const request={idToken:token,searchId:found.searchId,kind:'existing',placeId:found.candidates[0].placeId,ownerAuthorityDeclared:true};
   await assert.rejects(()=>service.saveClaim({...request,ownerAuthorityDeclared:false}),e=>e.status===400);
   const saved=await service.saveClaim(request);
   assert.equal(saved.location.kind,'existing');assert.equal(saved.location.reviewRequired,true);assert.equal(saved.merchantAccess,false);
   console.log('EXISTING BUSINESS CLAIM / LIVE DIRECTORY RECHECK: PASSED IN DISPOSABLE DB');
  }else{
   console.log('EXISTING BUSINESS CLAIM: NO NEARBY CANDIDATE AT TEST POINT; LIVE PATH NOT EXERCISED');
  }
  stage='NEW LISTING DIRECTORY SEARCH';
  const fresh=await service.search({idToken:token,location:location()});
  assert.equal(fresh.status,'directory_suggestions');assert.equal(fresh.reviewRequired,true);
  console.log('NEW LISTING DIRECTORY SEARCH: PASSED');
  const beforeSave=lookupCount;
  stage='NEW LISTING DATABASE SAVE';
  const newListing=await service.saveClaim({idToken:token,searchId:fresh.searchId,kind:'new',placeId:null,ownerAuthorityDeclared:true});
  assert.equal(newListing.location.kind,'new');assert.equal(newListing.location.placeId,null);assert.equal(newListing.location.reviewRequired,true);
  assert.equal(lookupCount,beforeSave,'New listing must not repeat the successful directory search');
  stage='NEW LISTING DATABASE READBACK';
  const readback=await service.status({idToken:token});
  assert.deepEqual(readback.location,newListing.location);
  const storedLocation=(await q('SELECT claim_kind,place_id,location_data FROM teyza_registration.pilot_location_requests WHERE intake_id=$1',[who])).rows;
  assert.equal(storedLocation.length,1);assert.equal(storedLocation[0].claim_kind,'new');assert.equal(storedLocation[0].place_id,null);
  assert.equal(storedLocation[0].location_data.duplicateReviewRequired,true);
  assert.equal(storedLocation[0].location_data.ownerAuthorityDeclared,true);
  assert.equal(newListing.registrationCreated,false);assert.equal(newListing.merchantAccess,false);
  console.log('NEW LISTING REQUEST / DUPLICATE REVIEW REQUIRED: PASSED IN DISPOSABLE DB');
  stage='CONTEXT INVALIDATION';
  await fn('pilot_business_save',[...id,JSON.stringify({...b,name:'Revised synthetic fixture'}),true]);
  const revised=await service.status({idToken:token});assert.deepEqual(revised.assets,[]);assert.equal(revised.location,null);
  assert.equal((await q('SELECT count(*)::int AS n FROM teyza_registration.applications')).rows[0].n,0);
  console.log('CHANGED BUSINESS INVALIDATES PROOF; NO APPLICATION CREATED: PASSED');
 }finally{key.fill(0);client.release();await db.end();}
}
main().catch(error=>{
 console.error('ACCEPTANCE FAILED AT: '+stage);
 if([400,401,403,409,429,503].includes(error?.status))console.error('SERVICE ERROR STATUS: '+error.status);
 if(typeof error?.code==='string'&&/^[0-9A-Z]{5}$/.test(error.code))console.error('DATABASE ERROR CODE: '+error.code);
 if(error?.code==='ERR_ASSERTION')console.error('ASSERTION FAILED: '+stage);
 process.exitCode=1;
});
