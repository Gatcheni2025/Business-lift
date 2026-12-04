'use strict';
const {onRequest}=require('firebase-functions/v2/https');
const {onSchedule}=require('firebase-functions/v2/scheduler');
const {onDocumentWritten,onDocumentCreated}=require('firebase-functions/v2/firestore');
const {createNotifications,notificationFor,supportReply}=require('./notifications');
const {createWorkRouting}=require('./nbc-work-routing');
const {createLifecycleNotifications,createWhatsAppLifecycleSender}=require('./ads-lifecycle-notifications');
const catalogue=require('./catalogue');
const {expiredIdentity}=require('./verification-cleanup');
const {productPhoto}=require('./catalogue-photos');
const admin=require('firebase-admin');
const sharp=require('sharp');
const {defineSecret}=require('firebase-functions/params');
const selfieCrypto=require('./selfie-crypto');
const verificationKey=defineSecret('TEYZA_VERIFICATION_ENCRYPTION_KEY');
const placesKey=defineSecret('TEYZA_GOOGLE_PLACES_KEY');
const paystackKey=defineSecret('TEYZA_PAYSTACK_SECRET_KEY');
const paystackSigningKey=defineSecret('TEYZA_PAYSTACK_WEBHOOK_SIGNING_SECRET');
// Admin-only deployment must not register an optional WhatsApp secret.
// Firebase detects defineSecret during module evaluation even for exports
// excluded via --only.
// The webhook is always a separate HTTPS function. These secrets are bound
// only to that function; the optional outbound WhatsApp sender stays OFF.
const whatsAppWebhookVerifyToken=defineSecret('TEYZA_WHATSAPP_WEBHOOK_VERIFY_TOKEN');
const whatsAppWebhookAppSecret=defineSecret('TEYZA_WHATSAPP_APP_SECRET');
const whatsAppWebhookReplyToken=defineSecret('TEYZA_WHATSAPP_ACCESS_TOKEN');
const {createService}=require('./service');
const {uploadReadiness}=require('./upload-storage');
if(!admin.apps.length)admin.initializeApp();
const db=admin.firestore();
const notifications=createNotifications({db,messaging:admin.messaging()});
const adsLifecycle=createLifecycleNotifications({db,notifications});
const bucket=admin.storage().bucket('business-lift-3c19c.firebasestorage.app');
let readinessCache=null,readinessUntil=0;
async function readiness(){
 if(!readinessCache||Date.now()>readinessUntil){readinessUntil=Date.now()+30000;readinessCache=uploadReadiness(bucket,verificationKey.value());}
 return readinessCache;
}
// Apple IdP revocation requires privileged OAuth scopes. Never put the
// service account or an OAuth access token into a mobile application.
async function revokeAppleCode(uid,authorizationCode,idToken){
  if(!uid||!idToken||typeof authorizationCode!=='string'||authorizationCode.length<10)
    throw new Error('Apple authorization code is invalid.');
  const credential=admin.credential.applicationDefault();
  const grant=await credential.getAccessToken();
  if(!grant?.access_token)throw new Error('Apple revocation service credentials are unavailable.');
  const response=await fetch(
    'https://identitytoolkit.googleapis.com/v2/accounts:revokeToken?key=AIzaSyC0dFsNcfwuYUbdCN6K2xrG3Ycx6tPvl_U',
    {method:'POST',headers:{'Content-Type':'application/json',
      Authorization:'Bearer '+grant.access_token},
    body:JSON.stringify({providerId:'apple.com',tokenType:'CODE',
      token:authorizationCode,idToken,
      redirectUri:'https://teyza.co.za'})});
  if(!response.ok)throw new Error('Apple token revocation was not accepted. Account deletion may proceed with manual revocation review.');
}
// Firebase sends a standard password reset email to the new account owner.
// Admins do not see or choose that user's password and cannot mark emails
// verified. This uses Firebase Authentication templates, not a fake email.
async function sendSetupEmail(email){
  const response=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=AIzaSyC0dFsNcfwuYUbdCN6K2xrG3Ycx6tPvl_U',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({requestType:'PASSWORD_RESET',email}),
  });
  if(!response.ok)throw new Error('Firebase could not deliver the account setup email.');
}
const {createWhatsAppLogin,sendLoginCode}=require('./whatsapp-login');
const loginConfig=()=>({token:whatsAppWebhookReplyToken.value(),
 sender:process.env.TEYZA_WHATSAPP_PHONE_NUMBER_ID,template:process.env.TEYZA_WHATSAPP_LOGIN_TEMPLATE,
 language:process.env.TEYZA_WHATSAPP_LOGIN_LANGUAGE||'en',version:process.env.TEYZA_WHATSAPP_API_VERSION||'v26.0'});
const whatsAppLogin=createWhatsAppLogin({db,auth:admin.auth(),key:()=>process.env.TEYZA_WHATSAPP_LOGIN_KEY,
 send:(phone,code)=>sendLoginCode(loginConfig(),phone,code)});
