'use strict';
const crypto=require('node:crypto'),D=require('./domain'),{recentAdmin}=require('./seller-experience'),P=require('./publication'),BillingOverview=require('./billing-overview'),Directory=require('./business-directory');
const Acquisition=require('./business-acquisition'),Work=require('./nbc-work-routing'),N=require('./nbc-management'),Wa=require('./nbc-whatsapp-inbox');
const {requireAcquisitionSession}=require('./admin-session');
const actions=new Set([...Acquisition.actions,...Work.actions,...Wa.actions,'ops_sellers','ops_map_shops','ops_whatsapp_status','ops_seller_profile','ops_seller_detail','ops_catalogue_queue','ops_catalogue_publish','ops_complimentary_access','ops_complimentary_revoke','ops_invoice','ops_payment','ops_payment_reverse','ops_finance_queue','ops_finance_decide','ops_whatsapp_support_inbox','ops_support_list','ops_support_create','ops_support_update','ops_support_detail','seller_billing_statement','seller_billing_overview','seller_support_create','seller_support_list','seller_support_open','seller_support_thread','seller_support_message','ops_support_reply','ops_support_thread']);
const PRICE=9900;
const WHATSAPP_SAMPLE_LIMIT=100;
const WHATSAPP_RECEIPT_SOURCE='meta_whatsapp_signed_webhook';
const whatsappQueueStates=new Set(['queued','sending','accepted','skipped','configuration_required','needs_review']);
const whatsappReceiptStates=new Set(['sent','delivered','read','failed']);
const whatsappReasons=new Set(['before_general_rollout','approval_or_consent_changed','phone_not_verified',
 'approved_template_parameters_missing','provider_response','delivery_uncertain']);
