'use strict';
const D = require('./domain');
const {saveUpload}=require('./upload-storage');
const {createShopFront,valid:validShopFront}=require('./shop-front');
const offers=require('./shop-services');
const crypto = require('node:crypto');
const experience=require('./seller-experience');
const {createAdminSessions,protectedAdminAction,restrictedSupportAction,workspaceScope,acquisitionAction,requireAcquisitionSession}=require('./admin-session');
const catalogue=require('./catalogue');
const onboarding=require('./onboarding');
const operations=require('./operations');
const adminUsers=require('./admin-users');
const registration=require('./nbc-registration'),Pilot=require('./nbc-pilot-access');
const mandate=require('./mandate');
const wholesaleAdvertising=require('./wholesale-advertising');
const shopperAds=require('./shopper-ads');
const fieldAgents=require('./field-agents');
const ratings=require('./ratings');
const P=require('./publication'),ListingCredit=require('./listing-credit');
const locations=require('./shop-location');
const addresses=require('./shop-address');
const deletion=require('./account-deletion');
const billingCheckout=require('./billing-paystack'),EnhancedListing=require('./enhanced-listing-paystack');
const paystackRollout=require('./paystack-rollout');
const orderPaystack=require('./order-paystack');
const lenderChat=require('./lender-chat');
const lenderMarket=require('./lender-market');
const businessServices=require('./business-services');
const supplyConnect=require('./supply-connect');
// A consultant's personal application is a separate, explicitly requested
// self-only service context. It is not an acquisition session or a staff-role
// removal. No catalogue, payment, other-user evidence or Admin operation is
// available through this context.
const PERSONAL_OWNER=Symbol('personal-owner-application');
const personalOwnerActions=new Set([
 'seller_address_suggest','seller_address_select','seller_address_match','seller_owner_address_preview',
 'seller_claim_suggest','seller_claim_select','seller_claim_by_id','seller_directory_claim_by_id',
 'seller_register','seller_onboarding','seller_identity_submit',
 'seller_phone_session','seller_onboarding_complete','seller_location_read',
 'seller_location_save','shop_front_read','shop_front_submit',
 'verification_selfie','seller_whatsapp_preferences','seller_summary'
]);
function accountView(uid,account){
 if(!account)return null;
 if(account.uid!==uid)D.fail(403,'This seller account cannot be opened.');
 const fields=['shopName','category','businessType','address','approvalStatus','listingStatus','phone','companyName','registrationNumber'];
 return {uid,...Object.fromEntries(fields.map(k=>[k,typeof account[k]==='string'?account[k]:'']))};
}