exports.teyzaWhatsAppLogin=onRequest({region:'us-central1',invoker:'public',maxInstances:4,
 cors:['https://teyza.co.za','https://www.teyza.co.za'],secrets:['TEYZA_WHATSAPP_LOGIN_KEY',whatsAppWebhookReplyToken]},async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(req.method!=='POST'||!req.is('application/json'))return res.status(405).end();
 const cfg=loginConfig();
 if(!cfg.template||!cfg.sender||!cfg.token||Buffer.byteLength(process.env.TEYZA_WHATSAPP_LOGIN_KEY||'')<32)return res.status(503).json({error:'WhatsApp sign-in is awaiting activation. Please use Google or Apple.'});
 try{const result=await whatsAppLogin(req.body,req.ip,(req.get('Authorization')||'').replace(/^Bearer /,''));
  res.json(result);
 }catch(e){res.status(e.status||503).json({error:e.status?e.message:'WhatsApp sign-in is temporarily unavailable.'});}
});
const service=createService({db,bucket,getAuthUser:uid=>admin.auth().getUser(uid),
   deleteAuthUser:uid=>admin.auth().deleteUser(uid),
   disableAuthUser:uid=>admin.auth().updateUser(uid,{disabled:true}),
   revokeAuthTokens:uid=>admin.auth().revokeRefreshTokens(uid),
   revokeAppleToken:revokeAppleCode,
   listAuthUsers:(limit,pageToken)=>admin.auth().listUsers(limit,pageToken),
   getAuthUserByEmail:email=>admin.auth().getUserByEmail(email),
   createAuthUser:values=>admin.auth().createUser(values),
   updateAuthUser:(uid,values)=>admin.auth().updateUser(uid,values),
   setAuthClaims:(uid,claims)=>admin.auth().setCustomUserClaims(uid,claims),
   sendPasswordResetEmail:sendSetupEmail,
  getPlacesKey:()=>placesKey.value(),getAddressSigningKey:()=>verificationKey.value(),
   getPaystackSecret:()=>paystackKey.value(),getPaystackWebhookSigningSecret:()=>paystackSigningKey.value(),getPaystackPlanCode:()=>process.env.TEYZA_PAYSTACK_MONTHLY_PLAN_CODE||'',
  createPhoneToken:uid=>admin.auth().createCustomToken(uid,{teyzaPhoneBootstrap:true}),
  encryptSelfie:bytes=>selfieCrypto.encrypt(bytes,verificationKey.value()),
  decryptSelfie:bytes=>selfieCrypto.decrypt(bytes,verificationKey.value()),
  sanitizeImage:bytes=>sharp(bytes,{limitInputPixels:16000000})
  .rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).jpeg({quality:82}).toBuffer()});
const sellerCheckoutRollout=require('./paystack-rollout');
function sellerCheckoutConfigured(){
 const key=paystackKey.value()||'',project=process.env.GCLOUD_PROJECT||process.env.GCP_PROJECT||'';
 return Boolean(/^sk_(test|live)_/.test(key)&&process.env.TEYZA_PAYSTACK_MONTHLY_PLAN_CODE&&
  (!key.startsWith('sk_test_')||(project&&project!=='business-lift-3c19c')));
}
// Public GET challenge and HMAC-authenticated POST delivery receipts/inbound events.
// No WhatsApp message sender or scheduled worker is enabled by this export.
const pilotRouting=require('./whatsapp-pilot-routing').createPilotRouter({db,
 getPilotUid:()=>process.env.TEYZA_WHATSAPP_PILOT_SELLER_UID||'',
 getRolloutMode:()=>process.env.TEYZA_WHATSAPP_ROLLOUT_MODE||'pilot',
 getPhoneNumberId:()=>process.env.TEYZA_WHATSAPP_PHONE_NUMBER_ID||'',
 getApiVersion:()=>process.env.TEYZA_WHATSAPP_API_VERSION||'v26.0',
 getAccessToken:()=>whatsAppWebhookReplyToken.value()});
const nbcWhatsApp=require('./nbc-whatsapp-inbox').createNbcWhatsAppInbox({db,
 getAuthUser:uid=>admin.auth().getUser(uid),
 getPhoneNumberId:()=>process.env.TEYZA_WHATSAPP_PHONE_NUMBER_ID||'',
 getApiVersion:()=>process.env.TEYZA_WHATSAPP_API_VERSION||'v26.0',
 getToken:()=>whatsAppWebhookReplyToken.value()});
const whatsappWebhook=require('./whatsapp-webhook').createWebhook({db,
 onInteraction:async payload=>{await pilotRouting.route(payload);await nbcWhatsApp.routeSignedPayload(payload);},
 getVerifyToken:()=>whatsAppWebhookVerifyToken.value(),
 getAppSecret:()=>whatsAppWebhookAppSecret.value(),
 logger:require('firebase-functions/logger')});