const safeTime=value=>Number.isSafeInteger(value)&&value>0?value:null;
const safeProviderCode=value=>Number.isSafeInteger(value)&&value>0&&value<=2147483647?value:null;
function whatsappDelivery(entry){
 if(entry?.status==='accepted'&&entry.deliveryStatusSource===WHATSAPP_RECEIPT_SOURCE&&
    whatsappReceiptStates.has(entry.deliveryStatus))return entry.deliveryStatus;
 if(entry?.status==='accepted')return 'awaiting_receipt';
 if(entry?.status==='sending'||entry?.reason==='delivery_uncertain')return 'uncertain';
 return 'not_sent';
}
function whatsappWelcomeView(uid,account,verification,preferences,outbox){
 const ownedPreferences=preferences?.ownerUid===uid?preferences:null;
 const currentConsent=ownedPreferences?.optedIn===true?
  ownedPreferences.phone===account.phone?'opted_in':'phone_changed':
  ownedPreferences?'opted_out':'not_recorded';
 const currentSubmission=verification?.ownerUid===uid&&
  typeof verification.submissionId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(verification.submissionId);
 const ownedEntry=currentSubmission&&outbox?.sellerUid===uid&&
  outbox.submissionId===verification.submissionId?outbox:null;
 const queueStatus=ownedEntry?(whatsappQueueStates.has(ownedEntry.status)?ownedEntry.status:'unknown'):
  outbox?'unavailable':'not_queued';
 const deliveryStatus=ownedEntry?whatsappDelivery(ownedEntry):'not_sent';
 const matchedReceipt=whatsappReceiptStates.has(deliveryStatus);
 return {scope:'current_verification_submission',currentConsent,queueStatus,deliveryStatus,
  deliveryConfirmed:['delivered','read'].includes(deliveryStatus),
  receiptSource:matchedReceipt?WHATSAPP_RECEIPT_SOURCE:null,
  queuedAt:safeTime(ownedEntry?.createdAt),acceptedAt:safeTime(ownedEntry?.acceptedAt),
  receiptAt:matchedReceipt?safeTime(ownedEntry.deliveryStatusAt):null,
  providerTimestamp:matchedReceipt?safeTime(ownedEntry.deliveryProviderTimestamp):null,
  reason:whatsappReasons.has(ownedEntry?.reason)?ownedEntry.reason:null,
  providerErrorCode:safeProviderCode(ownedEntry?.providerErrorCode),
  deliveryErrorCode:deliveryStatus==='failed'?safeProviderCode(ownedEntry?.deliveryErrorCode):null};
}
// Support agents are restricted to the WhatsApp support queue and its
// authenticated seller/admin conversations. They cannot approve sellers,
// inspect documents, run payments or administer Firebase users.
const SUPPORT_AGENT_ACTIONS=new Set(['ops_whatsapp_support_inbox','ops_support_thread','ops_support_reply']);
function recentSupportAgent(auth,clock){
 if(auth.teyzaAdmin===true||auth.teyzaSupportAgent!==true||auth.email_verified!==true)
  D.fail(403,'Verified Teyza support-agent access is required.');
 if(auth.teyzaPhoneBootstrap===true)D.fail(401,'Sign in again before handling messages.');
 const age=clock()/1000-auth.auth_time;
 if(!Number.isFinite(age)||age< -60||age>300)
  D.fail(401,'Sign in again to renew your five-minute support session.');
}
const row=s=>({id:s.id,...s.data()});
function period(value){if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(value||''))D.fail(422,'Choose a billing month in YYYY-MM format.');return value;}
function amount(value){if(!Number.isSafeInteger(value)||value<=0||value>50000000)D.fail(422,'Enter a valid amount in cents.');return value;}
function statement(entries){let balance=0;return entries.sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id)).map(e=>({...e,balanceCents:balance+=(e.debitCents||0)-(e.creditCents||0)}));}
function financePath(value){if(!/^teyzaCreditEnquiries\/[A-Za-z0-9_-]{1,128}\/requests\/[A-Za-z0-9_-]{1,128}$/.test(value||''))D.fail(422,'Choose a valid stock finance request.');return value;}
function createOperations({db,clock=Date.now,rate,getPaystackMode=()=> 'test',getAuthUser=async()=>null,getAuthUserByEmail=async()=>null,synchronize=async()=>{}}){
 const doc=p=>db.doc(p),read=async p=>{const s=await doc(p).get();return s.exists?s.data():null;};
 const owner=async uid=>D.seller(await read('teyzaSellerAccounts/'+uid),uid);
 function audit(tx,auth,action,target,details){tx.set(doc('teyzaOperationsAudit/'+crypto.randomUUID()),{actorUid:auth.uid,action,target,details,createdAt:clock()});}
 async function ledger(uid){const rows=await db.collection('teyzaBilling/'+uid+'/entries').orderBy('createdAt','desc').limit(501).get();if(rows.docs.length>500)D.fail(422,'This account needs an archived statement export before it can be displayed in full.');return {entries:statement(rows.docs.map(row)),truncated:false};}
 const acquisition=Acquisition.createAcquisition({db,clock,getAuthUser}),work=Work.createWorkRouting({db,clock,getAuthUser}),wa=Wa.createNbcWhatsAppInbox({db,clock,getAuthUser});
 const growthTopics={advertising:'Advertise on Teyza',membership:'Teyza business membership'};
 const phoneDigest=phone=>crypto.createHash('sha256').update(phone).digest('hex');
 async function growthContact(ticket){
  const consent=ticket.growthCallback;
  if(!consent||!Object.hasOwn(growthTopics,consent.topic)||!Number.isSafeInteger(consent.requestedAt)||
    consent.requestedAt>clock()||clock()-consent.requestedAt>7*86400000)return null;
  const target=ticket.ownerUid;
  try{
   const [account,shop,user,pref]=await Promise.all([read('teyzaSellerAccounts/'+target),
    read('teyzaPublicShops/'+target),getAuthUser(target),read('teyzaWhatsAppPreferences/'+target)]);
   if(account?.uid!==target||account.approvalStatus!=='approved'||account.deletionPending===true||
    shop?.sellerUid!==target||shop.status!=='active')return null;
   if(pref?.optedIn===false&&(Number(pref.optedOutAt||0)>=consent.requestedAt||Number(pref.updatedAt||0)>=consent.requestedAt))return null;
   const phone=require('./onboarding').checkedPhone(user,account.phone);
   if(phoneDigest(phone)!==consent.phoneDigest)return null;
   return {topic:consent.topic,label:growthTopics[consent.topic],phone,requestedAt:consent.requestedAt};
  }catch(_){return null;}
 }

 async function execute(auth,action,data={}){
  const uid=D.id(auth.uid),self=action.startsWith('seller_');
  if(auth.teyzaAcquisitionAdmin===true)requireAcquisitionSession(auth,action,clock);
  else if(self){if(!auth.email_verified&&!auth.phone_number)D.fail(403,'Verify your email or phone first.');await owner(uid);}
  else if(auth.teyzaAdmin===true)recentAdmin(auth,clock);
  else if(SUPPORT_AGENT_ACTIONS.has(action))recentSupportAgent(auth,clock);
  else recentAdmin(auth,clock);
  const localityRequest=['ops_acquisition_localities','ops_acquisition_locality_browse'].includes(action);
  await rate(uid,action==='ops_acquisition_command_page'?'acquisition-report':localityRequest?'acquisition-localities':'operations',localityRequest?20:60,60000);
  if(Acquisition.actions.has(action))return acquisition.execute(auth,action,data);
  if(Wa.actions.has(action))return wa.execute(auth,action,data);
  if(Work.actions.has(action)&&action!=='ops_acquisition_nbc_reply')return work.execute(auth,action,data);
  // Historical entries remain available in statements. Manual receipts may
  // never activate membership now that Paystack verifies all new charges.
  if(['ops_invoice','ops_payment','ops_payment_reverse'].includes(action))
    D.fail(410,'Manual mandate invoices and receipt activation are retired. Use Paystack checkout and verified transactions.');
  if(action==='seller_billing_overview'){
    // Bound solely to the authenticated Firebase UID; never accept sellerUid/email.
    const account=await owner(uid);
    const [bill,history]=await Promise.all([
      read('teyzaBilling/'+uid),
      db.collection('teyzaPaystackPayments').where('ownerUid','==',uid).limit(101).get()
    ]);
    const entries=history.docs.filter(row=>row.data().ownerUid===uid)
      .map(row=>({reference:row.id,...row.data()}));
    return {...BillingOverview.summarize(uid,account,bill,entries,clock()),
      historyTruncated:history.docs.length>100};
  }
  if(action==='ops_complimentary_revoke'){
    const target=D.id(data.sellerUid);
    if(target===uid)D.fail(403,'Another administrator must review your shop access.');
    const reason=D.text(data.reason,'reason for revoking complimentary access',250);
    if(reason.length<15||data.confirmed!==true)
      D.fail(422,'Confirm the revocation and enter a reason of at least 15 characters.');
    const stamp=clock();
    await db.runTransaction(async tx=>{
      const billRef=doc('teyzaBilling/'+target),old=await tx.get(billRef);
      const saved=old.exists?old.data():null;
      if(!saved||saved.ownerUid!==target||saved.adminComplimentaryStatus!=='active')
        D.fail(409,'There is no active complimentary access grant for this shop.');
      tx.update(billRef,{adminComplimentaryStatus:'revoked',
        adminComplimentaryRevokedAt:stamp,adminComplimentaryRevokedBy:uid,
        adminComplimentaryRevocationReason:reason,updatedAt:stamp});
      audit(tx,auth,'ops_complimentary_revoke',target,{grantId:saved.adminComplimentaryGrantId,
        reason,previousUntil:saved.adminComplimentaryUntil,noPaymentReversal:true});
    });
    await synchronize(target);
    return {revoked:true,noPaymentReversal:true};
  }
  if(action==='ops_complimentary_access'){
    const target=D.id(data.sellerUid),duration=Number(data.days);
    if(target===uid)D.fail(403,'Another administrator must grant access to your shop.');
    if(![7,14,30].includes(duration))D.fail(422,'Choose 7, 14 or 30 days of complimentary access.');
    if(data.confirmed!==true)D.fail(422,'Confirm this is complimentary access, not a Paystack payment.');
    const reason=D.text(data.reason,'complimentary access reason',250);
    if(reason.length<15)D.fail(422,'Provide a meaningful reason of at least 15 characters.');
    const account=await owner(target);
    if(account.approvalStatus!=='approved'||account.deletionPending===true)
      D.fail(409,'Verify and approve this shop before granting a temporary payment exception.');
    const previous=await read('teyzaBilling/'+target);
    const now=clock(),grantId=crypto.randomUUID(),until=now+duration*86400000;
    await db.runTransaction(async tx=>{
      const ref=doc('teyzaBilling/'+target),saved=await tx.get(ref);
      const current=saved.exists?saved.data():null;
      const accountSnap=await tx.get(doc('teyzaSellerAccounts/'+target));
      if(!accountSnap.exists||accountSnap.data().approvalStatus!=='approved')
        D.fail(409,'Shop approval changed. Refresh the seller record.');
      if(current?.ownerUid&&current.ownerUid!==target)D.fail(403,'Billing account does not match this seller.');
      if(P.complimentary(target,accountSnap.data(),current,now))
        D.fail(409,'A complimentary membership is already active; revoke it before issuing another.');
      tx.set(ref,{ownerUid:target,adminComplimentaryStatus:'active',
        adminComplimentaryUntil:until,adminComplimentaryBy:uid,
        adminComplimentaryReason:reason,adminComplimentaryGrantedAt:now,
        adminComplimentaryGrantId:grantId,updatedAt:now},{merge:true});
      audit(tx,auth,'ops_complimentary_access',target,{grantId,days:duration,until,reason,
        paystackCharge:false,doesNotProvePayment:true});
    });
    await synchronize(target);
    return {granted:true,grantId,until,paid:false,provider:'complimentary_admin'};
  }
  if(action==='ops_catalogue_publish'){
   const target=D.id(data.sellerUid),reason=D.text(data.reason,'publication review reason',250);
   if(target===uid)D.fail(403,'Another administrator must publish your shop products.');
   if(data.confirmed!==true||reason.length<15)
     D.fail(422,'Confirm publication and enter a reason of at least 15 characters.');
   const [account,setup,verification,shop,billing]=await Promise.all([
     read('teyzaSellerAccounts/'+target),read('teyzaSellerOnboarding/'+target),
     read('teyzaMobileVerification/'+target),read('teyzaPublicShops/'+target),read('teyzaBilling/'+target)]);
   if(account?.uid!==target)D.fail(404,'The seller account was not found.');
   if(account.category==='wholesale')D.fail(409,'Wholesalers are public shop listings only. No products may be published to shoppers.');
   if(!['spaza','retail'].includes(account.category))D.fail(409,'Choose a spaza shop or other business.');
   const state=P.state(target,account,setup||{},verification,shop,billing,clock());
   if(!state.canSell||shop?.status!=='active')
     D.fail(409,'Shop setup, seller verification and active paid or temporary selling access are required.');
   const result=await synchronize(target,{publishIntent:true});
   if(result.publication!=='live')D.fail(409,'Seller access changed. Refresh the shop before publishing.');
   await db.runTransaction(async tx=>{
     audit(tx,auth,action,target,{reason,publicProductCount:result.publicCount,noPaymentRecorded:true});
   });
   return {published:true,publicProductCount:result.publicCount,noPaymentRecorded:true};
  }
  if(action==='ops_catalogue_queue'){
    const result=await db.collection('teyzaCatalogueSubmissions')
      .where('status','==','pending_review').limit(50).get();
    const rows=await Promise.all(result.docs.map(async row=>{
      const target=row.id,submission=row.data();
      if(submission.ownerUid!==target)return null;
      const [account,billing]=await Promise.all([
        read('teyzaSellerAccounts/'+target),read('teyzaBilling/'+target)]);
      if(account?.uid!==target)return null;
      return {sellerUid:target,shopName:account.shopName||'Shop',
        ownerEmail:account.ownerEmail||'',approvalStatus:account.approvalStatus||'pending',
        productCount:Array.isArray(submission.products)?submission.products.length:0,
        submittedAt:submission.submittedAt||0,
        paidMembership:P.entitled(target,account,billing,clock()),
        complimentaryAccess:P.complimentary(target,account,billing,clock()),
        paymentStatus:billing?.status||'not_started'};
    }));
    return {submissions:rows.filter(Boolean),limited:result.docs.length===50};
  }
  if(action==='ops_whatsapp_support_inbox'){
   // Source of truth is private Firestore, not Meta dashboards or browser
   // storage. Only active, opted-in support handoffs are listed to agents.
   // This is a bounded query; each page is identified by document ID.
   const base=db.collection('teyzaSupportTickets').where('whatsAppActive','==',true).orderBy('__name__');
   const q=(data.after?base.startAfter(D.id(data.after)):base).limit(51);
   const result=await q.get(),page=result.docs.slice(0,50);
   const rows=page.filter(x=>x.data().source==='seller_admin_chat').map(x=>{
     const t=x.data();
     return {id:x.id,shopName:t.shopName||'Teyza business',
       status:t.status||'open',lastMessage:t.lastMessage||'Seller requested a consultant',
       lastMessageAt:t.lastMessageAt||t.updatedAt||t.createdAt||0,
       whatsAppLastInboundAt:t.whatsAppLastInboundAt||0,updatedAt:t.updatedAt||0,
       adminUnread:t.adminUnread||0,messageCount:t.messageCount||0};
   });
   rows.sort((a,b)=>b.lastMessageAt-a.lastMessageAt);
   return {tickets:rows,next:result.docs.length>50?page.at(-1).id:null};
  }
  if(action==='ops_whatsapp_status'){
    // Status only: never expose Meta bearer credentials or private phone numbers.
    const enabled=process.env.TEYZA_WHATSAPP_NOTIFICATIONS_ENABLED==='1';
    const fields={phoneNumberId:/^\d+$/.test(process.env.TEYZA_WHATSAPP_PHONE_NUMBER_ID||''),
      apiVersion:/^v\d+\.\d+$/.test(process.env.TEYZA_WHATSAPP_API_VERSION||''),
      templateName:process.env.TEYZA_WHATSAPP_TEMPLATE_NAME||'',
      language:process.env.TEYZA_WHATSAPP_TEMPLATE_LANGUAGE||'',
      headerImage:process.env.TEYZA_WHATSAPP_TEMPLATE_HEADER_IMAGE==='true',
      headerImageUrlConfigured:Boolean(process.env.TEYZA_WHATSAPP_TEMPLATE_HEADER_IMAGE_URL),
      bodyFields:process.env.TEYZA_WHATSAPP_TEMPLATE_BODY_FIELDS||''};
    const rows=await db.collection('teyzaWhatsAppApprovalOutbox').orderBy('__name__').limit(WHATSAPP_SAMPLE_LIMIT+1).get();
    const page=rows.docs.slice(0,WHATSAPP_SAMPLE_LIMIT),counts={};
    const deliveryCounts={sent:0,delivered:0,read:0,failed:0,awaiting_receipt:0,uncertain:0,not_sent:0};
    for(const row of page){const entry=row.data(),status=whatsappQueueStates.has(entry.status)?entry.status:'unknown';
      counts[status]=(counts[status]||0)+1;deliveryCounts[whatsappDelivery(entry)]++;}
    // Counts from a bounded, signed-webhook-only metadata collection.
    // Never expose provider IDs, recipient contacts, payloads or event documents.
    const webhookSample=await db.collection('teyzaWhatsAppWebhookEvents').orderBy('__name__').limit(WHATSAPP_SAMPLE_LIMIT+1).get();
    const webhookPage=webhookSample.docs.slice(0,WHATSAPP_SAMPLE_LIMIT);
    const webhookKinds={};
    for(const row of webhookPage){
      const event=row.data();
      if(!['status','inbound'].includes(event.kind))continue;
      const state=event.kind==='status'&&['sent','delivered','read','failed','deleted','played'].includes(event.eventType)
        ?event.eventType:event.kind;
      webhookKinds[state]=(webhookKinds[state]||0)+1;
    }
    return {enabled,configurationScope:'api_instance',workerRunningVerified:false,fields,counts,deliveryCounts,
      sampleLimit:WHATSAPP_SAMPLE_LIMIT,sampleOrder:'document_id',sampled:page.length,sampleLimited:rows.docs.length>WHATSAPP_SAMPLE_LIMIT,
      webhookEvents:{counts:webhookKinds,sampled:webhookPage.length,sampleLimited:webhookSample.docs.length>WHATSAPP_SAMPLE_LIMIT},
      tokenVerified:false,phoneSenderVerified:false,webhookVerified:false,
      warning:'Configuration is from this API instance; it does not verify the separate message worker. Signed webhook counts show stored events, not a current subscription check. Only matched signed delivery receipts confirm an individual welcome message; API acceptance alone does not.'};
  }
  if(action==='ops_map_shops'){
    // Read-only, bounded national inventory of published Teyza shops. This is
    // NOT a Google Places bulk export, nor a count of all South African shops.
    // Every page is separately protected by recentAdmin() and rate limits.
    const pageSize=75;
    let query=db.collection('teyzaPublicShops').orderBy('__name__').limit(pageSize+1);
    if(data.after)query=query.startAfter(D.id(data.after));
    const snapshot=await query.get(),page=snapshot.docs.slice(0,pageSize);
    const shops=page.flatMap(row=>{
      const p=row.data(),sellerUid=row.id;
      if(p.sellerUid!==sellerUid||p.status!=='active'||p.approvalStatus!=='approved'||p.identityVerified!==true||
         !['spaza','retail','wholesale'].includes(p.shopCategory)||!P.coordinates(p.latitude,p.longitude)||
         !P.freshCoordinates(p,clock()))return [];
      // Google-derived coordinates must not survive their 30-day expiry.
      const placeId=typeof p.googlePlaceId==='string'&&/^[A-Za-z0-9_-]{4,200}$/.test(p.googlePlaceId)?p.googlePlaceId:'';
      return [{sellerUid,name:String(p.name||'Unnamed shop').slice(0,140),
        category:p.shopCategory,latitude:p.latitude,longitude:p.longitude,
        city:String(p.city||'').slice(0,100),area:String(p.area||'').slice(0,120),
        googlePlaceId:placeId,source:placeId?'google_and_teyza':'teyza_only',
        verified:true}];
    });
    return {shops,next:snapshot.docs.length>pageSize?page.at(-1).id:null,
      pageSize,scope:'published_teyza_shops_only',googlePlacesCensus:false};
  }
  if(action==='ops_sellers'){
   let q=db.collection('teyzaSellerAccounts').orderBy('__name__').limit(31);if(data.after)q=q.startAfter(D.id(data.after));
   const result=await q.get(),rows=result.docs.slice(0,30);
   const directory=await Directory.visibleDirectory(rows.map(s=>({sellerUid:s.id,...s.data()})),getAuthUserByEmail);
   // Resolve subscription only for canonical, safely owned seller records.
   // Never merge paid states or approvals from another UID just because an email matches.
   const billing=await Promise.all(directory.map(s=>s.accountConflict?null:read('teyzaBilling/'+s.sellerUid)));
   return {sellers:directory.map((a,i)=>({
     sellerUid:a.sellerUid||'',shopName:a.shopName||'',ownerEmail:a.ownerEmail||'',
     phone:a.phone||'',address:a.address||'',category:a.category||'',
     approvalStatus:a.accountConflict?'identity_conflict':a.approvalStatus||'pending',
     accountConflict:a.accountConflict===true,
     conflictingSellerUids:a.accountConflict?a.conflictingSellerUids:undefined,
     subscription:a.accountConflict?'blocked':
       P.entitled(a.sellerUid,a,billing[i],clock())?'premium':
       P.complimentary(a.sellerUid,a,billing[i],clock())?'temporary_access':'free'
   })),next:result.docs.length>30?rows.at(-1).id:null};
  }
  if(action==='ops_seller_profile'){
   const target=D.id(data.sellerUid),account=await owner(target);
   // Small, read-only summary: do not load statements, payment history, draft
   // catalogues or sensitive evidence merely to open the business profile.
   const [billing,setup,verification,shop,location]=await Promise.all([
     read('teyzaBilling/'+target),read('teyzaSellerOnboarding/'+target),
     read('teyzaMobileVerification/'+target),read('teyzaPublicShops/'+target),
     read('teyzaShopLocations/'+target)
   ]);
   const publication=P.state(target,account,setup||{},verification,shop,billing,clock());
   const membershipPaid=P.entitled(target,account,billing,clock());
   const complimentaryAccess=P.complimentary(target,account,billing,clock());
   const pin=P.locationFor(target,account,location,shop,clock());
   return {
     partial:true,seller:{sellerUid:target,shopName:account.shopName||'Shop',
       ownerEmail:account.ownerEmail||'',phone:account.phone||'',address:account.address||'',
       approvalStatus:account.approvalStatus||'pending',listingPlan:account.listingPlan||'free'},
     businessAccount:{approvalStatus:account.approvalStatus||'pending',
       type:account.category==='wholesale'?'Wholesaler':account.category==='spaza'?'Spaza shop':'Business owner',
       isPublic:publication.live&&shop?.sellerUid===target&&shop?.status==='active'&&Boolean(pin),
       membershipStatus:membershipPaid?'premium':complimentaryAccess?'temporary_access':'free',
       verificationChecks:[],missingRequirements:[]},
     membershipPaid,complimentaryAccess,
     verification:{status:verification?.status||'not_submitted',phoneVerified:!!setup?.verifiedPhone},
     billing:{status:billing?.status||'not_started'},
     sellingStatus:{sellerApproved:publication.approved,shopSetupComplete:publication.ready,
       canSell:publication.canSell,shopStatus:shop?.status||'not_listed',savedDraftCount:null,
       publicProductCount:0},payments:[],entries:[],catalogue:{products:[],status:'unavailable'},
     paystackMode:getPaystackMode()==='live'?'live':'test'
   };
  }
  if(action==='ops_seller_detail'||action==='seller_billing_statement'){
   const target=self?uid:D.id(data.sellerUid),account=await owner(target);
   const [billing,books,setup,verification,identity,submission,shop,payments,payout,draftPage,location,front,authUser,whatsappPreferences]=await Promise.all([
     read('teyzaBilling/'+target),ledger(target),read('teyzaSellerOnboarding/'+target),
     read('teyzaMobileVerification/'+target),read('teyzaSellerIdentity/'+target),
     read('teyzaCatalogueSubmissions/'+target),read('teyzaPublicShops/'+target),
     self?Promise.resolve(null):db.collection('teyzaPaystackPayments')
       .where('ownerUid','==',target).limit(50).get(),read('teyzaSellerPayouts/'+target),
     self?Promise.resolve(null):db.collection('teyzaDraftProducts/'+target+'/items').limit(201).get(),read('teyzaShopLocations/'+target),
     read('teyzaShopFrontPhotos/'+target),getAuthUser(target).catch(()=>null),
     self?Promise.resolve(null):read('teyzaWhatsAppPreferences/'+target)]);
   const welcomeReference=!self&&verification?.ownerUid===target&&
     typeof verification.submissionId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(verification.submissionId)?verification.submissionId:null;
   const welcomeOutbox=welcomeReference?await read('teyzaWhatsAppApprovalOutbox/'+welcomeReference):null;
   const whatsappWelcome=!self?whatsappWelcomeView(target,account,verification,whatsappPreferences,welcomeOutbox):null;
   const membershipPaid=P.entitled(target,account,billing,clock());
   const publication=P.state(target,account,setup||{},verification,shop,billing,clock());
   // A stored product count is distinct from a shopper-visible public listing.
   // Location projection follows exactly the same consent and expiry rules as
   // the unauthenticated public directory endpoint.
   const pin=P.locationFor(target,account,location,shop,clock());
   const directoryEligible=publication.live&&shop?.sellerUid===target&&shop?.status==='active';
   const publicItems=directoryEligible&&P.eligible(target,account,billing,clock())&&
      account.category!=='wholesale'?(Array.isArray(shop?.products)?shop.products:[]):[];
   const locationHasChanged=location?.ownerUid===target&&!P.locationMatches(target,account,location);
   const locationPinExpired=location?.ownerUid===target&&
      P.locationMatches(target,account,location)&&!P.freshCoordinates(location,clock());
   const verifiedEmail=authUser?.emailVerified===true;
   let verifiedPhone=false;
   try{require('./onboarding').checkedPhone(authUser,account.phone);verifiedPhone=true;}catch(_){}
   const validIdentity=require('./onboarding').current(identity,target,clock);
   const validSelfie=verification?.ownerUid===target &&
     typeof verification.objectPath==='string'&&verification.expiresAt>clock();
   const validFront=require('./shop-front').valid(front,target);
   const validPin=Boolean(P.locationFor(target,account,location,null,clock()));
   const registration=setup?.requiredVersion===2?require('./onboarding').registrationProgress(target,
     {account,setup,identity,selfie:verification,user:authUser,front,location,shop},clock):null;
   const approvalChecks=[
     {id:'email',label:'Email verified',complete:verifiedEmail},
     {id:'phone',label:'Phone OTP verified',complete:verifiedPhone},
     {id:'identity',label:'Current ID/passport submitted',complete:validIdentity},
     {id:'selfie',label:'Current selfie submitted',complete:validSelfie},
     {id:'shop_front',label:'Shop-front photo submitted',complete:validFront},
     {id:'location',label:'Shop pin saved',complete:validPin},
     {id:'onboarding',label:'Registration completed',complete:registration?registration.submitted:Boolean(setup?.completedAt)}
   ];
   const paymentRows=(payments?.docs||[]).map(row=>({reference:row.id,
     kind:row.data().kind||'',status:row.data().status||'pending',
     amountCents:row.data().amountCents||0,createdAt:row.data().createdAt||0,
     verifiedAt:row.data().verifiedAt||null}))
     .sort((a,b)=>b.createdAt-a.createdAt).slice(0,20);
   const billingView={status:billing?.status||'not_started',
     paymentProvider:billing?.paymentProvider||'',renewalSetup:billing?.renewalSetup||'',
     paidUntil:billing?.paidUntil||null,lastReference:billing?.lastReference||null,
     introUsed:billing?.introUsed===true,standardMonthlyCents:9900};
   return {seller:{sellerUid:target,shopName:account.shopName,ownerEmail:account.ownerEmail||'',
     phone:account.phone||'',address:account.address||'',
     approvalStatus:account.approvalStatus,listingPlan:account.listingPlan||'free'},
     billing:billingView,paystackMode:getPaystackMode()==='live'?'live':'test',
     ...(!self?{whatsappWelcome}:{}),
     payout:payout?.ownerUid===target?{
       connected:!!payout.enabled,mode:payout.mode||'test',subaccountCode:payout.code||'',
       businessName:payout.businessName||'',percentageCharge:payout.percentageCharge||0
     }:null,
     businessAccount:{
       approvalStatus:account.approvalStatus||'pending',
       reviewStatus:verification?.status||'not_submitted',
       ...(registration?{registrationProgress:registration}:{}),
       verificationChecks:approvalChecks,
       missingRequirements:approvalChecks.filter(item=>!item.complete).map(item=>item.id),
       isPublic:directoryEligible&&Boolean(pin),
       type:account.category==='wholesale'?'Wholesaler':account.category==='spaza'?'Spaza shop':'Business owner',
       membershipStatus:membershipPaid?'premium':
         P.complimentary(target,account,billing,clock())?'temporary_access':'free',
       upgradeRequired:publication.approved&&publication.ready&&!membershipPaid,
       manualIdentityReviewRequired:account.approvalStatus!=='approved',
       accountLifecycle:account.approvalStatus==='approved'?
         directoryEligible?'shop_live':'approved_check_location':'verification_pending'
     },
     membershipPaid,complimentaryAccess:P.complimentary(target,account,billing,clock()),
     mandateAccessActive:P.mandateAccess(target,account,billing,clock()),
     mandateAccessKind:billing?.mandateAccessKind||null,
     mandateAccessUntil:P.mandateAccess(target,account,billing,clock())?billing.mandateAccessUntil:null,
     shopperVisibility:{
       directoryEligible,
       hasValidPin:Boolean(pin&&P.coordinates(pin.latitude,pin.longitude)),
       latitude:pin&&P.coordinates(pin.latitude,pin.longitude)?pin.latitude:null,
       longitude:pin&&P.coordinates(pin.latitude,pin.longitude)?pin.longitude:null,
       status:!directoryEligible?'seller_not_public':
         !pin?locationHasChanged?'address_changed':locationPinExpired?'pin_expired':'pin_missing':
         'location_ready',
       publicProductCount:publicItems.length,
       shopCategory:account.category||'',
       radiusMustUseShopperDeliveryAddress:true
     },
     sellingStatus:{sellerApproved:publication.approved,shopSetupComplete:publication.ready,
       sellingAccessActive:publication.hasListing,canSell:publication.canSell,
       shopStatus:shop?.status||'not_listed',
       publicProductCount:account.category!=='wholesale'&&publication.canSell&&shop?.status==='active'?
         (Array.isArray(shop.products)?shop.products.length:0):0,
       savedDraftCount:draftPage?draftPage.docs.filter(x=>x.data().ownerUid===target&&x.data().status==='draft').length:null,
       draftLimitReached:!!draftPage&&draftPage.docs.length>200,
       publicProductsAllowed:account.category!=='wholesale',
       approvalAccountStatus:account.approvalStatus||'pending',
       approvalVerificationStatus:verification?.status||'not_submitted'},
     complimentaryUntil:billing?.adminComplimentaryUntil||null,
     complimentaryReason:billing?.adminComplimentaryReason||null,
     canApproveCatalogue:P.state(target,account,setup||{},
       verification,shop,billing,clock()).canSell&&shop?.status==='active',
     catalogue:{
       status:P.state(target,account,setup||{},verification,shop,billing,clock()).canSell?'active':'waiting_for_access',
       products:Array.isArray(shop?.products)?shop.products.slice(0,200).map(p=>({
         id:p.id,name:p.name,category:p.category||'',stock:p.stock,
         priceCents:p.priceCents,imageUrl:p.imageUrl||''
       })):[]},
     payments:paymentRows,...books,
     verification:{status:verification?.status||'not_submitted',
       phoneVerified:!!setup?.verifiedPhone,completed:!!setup?.completedAt},
    documents:self?undefined:{
      identity:identity?.ownerUid===target?{
        available:typeof identity.objectPath==='string'&&identity.objectPath.startsWith('teyza-private/mobile-verification/'+target+'/')&&identity.expiresAt>clock(),
        evidenceId:identity.evidenceId||null,
        kind:identity.kind||'identity',submittedAt:identity.submittedAt||null,
        expired:!(identity.expiresAt>clock()),
      }:null,
      selfie:verification?.ownerUid===target?{
        available:typeof verification.objectPath==='string'&&verification.objectPath.startsWith('teyza-private/mobile-verification/')&&verification.expiresAt>clock(),
        submissionId:verification.submissionId||'legacy_'+verification.submittedAt,
        status:verification.status||'pending',submittedAt:verification.submittedAt||null,
        expired:!(verification.expiresAt>clock()),
      }:null,
    }};
  }
  if(action==='ops_invoice'){
   const target=D.id(data.sellerUid),month=period(data.period),consent=D.text(data.consentReference,'seller subscription consent reference',180);
   if(data.consentConfirmed!==true)D.fail(422,'Confirm the seller agreed to the R99 monthly subscription.');
   if(target===uid)D.fail(403,'Another administrator must manage your subscription.');
   return db.runTransaction(async tx=>{
    const account=await tx.get(doc('teyzaSellerAccounts/'+target)),ref=doc('teyzaBilling/'+target+'/entries/invoice_'+month),old=await tx.get(ref);
    const seller=D.seller(account.exists?account.data():null,target);if(seller.approvalStatus!=='approved')D.fail(409,'Approve the seller before invoicing a subscription.');
    if(old.exists)return {invoiceId:ref.id,alreadyCreated:true};
    tx.set(ref,{ownerUid:target,kind:'subscription_invoice',period:month,description:'Teyza monthly subscription — '+month,debitCents:PRICE,creditCents:0,paidCents:0,createdAt:clock(),createdBy:uid,consentReference:consent});
    tx.set(doc('teyzaBilling/'+target),{ownerUid:target,status:'invoiced',monthlyCents:PRICE,currency:'ZAR',latestPeriod:month,consentReference:consent,collectionMethod:'manual_receipt',updatedAt:clock()},{merge:true});
    audit(tx,auth,action,target,{period:month,amountCents:PRICE});return {invoiceId:ref.id,amountCents:PRICE};
   });
  }
  if(action==='ops_payment'){
   const target=D.id(data.sellerUid),month=period(data.period),cents=amount(data.amountCents),reference=D.text(data.reference,'verified bank or payment-provider receipt reference',180);
   if(data.receiptVerified!==true)D.fail(422,'Verify the payment receipt before recording it.');if(target===uid)D.fail(403,'Another administrator must record your payment.');
   const key=crypto.createHash('sha256').update(reference.trim().toUpperCase()).digest('hex');
   return db.runTransaction(async tx=>{
    const invoiceRef=doc('teyzaBilling/'+target+'/entries/invoice_'+month),receiptRef=doc('teyzaPaymentReceipts/'+key);
    const billingRef=doc('teyzaBilling/'+target);
    const [invoice,receipt,billing]=await Promise.all([tx.get(invoiceRef),tx.get(receiptRef),tx.get(billingRef)]);
    if(receipt.exists){const old=receipt.data();if(old.ownerUid===target&&old.period===month&&old.amountCents===cents&&!old.reversed)return {recorded:true,alreadyRecorded:true};D.fail(409,'That receipt reference has already been used.');}
    if(!invoice.exists||invoice.data().ownerUid!==target||invoice.data().kind!=='subscription_invoice')D.fail(409,'Create this month’s subscription invoice first.');
    const bill=invoice.data();if(cents>bill.debitCents-(bill.paidCents||0))D.fail(409,'Payment exceeds the invoice balance.');
    tx.set(doc('teyzaBilling/'+target+'/entries/payment_'+key),{ownerUid:target,kind:'payment',period:month,description:'Verified subscription payment',debitCents:0,creditCents:cents,reference,createdAt:clock(),createdBy:uid});
    tx.set(receiptRef,{ownerUid:target,period:month,amountCents:cents,reference,reversed:false,createdAt:clock()});
    tx.update(invoiceRef,{paidCents:(bill.paidCents||0)+cents});
    tx.set(billingRef,{lastPaymentAt:clock(),updatedAt:clock(),...(billing.exists&&billing.data().latestPeriod===month?{status:(bill.paidCents||0)+cents===bill.debitCents?'paid':'part_paid'}:{})},{merge:true});
    audit(tx,auth,action,target,{period:month,amountCents:cents,receiptId:key});return {recorded:true};
   });
  }
  if(action==='ops_payment_reverse'){
   const target=D.id(data.sellerUid),paymentId=D.id(data.paymentId),reason=D.text(data.reason,'correction reason',400);
   if(target===uid)D.fail(403,'Another administrator must correct your payment.');if(!/^payment_[a-f0-9]{64}$/.test(paymentId))D.fail(422,'Choose a payment entry.');
   return db.runTransaction(async tx=>{
    const ref=doc('teyzaBilling/'+target+'/entries/'+paymentId),payment=await tx.get(ref);if(!payment.exists||payment.data().ownerUid!==target)D.fail(404,'Payment not found.');
    const p=payment.data(),receiptRef=doc('teyzaPaymentReceipts/'+paymentId.slice(8)),receipt=await tx.get(receiptRef),invoiceRef=doc('teyzaBilling/'+target+'/entries/invoice_'+period(p.period)),invoice=await tx.get(invoiceRef);
    if(!receipt.exists||receipt.data().reversed)D.fail(409,'Payment is already corrected or its receipt is missing.');
    if(!invoice.exists||(invoice.data().paidCents||0)<p.creditCents)D.fail(409,'Invoice needs reconciliation before correction.');
    tx.set(doc('teyzaBilling/'+target+'/entries/reversal_'+paymentId),{ownerUid:target,kind:'payment_correction',period:p.period,description:reason,debitCents:p.creditCents,creditCents:0,createdAt:clock(),createdBy:uid});
    tx.set(doc('teyzaBilling/'+target),{status:'needs_reconciliation',updatedAt:clock()},{merge:true});tx.update(ref,{reversed:true});tx.update(receiptRef,{reversed:true});tx.update(invoiceRef,{paidCents:invoice.data().paidCents-p.creditCents});audit(tx,auth,action,target,{paymentId,reason});return {corrected:true};
   });
  }
  if(action==='ops_finance_queue'){
   let q=db.collectionGroup('requests').orderBy('__name__').limit(51);if(data.after){if(!/^[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/requests\/[A-Za-z0-9_-]+$/.test(data.after))D.fail(422,'Invalid finance queue cursor.');q=q.startAfter(data.after);}
   const found=await q.get(),page=found.docs.slice(0,50);
   return {requests:page.filter(s=>/^teyzaCreditEnquiries\/[^/]+\/requests\/[^/]+$/.test(s.ref.path)&&s.data().ownerUid===s.ref.path.split('/')[1]).map(s=>({id:s.id,path:s.ref.path,...s.data()})),next:found.docs.length>50?page.at(-1).ref.path:null};
  }
  if(action==='ops_finance_decide'){
   const path=financePath(data.path),target=path.split('/')[1],note=D.text(data.note,'finance review note',500),status=data.status;
   if(target===uid)D.fail(403,'Another administrator must review your application.');
   if(!['under_review','more_information','approved_in_principle','declined'].includes(status))D.fail(422,'Choose a finance review outcome.');
   if(data.expectedStatus===undefined)D.fail(422,'Refresh the application before reviewing.');
   const approved=status==='approved_in_principle'?amount(data.approvedAmountCents):0;
   if(status==='approved_in_principle'&&data.reviewConfirmed!==true)D.fail(422,'Confirm the manual stock finance review.');
   return db.runTransaction(async tx=>{
    const ref=doc(path),snap=await tx.get(ref),account=await tx.get(doc('teyzaSellerAccounts/'+target));
    if(!snap.exists||snap.data().ownerUid!==target)D.fail(404,'Finance request not found.');const old=snap.data();
    if(old.status!==data.expectedStatus)D.fail(409,'Another reviewer changed this request. Refresh before continuing.');
    if(['approved_in_principle','declined'].includes(old.status))D.fail(409,'This application already has a final review outcome.');
    if(approved&&(!account.exists||account.data().approvalStatus!=='approved'||old.consent!==true||approved>old.amountCents))D.fail(409,'Approval requires an approved seller, consent and an amount within the request.');
    tx.update(ref,{status,reviewNote:note,approvedAmountCents:approved,reviewedBy:uid,reviewedAt:clock(),disbursementStatus:'not_disbursed'});
    audit(tx,auth,action,target,{applicationId:snap.id,status,approvedAmountCents:approved,note});return {status,disbursementStatus:'not_disbursed'};
   });
  }
  // Direct, account-bound seller/admin support inbox. Never store card details,
  // accept payment proofs here, or use messages to grant an entitlement.
  // Support replies in store apps must not steer people to external checkout.
  if(action==='seller_support_open'){
   const ticketId='seller_'+uid,ref=doc('teyzaSupportTickets/'+ticketId);
   const account=await owner(uid);
   await db.runTransaction(async tx=>{
    const snap=await tx.get(ref);
    if(!snap.exists)tx.set(ref,{ownerUid:uid,subject:'Seller and business support',
     message:'',status:'open',priority:'normal',revision:0,
     createdBy:uid,createdAt:clock(),updatedAt:clock(),
     source:'seller_admin_chat',shopName:account.shopName||'Business',
     lastMessage:'',lastMessageAt:clock(),messageCount:0,sellerUnread:0,adminUnread:0});
    else if(snap.data().ownerUid!==uid)D.fail(403,'Support conversation belongs to another seller.');
   });
   return {ticketId};
  }
  if(['seller_support_thread','ops_support_thread'].includes(action)){
   const ticketId=self?'seller_'+uid:D.id(data.ticketId);
   const ticket=await read('teyzaSupportTickets/'+ticketId);
   if(!ticket||ticket.source!=='seller_admin_chat'||(self&&ticket.ownerUid!==uid)||
       (!self&&auth.teyzaAdmin!==true&&ticket.whatsAppActive!==true))
     D.fail(404,'Support conversation not found.');
   const rows=await db.collection('teyzaSupportTickets/'+ticketId+'/messages')
     .orderBy('sequence','desc').limit(60).get();
   // Only full Admin can obtain a fresh, seller-consented callback number.
   const callback=!self&&auth.teyzaAdmin===true?await growthContact(ticket):null;
   // Reading never changes seller approval, subscription or billing.
   return {ticket:{id:ticketId,ownerUid:ticket.ownerUid,shopName:ticket.shopName||'',
     subject:ticket.subject,status:ticket.status,updatedAt:ticket.updatedAt,
     ...(callback?{growthContact:callback}:{})},
     messages:rows.docs.map(row).reverse()};
  }
  if(['seller_support_message','ops_support_reply','ops_acquisition_nbc_reply'].includes(action)){
   const consultantReply=action==='ops_acquisition_nbc_reply';
   const ticketId=self?'seller_'+uid:D.id(data.ticketId);
   let raw=D.text(data.message,'support message',1000).trim(),growth=null,growthAccount=null;
   if(data.growthTopic!==undefined){
    if(!self||!Object.hasOwn(growthTopics,data.growthTopic)||typeof data.whatsappContactRequested!=='boolean')
     D.fail(422,'Choose a valid seller growth request and contact preference.');
    const [account,shop]=await Promise.all([owner(uid),read('teyzaPublicShops/'+uid)]);
    if(account.approvalStatus!=='approved'||account.deletionPending===true||shop?.sellerUid!==uid||shop.status!=='active')
     D.fail(403,'Your business must be approved and active to request this assistance.');
    growthAccount=account;
    growth={topic:data.growthTopic,whatsappContactRequested:data.whatsappContactRequested};
    raw='I would like assistance with '+growthTopics[growth.topic]+'.';
    if(growth.whatsappContactRequested){
     const phone=require('./onboarding').checkedPhone(await getAuthUser(uid),account.phone);
     growth.phoneDigest=phoneDigest(phone);
     raw+=' I request a WhatsApp callback on my verified business number about this enquiry.';
    }else raw+=' Please reply in the Teyza app.';
   }else if(data.whatsappContactRequested!==undefined){
    D.fail(422,'Contact preference must belong to a growth enquiry.');
   }
   if(raw.length<2)D.fail(422,'Write a support message before sending.');
   // An in-app admin conversation cannot become a disguised web-payment CTA.
   if(!self&&(/https?:\/\//i.test(raw)||/www\./i.test(raw)||/paystack\.com/i.test(raw)||/teyza\.co\.za\/pay/i.test(raw)))
     D.fail(422,'Do not send external links through in-app seller support.');
   const messageId=growth?'growth_'+growth.topic+'_'+(growth.whatsappContactRequested?'wa':'app')+'_'+Math.floor(clock()/86400000):D.id(data.messageId);
   await rate(uid,'seller-support-message',12,60000);
   await db.runTransaction(async tx=>{
    const ref=doc('teyzaSupportTickets/'+ticketId),snap=await tx.get(ref);
    const allocated=consultantReply?await work.authorizeTicket(auth,ticketId,tx):null;
    if(!snap.exists||snap.data().source!=='seller_admin_chat'||
       (self&&snap.data().ownerUid!==uid)||
       (!self&&!consultantReply&&auth.teyzaAdmin!==true&&snap.data().whatsAppActive!==true))
       D.fail(404,'Support conversation not found.');
    const entry=ref.collection('messages').doc(messageId),existing=await tx.get(entry);
    if(existing.exists){
     if(existing.data().senderUid!==uid||existing.data().text!==raw)
       D.fail(409,'This message reference is already in use.');
     return;
    }
    if(growth){
     const [account,shop]=await Promise.all([tx.get(doc('teyzaSellerAccounts/'+uid)),tx.get(doc('teyzaPublicShops/'+uid))]);
     if(!account.exists||account.data().uid!==uid||account.data().approvalStatus!=='approved'||
       account.data().deletionPending===true||account.data().phone!==growthAccount.phone||
       !shop.exists||shop.data().sellerUid!==uid||shop.data().status!=='active')
      D.fail(409,'Business details changed. Please reopen your account and try again.');
    }
    const at=clock();
    tx.set(entry,{senderUid:uid,sender:self?'seller':'admin',
      text:raw,createdAt:at,sequence:(snap.data().messageCount||0)+1,
      ...(growth?{growthTopic:growth.topic,whatsappContactRequested:growth.whatsappContactRequested}:{})});
    tx.update(ref,{lastMessage:raw.slice(0,180),lastMessageAt:at,updatedAt:at,
      ...(growth?{growthTopic:growth.topic,growthRequestedAt:at,
       growthCallback:growth.whatsappContactRequested?{topic:growth.topic,requestedAt:at,phoneDigest:growth.phoneDigest}:null}:{}),
      messageCount:(snap.data().messageCount||0)+1,
      status:self?'open':'waiting_for_seller',revision:(snap.data().revision||0)+1,
      [self?'adminUnread':'sellerUnread']:(snap.data()[self?'adminUnread':'sellerUnread']||0)+1,
      ...(consultantReply?{adminUnread:0}:{})});
    if(consultantReply)N.recordActivity(db,tx,{uid,id:allocated.prospectId||ticketId,eventId:messageId,type:'help_replied',at});
   });
   return {sent:true,messageId};
  }
  if(action==='ops_support_list'||action==='seller_support_list'){
   let q=db.collection('teyzaSupportTickets');if(self)q=q.where('ownerUid','==',uid);else q=q.orderBy('__name__');
   q=q.limit(51);if(!self&&data.after)q=q.startAfter(D.id(data.after));const result=await q.get(),page=result.docs.slice(0,50);return {tickets:page.map(row),next:!self&&result.docs.length>50?page.at(-1).id:null};
  }
  if(action==='ops_support_create'||action==='seller_support_create'){
   const target=self?uid:D.id(data.sellerUid);await owner(target);await rate(uid,'support-create',10,3600000);
   const subject=D.text(data.subject,'support subject',140),message=D.text(data.message,'support description',2000),ref=db.collection('teyzaSupportTickets').doc();
   await ref.set({ownerUid:target,subject,message,status:'open',priority:'normal',revision:0,createdBy:uid,createdAt:clock(),updatedAt:clock(),source:self?'seller_app':'admin_received_request'});return {ticketId:ref.id};
  }
  if(action==='ops_support_detail'){
   const id=D.id(data.ticketId),ticket=await read('teyzaSupportTickets/'+id);if(!ticket)D.fail(404,'Ticket not found.');
   const notes=await db.collection('teyzaSupportTickets/'+id+'/internalNotes').orderBy('createdAt','desc').limit(50).get();return {ticket:{id,...ticket},notes:notes.docs.map(row)};
  }
  if(action==='ops_support_update'){
   const id=D.id(data.ticketId),note=D.text(data.note,'internal support note',2000);if(!['open','in_progress','waiting_for_seller','resolved'].includes(data.status))D.fail(422,'Choose a support status.');
   if(!['normal','high','urgent'].includes(data.priority))D.fail(422,'Choose a priority.');
   return db.runTransaction(async tx=>{
    const ref=doc('teyzaSupportTickets/'+id),snap=await tx.get(ref);if(!snap.exists)D.fail(404,'Ticket not found.');if(snap.data().revision!==data.revision)D.fail(409,'This ticket changed. Refresh before saving.');
    tx.update(ref,{status:data.status,priority:data.priority,revision:data.revision+1,updatedAt:clock(),assignedTo:uid});
    tx.set(ref.collection('internalNotes').doc(),{note,authorUid:uid,createdAt:clock()});audit(tx,auth,action,snap.data().ownerUid,{ticketId:id,status:data.status});return {saved:true};
   });
  }
  D.fail(400,'Unknown operations action.');
 }
 return {execute};
}
module.exports={createOperations,actions,PRICE,period,amount,statement,financePath};
