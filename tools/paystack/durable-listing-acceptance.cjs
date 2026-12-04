'use strict';
// Operator-run, fresh isolated sandbox only. Real Paystack TEST API; real
// Firestore emulator transactions; synthetic review, never production data.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'../..'),SERVICE=path.join(ROOT,'services/teyza-mobile-v39');
const serviceRequire=require('node:module').createRequire(path.join(SERVICE,'package.json'));
const E=require(path.join(SERVICE,'enhanced-listing-paystack')),L=require(path.join(SERVICE,'listing-payment-policy')),C=require(path.join(SERVICE,'listing-credit'));
const PROJECT='demo-teyza-listing-acceptance',HOST='127.0.0.1:8787';
const DIR=path.join(os.homedir(),'Teyza-Listing-Durable-Acceptance-20261203'),J=path.join(DIR,'session.json'),LOCK=path.join(DIR,'session.lock');
const must=(v,m)=>{if(!v)throw Error(m);},sha=v=>crypto.createHash('sha256').update(v).digest('hex'),stamp=v=>Number.isSafeInteger(v)&&v>0;
const consent={accepted:true,termsVersion:L.TERMS,planId:L.PLAN,verificationCents:1000,monthlyCents:9900,currency:'ZAR',refundVerification:true,recurringAfterApproval:true,cancelFutureCharges:true};
function verifyEnvironment(env){
 must(env.FIRESTORE_EMULATOR_HOST===HOST,'Dedicated local Firestore emulator is required.');
 must(/^sk_test_[A-Za-z0-9_]+$/.test(env.TEYZA_LISTING_PAYSTACK_TEST_KEY||''),'Paystack TEST key required; live keys are forbidden.');
 for(const k of ['GCLOUD_PROJECT','GOOGLE_CLOUD_PROJECT','GCP_PROJECT'])must(!env[k]||env[k]===PROJECT,'Conflicting cloud project environment.');
 must(!env.FIREBASE_CONFIG&&!env.FIRESTORE_HOST,'Unexpected Firebase configuration override.');
}
function validOperatorEmail(email){
 return typeof email==='string'&&email.length<=254&&/^[^\s@]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)&&!/\.(test|invalid|localhost|example)$/i.test(email)&&!/@example\.(com|net|org)$/i.test(email);
}
function createSession(now=Date.now(),email=null){
 if(email!==null)must(validOperatorEmail(email),'Use a real operator-controlled test email address.');
 const id=crypto.randomBytes(12).toString('hex'),uid='listing-durable-'+id;
 return {version:email===null?1:2,project:PROJECT,host:HOST,uid,email:email===null?uid+'@example.test':email.toLowerCase(),submission:'submission-'+id,reviewer:'synthetic-admin-'+id,createdAt:now,dispatches:{},closed:false};
}
function validSession(j){
 return (j?.version===1||j?.version===2)&&j.project===PROJECT&&j.host===HOST&&/^listing-durable-[a-f0-9]{24}$/.test(j.uid)&&(j.version===1?j.email===j.uid+'@example.test':validOperatorEmail(j.email)&&/^[a-f0-9]{64}$/.test(j.replacementOf||''))&&j.submission==='submission-'+j.uid.slice('listing-durable-'.length)&&j.reviewer==='synthetic-admin-'+j.uid.slice('listing-durable-'.length)&&stamp(j.createdAt)&&j.dispatches&&typeof j.closed==='boolean';
}
function writeJournal(j,first=false){
 const raw=JSON.stringify(j,null,2)+'\n';
 if(first){fs.writeFileSync(J,raw,{flag:'wx',mode:0o600,flush:true});return;}
 const temp=J+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';
 fs.writeFileSync(temp,raw,{flag:'wx',mode:0o600,flush:true});fs.renameSync(temp,J);
}
function proofForPost(kind,request,record,audit,session){
 must(record?.uid===session.uid&&record.environment==='test'&&record.email.toLowerCase()===session.email,'Request does not match isolated TEST owner.');
 const verify=kind==='verification',refund=kind==='refund',monthly=kind==='monthly';
 must(verify||refund||monthly,'Unexpected provider POST.');
 const ref=verify?record.reference:refund?record.refundReference:record.monthlyReference;
 const requestedAt=verify?record.checkoutDispatchAt:refund?record.refundDispatchAt:record.monthlyDispatchAt;
 must(typeof ref==='string'&&/^TZL(R)?-[a-f0-9]{32}$/.test(ref)&&stamp(requestedAt)&&request.reference===ref&&request.amount===(monthly?9900:1000)&&request.currency==='ZAR','Missing original durable lease.');
 if(verify||monthly){
  const meta=typeof request.metadata==='string'?JSON.parse(request.metadata):request.metadata;
  must(request.email.toLowerCase()===session.email&&meta?.ownerUid===session.uid&&meta.planId===L.PLAN&&meta.purpose===(verify?L.PURPOSE.verify:L.PURPOSE.monthly)&&!request.plan,'Unexpected provider request identity or purpose.');
 }
 if(verify)must(record.status==='verification_pending'&&stamp(record.consentAt)&&record.consentAt===requestedAt,'Verification consent/dispatch lease missing.');
 if(refund)must(record.status==='card_verified'&&record.refundStatus==='required'&&request.transaction===record.reference&&stamp(record.verifiedAt)&&requestedAt>=record.verifiedAt,'Refund lacks verified original card payment.');
 if(monthly)must(record.status==='monthly_pending'&&record.refundStatus==='processed'&&stamp(record.refundProcessedAt)&&stamp(record.monthlyDueAt)&&record.monthlyRequestedAt===requestedAt&&audit?.sellerUid===session.uid&&audit.status==='approved'&&audit.reviewedBy===session.reviewer&&audit.submissionId===session.submission&&audit.reviewedAt===record.monthlyDueAt&&audit.reviewedAt>=record.refundProcessedAt&&requestedAt>=audit.reviewedAt,'Monthly request lacks persisted review/refund/lease evidence.');
 return {kind,referenceSha256:sha(ref),requestAt:requestedAt,consentAt:record.consentAt||null,verifiedAt:record.verifiedAt||null,refundProcessedAt:record.refundProcessedAt||null,reviewedAt:monthly?audit.reviewedAt:null,monthlyDueAt:monthly?record.monthlyDueAt:null,monthlyRequestedAt:monthly?record.monthlyRequestedAt:null,recordedBeforeProvider:true};
}
function providerCategory(message){
 const m=typeof message==='string'?message:'';
 if(/transaction (reference )?(not found|could not be found)|no transaction could be found/i.test(m))return 'REFERENCE_NOT_FOUND';
 if(/invalid.*(api key|secret key)|unauthenticated|unauthorized|invalid key/i.test(m))return 'KEY_OR_AUTHENTICATION';
 if(/invalid email|email address.*invalid|email.*not allowed|email.*not valid/i.test(m))return 'EMAIL_REJECTED';
 if(/duplicate.*reference/i.test(m))return 'DUPLICATE_REFERENCE';
 if(/merchant.*(disabled|invalid)|invalid merchant/i.test(m))return 'MERCHANT_CONFIGURATION';
 if(/currency|amount|channel/i.test(m))return 'PAYMENT_CONFIGURATION';
 if(/timeout|timed out|session.*expired/i.test(m))return 'TIMEOUT_OR_EXPIRED';
 return 'UNCLASSIFIED_PROVIDER_RESPONSE';
}
async function inspectOriginal(j,r,send=fetch){
 must(!j.closed&&r?.uid===j.uid&&r.environment==='test'&&r.email?.toLowerCase()===j.email&&r.status==='verification_pending'&&/^TZL-[a-f0-9]{32}$/.test(r.reference)&&j.dispatches?.verification?.referenceSha256===sha(r.reference)&&j.dispatches.verification.requestAt===r.checkoutDispatchAt&&!j.dispatches.refund&&!j.dispatches.monthly,'Original verification-only checkpoint required.');
 const out={status:'ORIGINAL_TEST_VERIFICATION_READ_ONLY',localLeasePersisted:true,localCheckoutUrlSaved:typeof r.checkoutUrl==='string'&&r.checkoutUrl.length>0,providerHttpStatus:null,providerCategory:null,providerTransactionStatus:null,providerIdentityMatches:false,providerLookupConfirmed:false,productionWrites:0,providerPosts:0,newCharges:0,newRefunds:0};
 let response;
 try{response=await send('https://api.paystack.co/transaction/verify/'+encodeURIComponent(r.reference),{method:'GET',headers:{Authorization:'Bearer '+process.env.TEYZA_LISTING_PAYSTACK_TEST_KEY},redirect:'error',signal:AbortSignal.timeout(30000)});}
 catch(e){out.providerCategory=['TimeoutError','AbortError'].includes(e?.name)?'LOOKUP_TIMEOUT':'LOOKUP_NETWORK_ERROR';return out;}
 out.providerHttpStatus=response.status;
 let body;try{body=await response.json();}catch{out.providerCategory='NON_JSON_RESPONSE';return out;}
 if(!response.ok||body?.status!==true||!body.data){
  out.providerCategory=providerCategory(body?.message);
  if(response.status===401||response.status===403)out.providerCategory='KEY_OR_AUTHENTICATION';
  if(response.status>=500)out.providerCategory='PROVIDER_SERVER_ERROR';
  return out;
 }
 const t=body.data;let meta=t.metadata;try{if(typeof meta==='string')meta=JSON.parse(meta);}catch{meta=null;}
 out.providerLookupConfirmed=true;
 out.providerTransactionStatus=['success','failed','abandoned','pending','ongoing','processing','queued','reversed'].includes(t.status)?t.status:'UNKNOWN';
 out.providerIdentityMatches=t.reference===r.reference&&t.domain==='test'&&t.amount===1000&&t.currency==='ZAR'&&t.customer?.email?.toLowerCase()===j.email&&meta?.ownerUid===j.uid&&meta.planId===L.PLAN&&meta.purpose===L.PURPOSE.verify;
 out.providerCategory=out.providerIdentityMatches?'EXACT_TEST_TRANSACTION_FOUND':'PROVIDER_IDENTITY_NOT_CONFIRMED';
 return out;
}
function replacementEligible(j,r,result){
 return j?.version===1&&!j.closed&&r?.uid===j.uid&&r.status==='verification_pending'&&r.environment==='test'&&!r.checkoutUrl&&!r.verifiedAt&&!r.verificationTransactionId&&!r.refundDispatchAt&&!r.monthlyDispatchAt&&!r.cancelledAt&&!!j.dispatches?.verification&&!j.dispatches.refund&&!j.dispatches.monthly&&result?.status==='ORIGINAL_TEST_VERIFICATION_READ_ONLY'&&result.localLeasePersisted===true&&result.localCheckoutUrlSaved===false&&[400,404].includes(result.providerHttpStatus)&&result.providerCategory==='REFERENCE_NOT_FOUND'&&result.providerLookupConfirmed===false&&result.providerPosts===0;
}
async function captureProviderResponse(response){
 const result={httpStatus:Number.isInteger(response?.status)?response.status:null,category:'UNCLASSIFIED_PROVIDER_RESPONSE'};
 let body;try{body=await response.clone().json();}catch{result.category='NON_JSON_RESPONSE';return result;}
 if(response.ok&&body?.status===true&&body.data!=null)result.category='PROVIDER_ACCEPTED_RESPONSE';
 else if(response.status===401||response.status===403)result.category='KEY_OR_AUTHENTICATION';
 else if(response.status>=500)result.category='PROVIDER_SERVER_ERROR';
 else result.category=providerCategory(body?.message);
 return result;
}
// Read both documented refund query indexes. Never reconcile or POST here.
async function inspectRefund(j,r,send=fetch){
 must(!j.closed&&r?.uid===j.uid&&r.environment==='test'&&r.email?.toLowerCase()===j.email&&r.status==='card_verified'&&['required','processed'].includes(r.refundStatus)&&/^TZL-[a-f0-9]{32}$/.test(r.reference)&&/^TZLR-[a-f0-9]{32}$/.test(r.refundReference)&&stamp(r.verificationTransactionId)&&stamp(r.refundDispatchAt)&&j.dispatches?.verification?.referenceSha256===sha(r.reference)&&j.dispatches?.refund?.referenceSha256===sha(r.refundReference)&&j.dispatches.refund.requestAt===r.refundDispatchAt&&!j.dispatches.monthly,'Original refund-only TEST checkpoint required.');
 async function lookup(param,value){
  const u=new URL('https://api.paystack.co/refund');u.searchParams.set(param,String(value));
  let response;
  try{response=await send(u.href,{method:'GET',headers:{Authorization:'Bearer '+process.env.TEYZA_LISTING_PAYSTACK_TEST_KEY},redirect:'error',signal:AbortSignal.timeout(30000)});}
  catch(e){return {httpStatus:null,category:['TimeoutError','AbortError'].includes(e?.name)?'LOOKUP_TIMEOUT':'LOOKUP_NETWORK_ERROR',rows:null};}
  let body;try{body=await response.json();}catch{return {httpStatus:response.status,category:'NON_JSON_RESPONSE',rows:null};}
  if(!response.ok||body?.status!==true||!Array.isArray(body.data))return {httpStatus:response.status,category:response.status===401||response.status===403?'KEY_OR_AUTHENTICATION':response.status>=500?'PROVIDER_SERVER_ERROR':providerCategory(body?.message),rows:null};
  const statuses=['pending','processing','processed','failed','needs-attention'];
  return {httpStatus:response.status,category:'LOOKUP_OK',rows:body.data.map(f=>{
   const tx=typeof f?.transaction==='object'?f.transaction?.id:f?.transaction;
   return {referenceMatches:f?.reference===r.refundReference,transactionMatches:tx===r.verificationTransactionId,environmentMatches:f?.domain==='test',amountMatches:f?.amount===L.VERIFY,currencyMatches:f?.currency===L.CURRENCY,status:statuses.includes(f?.status)?f.status:'UNKNOWN'};
  })};
 }
 const [byReference,byTransaction]=await Promise.all([lookup('reference',r.refundReference),lookup('transaction',r.verificationTransactionId)]);
 const exact=f=>f.referenceMatches&&f.transactionMatches&&f.environmentMatches&&f.amountMatches&&f.currencyMatches;
 const rows=byReference.rows;
 const match=Array.isArray(rows)&&rows.length===1&&exact(rows[0]);
 return {status:'ORIGINAL_TEST_REFUND_READ_ONLY',localRefundStatus:r.refundStatus,refundLeasePersisted:true,byReference,byTransaction,exactProviderRefundConfirmed:!!match,providerRefundStatus:match?rows[0].status:null,readyForNormalReconciliation:!!match&&rows[0].status==='processed',productionWrites:0,providerPosts:0,newRefunds:0,newCharges:0};
}
async function main(){
 const mode=process.argv[2];
 must(process.argv.length===3&&['--start-new-test','--refresh-test','--approve-and-charge-test','--finish-test','--inspect-test','--inspect-refund','--replace-uninitialised-test'].includes(mode),'Choose the explicit isolated TEST phase.');
 verifyEnvironment(process.env);
 fs.mkdirSync(DIR,{recursive:true});
 let lock,app,db;
 try{
  lock=fs.openSync(LOCK,'wx',0o600);
  const replacing=mode==='--replace-uninitialised-test',first=mode==='--start-new-test'||replacing;
  must(mode==='--start-new-test'?!fs.existsSync(J):fs.existsSync(J),mode==='--start-new-test'?'Existing session: do not create another test.':'No original local test journal.');
  let j=mode==='--start-new-test'?createSession():JSON.parse(fs.readFileSync(J,'utf8'));must(validSession(j),'Original isolated session journal invalid.');
  const {initializeApp}=serviceRequire('firebase-admin/app');
  const {getFirestore}=serviceRequire('firebase-admin/firestore');
  app=initializeApp({projectId:PROJECT},'teyza-listing-durable-test');
  db=getFirestore(app);db.settings({host:HOST,ssl:false});
  const doc=p=>db.doc(p),read=async p=>{const x=await doc(p).get();return x.exists?x.data():null;};
  let retired=null;
  if(replacing){
   const originalRaw=fs.readFileSync(J);
   const oldRecord=await read(E.ROOT+'/'+j.uid),oldMarker=await read('teyzaIsolatedTestSessions/'+j.uid),oldControl=await read(E.CONTROL);
   const bill=await db.collection(E.ROOT).limit(2).get(),refs=await db.collection(E.REFS).limit(2).get();
   must(oldMarker?.uid===j.uid&&oldMarker.project===PROJECT&&oldMarker.createdAt===j.createdAt&&oldMarker.synthetic===true&&oldControl?.syntheticTestOnly===true&&oldControl.environment==='test'&&oldControl.allowedUids?.length===1&&oldControl.allowedUids[0]===j.uid&&bill.size===1&&bill.docs[0].id===j.uid&&refs.size===1&&refs.docs[0].id===oldRecord?.reference&&refs.docs[0].data().uid===j.uid&&refs.docs[0].data().environment==='test'&&refs.docs[0].data().kind==='verification','Original isolated emulator checkpoint differs.');
   const result=await inspectOriginal(j,oldRecord);must(replacementEligible(j,oldRecord,result),'Replacement refused: original provider state is not conclusively absent from verification lookup or the session is ineligible.');
   must(validOperatorEmail(process.env.TEYZA_LISTING_TEST_EMAIL),'Supply an operator-controlled email for the fresh TEST customer.');
   must(process.stdin.isTTY,'Interactive TEST dashboard confirmation required.');
   console.log('Original TEST reference (for local dashboard search only): '+oldRecord.reference);
   const rl=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
   let answer;try{answer=await rl.question('In the same Paystack TEST integration, search this exact reference. If no transaction or checkout exists and no test card was submitted, type NO TEST TRANSACTION: ');}finally{rl.close();}
   must(answer.trim()==='NO TEST TRANSACTION','Dashboard confirmation not supplied; no replacement created.');
   const again=await inspectOriginal(j,await read(E.ROOT+'/'+j.uid));must(replacementEligible(j,await read(E.ROOT+'/'+j.uid),again),'Original reference changed after dashboard review.');
   const archived=path.join(DIR,'uninitialised-'+sha(oldRecord.reference).slice(0,24)+'.json');
   fs.writeFileSync(archived,originalRaw,{flag:'wx',mode:0o600,flush:true});
   retired={uid:j.uid,record:oldRecord,marker:oldMarker,control:oldControl,reference:oldRecord.reference};
   j=createSession(Date.now(),process.env.TEYZA_LISTING_TEST_EMAIL);
   j.replacementOf=sha(oldRecord.reference);j.previousJournal=path.basename(archived);j.previousLookup=again;j.dashboardConfirmedAt=Date.now();
   must(validSession(j),'Replacement session invalid.');
   writeJournal(j);
   console.log('ORIGINAL_UNINITIALISED_TEST_SESSION_ARCHIVED');
  }
  const account='teyzaSellerAccounts/'+j.uid,setup='teyzaSellerOnboarding/'+j.uid,verification='teyzaMobileVerification/'+j.uid,audit='teyzaSellerReviewAudit/'+j.submission,record=E.ROOT+'/'+j.uid,marker='teyzaIsolatedTestSessions/'+j.uid;
  if(first){
   // Record the unique session before any provider request. Never replace it
   // even if the emulator or terminal crashes.
   if(!replacing){
    must(!(await read(E.CONTROL))&&(await db.collection(E.ROOT).limit(1).get()).empty&&(await db.collection(E.REFS).limit(1).get()).empty,'Dedicated fresh emulator namespace required.');
    writeJournal(j,true);
   }
   const t=j.createdAt;
   await db.runTransaction(async tx=>{
    const snapshots=await Promise.all([marker,account,setup,verification,audit,record,E.CONTROL].map(p=>tx.get(doc(p))));
    must(snapshots.slice(0,6).every(x=>!x.exists)&&snapshots[6].exists===replacing,'Isolated namespace not empty.');
    if(replacing){
     const [oldRecord,oldMarker,oldRef]=await Promise.all([E.ROOT+'/'+retired.uid,'teyzaIsolatedTestSessions/'+retired.uid,E.REFS+'/'+retired.reference].map(p=>tx.get(doc(p))));
     must(JSON.stringify(oldRecord.data())===JSON.stringify(retired.record)&&JSON.stringify(oldMarker.data())===JSON.stringify(retired.marker)&&JSON.stringify(snapshots[6].data())===JSON.stringify(retired.control)&&oldRef.data()?.uid===retired.uid&&oldRef.data()?.environment==='test','Original TEST session changed before isolated transition.');
    }
    tx.create(doc(marker),{uid:j.uid,project:PROJECT,createdAt:t,synthetic:true});
    tx.create(doc(account),{uid:j.uid,shopName:'Synthetic listing acceptance - not a real business',address:'Synthetic test address',category:'spaza',approvalStatus:'pending',createdAt:t});
    tx.create(doc(setup),{requiredVersion:2,completedAt:t,selfieSubmissionId:j.submission});
    tx.create(doc(verification),{ownerUid:j.uid,submissionId:j.submission,status:'pending_review'});
    const nextControl={enabled:true,workerEnabled:true,environment:'test',termsVersion:L.TERMS,catalogPublished:true,termsPublished:true,providerAccepted:true,storePolicyReviewed:true,enrollmentNotBefore:t,allowedUids:[j.uid],syntheticTestOnly:true};
    if(replacing)tx.set(doc(E.CONTROL),nextControl);else tx.create(doc(E.CONTROL),nextControl);
   });
  }
  const m=await read(marker),control=await read(E.CONTROL);
  must(m?.uid===j.uid&&m.project===PROJECT&&m.createdAt===j.createdAt&&m.synthetic===true&&control?.syntheticTestOnly===true&&control.environment==='test'&&control.allowedUids?.length===1&&control.allowedUids[0]===j.uid,'Original emulator session missing or changed; do not start over or repeat a payment.');
  if(mode==='--inspect-refund'){
   console.log(JSON.stringify(await inspectRefund(j,await read(record)),null,2));return;
  }
  if(mode==='--inspect-test'){
   const result=await inspectOriginal(j,await read(record));console.log(JSON.stringify(result,null,2));return;
  }
  const send=async(url,options)=>{
   verifyEnvironment(process.env);
   const u=new URL(url),method=options?.method;
   must(u.origin==='https://api.paystack.co'&&u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&options.headers?.Authorization==='Bearer '+process.env.TEYZA_LISTING_PAYSTACK_TEST_KEY&&options.redirect==='error','Unexpected provider connection.');
   const r=await read(record);must(r?.uid===j.uid&&r.environment==='test','Missing persisted isolated billing record.');
   if(method==='GET'){
    const pathOk=[r.reference,r.monthlyReference,r.lastPaidReference].filter(Boolean).some(ref=>u.pathname==='/transaction/verify/'+ref&&!u.search)||u.pathname==='/refund'&&u.searchParams.size===1&&u.searchParams.get('reference')===r.refundReference&&typeof r.refundReference==='string';
    must(pathOk,'Unexpected provider GET.');
   }else if(method==='POST'){
    must(!j.closed&&!u.search,'Test closed or unexpected provider query.');
    const kind={'/transaction/initialize':'verification','/refund':'refund','/transaction/charge_authorization':'monthly'}[u.pathname];
    must(kind&&!j.dispatches[kind],'Unknown or already attempted provider POST; no retry.');
    must(kind!=='verification'||first,'Verification cannot be restarted.');
    must(kind!=='monthly'||mode==='--approve-and-charge-test','Monthly TEST charge requires its own explicit phase.');
    const proof=proofForPost(kind,JSON.parse(options.body),r,await read(audit),j);
    j.dispatches[kind]=proof;writeJournal(j);
    console.log('PERSISTED_TEST_LEASE_VERIFIED '+kind);
   }else throw Error('Unexpected provider method.');
   let response;
   try{response=await fetch(u.href,options);}catch(e){
    console.log(JSON.stringify({providerMethod:method,category:['TimeoutError','AbortError'].includes(e?.name)?'PROVIDER_TIMEOUT':'PROVIDER_NETWORK_ERROR'}));
    throw e;
   }
   if(method==='POST'||!response.ok)console.log(JSON.stringify({providerMethod:method,providerOperation:u.pathname==='/transaction/initialize'?'verification':u.pathname==='/refund'?'refund':u.pathname==='/transaction/charge_authorization'?'monthly':'verification_read',...await captureProviderResponse(response)}));
   return response;
  };
  const make=clock=>E.createEnhancedListing({db,clock,getSecret:()=>process.env.TEYZA_LISTING_PAYSTACK_TEST_KEY,getProjectId:()=>PROJECT,getAuthUser:async uid=>uid===j.uid?{uid,email:j.email,emailVerified:true}:null,send,refresh:async()=>{throw Error('TEST must never project live paid entitlement');}});
  const engine=make(Date.now),owner={uid:j.uid};
  if(first){
   must(!await read(record),'Existing original verification record.');
   const result=await engine.execute(owner,'enhanced_listing_checkout',{checkoutChannel:'web',consent});
   console.log('TEST_CHECKOUT_OPEN_LOCALLY_DO_NOT_SHARE_URL');
   console.log(result.checkoutUrl);
  }else if(!j.closed){
   must(await read(record),'Original billing lease missing; no replacement payment allowed.');
   // May request the original test refund once after verifying the test card.
   await engine.reconcile(j.uid);
   if(mode==='--approve-and-charge-test'){
    let r=await read(record);
    must(r?.refundStatus==='processed'&&stamp(r.refundProcessedAt)&&!r.reviewRequired&&r.authorizationCode,'Wait for exact processed TEST refund and reusable card proof.');
    if(r.status==='card_verified'&&!j.dispatches.monthly){
     await db.runTransaction(async tx=>{
      const [a,v,review,billing]=await Promise.all([account,verification,audit,record].map(p=>tx.get(doc(p))));
      const t=Date.now(),b=billing.data(),prior=review.data();
      must(b?.status==='card_verified'&&b.refundStatus==='processed'&&!b.monthlyDispatchAt&&t>=b.refundProcessedAt,'Unexpected original monthly billing state.');
      if(review.exists){
       must(a.data()?.approvalStatus==='approved'&&v.data()?.status==='approved'&&v.data()?.reviewedBy===j.reviewer&&v.data()?.reviewedAt===prior?.reviewedAt&&prior?.sellerUid===j.uid&&prior?.submissionId===j.submission&&prior?.reviewedBy===j.reviewer&&prior?.syntheticTestOnly===true&&prior?.status==='approved'&&stamp(prior.reviewedAt)&&prior.reviewedAt>=b.refundProcessedAt,'Existing synthetic review differs.');
       return;
      }
      must(a.data()?.approvalStatus==='pending'&&v.data()?.status==='pending_review','Unexpected synthetic review state.');
      tx.update(doc(account),{approvalStatus:'approved'});
      const vdata={ownerUid:j.uid,submissionId:j.submission,status:'approved',reviewedBy:j.reviewer,reviewedAt:t};
      tx.set(doc(verification),vdata);
      tx.create(doc(audit),{sellerUid:j.uid,submissionId:j.submission,status:'approved',reviewedBy:j.reviewer,reviewedAt:t,syntheticTestOnly:true});
     });
     await engine.chargeDue(j.uid);
    }else must(['monthly_pending','active'].includes(r.status),'Unexpected original monthly test state.');
   }
   if(mode==='--finish-test'){
    const r=await read(record),review=await read(audit),a=await read(account),v=j.dispatches.verification,f=j.dispatches.refund,p=j.dispatches.monthly;
    must(r?.status==='active'&&r.environment==='test'&&r.refundStatus==='processed'&&r.reviewRequired!==true&&v?.recordedBeforeProvider&&f?.recordedBeforeProvider&&p?.recordedBeforeProvider&&v.referenceSha256===sha(r.reference)&&f.referenceSha256===sha(r.refundReference)&&p.referenceSha256===sha(r.lastPaidReference)&&review?.reviewedAt===p.reviewedAt&&review.syntheticTestOnly===true&&r.monthlyDispatchAt===p.monthlyRequestedAt&&r.lastPaidAt>=Math.floor(p.monthlyRequestedAt/1000)*1000&&r.paidThrough===C.endAt(r.lastPaidAt,1)&&!a.enhancedListingPaidEntitlement,'Complete durable TEST provider proof not yet available.');
    must(!await engine.chargeDue(j.uid),'Unexpected immediate duplicate charge.');
    await engine.execute(owner,'enhanced_listing_cancel');
    must(!await make(()=>r.paidThrough+1000).chargeDue(j.uid),'Cancellation must stop renewal after expiry.');
    j.closed=true;j.acceptance={status:'DURABLE_LISTING_TEST_ACCEPTANCE_VERIFIED',environment:'test',syntheticReview:true,verificationPersisted:true,refundProcessed:true,approvalPersisted:true,monthlyLeasePersisted:true,monthlyPaymentVerified:true,duplicateBlocked:true,cancellationVerified:true,noLiveEntitlement:true,providerPosts:Object.keys(j.dispatches).length,productionWrites:0,livePayments:0,storePolicyAccepted:false,completedAt:new Date().toISOString()};
    writeJournal(j);
   }
  }
  const r=await read(record);
  if(j.closed)console.log(JSON.stringify(j.acceptance,null,2));
  else console.log(JSON.stringify({status:'ISOLATED_TEST_IN_PROGRESS',billingStatus:r?.status||null,refundStatus:r?.refundStatus||null,reviewRequired:r?.reviewRequired===true,verificationLease:!!j.dispatches.verification,refundLease:!!j.dispatches.refund,monthlyLease:!!j.dispatches.monthly,productionWrites:0,livePayments:0},null,2));
 }finally{
  try{if(db)await db.terminate();if(app){const {deleteApp}=serviceRequire('firebase-admin/app');await deleteApp(app);}}
  finally{if(lock!==undefined){fs.closeSync(lock);fs.unlinkSync(LOCK);}}
 }
}
module.exports={verifyEnvironment,createSession,validSession,proofForPost,providerCategory,inspectOriginal,validOperatorEmail,replacementEligible,captureProviderResponse,inspectRefund};
if(require.main===module)main().catch(e=>{console.error('Isolated test stopped. Preserve session and emulator. Do not repeat any provider POST. Error category: '+(typeof e?.code==='string'&&/^[A-Z_0-9-]{1,60}$/.test(e.code)?e.code:e?.status?'ENGINE_'+e.status:'CHECK_FAILED'));process.exitCode=1;});