exports.teyzaWhatsAppWebhook=onRequest({region:'us-central1',invoker:'public',cors:false,
 maxInstances:3,memory:'256MiB',timeoutSeconds:30,
 secrets:[whatsAppWebhookVerifyToken,whatsAppWebhookAppSecret,whatsAppWebhookReplyToken]},
 (req,res)=>whatsappWebhook.handle(req,res));
const humanReply=require('./whatsapp-human-reply').createHumanReply({db,
 getPhoneNumberId:()=>process.env.TEYZA_WHATSAPP_PHONE_NUMBER_ID||'',
 getApiVersion:()=>process.env.TEYZA_WHATSAPP_API_VERSION||'v26.0',
 getToken:()=>whatsAppWebhookReplyToken.value()});
// Trigger only for admin-authored messages in the existing seller support inbox.
// The worker independently rechecks consent, approval, sender and the 24-hour
// service window; uncertain outcomes are not retried automatically.
exports.teyzaWhatsAppHumanReply=onDocumentCreated({
 document:'teyzaSupportTickets/{ticketId}/messages/{messageId}',
 region:'us-central1',maxInstances:2,memory:'256MiB',timeoutSeconds:60,
 secrets:[whatsAppWebhookReplyToken]
}, event=>humanReply.process(event.params.ticketId,event.params.messageId));
// Separate, allowlisted service-reply worker. No generic template sender.
exports.teyzaNbcWhatsAppReply=onDocumentCreated({
 document:'teyzaNbcWhatsAppOutbox/{jobId}',region:'us-central1',maxInstances:2,memory:'256MiB',timeoutSeconds:60,retry:true,
 secrets:[whatsAppWebhookReplyToken]
},event=>nbcWhatsApp.process(event.params.jobId));
exports.teyzaMobile=onRequest({region:'us-central1',invoker:'public',secrets:[verificationKey,placesKey,paystackKey,paystackSigningKey],cors:true,maxInstances:10,memory:'512MiB',timeoutSeconds:60},async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(req.path==='/paystack-webhook'){
    if(req.method!=='POST'){res.status(405).end();return;}
    try{await service.paystackWebhook(req.rawBody,req.get('X-Paystack-Signature'),req.body,req.get('Paystack-Signature'));
      res.status(200).json({ok:true});}
    catch(error){res.status(error.status===401?401:503).json({error:'Webhook verification failed.'});}
    return;
  }
  if(req.method==='GET'){
    if(req.query.publicShops!==undefined){
      try{res.json({ok:true,...await service.publicDirectory(req.query.after||'')});}
      catch(error){res.status(error.status||503).json({error:'The approved shop directory is temporarily unavailable.'});}return;
    }
    if(req.query.featuredAds!==undefined){
      try{const latitude=Number(req.query.latitude),longitude=Number(req.query.longitude);
        res.json({ok:true,...await service.publicShopperAds(latitude,longitude)});}
      catch(error){res.status(error.status||503).json({error:'Local sponsored offers are unavailable.'});}return;
    }
    if(req.query.shopperAdPhoto!==undefined){
      try{const bytes=await service.publicShopperAdPhoto(req.query.shopperAdPhoto);
        res.set('Cache-Control','public,max-age=60').type('image/jpeg').send(bytes);}
      catch(error){res.status(error.status||503).json({error:'Sponsored image is unavailable.'});}return;
    }
    if(req.query.nativeConfig!==undefined){
      const config=require('./native-config.json');
      res.json({projectId:'business-lift-3c19c',androidAppId:config.androidAppId||'',iosAppId:config.iosAppId||'',iosUrlScheme:config.iosUrlScheme||''});return;
    }
    if(req.query.shopPhoto!==undefined){
      try{const bytes=await service.publicShopPhoto(req.query.shopPhoto,req.query.v);res.set('Cache-Control','public,max-age=300').type('image/jpeg').send(bytes);}
      catch(error){res.status(error.status||503).json({error:'Shop photo is not available.'});}return;
    }
    const key=req.query.cataloguePhoto;
    if(key!==undefined){
      try{
        const bytes=await productPhoto(key);
        if(!bytes){res.status(404).json({error:'Product photo not found.'});return;}
        res.set('Cache-Control','public,max-age=86400').type('image/jpeg').send(bytes);
      }catch(_){res.status(503).json({error:'Product photo is temporarily unavailable.'});}
      return;
    }
    const uploads=await readiness();
    res.json({ok:true,...uploads,shopFrontPhotos:true,version:'3.26.0',marketplaceRelease:'20261126-v61',adminAgentRewardReview:true,adminAgentCommunications:true,agentRecruitmentSource:true,adminBusinessAcquisition:true,adminNationalAcquisition:true,adminNationalAcquisitionSchema:2,adminNationalAcquisitionSummarySchema:1,adminGuidedBusinessGrowthSchema:1,adminProvinceLocalityBrowse:true,adminAcquisitionReviewerFilter:true,adminBusinessCommunications:true,adminBusinessContactDiscovery:true,adminInactivitySession:true,adminSessionRequired:true,adminAreaAutocomplete:true,businessOfferTerms:true,agentRewardsPagination:true,sellerOnlineShoppingControls:true,onlineOrderPaymentReadiness:true,sellerOnboarding:true,sellerApprovalBeforeCheckout:true,googlePlaceClaims:true,whatsappApprovalOptIn:true,paystackCheckoutLock:true,paystackRenewalInvoiceVerification:true,paystackModernWebhookSignatureVerification:true,paystackDeletionCancellationSupport:true,catalogueProducts:catalogue.data.products.length,
      catalogueRevision:catalogue.data.version,cataloguePhotos:Object.keys(catalogue.data.photos).length,shopServices:true,orderQuotes:true,orderInboxAlways:true,
      service:'teyza-mobile',accountDeletion:true,accountDeletionAuthLock:true,deletedUserReregister:true,shopperSavedAddresses:true,approvedFreeDiscovery:true,freeSellerPlans:true,paidAreaVisibility:true,wholesaleSourcing:true,protectedWholesalePrices:true,chatModeration:true,sevenDayTrial:false,shopperDeletionProfileClear:true,appleRevocationServer:true,onceOnlyShopperIdentity:true,twoWayChatNotifications:true,wholesaleConnections:true,strictSevenDayMembership:false,fieldAgentWorkspace:true,fieldAgentDiscovery:true,fieldAgentDocuments:true,fieldAgentAdminAreas:true,fieldAgentAdminDocumentBackfill:true,agentEvidenceRetentionDays:90,agentRecruitmentEvidenceRetentionDays:180,agentCommissionEnabled:false,agentRewardReviewEnabled:true,agentRewardCents:9000,sellerNotifications:true,adminReview:true,sellerMandates:false,historicSellerMandatesReadOnly:true,
       sellerMandateRequestV3:false,adminMandatePdfExport:true,adminNetcashManualSubmission:false,
       sellerPaystackNewCheckoutDisabled:process.env.TEYZA_SELLER_PAYSTACK_ENABLED!=='true',sellerMembershipBillingMode:process.env.TEYZA_SELLER_PAYSTACK_ENABLED==='true'?'paystack_card_subscription':'checkout_disabled',
       adminOperations:true,adminUsers:true,adminAcquisitionOnlyUsers:true,adminSellerDocuments:true,billingMode:'paystack_checkout',subscriptionMonthlyCents:9900,membershipInitialChargeCents:require('./billing-proration').quote(Date.now(),
        process.env.TEYZA_SELLER_PRORATION_ENABLED==='true').amountCents,
        membershipProrationEnabled:process.env.TEYZA_SELLER_PRORATION_ENABLED==='true',
        membershipProrationQuoteDate:require('./billing-proration').quote(Date.now(),true).quoteDate,
        subscriptionTermsVersion:process.env.TEYZA_SELLER_PRORATION_ENABLED==='true'?
          'seller-r99-calendar-proration-2026-11':'seller-r99-monthly-2026-11',promotionSevenDaysCents:2900,shopperAdsRadiusPricing:true,shopperAdsSevenDays:true,
        shopperAdsWebPaystackEnabled:process.env.TEYZA_ADS_WEB_PAYSTACK_ENABLED==='true',
        paystackCheckoutAvailable:sellerCheckoutRollout.hasEligibleAudience()&&sellerCheckoutConfigured(),paystackRolloutMode:sellerCheckoutRollout.mode(),adminProductReview:false,automaticProductPublication:true,adminPaystackVerify:true,manualReceiptsRetired:true,adminPhonePrecheck:true,adminComplimentaryAccess:true,physicalGoodsPaystack:true,sellerPaystackSubaccounts:true,stockFinanceReview:true,approvalRequired:true,shopLocations:true,addressAutocomplete:Boolean(placesKey.value())});return;
  }
  if(req.method!=='POST'){res.status(405).json({error:'Use POST.'});return;}
  try{
    const bearer=/^Bearer (\S+)$/.exec(req.get('Authorization')||'');
    if(!bearer){res.status(401).json({error:'Sign in to continue.'});return;}
    let actor;
    try{actor=await admin.auth().verifyIdToken(bearer[1],true);}catch(_){res.status(401).json({error:'Session expired. Sign in again.'});return;}
    // The verified Firebase ID token is passed only inside this trusted request.
    // An Admin SDK custom token is NOT a valid Identity Platform ID token.
    const result=await service.execute({...actor,verifiedFirebaseIdToken:bearer[1]},req.body?.action,req.body?.data||{},req.body?.adminSession);
    res.json({ok:true,...result});
  }catch(error){
    if(!error.status){
      console.error('TEYZA_MOBILE_SERVICE_ERROR',error.code||error.name);
      if(req.body?.action==='ops_seller_detail'||req.body?.action==='seller_billing_statement'){
        // Log ONLY bounded source filenames and line numbers. Raw error.stack,
        // error.message and sensitive seller documents are never logged.
        console.error('TEYZA_SELLER_DETAIL_DIAGNOSTIC',
          JSON.stringify(require('./seller-detail-diagnostic')
            .sellerDetailDiagnostic(error,req.body.action)));
      }
    }
    res.status(error.status||503).json({error:error.status?error.message:'Shop services are temporarily unavailable. Please try again.'});
  }
});
const catalogueTrigger={region:'us-central1',maxInstances:5,retry:true};
exports.teyzaCatalogueDraftChanged=onDocumentWritten({...catalogueTrigger,
  document:'teyzaDraftProducts/{sellerUid}/items/{productId}'},async event=>{
  // Also synchronize directly-created custom drafts if the app closes early.
  if(!event.data)return;
  await service.synchronizeCatalogue(event.params.sellerUid,{
    removedProductId:event.data.after.exists?null:event.params.productId});
});
exports.teyzaCatalogueShopChanged=onDocumentWritten({...catalogueTrigger,
  document:'teyzaPublicShops/{sellerUid}'},async event=>{
  if(!event.data?.after.exists)return;
  const before=event.data.before.data()||{},after=event.data.after.data();
  await notifications.queue(event.id,notificationFor('listing',before,after,event.params.sellerUid));
  await adsLifecycle.onSellingWrite(event.id,event.params.sellerUid,before,after);
  if(event.data.before.exists&&before.status===after.status&&before.sellerUid===after.sellerUid&&before.catalogueEnabled===after.catalogueEnabled&&before.sellingEnabled===after.sellingEnabled)return;
  await service.synchronizeCatalogue(event.params.sellerUid);
});
// Catch campaigns already pending before notification triggers were enabled.
// The downstream alert uses a deterministic campaign ID and is idempotent;
// it never approves, charges, or changes the campaign itself.
exports.teyzaShopperAdReviewInboxReconcile=onSchedule({
  schedule:'every 30 minutes',timeZone:'Africa/Johannesburg',
  region:'us-central1',maxInstances:1},async()=>{
  const pending=await db.collection('teyzaShopperAds')
    .where('status','==','pending_review').limit(100).get();
  for(const row of pending.docs)
    await adsLifecycle.onAdWrite('reconcile:'+row.id,row.id,null,row.data());
});
// A campaign submission creates an idempotent admin support-queue alert; only
// the authenticated ops_ads_review action can approve the actual campaign.
// Approval is unpaid; the server requires verified Paystack before public display.
exports.teyzaShopperAdLifecycleNotification=onDocumentWritten({...catalogueTrigger,
  document:'teyzaShopperAds/{advertisementId}'},async event=>{
  if(!event.data)return;
  await adsLifecycle.onAdWrite(event.id,event.params.advertisementId,
    event.data.before.exists?event.data.before.data():null,
    event.data.after.exists?event.data.after.data():null);
});
exports.teyzaCatalogueApprovalChanged=onDocumentWritten({...catalogueTrigger,
  document:'teyzaSellerAccounts/{sellerUid}'},async event=>{
  const before=event.data?.before.data()||{},after=event.data?.after.data()||{};
  if(before.uid===after.uid&&before.category===after.category&&before.businessType===after.businessType&&before.approvalStatus===after.approvalStatus&&before.listingStatus===after.listingStatus&&before.phone===after.phone&&before.address===after.address&&before.shopName===after.shopName&&before.listingPlan===after.listingPlan)return;
  await service.synchronizeCatalogue(event.params.sellerUid);
});
// Recalculate publication after trusted billing changes. Selecting a plan
// cannot activate a listing; only an admin-recorded paid status can.
exports.teyzaSellerBillingChanged=onDocumentWritten({...catalogueTrigger,
  document:'teyzaBilling/{sellerUid}'},async event=>{
  if(!event.data?.after.exists)return;
  const before=event.data.before.data()||{},after=event.data.after.data()||{};
  if(event.data.before.exists&&before.status===after.status&&
    before.latestPeriod===after.latestPeriod&&before.monthlyCents===after.monthlyCents&&before.paidUntil===after.paidUntil&&
    before.paymentEnvironment===after.paymentEnvironment&&before.adminComplimentaryStatus===after.adminComplimentaryStatus&&
    before.adminComplimentaryUntil===after.adminComplimentaryUntil)return;
  await service.synchronizeCatalogue(event.params.sellerUid);
});
// One bounded pass repairs historical premature live flags. Once complete this
// schedule performs a single checkpoint read; normal writes use existing triggers.
// Independently deployed scheduler. No charge without the explicit private listing rollout gate.
exports.teyzaEnhancedListingSweep=onSchedule({schedule:'every 15 minutes',timeZone:'Africa/Johannesburg',region:'us-central1',maxInstances:1,concurrency:1,timeoutSeconds:540,memory:'256MiB',secrets:[paystackKey]},async()=>{const counts=await service.sweepEnhancedListings();console.log('TEYZA_ENHANCED_LISTING_SWEEP',counts.reconciled,counts.charged,counts.needsReview);});
exports.teyzaPublicationRepair=onSchedule({schedule:'every 10 minutes',timeZone:'Africa/Johannesburg',region:'us-central1',maxInstances:1,memory:'512MiB',timeoutSeconds:180},
  async()=>{const result=await service.reconcilePublicationBatch();if(result.checked)console.log('TEYZA_PUBLICATION_REPAIR',result.checked,result.complete);});