function createService({db,bucket,sanitizeImage,encryptSelfie,decryptSelfie,getAuthUser=async()=>null,deleteAuthUser,disableAuthUser,revokeAuthTokens,revokeAppleToken,createPhoneToken,listAuthUsers,getAuthUserByEmail,createAuthUser,updateAuthUser,setAuthClaims,sendPasswordResetEmail,
  getPlacesKey=()=>'',getAddressSigningKey=()=>'',getPaystackSecret=()=>'',getPaystackWebhookSigningSecret=()=>'',getPaystackPlanCode=()=>'',paystackFetch=fetch,addressFetch=fetch,directoryFetch=fetch,allowLegacyPlaces=true,clock=Date.now}) {
  const doc = path => db.doc(path);
  const read = async path => { const snap = await doc(path).get(); return snap.exists?snap.data():null; };
  const owner = async uid => D.seller(await read('teyzaSellerAccounts/'+uid),uid);
  async function commerceFor(uid,{tx=null,shop,settings}={}){
    const get=async path=>{if(!tx)return read(path);const row=await tx.get(doc(path));return row.exists?row.data():null;};
    const [account,setup,verification,billing,payout,publicShop,config]=await Promise.all([
      get('teyzaSellerAccounts/'+uid),get('teyzaSellerOnboarding/'+uid),get('teyzaMobileVerification/'+uid),
      get('teyzaBilling/'+uid),get('teyzaSellerPayouts/'+uid),
      shop===undefined?get('teyzaPublicShops/'+uid):shop,settings===undefined?get('teyzaShopSettings/'+uid):settings]);
    return {account,setup,verification,billing,shop:publicShop,settings:config,
      commerce:offers.commerce(config,publicShop,{uid,category:account?.category,
        publication:P.state(uid,account,setup||{},verification,publicShop,billing,clock()),
        payout,environment:offers.paymentEnvironment(getPaystackSecret())})};
  }
  function shopperCommerce(commerce,auth){
    const eligible=orderPaystack.validShopperEmail(auth);
    return {...commerce,shopperPaymentEligible:eligible,
      shopperPaymentReason:eligible?'ready':'shopper_email_required'};
  }
  // Never start a trial during login, approval or product browsing.
  const trialAccount=async (_uid,account)=>account;
  const active = async uid => {
    const [shop,saved,setup,verification,billing]=await Promise.all(['teyzaPublicShops/','teyzaSellerAccounts/','teyzaSellerOnboarding/','teyzaMobileVerification/','teyzaBilling/'].map(p=>read(p+uid)));
    const account=await trialAccount(uid,saved);
    return P.assertLive(uid,account,setup||{},verification,shop,billing,clock());
  };
  async function requireApproval(tx,uid,shop){
    const [a,o,v,b]=await Promise.all(['teyzaSellerAccounts/','teyzaSellerOnboarding/','teyzaMobileVerification/','teyzaBilling/'].map(p=>tx.get(doc(p+uid))));
    return P.assertLive(uid,a.exists?a.data():null,o.exists?o.data():{},v.exists?v.data():null,shop,b.exists?b.data():null,clock());
  }
  async function synchronizeCatalogue(uid,{additions=[],procurementInputs=[],removedProductId=null,publishIntent=false}={}) {
    D.id(uid);
    return db.runTransaction(async tx=>{
      const accountRef=doc('teyzaSellerAccounts/'+uid),shopRef=doc('teyzaPublicShops/'+uid);
      const setupRef=doc('teyzaSellerOnboarding/'+uid),billRef=doc('teyzaBilling/'+uid);
      const [accountSnap,shopSnap,draftSnap,setupSnap,verificationSnap,settingsSnap,frontSnap,locationSnap,billingSnap,photoSnap,mandateSnap,servicesSnap,coverSnap]=await Promise.all([
        tx.get(accountRef),tx.get(shopRef),tx.get(db.collection('teyzaDraftProducts/'+uid+'/items').limit(201)),tx.get(setupRef),tx.get(doc('teyzaMobileVerification/'+uid)),tx.get(doc('teyzaShopSettings/'+uid)),tx.get(doc('teyzaShopFrontPhotos/'+uid)),tx.get(doc('teyzaShopLocations/'+uid)),tx.get(billRef),tx.get(db.collection('teyzaProductPhotos/'+uid+'/items').limit(201)),tx.get(doc('teyzaSellerMandates/'+uid)),
        tx.get(db.collection('teyzaBusinessServices/'+uid+'/items').limit(101)),tx.get(doc('teyzaBusinessCovers/'+uid))]);
      let account=accountSnap.exists?accountSnap.data():null;
      // Migrate old trials to free without billing or resetting trial dates.
      if(account?.listingPlan==='trial'){
        account={...account,listingPlan:'free'};
        tx.update(accountRef,{listingPlan:'free',updatedAt:new Date(clock())});
      }
      let effectiveBilling=billingSnap.exists?billingSnap.data():null;
      const m=mandateSnap.exists?mandateSnap.data():null,stamp=clock();
      // Existing mandates signed before the rollout receive only the remainder
      // of the original 7-day window; never restart on a read or correction.
      if(account?.uid===uid&&account.approvalStatus==='approved'&&m?.ownerUid===uid&&
         ['pending_provider_authentication','reviewed_pending_provider','submitted_to_netcash'].includes(m.status)&&
         Number.isFinite(m.acceptedAt)&&stamp>=m.acceptedAt&&stamp<m.acceptedAt+7*86400000&&
         !Number.isFinite(effectiveBilling?.mandateAccessFirstStartedAt)&&
         !['active','revoked'].includes(effectiveBilling?.mandateAccessStatus)&&
         (!effectiveBilling?.ownerUid||effectiveBilling.ownerUid===uid)){
        const patch={ownerUid:uid,mandateAccessStatus:'active',mandateAccessKind:'processing_7d',
          mandateAccessFirstStartedAt:m.acceptedAt,mandateAccessMandateId:m.mandateId,
          mandateAccessUntil:m.acceptedAt+7*86400000,mandateAccessStartedAt:m.acceptedAt,updatedAt:stamp};
        tx.set(billRef,patch,{merge:true});
        effectiveBilling={...(effectiveBilling||{}),...patch};
      }
      const registered=account?.uid===uid&&['spaza','retail','wholesale'].includes(account.category);
      if(additions.length&&account.category==='retail')D.fail(403,'Business accounts offer Services rather than shopping products.');
      if(additions.length&&!registered)D.fail(403,'Register your shop with this account first.');
      if(additions.length&&account.approvalStatus!=='approved')
        D.fail(403,'Your seller registration must be approved before adding products.');
      if(additions.length&&!P.eligible(uid,account,effectiveBilling,clock()))
        D.fail(403,'Activate product access before adding products, or ask an administrator about complimentary access.');
      const entries=draftSnap.docs.map(x=>({id:x.id,data:x.data()}));
      const existing=new Map(entries.map(p=>[p.id,p.data]));
      const added=[];let alreadyAdded=0;
      for(const row of additions){
        if(existing.has(row.id)){
          const old=existing.get(row.id);
          if(old.ownerUid!==uid||old.status!=='draft')D.fail(409,'This product reference is already in use. Refresh your products.');
          alreadyAdded++;continue; // A retry must never reset stock already reserved by an order.
        }
        const record={...row,ownerUid:uid,createdAt:new Date(clock()),updatedAt:new Date(clock())};
        entries.push({id:row.id,data:record});added.push({id:row.id,record});
      }
      if(additions.length&&entries.length>200)D.fail(422,'A shop can list up to 200 products. Remove an unused product first.');
      const shop=shopSnap.exists?shopSnap.data():null;
      const setup=setupSnap.exists?setupSnap.data():{};
      const verification=verificationSnap.exists?verificationSnap.data():null;
      const next=P.project(uid,{account,setup,verification,shop,settings:settingsSnap.exists?settingsSnap.data():{},
        front:frontSnap.exists?frontSnap.data():null,location:locationSnap.exists?locationSnap.data():null,
         billing:effectiveBilling,drafts:entries,photos:photoSnap.docs.map(x=>({id:x.id,data:x.data()})),removedProductId,now:clock()});
      const eligible=next?.status==='active',canPublish=Boolean(eligible&&P.eligible(uid,account,effectiveBilling,clock()));
      // Only an explicit seller product-add/sync can opt a legacy catalogue
      // into publication, and only with approved, active selling entitlement.
      // Background reconciliation must never publish legacy private drafts.
      if(next&&account.category==='retail'&&next.status==='active'&&
         coverSnap.exists&&coverSnap.data().ownerUid===uid&&coverSnap.data().publicDisplayConsentAt&&
         typeof coverSnap.data().imageUrl==='string'){
        next.photoUrl=coverSnap.data().imageUrl;
      }
      if(next&&account.category==='retail'){
        // Never mix an independent service business into the spaza product
        // checkout feed, even if old product drafts exist.
        next.products=[];next.productHighlights=[];next.catalogueEnabled=false;
        next.serviceHighlights=canPublish?servicesSnap.docs
          .map(d=>businessServices.serviceRow(uid,d.id,d.data())).filter(Boolean).slice(0,100):[];
      }
      if(next&&canPublish&&publishIntent&&account.category==='spaza'){
        next.catalogueEnabled=true;
        // Keep the legacy sellingEnabled flag unchanged so an explicit
        // catalogue opt-out can still hide products on subsequent refreshes.
        Object.assign(next,catalogue.range(uid,next,entries,{enabled:true,removedProductId,
          photos:photoSnap.docs.map(x=>({id:x.id,data:x.data()}))}));
      }
      if(next){
        const listing=eligible?'active':'not_listed';
        if(account.listingStatus!==listing)tx.update(accountRef,{listingStatus:listing,updatedAt:new Date(clock())});
        if(setup.requiredVersion===2&&setup.completedAt){
          const sellingStatus=eligible?'active':['pending_review','awaiting_subscription'].includes(next.status)?'pending_approval':next.status==='suspended'?'paused':'not_started';
          if(setup.sellingStatus!==sellingStatus)tx.set(setupRef,{sellingStatus,updatedAt:clock()},{merge:true});
        }
      }
      // Write purchasing information atomically for newly added catalogue products only.
      // Never copy cost prices to draft/public product records, or overwrite a saved
      // purchase requirement on catalogue retries.
      const purchasing=[];
      for(const item of added){
        const input=procurementInputs.find(p=>p.templateId===item.id.slice('catalog_'.length));
        if(input)purchasing.push(supplyConnect.catalogueDemand(account,item.record,input,clock()));
      }
      for(const item of purchasing)tx.set(doc('teyzaSupplyConnectRecords/'+item.id),item.record);
      for(const item of added)tx.set(doc('teyzaDraftProducts/'+uid+'/items/'+item.id),item.record);
      if(next&&JSON.stringify(next)!==JSON.stringify(shop))tx.set(shopRef,{...next,updatedAt:clock()});
      return {addedIds:added.map(p=>p.id),alreadyAdded,publication:canPublish?'live':'private',
        publicCount:canPublish&&account.category!=='wholesale'?next?.products?.length||0:0,
        savedCount:entries.filter(p=>p.data?.ownerUid===uid&&p.data?.status==='draft').length};
    });
  }
  // Wholesale prices are never exposed in the anonymous shopper directory.
  // Registered, reviewed spaza operators can source from live suppliers.
  async function assertSpazaBuyer(uid,tx=null){
    const refs=['teyzaSellerAccounts/','teyzaSellerOnboarding/','teyzaMobileVerification/','teyzaPublicShops/','teyzaBilling/'].map(x=>doc(x+uid));
    const entries=await Promise.all(refs.map(ref=>tx?tx.get(ref):ref.get()));
    const [a,o,v,p,b]=entries.map(row=>row.exists?row.data():null);
    if(a?.uid!==uid||a.category!=='spaza')D.fail(403,'Wholesale ordering is available to registered spaza shop owners only.');
    const state=P.state(uid,a,o||{},v,p,b,clock());
    if(!state.ready||!state.approved)D.fail(403,'Complete your spaza registration and seller approval to access wholesale prices.');
    // Previously activated merchants are migrated separately; new free or unpaid
    // accounts cannot unlock the R99 Basic wholesale stock benefit.
    if(!P.eligible(uid,a,b,clock()))D.fail(403,'Your shop needs a current Paystack membership or a valid time-limited admin access grant to view wholesale prices.');
    return a;
  }
  function wholesalePair(spazaUid,supplierUid){
    return doc('teyzaWholesaleConnections/'+D.id(spazaUid)+'_'+D.id(supplierUid));
  }
  async function connectedSupplier(spazaUid,supplierUid,tx=null){
    const ref=wholesalePair(spazaUid,supplierUid),snap=await (tx?tx.get(ref):ref.get());
    const link=snap.exists?snap.data():null;
    if(!link||link.spazaUid!==spazaUid||link.supplierUid!==supplierUid||link.status!=='approved')
      D.fail(403,'Connect with this wholesaler and receive approval before accessing wholesale prices or ordering stock.');
    return link;
  }
  function supplierOffer(shop,settings,link){
    const percent=Number.isInteger(link.discountPercent)&&link.discountPercent>=0&&link.discountPercent<=50?
      link.discountPercent:0;
    const products=(shop.products||[]).map(p=>({...p,
      priceCents:Math.max(1,Math.round(p.priceCents*(100-percent)/100))}));
    const fee=Number.isInteger(link.deliveryFeeCents)&&link.deliveryFeeCents>=0?
      link.deliveryFeeCents:offers.effective(settings,shop).deliveryFeeCents;
    return {shop:{...shop,products},settings:{...(settings||{}),deliveryFeeCents:fee},
      discountPercent:percent,deliveryFeeCents:fee};
  }
  async function rate(uid,kind,max,window) {
    const ref=doc('teyzaMobileLimits/'+uid+'_'+kind);
    await db.runTransaction(async tx => {
      const saved=await tx.get(ref),old=saved.exists?saved.data():{};
      const fresh=clock()-(old.start||0)>=window;
      const count=fresh?0:(old.count||0);
      if(count>=max)D.fail(429,'Please wait before trying again.');
      tx.set(ref,{start:fresh?clock():old.start,count:count+1});
    });
  }
  const sellerMandate=mandate.createMandate({db,bucket,sanitizeImage,encryptSelfie,decryptSelfie,getAuthUser,clock,rate,synchronize:synchronizeCatalogue});
  const agentWorkspace=fieldAgents.createFieldAgents({db,bucket,sanitizeImage,encryptSelfie,decryptSelfie,getPlacesKey:allowLegacyPlaces?getPlacesKey:()=>'',fetchImpl:addressFetch,directoryFetch,clock,rate});
  const shopRatings=ratings.createRatings({db,clock,rate});
  const shopAddress=addresses.createShopAddress({getPlacesKey,getSigningKey:getAddressSigningKey,fetchImpl:addressFetch,directoryFetch,allowLegacyPlaces,clock,rate});
  const shopLocation=locations.createShopLocation({db,clock,rate,synchronize:synchronizeCatalogue,shopAddress,allowLegacyRefresh:allowLegacyPlaces});
  const adminOperations=operations.createOperations({db,clock,rate,getAuthUser,getAuthUserByEmail,getVoucherKey:getAddressSigningKey,
    getPaystackMode:()=>getPaystackSecret().startsWith('sk_live_')?'live':'test',
    synchronize:synchronizeCatalogue});
  const adminUserManagement=adminUsers.createAdminUsers({db,clock,rate,listAuthUsers,getAuthUser,getAuthUserByEmail,createAuthUser,updateAuthUser,setAuthClaims,revokeAuthTokens,sendPasswordResetEmail});
  const sellerExperience=experience.createSellerExperience({db,clock,rate,getAuthUser,shopAddress});
  const advertising=wholesaleAdvertising.createWholesaleAdvertising({db,clock,rate});
  const shopperAdCampaigns=shopperAds.createShopperAds({db,bucket,sanitizeImage,clock,rate,
    getSecret:getPaystackSecret,getSigningSecret:getPaystackWebhookSigningSecret,send:paystackFetch});
  const enhancedListing=EnhancedListing.createEnhancedListing({db,clock,getSecret:getPaystackSecret,getSigningSecret:getPaystackWebhookSigningSecret,getAuthUser,send:paystackFetch,rate,refresh:synchronizeCatalogue});
  const sellerBilling=billingCheckout.createBilling({db,clock,getSecret:getPaystackSecret,
    getPlanCode:getPaystackPlanCode,getSigningSecret:getPaystackWebhookSigningSecret,send:paystackFetch,refresh:synchronizeCatalogue});
  const lenderChats=lenderChat.createLenderChat({db,clock,rate,getSecret:getPaystackSecret,send:paystackFetch});
  const lenderMarkets=lenderMarket.createLenderMarket({db,clock,getSecret:getPaystackSecret,send:paystackFetch});
  const shopperOrderPayments=orderPaystack.createOrderPaystack({db,clock,getSecret:getPaystackSecret,
    getSigningSecret:getPaystackWebhookSigningSecret,send:paystackFetch,rate});
  const sellerOnboarding=onboarding.createOnboarding({db,bucket,sanitizeImage,encryptSelfie,decryptSelfie,getAuthUser,createPhoneToken,clock,rate});
  const businessServiceManager=businessServices.createBusinessServices({db,bucket,sanitizeImage,clock,rate,synchronize:synchronizeCatalogue});
  async function syncSettings(uid,values) {
    const ref=doc('teyzaPublicShops/'+uid);
    await db.runTransaction(async tx => {
      const [snap,accountSnap,setupSnap,v,b]=await Promise.all([tx.get(ref),tx.get(doc('teyzaSellerAccounts/'+uid)),tx.get(doc('teyzaSellerOnboarding/'+uid)),tx.get(doc('teyzaMobileVerification/'+uid)),tx.get(doc('teyzaBilling/'+uid))]);
      const setup=setupSnap.exists?setupSnap.data():{};
      const account=D.seller(accountSnap.exists?accountSnap.data():null,uid);
      if(!snap.exists||snap.data().status!=='active'||!P.state(uid,account,setup,v.exists?v.data():null,snap.data(),b.exists?b.data():null,clock()).live)return;
      const update={};
      if(values.hours)update.hours=values.hours;
      if('pickupEnabled' in values) {
        Object.assign(update,offers.exposed(values));
      }
      tx.update(ref,update);
    });
  }
  const shopFront=createShopFront({db,bucket,sanitizeImage,clock,rate});
  const accountDeletion=deletion.createAccountDeletion({db,getAuthUser,deleteAuthUser,disableAuthUser,revokeAuthTokens,revokeAppleToken,clock});
  async function registeredShopper(uid){
    const profile=await read('teyzaShopperProfiles/'+uid);
    if(profile?.ownerUid!==uid||
       typeof profile.displayName!=='string'||profile.displayName.trim().length<2||
       typeof profile.phone!=='string'||profile.phone.replace(/\D/g,'').length<9||
       (profile.contactEmail&& (typeof profile.contactEmail!=='string'||!(/^[^@\s]+@[^@\s]+\.[^@\s]+$/).test(profile.contactEmail)))||
       typeof profile.address!=='string'||profile.address.trim().length<8||
       !P.coordinates(profile.latitude,profile.longitude))
      D.fail(403,'Save your name, phone and delivery address before shopping. An email address is optional.');
    return profile;
  }
  const adminSessions=createAdminSessions({db,clock,rate,getAuthUser});
  const supplyConnectService=supplyConnect.createSupplyConnect({db,clock,rate,workspaceScope});
  async function execute(auth, action, data={}, adminSession, context) {
    if(!auth?.uid)D.fail(401,'Sign in to continue.');
    const uid=D.id(auth.uid);
    const staffRestricted=auth.teyzaNbcOnboarding===true||auth.teyzaAcquisitionAdmin===true;
    async function currentAcquisitionIdentity(){
      if(!staffRestricted||workspaceScope(auth)!=='acquisition'||auth.firebase?.sign_in_provider==='anonymous')D.fail(403,'A valid Business Acquisition identity is required.');
      const user=await getAuthUser(uid);
      const claims=user?.customClaims;
      if(!user||user.uid!==uid||user.disabled===true||user.emailVerified!==true||
        workspaceScope(claims)!=='acquisition'||Pilot.onboarding(auth)!==Pilot.onboarding(claims)||Pilot.legacy(auth)!==Pilot.legacy(claims))
        D.fail(403,'Your staff account permissions have changed. Sign in again.');
      return user;
    }
    // Explicit mobile-only dispatch; never accept an Admin session, a
    // caller-selected UID, a nested role, or an arbitrary action.
    if(action==='personal_owner_application'){
      if(adminSession!==undefined||context!==undefined)D.fail(403,'Use your personal business application, not a staff session.');
      await currentAcquisitionIdentity();
      const op=data.operation,input=data.input??{};
      if(!personalOwnerActions.has(op)||!input||typeof input!=='object'||Array.isArray(input)||
        Object.keys(data).some(k=>!['operation','input'].includes(k))||
        ['uid','sellerUid','ownerUid','targetUid','adminSession','auth','role','customClaims'].some(k=>Object.hasOwn(input,k)))
        D.fail(403,'This operation is not available in your personal application.');
      return execute(auth,op,input,undefined,PERSONAL_OWNER);
    }
    if(action==='admin_session_start')return adminSessions.start(auth);
    if(action==='admin_session_end')return adminSessions.end(auth,adminSession);
    if(action==='admin_session_touch')return adminSessions.touch(auth,adminSession,data);
    // Restricted staff credentials cannot dispatch any other workspace or
    // non-acquisition service action, even if the client forges a menu request.
    // Account-deletion self-service remains available to the account owner.
    if(auth.teyzaNbcOnboarding===true||auth.teyzaAcquisitionAdmin===true){
      if(workspaceScope(auth)!=='acquisition')D.fail(403,'Conflicting administrator roles. Contact the project owner.');
      if(action==='admin_access')return {admin:false};
      const personal=context===PERSONAL_OWNER&&personalOwnerActions.has(action)&&adminSession===undefined;
      const directory=action==='account_directory_read'&&adminSession===undefined;
      if(!personal&&!directory&&!acquisitionAction(action)&&!['admin_session_status','account_deletion_request','account_deletion_status','account_apple_revoke'].includes(action))
        D.fail(403,'This account has Business Acquisition access only.');
    }
    // Gate privileged actions BEFORE any dispatch, including legacy account closure,
    // payment, evidence and moderation actions. A missing token is never a fallback.
    if(restrictedSupportAction(auth,action)&&adminSession===undefined){
      const user=await getAuthUser(uid);
      if(user?.customClaims?.teyzaAdmin===true)D.fail(401,'Administrators must sign in through Admin with an active password session.');
      if(!user||user.uid!==uid||user.disabled===true||user.emailVerified!==true||user.customClaims?.teyzaSupportAgent!==true)
        D.fail(403,'Verified Teyza support-agent access is required.');
      // The operations module still enforces the existing support-only recent-auth
      // window, action allowlist and active WhatsApp-thread restriction.
    }else if(protectedAdminAction(action)||adminSession!==undefined||action==='admin_session_status'){
      auth=await adminSessions.validate(auth,adminSession);
      if(action==='admin_session_status')return {active:true,...(workspaceScope(auth)==='acquisition'?{scope:'acquisition'}:{}),...(Pilot.onboarding(auth)?{registration:await registration.registrationStatus(db,uid)}:{})};
      if(Pilot.onboarding(auth)&&acquisitionAction(action)){
        const current=await Pilot.status(db,uid);
        if(!current.enabled)D.fail(403,'Consultant onboarding only. Operational Business Acquisition is not enabled yet.');
        auth=Pilot.adapt(auth,current.enabled);
      }
    }
    // Account deletion must be available regardless of an unverified email or
    // shop approval. Pending-closure users cannot create more data or orders.
    if(deletion.actions.has(action))return accountDeletion.execute(auth,action,data);
    const deletionRecord=await read('teyzaAccountDeletionRequests/'+uid);
    if(deletionRecord&&deletionRecord.status!=='completed'&&auth.teyzaAdmin!==true)
      D.fail(403,'Your account deletion is being processed. Save your deletion reference and contact Teyza support if you need assistance.');
    // Authenticated owner lookup is read-only. Explicit absence is distinct
    // from a transport failure and cannot silently open a new seller record.
    if(action==='seller_account_read')return {account:accountView(uid,await read('teyzaSellerAccounts/'+uid))};
    if(action==='account_directory_read'){
      if(adminSession!==undefined)D.fail(403,'Open the personal mobile account selector.');
      if(auth.firebase?.sign_in_provider==='anonymous')D.fail(403,'Sign in to check your accounts.');
      if(staffRestricted)await currentAcquisitionIdentity();
      const [account,profile,agent]=await Promise.all([read('teyzaSellerAccounts/'+uid),read('teyzaShopperProfiles/'+uid),read('teyzaFieldAgents/'+uid)]);
      const seller=accountView(uid,account);
      // Unknown categories are not treated as missing: preserve the record.
      const sellerUsable=!!seller&&['spaza','retail','wholesale'].includes(seller.category);
      return {schema:1,uid,staffRole:staffRestricted?'nbc':auth.teyzaAdmin===true?'admin':auth.teyzaSupportAgent===true?'support':null,
        staffApplicationOnly:staffRestricted,shopperAvailable:!staffRestricted&&profile?.ownerUid===uid,
        agentApproved:!staffRestricted&&agent?.uid===uid&&agent.status==='approved'&&!!(auth.email_verified||auth.phone_number),
        sellerAccount:seller,sellerUsable,canApplySeller:!seller,canUseShopper:!staffRestricted};
    }
    if(context===PERSONAL_OWNER&&action==='seller_summary'){
      // The verification camera needs a status, not a catalogue refresh,
      // billing snapshot, or private seller/finance data.
      await owner(uid);
      const result=await sellerOnboarding.execute(auth,'seller_onboarding');
      return {settings:{},verification:result.selfie??{status:'not_submitted'}};
    }
    if(action==='shopper_profile_read'){
      const profile=await read('teyzaShopperProfiles/'+uid);
      return {profile:profile?.ownerUid===uid?profile:null};
    }
    if(action==='shopper_profile_save'){
      const address=D.text(data.address,'delivery street address',300);
      if(address.length<8)D.fail(422,'Enter your full delivery address.');
      const displayName=D.text(data.displayName,'shopper name',120);
      const phone=D.text(data.phone,'shopper phone',30);
      if(phone.replace(/\D/g,'').length<9||phone.replace(/\D/g,'').length>15)
        D.fail(422,'Enter a valid contact number.');
      const lat=Number(data.latitude),lng=Number(data.longitude);
      if(!P.coordinates(lat,lng))D.fail(422,'Select an address with a valid map location.');
      const area=D.text(data.area||'','delivery area',130,false);
      const city=D.text(data.city||'','delivery city',130,false);
      const suppliedEmail=D.text(data.email||'','shopper contact email',150,false).trim().toLowerCase();
      if(suppliedEmail&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(suppliedEmail))
        D.fail(422,'Enter a valid email address or leave it blank.');
      // Do NOT pretend the contact email verifies Firebase identity.
      // It is used for communication, while account authority stays with UID.
      const profile={ownerUid:uid,displayName,phone,address,area,city,
        latitude:lat,longitude:lng,contactEmail:suppliedEmail,
        email:typeof auth.email==='string'?auth.email:'',
        emailVerified:auth.email_verified===true,updatedAt:clock()};
      await doc('teyzaShopperProfiles/'+uid).set(profile,{merge:true});
      return {saved:true,profile};
    }
    if(fieldAgents.actions.has(action))return agentWorkspace.execute(auth,action,data);
    if(addresses.adminAreaActions.has(action)){if(auth.teyzaAcquisitionAdmin===true)requireAcquisitionSession(auth,action,clock);else experience.recentAdmin(auth,clock);return shopAddress.execute(uid,action,data);}
    if(addresses.actions.has(action))return shopAddress.execute(uid,action,data);
    if(locations.actions.has(action))return shopLocation.execute(auth,action,data);
    if(ratings.actions.has(action))return shopRatings.execute(auth,action,data);
    // Mandate signing is not payment or permission to activate product selling.
    // Website-only seller billing is an independently reviewed rollout. Leave it
    // disabled until the operator has verified the plan, consent terms, webhook
    // and mobile-store policy. Physical-goods checkout remains independent.
    if(action==='billing_checkout' && process.env.TEYZA_SELLER_PAYSTACK_ENABLED!=='true')
      D.fail(503,'Seller website checkout is not enabled. No payment has been initiated.');
    if(action==='billing_checkout' && !paystackRollout.allowed(uid))
      D.fail(403,'Seller membership checkout is not yet available for this account. No charge has been initiated.');
    if(action==='billing_checkout' && data.checkoutChannel!=='web')
      D.fail(422,'Seller subscriptions can be purchased only through the approved Teyza website.');
    if(action==='promote_checkout')D.fail(410,'New paid promotions are not currently offered.');
    if(EnhancedListing.actions.has(action))return enhancedListing.execute(auth,action,data);
    if(billingCheckout.actions.has(action))return sellerBilling.execute(auth,action,data);
    if(orderPaystack.actions.has(action))return shopperOrderPayments.execute(auth,action,data);
    if(lenderChat.actions.has(action))return lenderChats.execute(auth,action,data);
    if(lenderMarket.actions.has(action))return lenderMarkets.execute(auth,action,data);
    // Netcash cannot collect the subscription. Preserve historic requests and
    // owner withdrawal, but reject new mandates and administrative provider
    // acceptance/extension so a retired payment rail cannot grant fresh access.
    if(['seller_mandate_submit','ops_mandate_review','ops_mandate_record_netcash_submission',
        'ops_mandate_provider_confirm'].includes(action))
      D.fail(410,'Netcash mandate collection is retired. Existing records remain available for secure review, but new collection requests are closed.');
    if(mandate.actions.has(action))return sellerMandate.execute(auth,action,data);
    if(adminUsers.actions.has(action))return adminUserManagement.execute(auth,action,data);
    if(operations.actions.has(action))return adminOperations.execute(auth,action,data);
    if(['shop_front_read','shop_front_submit'].includes(action))return shopFront.execute(auth,action,data);
    if(onboarding.actions.has(action))return sellerOnboarding.execute(auth,action,data);
    const isShopperAction=['order_quote','order_request','order_list',
      'chat_open','chat_list','chat_read','chat_send','chat_block','chat_report',
      'notification_list','notification_read','notification_preferences',
      'notification_device_save','notification_device_delete'].includes(action);
    // One-time location + contact onboarding is sufficient for a basic buyer
    // account. Never use this bypass for seller approvals, finance or stock.
    let shopperProfile=null;
    if(!auth.email_verified&&!auth.phone_number){
      if(isShopperAction)shopperProfile=await registeredShopper(uid);
      else if(!['seller_register','seller_whatsapp_preferences','verification_selfie','seller_summary','catalogue_add','catalogue_sync'].includes(action))
        D.fail(403,'Verify your email or mobile number before using seller services.');
    }
    if(supplyConnect.actions.has(action))return supplyConnectService.execute(auth,action,data);
    if(businessServices.actions.has(action))return businessServiceManager.execute(auth,action,data);
    if(experience.actions.has(action))return sellerExperience.execute(auth,action,data);
    if(wholesaleAdvertising.actions.has(action))return advertising.execute(auth,action,data);
    if(shopperAds.actions.has(action))return shopperAdCampaigns.execute(auth,action,data);
    if(action==='wholesale_link_request'){
      const account=await read('teyzaSellerAccounts/'+uid);
      if(account?.uid!==uid||account.category!=='spaza'||account.deletionPending===true)
        D.fail(403,'Register your spaza shop before requesting a wholesale supplier link.');
      const placeId=D.text(data.placeId,'Google business reference',200);
      if(!/^[A-Za-z0-9_-]{4,200}$/.test(placeId))D.fail(422,'Choose a valid Google-listed wholesale supplier.');
      const name=D.text(data.name,'supplier name',140);
      const address=D.text(data.address||'','supplier address',300,false);
      await rate(uid,'wholesale-link-request',5,86400000);
      const requestId=crypto.createHash('sha256').update(uid+':'+placeId).digest('hex');
      const ref=doc('teyzaWholesaleLinkRequests/'+requestId);
      const old=await ref.get();
      if(old.exists)return {requested:true,alreadyRequested:true,reference:requestId};
      await ref.create({requesterUid:uid,placeId,supplierName:name,address,
        status:'awaiting_supplier_outreach',source:'google_places',createdAt:clock()});
      return {requested:true,reference:requestId};
    }
    if(action==='wholesale_connection_request'){
      await assertSpazaBuyer(uid);
      const supplierUid=D.id(data.supplierUid);
      if(supplierUid===uid)D.fail(422,'Choose a different wholesale business.');
      const supplier=await active(supplierUid);
      if(supplier.shopCategory!=='wholesale')D.fail(422,'This shop is not a verified wholesale supplier.');
      await rate(uid,'wholesale-connect',12,86400000);
      const ref=wholesalePair(uid,supplierUid);
      return db.runTransaction(async tx=>{
        const old=await tx.get(ref);
        if(old.exists&&['pending','approved'].includes(old.data().status))
          return {status:old.data().status,alreadyRequested:true};
        tx.set(ref,{spazaUid:uid,supplierUid,status:'pending',
          discountPercent:0,deliveryFeeCents:null,
          createdAt:old.exists?old.data().createdAt:clock(),updatedAt:clock()});
        return {status:'pending',requested:true};
      });
    }
    if(action==='wholesale_connection_respond'){
      const account=await owner(uid);
      if(account.category!=='wholesale')D.fail(403,'Only verified wholesaler owners can respond.');
      await active(uid);
      const buyerUid=D.id(data.spazaUid),status=data.status;
      if(!['approved','declined'].includes(status))D.fail(422,'Accept or decline the connection.');
      // Terms are always chosen by the supplier, not the spaza client.
      const discountPercent=data.discountPercent??0;
      if(!Number.isInteger(discountPercent)||discountPercent<0||discountPercent>50)
        D.fail(422,'Discount must be between 0% and 50%.');
      const deliveryFeeCents=data.deliveryFeeCents??null;
      if(deliveryFeeCents!==null&&(!Number.isInteger(deliveryFeeCents)||
          deliveryFeeCents<0||deliveryFeeCents>1000000))
        D.fail(422,'Enter a valid delivery fee in cents.');
      const buyer=await owner(buyerUid);
      if(buyer.category!=='spaza')D.fail(403,'Only registered spaza shops can connect.');
      await rate(uid,'wholesale-respond',50,3600000);
      const ref=wholesalePair(buyerUid,uid);
      return db.runTransaction(async tx=>{
        const old=await tx.get(ref);
        if(!old.exists||old.data().supplierUid!==uid||old.data().spazaUid!==buyerUid)
          D.fail(404,'This spaza shop has not requested a connection.');
        if(old.data().status==='declined'&&status==='approved')
          D.fail(409,'The spaza must send a new connection request.');
        tx.update(ref,{status,discountPercent:status==='approved'?discountPercent:0,
          deliveryFeeCents:status==='approved'?deliveryFeeCents:null,updatedAt:clock()});
        return {status,spazaUid:buyerUid};
      });
    }
    if(action==='wholesale_connection_chat_open'){
      const account=await owner(uid);
      if(!['spaza','wholesale'].includes(account.category))
        D.fail(403,'Only connected spaza shops and wholesalers can open supplier chat.');
      const supplierUid=account.category==='wholesale'?uid:D.id(data.supplierUid);
      const spazaUid=account.category==='spaza'?uid:D.id(data.spazaUid);
      await active(supplierUid);
      await assertSpazaBuyer(spazaUid);
      await connectedSupplier(spazaUid,supplierUid);
      await rate(uid,'wholesale-chat-open',20,60000);
      const supplier=await owner(supplierUid),spaza=await owner(spazaUid);
      const ref=doc('teyzaMobileChats/'+D.threadId(supplierUid,spazaUid));
      await db.runTransaction(async tx=>{
        const saved=await tx.get(ref);
        if(saved.exists)D.member(saved.data(),uid);
        for(const member of [supplierUid,spazaUid])
          tx.set(doc('teyzaMobileChatIndex/'+member+'/threads/'+ref.id),
            {updatedAt:saved.exists?saved.data().updatedAt:clock()});
        if(saved.exists)return;
        tx.set(ref,{ownerUid:supplierUid,shopperUid:spazaUid,
          members:[supplierUid,spazaUid],shopName:supplier.shopName,
          shopperName:spaza.shopName,lastMessage:'',messageCount:0,
          updatedAt:clock(),ownerUnread:0,shopperUnread:0,
          wholesalePartnerChat:true});
      });
      return {threadId:ref.id,shopName:account.category==='spaza'?
        supplier.shopName:spaza.shopName};
    }
    if(action==='wholesale_connections'){
      const account=await owner(uid);
      if(!['spaza','wholesale'].includes(account.category))D.fail(403,'Only shop owners can view wholesale connections.');
      const supplier=account.category==='wholesale';
      const rows=await db.collection('teyzaWholesaleConnections')
        .where(supplier?'supplierUid':'spazaUid','==',uid).limit(100).get();
      const entries=await Promise.all(rows.docs.map(async snap=>{
        const item=snap.data(),otherUid=supplier?item.spazaUid:item.supplierUid;
        const other=await read('teyzaSellerAccounts/'+otherUid);
        return other?.uid===otherUid?{...item,id:snap.id,
          name:other.shopName||'Shop',area:other.address||''}:null;
      }));
      return {connections:entries.filter(Boolean)};
    }
    if(action==='wholesale_directory'){
      await assertSpazaBuyer(uid);await rate(uid,'wholesale-discovery',40,60000);
      const results=await publicDirectory(data.after||'',true);
      results.entries=await Promise.all(results.entries.map(async entry=>{
        const supplierUid=entry.id;
        const link=await read(wholesalePair(uid,supplierUid).path);
        if(link?.spazaUid===uid&&link.supplierUid===supplierUid&&link.status==='approved'){
          // Public wholesaler records intentionally contain no products.
          // Restore the private range ONLY after verifying the authenticated
          // spaza's approved supplier link and the current supplier listing.
          const source=await read('teyzaPublicShops/'+supplierUid);
          if(source?.sellerUid!==supplierUid||source.status!=='active'||source.shopCategory!=='wholesale')
            D.fail(409,'The linked supplier is not available. Refresh your connections.');
          const offered=supplierOffer({...entry,products:Array.isArray(source.products)?source.products:[]},
            await read('teyzaShopSettings/'+supplierUid),link);
          return {...entry,products:offered.shop.products,
            productHighlights:offered.shop.products.map(p=>({
              id:p.id,name:p.name,category:p.category,inStock:p.stock>0,
              priceCents:p.priceCents,imageUrl:p.imageUrl||''
            })),connected:true,connectionStatus:'approved',
            discountPercent:offered.discountPercent,deliveryFeeCents:offered.deliveryFeeCents};
        }
        return {...entry,connected:false,connectionStatus:link?.status||'none',
          discountPercent:0,products:[],productHighlights:[],deliveryFeeCents:null};
      }));
      return results;
    }
    if(action==='catalogue_add'||action==='catalogue_sync'){
      await owner(uid);await rate(uid,'catalogue-edit',30,60000);
      const procurementInputs=action==='catalogue_add'&&Array.isArray(data.products)?data.products.filter(p=>p&&p.procurement!=null).map(p=>({...p.procurement,templateId:p.templateId})):[];
      return synchronizeCatalogue(uid,{procurementInputs,additions:action==='catalogue_add'?catalogue.selection(data.products):[],
        removedProductId:action==='catalogue_sync'&&data.removedProductId?D.id(data.removedProductId):null,
        publishIntent:true});
    }
    if (action==='seller_summary') {
      await owner(uid);await synchronizeCatalogue(uid);
      const account=await trialAccount(uid,await owner(uid));
      const [config,verification,finance,catalogue,photos,publicShop,setup,location,front,billing,promotion,businessCover,payout]=await Promise.all([
        read('teyzaShopSettings/'+uid),read('teyzaMobileVerification/'+uid),
        db.collection('teyzaCreditEnquiries/'+uid+'/requests').orderBy('createdAt','desc').limit(30).get(),
        read('teyzaCatalogueSubmissions/'+uid),db.collection('teyzaProductPhotos/'+uid+'/items').limit(200).get(),
        read('teyzaPublicShops/'+uid),read('teyzaSellerOnboarding/'+uid),read('teyzaShopLocations/'+uid),read('teyzaShopFrontPhotos/'+uid),read('teyzaBilling/'+uid),read('teyzaPromotions/'+uid),read('teyzaBusinessCovers/'+uid),read('teyzaSellerPayouts/'+uid)]);
      const publication=P.state(uid,account,setup||{},verification,publicShop,billing,clock()),pin=P.locationFor(uid,account,location,publicShop,clock());
      return {listingPlan:account.listingPlan==='trial'?'free':account.listingPlan||'free',
        listingPaid:P.entitled(uid,account,billing,clock()),
        businessListingCredit:ListingCredit.state(uid,account,clock()),
        enhancedListingPaid:EnhancedListing.paidState(uid,account,clock()),
        businessListingIntroduction:(ListingCredit.state(uid,account,clock())?.active||EnhancedListing.paidState(uid,account,clock())?.active)?String(account.businessListingIntroduction||'').slice(0,300):'',
        pilotCheckoutEligible:paystackRollout.allowed(uid),
        complimentaryAccess:P.complimentary(uid,account,billing,clock()),
        mandateAccessActive:P.mandateAccess(uid,account,billing,clock()),
        mandateAccessKind:billing?.mandateAccessKind||null,
        mandateAccessUntil:P.mandateAccess(uid,account,billing,clock())?billing.mandateAccessUntil:null,
        complimentaryUntil:P.complimentary(uid,account,billing,clock())?billing.adminComplimentaryUntil:null,
        paidUntil:billing?.paidUntil||null,renewalSetup:billing?.renewalSetup||null,
        promotionEndsAt:promotion?.endsAt||null,
        promotionActive:P.entitled(uid,account,billing,clock())&&promotion?.ownerUid===uid&&promotion.status==='active'&&promotion.endsAt>clock(),
         settings:{...(config||{}),...offers.effective(config,publicShop)},
         commerce:offers.commerce(config,publicShop,{uid,category:account.category,publication,payout,
          environment:offers.paymentEnvironment(getPaystackSecret())}),
         shopFront:validShopFront(front,uid)?{photoId:front.photoId}:null,
         businessCoverUrl:account.category==='retail'&&businessCover?.ownerUid===uid&&businessCover.publicDisplayConsentAt?businessCover.imageUrl||'':'',
        approvalStatus:publication.approved?'approved':'pending',setupComplete:publication.ready,
        // One authoritative business approval; free directory visibility and
        // paid selling/wholesale advertising are independently reported.
        // Never infer a payment from an admin approval or temporary grant.
        shopLive:publication.live&&publicShop?.status==='active'&&Boolean(pin),
        premiumAccount:P.entitled(uid,account,billing,clock()),
        sellerBusinessType:account.category,
        sellingAccessState:!publication.approved?'awaiting_business_approval':
          !publication.ready?'complete_shop_setup':
          !publication.live?'listing_not_live':
          P.entitled(uid,account,billing,clock())?'premium_account':
          P.complimentary(uid,account,billing,clock())||P.mandateAccess(uid,account,billing,clock())?'temporary_access':
          'upgrade_required',
        location:pin,hasLocation:Boolean(pin),publicationStatus:publication.live&&publicShop?.status==='active'?'active':publication.status,
        sellingEnabled:publication.canSell&&(publicShop?.sellingEnabled===true||publicShop?.catalogueEnabled===true),identityVerified:publication.approved,
        publicProductCount:account.category==='wholesale'?0:publication.canSell?publicShop?.products?.length||0:0,
        publicCatalogueAllowed:account.category!=='wholesale',
        canPublishProducts:publication.canSell,
        productPublicationReason:account.category==='wholesale'?'listing_only':!publication.approved?'seller_approval_pending':!publication.ready?'shop_setup_incomplete':!publication.hasListing?'selling_access_inactive':publicShop?.status!=='active'?'shop_not_active':
          publicShop?.products?.length?'published':'not_published',
        verification:verification?{status:verification.status,submittedAt:verification.submittedAt,reviewNote:verification.reviewNote||''}:null,
        credit:finance.docs.map(x=>({id:x.id,...x.data()})).sort((a,b)=>b.createdAt-a.createdAt),
        rating:publicShop?.ratingSource==='teyza_completed_orders'?publicShop.rating:null,
        ratingCount:publicShop?.ratingSource==='teyza_completed_orders'?publicShop.ratingCount:0,
        catalogueStatus:catalogue?.status||'not_submitted',photos:photos.docs.map(x=>({id:x.id,url:x.data().url}))};
    }
    if(action==='update_services'){
      await owner(uid);await rate(uid,'settings',40,60000);
      const allowed=['deliveryEnabled','pickupEnabled','cashback','cardPayments','onlineOrdersEnabled','onlinePaymentsEnabled','liveChatEnabled','deliveryFeeCents','deliveryRadiusKm','deliveryNotes','cashDiscountPercent','cardPaymentFeePercent'];
      if(!Object.keys(data).length||Object.keys(data).some(k=>!allowed.includes(k)))D.fail(422,'Choose valid shop service settings.');
      const values=await db.runTransaction(async tx=>{
        const ref=doc('teyzaShopSettings/'+uid);
        const [s,a,p]=await Promise.all([tx.get(ref),tx.get(doc('teyzaSellerAccounts/'+uid)),tx.get(doc('teyzaPublicShops/'+uid))]);
        D.seller(a.exists?a.data():null,uid);
        const next=D.settings({...offers.effective(s.exists?s.data():null,p.exists?p.data():null),...data});
        const saved={...next};
        for(const key of ['onlineOrdersEnabled','onlinePaymentsEnabled'])
          if(!Object.hasOwn(data,key)&&typeof (s.exists?s.data():null)?.[key]!=='boolean')delete saved[key];
        tx.set(ref,{...saved,ownerUid:uid,updatedAt:clock()},{merge:true});return next;
      });
      await syncSettings(uid,values);return {saved:true,settings:values,commerce:(await commerceFor(uid)).commerce};
    }
    if(action==='save_services'||action==='save_hours'||action==='save_restock') {
      await owner(uid);await rate(uid,'settings',40,60000);
      let values;
      if(action==='save_services'){
        values=await db.runTransaction(async tx=>{
          const ref=doc('teyzaShopSettings/'+uid);
          const [s,a]=await Promise.all([tx.get(ref),tx.get(doc('teyzaSellerAccounts/'+uid))]);
          D.seller(a.exists?a.data():null,uid);
          // Older app versions do not send this optional setting. Preserve the
          // seller's choice until a current client explicitly changes it.
          const previous=offers.effective(s.exists?s.data():null);
          const next=D.settings({...data,cashDiscountPercent:Object.hasOwn(data,'cashDiscountPercent')?
            data.cashDiscountPercent:previous.cashDiscountPercent,
            onlineOrdersEnabled:Object.hasOwn(data,'onlineOrdersEnabled')?data.onlineOrdersEnabled:previous.onlineOrdersEnabled,
            onlinePaymentsEnabled:Object.hasOwn(data,'onlinePaymentsEnabled')?data.onlinePaymentsEnabled:previous.onlinePaymentsEnabled});
          const saved={...next};
          for(const key of ['onlineOrdersEnabled','onlinePaymentsEnabled'])
            if(!Object.hasOwn(data,key)&&typeof (s.exists?s.data():null)?.[key]!=='boolean')delete saved[key];
          tx.set(ref,{...saved,ownerUid:uid,updatedAt:clock()},{merge:true});return next;
        });
      }else{
        values=action==='save_hours'?{hours:D.hours(data.hours),timezone:'Africa/Johannesburg'}:{restockList:D.restock(data.items)};
        await doc('teyzaShopSettings/'+uid).set({...values,ownerUid:uid,updatedAt:clock()},{merge:true});
      }
      if(action!=='save_restock')await syncSettings(uid,values);
      return action==='save_services'?{saved:true,settings:values,commerce:(await commerceFor(uid)).commerce}:{saved:true};
    }
    if(action==='credit_enquiry') {
      await owner(uid);const values=D.credit(data);await rate(uid,'credit',3,86400000);
      const ref=db.collection('teyzaCreditEnquiries/'+uid+'/requests').doc();
      await ref.set({...values,ownerUid:uid,ownerEmail:auth.email||'',createdAt:clock()});
      return {id:ref.id,status:values.status};
    }
    if(action==='verification_selfie'||action==='product_photo') {
      const account=await owner(uid);
      if(action==='product_photo'){
        if(account.approvalStatus!=='approved')D.fail(403,'Your seller registration must be approved before adding product photos.');
        if(!P.eligible(uid,account,await read('teyzaBilling/'+uid),clock()))D.fail(403,'Activate product access before adding product photos.');
      }
      if(data.consent!==true)D.fail(422,'Confirm that you want to submit this photo.');
      const bytes=D.imageBytes(data.imageBase64);
      await rate(uid,action,action==='verification_selfie'?5:30,3600000);
      let jpeg;try{jpeg=await sanitizeImage(bytes);}catch(_){D.fail(422,'This photo could not be read. Take another photo.');}
      const stamp=clock();
      if(action==='verification_selfie') {
        const submissionId=crypto.randomUUID();
        const path='teyza-private/mobile-verification/'+uid+'/'+submissionId+'.enc';
        const encrypted=await encryptSelfie(jpeg);
        // Register cleanup first: an interrupted upload must not orphan a private photo.
        await doc('teyzaVerificationPhotos/'+submissionId).set({ownerUid:uid,objectPath:path,expiresAt:stamp+90*86400000});
        await saveUpload(bucket,path,encrypted,{contentType:'application/octet-stream',resumable:false,
          metadata:{cacheControl:'private,no-store'}});
        await db.runTransaction(async tx=>{
          const ref=doc('teyzaPublicShops/'+uid),accountRef=doc('teyzaSellerAccounts/'+uid),setupRef=doc('teyzaSellerOnboarding/'+uid);
          const [snap,a,o]=await Promise.all([tx.get(ref),tx.get(accountRef),tx.get(setupRef)]);
          D.seller(a.exists?a.data():null,uid);
          tx.update(accountRef,{approvalStatus:'pending',listingStatus:'not_listed',updatedAt:new Date(stamp)});
          if(o.exists&&o.data().requiredVersion===2)tx.set(setupRef,{sellingStatus:'not_started',updatedAt:stamp},{merge:true});
          tx.set(doc('teyzaMobileVerification/'+uid),{ownerUid:uid,status:'pending_review',submissionId,
            method:'selfie_manual_review',objectPath:path,submittedAt:stamp,expiresAt:stamp+90*86400000,
            consentVersion:'selfie-review-v1',consentAt:stamp});
          if(snap.exists&&snap.data().sellerUid===uid)tx.update(ref,{sellingEnabled:false,approvalStatus:'pending',identityVerified:false,verificationStatus:'pending_review',...(!P.held(snap.data())&&o.data()?.moderationBlocked!==true?{status:'pending_setup',moderationSource:'onboarding'}:{})});
        });
        return {status:'pending_review'};
      }
      const productId=D.id(data.productId);
      const product=await read('teyzaDraftProducts/'+uid+'/items/'+productId);
      if(!product||product.ownerUid!==uid||product.status!=='draft')D.fail(403,'Save your product draft before adding its photo.');
      const token=crypto.randomUUID(),path='teyza/product-photos/'+uid+'/'+productId+'/'+token+'.jpg';
      await saveUpload(bucket,path,jpeg,{contentType:'image/jpeg',resumable:false,
        metadata:{metadata:{firebaseStorageDownloadTokens:token}}});
      const url='https://firebasestorage.googleapis.com/v0/b/'+bucket.name+'/o/'+encodeURIComponent(path)+'?alt=media&token='+token;
      await doc('teyzaProductPhotos/'+uid+'/items/'+productId).set({ownerUid:uid,url,objectPath:path,updatedAt:stamp});
      await synchronizeCatalogue(uid);
      return {url};
    }
    if(action==='verification_review')D.fail(409,'Use the current seller review screen to review a submission.');
    if(action==='verification_read') {
      experience.recentAdmin(auth,clock);
      const target=D.id(data.sellerUid),ref=doc('teyzaMobileVerification/'+target),record=await read(ref.path);
      if(target===uid)D.fail(403,'Another administrator must review your own shop.');
      if(!record||record.ownerUid!==target||record.expiresAt<=clock()||!record.objectPath||
        !record.objectPath.startsWith('teyza-private/mobile-verification/'+target+'/'))D.fail(404,'No current selfie submission is available.');
      const submissionId=record.submissionId||'legacy_'+record.submittedAt;
      if(data.submissionId!==submissionId)D.fail(409,'This selfie changed. Refresh the review queue.');
      const [bytes]=await bucket.file(record.objectPath).download();
      await doc('teyzaVerificationViews/'+uid+'/submissions/'+submissionId).set({sellerUid:target,viewedAt:clock()});
      return {imageBase64:(await decryptSelfie(bytes)).toString('base64')};
    }
    if(action==='catalogue_submit') {
      await owner(uid);await rate(uid,'catalogue',10,3600000);
      const [drafts,photos]=await Promise.all([db.collection('teyzaDraftProducts/'+uid+'/items').limit(200).get(),db.collection('teyzaProductPhotos/'+uid+'/items').get()]);
      const images=new Map(photos.docs.map(x=>[x.id,catalogue.uploadedPhoto(uid,x.id,x.data())]));
      const products=drafts.docs.filter(x=>x.data().ownerUid===uid&&x.data().status==='draft').map(x=>{
        const entry={id:x.id,data:x.data()},p=catalogue.canonical(uid,entry)||catalogue.custom(uid,entry);
        if(!p)D.fail(422,'Check the name, category, price and stock on each product.');
        return {...p,imageUrl:images.get(x.id)||p.imageUrl||''};
      });
      if(!products.length)D.fail(422,'Add at least one product before submitting your catalogue.');
      // Validate stored drafts again. A client cannot publish a pending shop or enable priced listings.
      for(const p of products){
        if(!Number.isInteger(p.stock)||p.stock<0||p.stock>100000)D.fail(422,'Check the available stock on each product.');
        D.text(p.category,'product category',60);
        D.orderItems([{id:p.id,quantity:1}],[{...p,stock:Math.max(1,p.stock)}]);
      }
      // Older apps may still submit a catalogue. Synchronize it immediately;
      // seller identity and payment remain separate server-enforced gates.
      const result=await synchronizeCatalogue(uid);
      const status=result.publication==='live'?'published':'waiting_for_access';
      await doc('teyzaCatalogueSubmissions/'+uid).set({ownerUid:uid,status,products,submittedAt:clock()});
      return {status};
    }
    if(action==='catalogue_review') {
      experience.recentAdmin(auth,clock);
      const sellerUid=D.id(data.sellerUid);
      if(sellerUid===uid)D.fail(403,'Another administrator must review your own products.');
      return db.runTransaction(async tx=>{
        const accountRef=doc('teyzaSellerAccounts/'+sellerUid),shopRef=doc('teyzaPublicShops/'+sellerUid),submissionRef=doc('teyzaCatalogueSubmissions/'+sellerUid);
        const [accountSnap,shopSnap,submissionSnap]=await Promise.all([tx.get(accountRef),tx.get(shopRef),tx.get(submissionRef)]);
        const account=D.seller(accountSnap.exists?accountSnap.data():null,sellerUid);
        const shop=await requireApproval(tx,sellerUid,shopSnap.exists?shopSnap.data():null);
        const submission=submissionSnap.exists?submissionSnap.data():null;
        if((account.approvalStatus!=='approved'||account.listingStatus!=='active')&&shop.sellingEnabled!==true)
          D.fail(409,'Approve and activate the shop before publishing a catalogue.');
        if(submission?.status!=='pending_review'||!Array.isArray(submission.products)||submission.products.length>200)
          D.fail(409,'There is no pending catalogue to review.');
        const drafts=await Promise.all(submission.products.map(p=>tx.get(doc('teyzaDraftProducts/'+sellerUid+'/items/'+D.id(p.id)))));
        const products=submission.products.map((p,index)=>{
          const current=drafts[index].exists?drafts[index].data():null;
          if(!current||current.ownerUid!==sellerUid||current.status!=='draft'||!Number.isInteger(current.stockQty)||current.stockQty<0)
            D.fail(409,'The product drafts changed. Ask the shop to resubmit its catalogue.');
          const template=catalogue.templateFor(p.id),currentProduct=template?catalogue.canonical(sellerUid,{id:p.id,data:current}):null;
          if(template&&!currentProduct)D.fail(409,'This catalogue product changed. Use a custom product for a different item.');
          return currentProduct?{...currentProduct,imageUrl:p.imageUrl||currentProduct.imageUrl,
            customPhotoApproved:Boolean(p.imageUrl&&p.imageUrl!==currentProduct.imageUrl)}:{...p,stock:current.stockQty};
        });
        const productHighlights=products.map(({priceCents,stock,...p})=>({...p,inStock:stock>0}));
        tx.update(shopRef,{products:shop.catalogueEnabled===true||shop.sellingEnabled===true?products:[],productHighlights,
          reviewedProductIds:products.map(p=>p.id)});
        tx.update(accountRef,{catalogueApprovalRequired:true});
        tx.update(submissionRef,{status:'published',reviewedBy:uid,reviewedAt:clock()});
        return {status:'published'};
      });
    }
    // Chat moderation is server-owned. Clients cannot forge a reporter, recipient or
    // message body; only verified thread participants can submit a report or block.
    if(action==='chat_block'||action==='chat_report') {
      const threadId=D.id(data.threadId),threadRef=doc('teyzaMobileChats/'+threadId);
      const thread=D.member(await read(threadRef.path),uid);
      const otherUid=thread.ownerUid===uid?thread.shopperUid:thread.ownerUid;
      if(action==='chat_block') {
        if(typeof data.blocked!=='boolean')D.fail(422,'Choose block or unblock.');
        await rate(uid,'chat-block',30,3600000);
        await doc('teyzaChatBlocks/'+threadId+'_'+uid).set({
          threadId,blockerUid:uid,blockedUid:otherUid,blocked:data.blocked,updatedAt:clock()
        });
        return {blocked:data.blocked};
      }
      const messageId=D.id(data.messageId),messageSnap=await threadRef.collection('messages').doc(messageId).get();
      if(!messageSnap.exists||messageSnap.data().senderUid!==otherUid)D.fail(403,'You can only report a message sent by the other participant.');
      const reasons=['harassment','hate','scam','spam','unsafe','other'];
      if(!reasons.includes(data.reason))D.fail(422,'Select a reason for reporting the message.');
      await rate(uid,'chat-report',10,3600000);
      const reportId=crypto.createHash('sha256').update(uid+':'+threadId+':'+messageId).digest('hex');
      const reportRef=doc('teyzaChatReports/'+reportId),prior=await reportRef.get();
      if(prior.exists)return {reported:true,reference:reportId};
      await reportRef.create({
        threadId,messageId,reporterUid:uid,reportedUid:otherUid,
        reason:data.reason,messageText:String(messageSnap.data().text||'').slice(0,1000),
        status:'open',createdAt:clock()
      });
      return {reported:true,reference:reportId};
    }
    if(action==='chat_report_queue'||action==='chat_report_resolve'){
      experience.recentAdmin(auth,clock);
      if(action==='chat_report_queue'){
        const rows=await db.collection('teyzaChatReports').where('status','==','open').limit(50).get();
        return {reports:rows.docs.map(x=>({id:x.id,...x.data()}))};
      }
      const reportId=D.id(data.reportId);
      if(!['resolved','dismissed'].includes(data.status))D.fail(422,'Choose resolved or dismissed.');
      const ref=doc('teyzaChatReports/'+reportId),entry=await ref.get();
      if(!entry.exists)D.fail(404,'Report not found.');
      await ref.update({status:data.status,reviewedBy:uid,reviewedAt:clock()});
      return {resolved:true};
    }
    if(action==='chat_open') {
      const sellerUid=D.id(data.shopId);
      if(sellerUid===uid)D.fail(422,'Open Live chat on your seller dashboard to reply to shoppers.');
      const shop=await active(sellerUid),settings=await read('teyzaShopSettings/'+sellerUid);
      if(shop.shopCategory==='wholesale'){
        await assertSpazaBuyer(uid);
        await connectedSupplier(uid,sellerUid);
      }
      if(settings?.liveChatEnabled===false)D.fail(409,'This shop is not accepting chat messages right now.');
      await rate(uid,'chatopen',shopperProfile?5:20,60000);
      const ref=doc('teyzaMobileChats/'+D.threadId(sellerUid,uid));
      await db.runTransaction(async tx=>{
        const snap=await tx.get(ref);
        if(snap.exists)D.member(snap.data(),uid);
        for(const member of [sellerUid,uid])tx.set(doc('teyzaMobileChatIndex/'+member+'/threads/'+ref.id),{updatedAt:snap.exists?snap.data().updatedAt:clock()});
        if(snap.exists)return;
        tx.set(ref,{ownerUid:sellerUid,shopperUid:uid,members:[sellerUid,uid],shopName:shop.name,
          shopperName:shopperProfile?.displayName||auth.name||auth.email||'Shopper',lastMessage:'',messageCount:0,updatedAt:clock(),ownerUnread:0,shopperUnread:0});
      });
      return {threadId:ref.id};
    }
    if(action==='chat_list') {
      const ownerMode=data.asOwner===true;if(ownerMode)await owner(uid);
      const index=await db.collection('teyzaMobileChatIndex/'+uid+'/threads').orderBy('updatedAt','desc').limit(100).get();
      const rows=await Promise.all(index.docs.map(x=>doc('teyzaMobileChats/'+x.id).get()));
      return {scope:ownerMode?'owner':'all',threads:rows.filter(x=>x.exists&&(!ownerMode||x.data().ownerUid===uid)).map(x=>{
        const t=D.member(x.data(),uid);return {id:x.id,name:t.ownerUid===uid?t.shopperName:t.shopName,
          lastMessage:t.lastMessage,updatedAt:t.updatedAt,unread:t.ownerUid===uid?t.ownerUnread:t.shopperUnread};
      }).sort((a,b)=>b.updatedAt-a.updatedAt)};
    }
    if(action==='chat_read'||action==='chat_send') {
      const ref=doc('teyzaMobileChats/'+D.id(data.threadId));
      const thread=D.member(await read(ref.path),uid);
      if(action==='chat_send') {
        const message=D.text(data.message,'message',1000),messageId=D.id(data.messageId);
        const checks=await Promise.all([thread.ownerUid,thread.shopperUid].map(member=>
          read('teyzaChatBlocks/'+ref.id+'_'+member)));
        if(checks.some(c=>c?.blocked===true))D.fail(403,'This conversation is blocked. Unblock to continue.');
        const config=await read('teyzaShopSettings/'+thread.ownerUid);
        await active(thread.ownerUid);
        if(config?.liveChatEnabled===false)D.fail(409,'Chat is paused for this shop.');
        await rate(uid,'message',shopperProfile?8:30,60000);
        const entry=ref.collection('messages').doc(messageId);
        await db.runTransaction(async tx=>{
          const [snapshot,existing]=await Promise.all([tx.get(ref),tx.get(entry)]);
          const t=D.member(snapshot.exists?snapshot.data():null,uid);
          if(existing.exists)return;
          const ownerMessage=t.ownerUid===uid;
          tx.set(entry,{senderUid:uid,sender:ownerMessage?'owner':'shopper',text:message,createdAt:clock(),sequence:(t.messageCount||0)+1});
          for(const member of [t.ownerUid,t.shopperUid])tx.set(doc('teyzaMobileChatIndex/'+member+'/threads/'+ref.id),{updatedAt:clock()});
          tx.update(ref,{lastMessage:message,lastMessageId:messageId,messageCount:(t.messageCount||0)+1,updatedAt:clock(),
            [ownerMessage?'shopperUnread':'ownerUnread']:(t[ownerMessage?'shopperUnread':'ownerUnread']||0)+1});
        });
      }
      const messages=await ref.collection('messages').orderBy('sequence','desc').limit(60).get();
      await db.runTransaction(async tx=>{
        const current=await tx.get(ref),t=D.member(current.exists?current.data():null,uid);
        if((t.lastMessageId||null)===(thread.lastMessageId||null))tx.update(ref,{[t.ownerUid===uid?'ownerUnread':'shopperUnread']:0});
      });
      const blocks=await Promise.all([thread.ownerUid,thread.shopperUid].map(member=>
        read('teyzaChatBlocks/'+ref.id+'_'+member)));
      return {blockedByMe:blocks[thread.ownerUid===uid?0:1]?.blocked===true,
        blocked:blocks.some(item=>item?.blocked===true),
        messages:messages.docs.map(x=>({id:x.id,...x.data()})).reverse()};
    }
    if(action==='order_chat') {
      const order=await read('teyzaMobileOrders/'+D.id(data.orderId));
      if(!order||![order.ownerUid,order.shopperUid].includes(uid))D.fail(403,'Order access denied.');
      const ref=doc('teyzaMobileChats/'+D.threadId(order.ownerUid,order.shopperUid));
      await db.runTransaction(async tx=>{
        const snap=await tx.get(ref);
        if(snap.exists)D.member(snap.data(),uid);
        for(const member of [order.ownerUid,order.shopperUid])tx.set(doc('teyzaMobileChatIndex/'+member+'/threads/'+ref.id),{updatedAt:snap.exists?snap.data().updatedAt:clock()});
        if(snap.exists)return;
        tx.set(ref,{ownerUid:order.ownerUid,shopperUid:order.shopperUid,members:[order.ownerUid,order.shopperUid],
          shopName:order.shopName,shopperName:order.shopperName,lastMessage:'',messageCount:0,updatedAt:clock(),ownerUnread:0,shopperUnread:0});
      });return {threadId:ref.id};
    }
    if(action==='order_list') {
      const ownerMode=data.asOwner===true;if(ownerMode)await owner(uid);
      const index=await db.collection('teyzaMobileOrderIndex/'+uid+'/'+(ownerMode?'ownerOrders':'shopperOrders')).orderBy('createdAt','desc').limit(100).get();
      const rows=await Promise.all(index.docs.map(x=>doc('teyzaMobileOrders/'+x.id).get()));
      return {orders:rows.filter(x=>x.exists&&x.data()[ownerMode?'ownerUid':'shopperUid']===uid).map(x=>({id:x.id,...x.data()})).sort((a,b)=>b.createdAt-a.createdAt)};
    }
    if(action==='order_quote'){
      const sellerUid=D.id(data.shopId);if(sellerUid===uid)D.fail(422,'Choose another shop to place an order.');
      await rate(uid,'order-quotes',60,60000);
      const state=await commerceFor(sellerUid),settings=state.settings;
      const shop=P.assertLive(sellerUid,state.account,state.setup||{},state.verification,state.shop,state.billing,clock());
      if(!['spaza','wholesale'].includes(state.account.category)||
         (shop.shopCategory&&shop.shopCategory!==state.account.category))
        D.fail(409,'This business offers enquiries and services rather than shopper product checkout.');
      const commerce=shopperCommerce(state.commerce,auth);
      if(data.paymentMethod==='card_online'&&!commerce.shopperPaymentEligible)
        D.fail(403,'A verified account email is needed for secure online payment receipts. Choose cash or card at the shop for now.');
      if(shop.shopCategory==='wholesale'){
        await assertSpazaBuyer(uid);
        const link=await connectedSupplier(uid,sellerUid);
        const offered=supplierOffer(shop,settings,link);
        return {quote:offers.quote(offered.shop,offered.settings,data,commerce)};
      }
      return {quote:offers.quote(shop,settings,data,commerce)};
    }
    if(action==='order_request') {
      const sellerUid=D.id(data.shopId),requestId=D.id(data.requestId);
      if(sellerUid===uid)D.fail(422,'Choose another shop to place an order.');
      if(!['collection','delivery'].includes(data.mode))D.fail(422,'Choose delivery or collection.');
      const address=data.mode==='delivery'?D.text(data.address,'delivery address',300):'';
      const phone=D.text(data.phone,'contact number',25);
      if(shopperProfile){
        if(phone!==shopperProfile.phone||(data.mode==='delivery'&&address!==shopperProfile.address))
          D.fail(403,'Use your saved contact and delivery details, or update them in your profile first.');
      }
      await rate(uid,'orders',shopperProfile?5:20,3600000);
      const ref=doc('teyzaMobileOrders/'+D.threadId(uid,requestId)),shopRef=doc('teyzaPublicShops/'+sellerUid);
      return db.runTransaction(async tx=>{
        const [existing,shopSnap,config]=await Promise.all([tx.get(ref),tx.get(shopRef),tx.get(doc('teyzaShopSettings/'+sellerUid))]);
        if(existing.exists){if(existing.data().shopperUid!==uid)D.fail(403,'Order access denied.');return {id:ref.id,status:existing.data().status};}
        const state=await commerceFor(sellerUid,{tx,shop:shopSnap.exists?shopSnap.data():null,settings:config.exists?config.data():null});
        const shop=P.assertLive(sellerUid,state.account,state.setup||{},state.verification,state.shop,state.billing,clock());
        if(!['spaza','wholesale'].includes(state.account.category)||
           (shop.shopCategory&&shop.shopCategory!==state.account.category))
          D.fail(409,'This business offers enquiries and services rather than shopper product checkout.');
        const commerce=shopperCommerce(state.commerce,auth);
        if(data.paymentMethod==='card_online'&&!commerce.shopperPaymentEligible)
          D.fail(403,'Verify your account email before selecting online payment.');
        let offeredShop=shop,offeredSettings=config.exists?config.data():null;
        if(shop.shopCategory==='wholesale'){
          await assertSpazaBuyer(uid,tx);
          const link=await connectedSupplier(uid,sellerUid,tx);
          const offered=supplierOffer(shop,offeredSettings,link);
          offeredShop=offered.shop;offeredSettings=offered.settings;
        }
        const estimate=offers.quote(offeredShop,offeredSettings,data,commerce);
        if(data.expectedQuoteId!==undefined&&data.expectedQuoteId!==estimate.quoteId)D.fail(409,'Prices or shop services changed. Refresh the order total before sending this request.');
        const {items,subtotalCents,deliveryFeeCents,totalCents,paymentMethod,cashDiscountCents,cashDiscountPercent,cardFeeCents}=estimate;
        tx.set(ref,{ownerUid:sellerUid,shopperUid:uid,shopName:shop.name||shop.shopName||'Shop',
          shopperName:shopperProfile?.displayName||auth.name||auth.email||'Shopper',
          mode:data.mode,address,phone,items,subtotalCents,deliveryFeeCents,totalCents,paymentMethod,cashDiscountCents,cashDiscountPercent,cardFeeCents,
          orderType:shop.shopCategory==='wholesale'?'wholesale_stock':'retail',
          status:'requested',paymentStatus:'arrange_with_shop',commerceVersion:2,currency:'ZAR',createdAt:clock(),updatedAt:clock(),reserved:false});
        tx.set(doc('teyzaMobileOrderIndex/'+uid+'/shopperOrders/'+ref.id),{createdAt:clock()});
        tx.set(doc('teyzaMobileOrderIndex/'+sellerUid+'/ownerOrders/'+ref.id),{createdAt:clock()});
        return {id:ref.id,status:'requested',totalCents};
      });
    }
    if(action==='order_update') {
      const orderRef=doc('teyzaMobileOrders/'+D.id(data.orderId));
      await rate(uid,'orderupdates',60,60000);
      return db.runTransaction(async tx=>{
        const snapshot=await tx.get(orderRef),order=snapshot.exists?snapshot.data():null;
        if(!order||![order.ownerUid,order.shopperUid].includes(uid))D.fail(403,'Order access denied.');
        const isOwner=order.ownerUid===uid;
        const next=D.transition(order,data.status,isOwner);
        const paidCancellation=next==='cancelled'&&order.paymentStatus==='paid';
        const paymentRef=paidCancellation&&order.paymentReference?doc('teyzaOrderPayments/'+order.paymentReference):null;
        const payment=paymentRef?await tx.get(paymentRef):null;
        if(['card_online','paystack'].includes(order.paymentMethod)&&
           ['preparing','ready','out_for_delivery','completed'].includes(next)&&order.paymentStatus!=='paid')
          D.fail(409,'Wait for a verified live online payment before preparing or handing over this order.');
        if(next==='confirmed'||(next==='cancelled'&&order.reserved)) {
          const ref=doc('teyzaPublicShops/'+order.ownerUid),shopSnap=await tx.get(ref);
          const shop=shopSnap.exists?shopSnap.data():null;
          if(next==='confirmed'){await requireApproval(tx,order.ownerUid,shop);D.orderItems(order.items,shop.products||[]);}
          const draftRefs=order.items.map(p=>doc('teyzaDraftProducts/'+order.ownerUid+'/items/'+p.id));
          const drafts=await Promise.all(draftRefs.map(ref=>tx.get(ref)));
          const delta=next==='confirmed'?-1:1;
          if(shop){
            const quantities=Object.fromEntries(order.items.map(x=>[x.id,x.quantity]));
            const products=(shop.products||[]).map(p=>quantities[p.id]?{...p,stock:p.stock+delta*quantities[p.id]}:p);
            tx.update(ref,{products});
          }
          for(let i=0;i<drafts.length;i++){
            const draft=drafts[i].exists?drafts[i].data():null;
            if(draft?.ownerUid===order.ownerUid&&draft.status==='draft'&&Number.isInteger(draft.stockQty)){
              if(next==='confirmed'&&draft.stockQty<order.items[i].quantity)D.fail(409,'Available shop stock changed. Check your products before confirming.');
              tx.update(draftRefs[i],{stockQty:draft.stockQty+delta*order.items[i].quantity,updatedAt:new Date(clock())});
            }
          }
        }
        if(payment?.exists&&payment.data().orderId===orderRef.id&&payment.data().shopperUid===order.shopperUid&&
          payment.data().ownerUid===order.ownerUid&&payment.data().status==='paid')
          tx.update(paymentRef,{status:'refund_review',refundReviewRequired:true,updatedAt:clock()});
        tx.update(orderRef,{status:next,updatedAt:clock(),reserved:next==='confirmed'?true:['cancelled','completed'].includes(next)?false:order.reserved,
          ...(paidCancellation?{paymentStatus:'refund_review',refundReviewRequired:true}:{})});
        return {status:next};
      });
    }
    D.fail(404,'This shop service is not available.');
  }
  async function publicDirectory(after='',wholesaleOnly=false){
    // A full 100-shop page required up to 800 private validation reads per request.
    // Bound the page to keep the public directory responsive under load, while
    // preserving every seller/identity/entitlement check and cursor pagination.
    const pageSize=25;
    let query=db.collection('teyzaPublicShops').where('status','==','active').orderBy('__name__').limit(pageSize);
    if(after)query=query.startAfter(D.id(after));
    const result=await query.get(),entries=[];
    for(let offset=0;offset<result.docs.length;offset+=10){
      const batch=await Promise.all(result.docs.slice(offset,offset+10).map(async row=>{
        const uid=row.id,shop=row.data();
        if(!/^[A-Za-z0-9_-]{1,128}$/.test(uid)||shop.sellerUid!==uid)return null;
        // Do not leak wholesale catalogue prices via the public customer endpoint.
        // Anonymous directory may show verified wholesalers' names, not B2B prices.
        const [saved,o,v,l,f,c,b,promo,payout]=await Promise.all(['teyzaSellerAccounts/','teyzaSellerOnboarding/','teyzaMobileVerification/','teyzaShopLocations/','teyzaShopFrontPhotos/','teyzaShopSettings/','teyzaBilling/','teyzaPromotions/','teyzaSellerPayouts/'].map(p=>read(p+uid)));
        const a=await trialAccount(uid,saved);
        if((wholesaleOnly&&a?.category!=='wholesale') ||
           (shop.shopCategory && shop.shopCategory!==a.category) ||
           !P.state(uid,a,o||{},v,shop,b,clock()).live)return null;
        const pin=P.publicLocationFor(uid,a,l,shop,clock()),current=P.locationMatches(uid,a,l),projected={...shop,name:a.shopName,address:a.address||'',shopCategory:a.category,businessType:a.businessType||'',
           sponsored:P.entitled(uid,a,b,clock())&&promo?.ownerUid===uid&&promo.status==='active'&&promo.endsAt>clock(),
          area:pin?.area||(current?l.area:null)||(shop.address&&shop.address!==a.address?a.address:shop.area)||a.address||'',
          city:pin?.city||(current?l.city:'')||(!l&&(!shop.address||shop.address===a.address)?shop.city||'':'')};
        Object.assign(projected,offers.exposed(offers.effective(c,shop)));
        projected.commerce=offers.commerce(c,shop,{uid,category:a.category,
          publication:P.state(uid,a,o||{},v,shop,b,clock()),payout,environment:offers.paymentEnvironment(getPaystackSecret())});
        delete projected.latitude;delete projected.longitude;if(pin)Object.assign(projected,pin);
        if(f?.ownerUid===uid&&f.photoId)projected.photoUrl=require('./shop-front').publicUrl(uid,f.photoId);
        // Never leak previously stored products through a stale public listing.
        if(!P.eligible(uid,a,b,clock())){
          projected.products=[];projected.productHighlights=[];
          projected.catalogueEnabled=false;projected.sellingEnabled=false;
        }
        // Recompute enhanced access from the current verified owner record;
        // a stale shop projection or changed identity cannot retain paid access.
        const credit=ListingCredit.state(uid,a,clock()),enhanced=credit?.active?credit:EnhancedListing.paidState(uid,a,clock());
        delete projected.enhancedListingUntil;delete projected.businessListingIntroduction;
        if(enhanced?.active){projected.enhancedListingUntil=enhanced.endsAt;projected.businessListingIntroduction=String(a.businessListingIntroduction||'').slice(0,300);}
        delete projected.directoryPlaceId;
        if(current&&l?.locationVerified===true&&l.directoryClaimApproved===true&&/^ovt_[a-f0-9]{64}$/.test(l.directoryClaimPlaceId||''))projected.directoryPlaceId=l.directoryClaimPlaceId;
        const publicItem=P.publicRow(uid,projected,clock());
        if(a.category==='wholesale'&&!wholesaleOnly){publicItem.products=[];publicItem.productHighlights=[];}
        return publicItem;
      }));entries.push(...batch.filter(Boolean));
    }
    return {entries,next:result.docs.length===pageSize?result.docs.at(-1).id:null,wholesaleOnly};
  }
  async function reconcilePublicationBatch(){
    // Rerun once after changing Free-plan publication eligibility. The
    // completed v1 marker must not hide previously approved free sellers.
    const ref=doc('teyzaMaintenance/publication-free-products-v3'),old=await ref.get();
    if(old.exists&&old.data().completedAt)return {complete:true};
    let query=db.collection('teyzaSellerAccounts').orderBy('__name__').limit(100);
    if(old.exists&&old.data().after)query=query.startAfter(old.data().after);
    const rows=await query.get();
    for(let i=0;i<rows.docs.length;i+=10)await Promise.all(rows.docs.slice(i,i+10).map(r=>{
      const a=r.data();return a.uid===r.id&&['spaza','retail','wholesale'].includes(a.category)?synchronizeCatalogue(r.id):null;
    }));
    const complete=rows.docs.length<100;
    await ref.set({after:rows.docs.at(-1)?.id||'',...(complete?{completedAt:clock()}:{}),updatedAt:clock()});
    return {complete,checked:rows.docs.length};
  }
  async function paystackWebhook(raw,signature,event,modernSignature){
    if(event?.event==='charge.success'&&/^TZL-[a-f0-9]{32}$/.test(event?.data?.reference||''))return enhancedListing.webhook(raw,signature,event,modernSignature);
    if(event?.event==='charge.success'&&/^TZO-[a-f0-9]{26}$/.test(event?.data?.reference||''))
      return shopperOrderPayments.webhook(raw,signature,event,modernSignature);
    if(event?.event==='charge.success'&&/^TZA-[a-f0-9]{26}$/.test(event?.data?.reference||''))
      return shopperAdCampaigns.webhook(raw,signature,event,modernSignature);
    return sellerBilling.webhook(raw,signature,event,modernSignature);
  }
  return {execute,paystackWebhook,synchronizeCatalogue,publicDirectory,reconcilePublicationBatch,sweepEnhancedListings:enhancedListing.sweep,refreshShopLocations:shopLocation.refresh,
    publicShopPhoto:shopFront.publicPhoto,publicShopperAds:shopperAdCampaigns.feed,
    publicShopperAdPhoto:shopperAdCampaigns.publicPhoto};
}
module.exports = {createService};