exports.teyzaShopLocationRefresh=onSchedule({schedule:'every 6 hours',timeZone:'Africa/Johannesburg',region:'us-central1',maxInstances:1,
  memory:'512MiB',timeoutSeconds:540,secrets:[placesKey]},async()=>{
  const result=await service.refreshShopLocations();if(result.checked)console.log('TEYZA_SHOP_LOCATION_REFRESH',result.checked,result.refreshed,result.cleared);
});
for(const [name,kind,document] of [
 ['teyzaSellerOrderNotification','order','teyzaMobileOrders/{reference}'],
 ['teyzaSellerStockNotification','stock','teyzaDraftProducts/{sellerUid}/items/{reference}'],
 ['teyzaSellerVerificationNotification','verification','teyzaMobileVerification/{reference}'],
 ['teyzaSellerAccountNotification','account','teyzaSellerAccounts/{reference}']]){
 exports[name]=onDocumentWritten({...catalogueTrigger,document},event=>notifications.queue(event.id,
  notificationFor(kind,event.data?.before.data(),event.data?.after.data(),event.params.reference)));
}
exports.teyzaSellerMessageNotification=onDocumentCreated({...catalogueTrigger,
 document:'teyzaMobileChats/{threadId}/messages/{messageId}'},async event=>{
 const value=notificationFor('message',null,event.data?.data(),event.params.threadId);if(!value)return;
 const thread=await db.doc('teyzaMobileChats/'+event.params.threadId).get();
 if(!thread.exists)return;
 const sender=event.data.data().senderUid;
 const t=thread.data();
 if(sender!==t.shopperUid&&sender!==t.ownerUid)return;
 // Owner replies notify the shopper; shopper messages notify the seller.
 await notifications.queue(event.id,{...value,
   asOwner:sender===t.shopperUid,ownerUid:sender===t.ownerUid?t.shopperUid:t.ownerUid});
});
exports.teyzaSupportChatNotification=onDocumentCreated({...catalogueTrigger,
 document:'teyzaSupportTickets/{ticketId}/messages/{messageId}'},async event=>{
 const message=event.data?.data();
 if(message?.sender!=='admin')return;
 const ticketId=event.params.ticketId,ticket=await db.doc('teyzaSupportTickets/'+ticketId).get();
 await notifications.queue(event.id,supportReply(ticketId,ticket.data(),message));
});
exports.teyzaSellerPushNotification=onDocumentCreated({...catalogueTrigger,
 document:'teyzaSellerNotifications/{sellerUid}/items/{notificationId}'},event=>notifications.deliver(event.data.ref));
// Work assignment is gated by a server-only control and sends no messages.
// Re-read authoritative source documents on trigger retry or out-of-order events.
const nbcWork=createWorkRouting({db,getAuthUser:uid=>admin.auth().getUser(uid)});
for(const [name,kind,document] of [
 ['teyzaNbcProspectWork','prospect','teyzaBusinessProspects/{reference}'],
 ['teyzaNbcSupportWork','support','teyzaSupportTickets/{reference}'],
 ['teyzaNbcInterestWork','interest','teyzaWhatsAppPilotActions/{reference}']
]){
 exports[name]=onDocumentWritten({...catalogueTrigger,document},event=>nbcWork.reconcile(kind,event.params.reference));
}
exports.teyzaNbcWorkSweep=onSchedule({schedule:'every 1 minutes',timeZone:'Africa/Johannesburg',region:'us-central1',maxInstances:1,concurrency:1,timeoutSeconds:120},async()=>{await nbcWork.runSweep();});
// Event WhatsApp notifications are opt-in and use separately approved Meta
// templates. Disabled by default. No new sender is deployed by main backend
// unless explicitly enabled and the named function is deployed separately.
if(process.env.TEYZA_WHATSAPP_EVENT_NOTIFICATIONS_ENABLED==='1'){
 const eventSender=createWhatsAppLifecycleSender({db,
  getAuthUser:uid=>admin.auth().getUser(uid),
  getToken:()=>whatsAppWebhookReplyToken.value(),
  getConfig:()=>({
   phoneNumberId:process.env.TEYZA_WHATSAPP_PHONE_NUMBER_ID||'',
   apiVersion:process.env.TEYZA_WHATSAPP_API_VERSION||'v26.0',
   language:process.env.TEYZA_WHATSAPP_EVENT_TEMPLATE_LANGUAGE||'en',
   adApprovedTemplate:process.env.TEYZA_WHATSAPP_AD_APPROVED_TEMPLATE||'',
   sellingReadyTemplate:process.env.TEYZA_WHATSAPP_SELLING_READY_TEMPLATE||''
  })});
 exports.teyzaWhatsAppEventCreated=onDocumentCreated({region:'us-central1',
  maxInstances:3,document:'teyzaWhatsAppEventOutbox/{reference}',
  secrets:[whatsAppWebhookReplyToken]},
  event=>eventSender.deliver(event.params.reference));
 // A template may become approved after an event was queued; a separate
 // idempotent worker delivers only not-yet-attempted events and never blindly
 // retries uncertain provider responses.
 exports.teyzaWhatsAppEventsPending=onSchedule({region:'us-central1',
  maxInstances:1,schedule:'every 10 minutes',timeZone:'Africa/Johannesburg',
  secrets:[whatsAppWebhookReplyToken]},async()=>{
  for(const status of ['queued','configuration_required']){
   const rows=await db.collection('teyzaWhatsAppEventOutbox')
    .where('status','==',status).limit(50).get();
   for(const entry of rows.docs)await eventSender.deliver(entry.id);
  }
 });
}
// WhatsApp notifications are optional: never register the Meta secret when
// deploying the core seller API unless explicitly enabled by the operator.
// Set TEYZA_WHATSAPP_NOTIFICATIONS_ENABLED=1 only after provisioning an
// authentic Meta access token and approved message template.
if(process.env.TEYZA_ADMIN_DEPLOY_ONLY!=='1'){
if(process.env.TEYZA_WHATSAPP_NOTIFICATIONS_ENABLED==='1'){
 const whatsappToken=defineSecret('TEYZA_WHATSAPP_ACCESS_TOKEN');
const whatsappApproval=require('./whatsapp-approval').createWhatsAppApproval({db,
 getAuthUser:uid=>admin.auth().getUser(uid),getToken:()=>whatsappToken.value(),
 getPilotUid:()=>process.env.TEYZA_WHATSAPP_PILOT_SELLER_UID||'',
 getRolloutMode:()=>process.env.TEYZA_WHATSAPP_ROLLOUT_MODE||'pilot',
 getPilotStartAt:()=>process.env.TEYZA_WHATSAPP_PILOT_STARTED_AT||'',
 getRolloutStartedAt:()=>process.env.TEYZA_WHATSAPP_ALL_STARTED_AT||process.env.TEYZA_WHATSAPP_ROLLOUT_STARTED_AT||process.env.TEYZA_WHATSAPP_GENERAL_STARTED_AT||'',
 getConfig:()=>({phoneNumberId:process.env.TEYZA_WHATSAPP_PHONE_NUMBER_ID||'',
  apiVersion:process.env.TEYZA_WHATSAPP_API_VERSION||'',template:process.env.TEYZA_WHATSAPP_TEMPLATE_NAME||'',
  language:process.env.TEYZA_WHATSAPP_TEMPLATE_LANGUAGE||'',
  headerImageRequired:process.env.TEYZA_WHATSAPP_TEMPLATE_HEADER_IMAGE==='true',
  headerImageUrl:process.env.TEYZA_WHATSAPP_TEMPLATE_HEADER_IMAGE_URL||'',
  bodyFields:process.env.TEYZA_WHATSAPP_TEMPLATE_BODY_FIELDS||''})});
exports.teyzaWhatsAppApprovalCreated=onDocumentCreated({region:'us-central1',maxInstances:3,
 document:'teyzaWhatsAppApprovalOutbox/{reference}',secrets:[whatsappToken]},
 event=>whatsappApproval.deliver(event.params.reference));
// If the provider was not configured when approval happened, retry only those
// entries that have never been submitted to WhatsApp.
exports.teyzaWhatsAppApprovalPending=onSchedule({schedule:'every 10 minutes',timeZone:'Africa/Johannesburg',
 region:'us-central1',maxInstances:1,concurrency:1,timeoutSeconds:540,secrets:[whatsappToken]},
 ()=>whatsappApproval.retryPending());
}
}
const paystackCancellation=require('./paystack-cancellation').createPaystackCancellation({db,getSecret:()=>paystackKey.value()});
exports.teyzaPaystackCancellationCreated=onDocumentCreated({region:'us-central1',maxInstances:3,
 document:'teyzaPaystackCancellations/{sellerUid}',secrets:[paystackKey]},
 event=>paystackCancellation.process(event.params.sellerUid));
exports.teyzaPaystackCancellationRetry=onSchedule({schedule:'every 10 minutes',timeZone:'Africa/Johannesburg',
 region:'us-central1',maxInstances:1,timeoutSeconds:540,secrets:[paystackKey]},async()=>{
 const rows=await db.collection('teyzaPaystackCancellations')
  .where('status','in',['pending','processing']).limit(10).get();
 for(const row of rows.docs)await paystackCancellation.process(row.id);
});
exports.teyzaFieldAgentCleanup=onSchedule({schedule:'every 60 minutes',timeZone:'Africa/Johannesburg',region:'us-central1',maxInstances:1,memory:'256MiB',timeoutSeconds:180},
  ()=>require('./field-agents').purgeAgentEvidence({db,bucket}));
// Recover account-deletion requests created by older app versions that only
// suspended the seller without closing Firebase Authentication. Never delete
// an Auth user here: the data-retention and provider-closure review remains
// a separate, auditable process.
exports.teyzaDeletionSignInRepair=onSchedule({
  schedule:'every 30 minutes',timeZone:'Africa/Johannesburg',region:'us-central1',
  maxInstances:1,memory:'256MiB',timeoutSeconds:240
},async()=>{
  let cursor=null,checked=0,blocked=0,failed=0;
  for(let page=0;page<10;page++){
    let q=db.collection('teyzaAccountDeletionRequests').orderBy('__name__').limit(100);
    if(cursor)q=q.startAfter(cursor);
    const result=await q.get();
    for(const item of result.docs){
      checked++;
      const request=item.data();
      if(request.status==='completed'||request.authDeletedAt>0)continue;
      try{
        try {
          await admin.auth().updateUser(item.id,{disabled:true});
          await admin.auth().revokeRefreshTokens(item.id);
          await admin.auth().deleteUser(item.id);
        }catch(error){
          if(error?.code!=='auth/user-not-found')throw error;
        }
        await item.ref.update({authDisabledAt:Date.now(),authDeletedAt:Date.now(),updatedAt:Date.now()});
        blocked++;
      }catch(error){
        failed++;
        console.error('TEYZA_DELETION_SIGNIN_LOCK_FAILED',error.code||error.name);
      }
    }
    if(result.docs.length<100)break;
    cursor=result.docs.at(-1);
  }
  console.log('TEYZA_DELETION_SIGNIN_REPAIR',JSON.stringify({checked,blocked,failed}));
});
exports.teyzaMobilePurgeSelfies=onSchedule({schedule:'every day 03:00',timeZone:'Africa/Johannesburg',region:'us-central1',maxInstances:1},async()=>{
  // Tracks every capture, including superseded selfies, so replacements cannot orphan private photos.
  const photos=await db.collection('teyzaVerificationPhotos').where('expiresAt','<=',Date.now()).limit(500).get();
  for(const record of photos.docs){const data=record.data();
    if(data.objectPath?.startsWith('teyza-private/mobile-verification/'+data.ownerUid+'/'))
      await bucket.file(data.objectPath).delete({ignoreNotFound:true});
    await record.ref.delete();
  }
  const expired=await db.collection('teyzaMobileVerification').where('expiresAt','<=',Date.now()).limit(200).get();
  for(const record of expired.docs){
    const data=record.data();
    if(!data.objectPath?.startsWith('teyza-private/mobile-verification/'+record.id+'/'))continue;
    await bucket.file(data.objectPath).delete({ignoreNotFound:true});
    await db.runTransaction(async tx=>{const current=await tx.get(record.ref);
      if(current.exists&&current.data().objectPath===data.objectPath&&current.data().expiresAt<=Date.now())
        tx.update(record.ref,{objectPath:admin.firestore.FieldValue.delete(),expiresAt:admin.firestore.FieldValue.delete(),photoRemovedAt:Date.now()});
    });
  }
  const identities=await db.collection('teyzaSellerIdentity').where('expiresAt','<=',Date.now()).limit(200).get();
  for(const record of identities.docs){const data=record.data();
    if(!data.objectPath?.startsWith('teyza-private/mobile-verification/'+record.id+'/'))continue;
    await bucket.file(data.objectPath).delete({ignoreNotFound:true});
    await db.runTransaction(async tx=>{const current=await tx.get(record.ref);
      const update=expiredIdentity(current.exists?current.data():null,data,Date.now(),admin.firestore.FieldValue.delete());
      if(update)tx.update(record.ref,update);
    });
  }
  const devices=await db.collection('teyzaMobileDevices').where('expiresAt','<=',Date.now()).limit(500).get();
  for(const d of devices.docs)await db.runTransaction(async tx=>{const current=await tx.get(d.ref);
    if(current.exists&&current.data().expiresAt<=Date.now())tx.delete(d.ref);});
});
