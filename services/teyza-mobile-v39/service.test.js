'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const D=require('./domain'),{createService:rawCreateService}=require('./service'),C=require('./selfie-crypto');
const createService=require('./test-admin-fixtures.cjs').withServiceAdminFixtures(rawCreateService);
const catalogue=require('./catalogue');
const P=require('./publication');
const {DAY}=require('./shop-address');
const addressPlace={id:'address-durban-1',formattedAddress:'12 Main Road, KwaMashu, Durban, South Africa',
 types:['street_address'],location:{latitude:-29.7402,longitude:30.992},addressComponents:[
  {longText:'12',types:['street_number']},{longText:'Main Road',types:['route']},
  {longText:'KwaMashu',types:['sublocality_level_1']},{longText:'Durban',types:['locality']},
  {longText:'KwaZulu-Natal',types:['administrative_area_level_1']},{longText:'South Africa',shortText:'ZA',types:['country']}]};
async function addressFetch(url){return {ok:true,json:async()=>url.includes('places:autocomplete')?
 {suggestions:[{placePrediction:{placeId:addressPlace.id,text:{text:addressPlace.formattedAddress}}}]}:structuredClone(addressPlace)};}
async function chosen(service,actor=buyer){
 const result=await service.execute(actor,'seller_address_suggest',{query:'12 Main Road Durban',sessionToken:'11111111-1111-4111-8111-111111111111'});
 const picked=await service.execute(actor,'seller_address_select',{predictionToken:result.suggestions[0].predictionToken});
 return {addressSelection:picked.selection.addressSelection};
}
async function register(service,actor,data){return service.execute(actor,'seller_register',{...data,locationConsent:true,...await chosen(service,actor)});}
class FakeDB {
  constructor(seed={}){this.records=new Map(Object.entries(structuredClone(seed)));this.serial=0;}
  doc(path){const db=this;return {path,id:path.split('/').pop(),get:async()=>db.snapshot(path),
    set:async(value,options)=>db.records.set(path,options?.merge?{...db.records.get(path),...structuredClone(value)}:structuredClone(value)),
    update:async value=>{assert(db.records.has(path));db.records.set(path,{...db.records.get(path),...structuredClone(value)});},
    create:async value=>{assert(!db.records.has(path));db.records.set(path,structuredClone(value));},
    delete:async()=>db.records.delete(path),
    collection:name=>db.collection(path+'/'+name)};}
  snapshot(path){const data=this.records.get(path);return {exists:data!==undefined,id:path.split('/').pop(),data:()=>structuredClone(data),ref:this.doc(path)};}
  collection(path){const db=this,filters=[];let sort=null,max=Infinity,after=null;const query={
    doc:(value)=>db.doc(path+'/'+(value||'generated'+(++db.serial))),
    where:(...filter)=>{filters.push(filter);return query;},orderBy:(...args)=>{sort=args;return query;},
    startAfter:value=>{after=value;return query;},limit:value=>{max=value;return query;},get:async()=>{
      let rows=[...db.records].filter(([key,value])=>key.startsWith(path+'/')&&key.slice(path.length+1).indexOf('/')===-1&&
        filters.every(([field,op,wanted])=>op==='=='?value[field]===wanted:op==='array-contains'?value[field]?.includes(wanted):value[field]<=wanted));
      if(after)rows=rows.filter(([key])=>key.split('/').pop()>after);
      if(sort)rows.sort((a,b)=>(sort[1]==='desc'?-1:1)*(sort[0]==='__name__'?a[0].localeCompare(b[0]):((a[1][sort[0]]||0)-(b[1][sort[0]]||0))));
      const docs=rows.slice(0,max).map(([key])=>db.snapshot(key));return {docs,size:docs.length};
    }};return query;}
  transaction(){const writes=[],db=this;let wrote=false;return {get:async ref=>{assert(!wrote,'Transaction must read before writing');return ref.get();},
    set:(ref,value,options)=>{wrote=true;writes.push(()=>ref.set(value,options));},update:(ref,value)=>{wrote=true;writes.push(()=>ref.update(value));},
    delete:ref=>{wrote=true;writes.push(()=>ref.delete());},
    commit:async()=>{for(const write of writes)await write();}};}
  async runTransaction(fn){const tx=this.transaction(),result=await fn(tx);await tx.commit();return result;}
  batch(){return this.transaction();}
}
const seller={uid:'seller1',category:'spaza',shopName:'Corner Shop',approvalStatus:'approved',
  listingStatus:'active',listingPlan:'basic'};
const shop={sellerUid:'seller1',status:'active',name:'Corner Shop',pickupEnabled:true,deliveryEnabled:true,deliveryFeeCents:1500,
  catalogueEnabled:true,products:[{id:'bread1',name:'Bread',priceCents:1800,stock:5}]};
const buyer={uid:'buyer1',email_verified:true,email:'buyer@example.test',name:'Buyer'};
const owner={uid:'seller1',email_verified:true,email:'owner@example.test'};
function fixture(extra={},options={}){const db=new FakeDB({'teyzaSellerAccounts/seller1':seller,'teyzaPublicShops/seller1':shop,
  'teyzaBilling/seller1':{ownerUid:'seller1',status:'paid',paymentProvider:'paystack',paymentEnvironment:'live',monthlyCents:9900,paidUntil:1000000+31*DAY,latestPeriod:P.period(1000000)},...extra});
 const files=new Map(),secret=Buffer.alloc(32,7).toString('base64');
 const bucket={name:'test-bucket',file:path=>({save:async bytes=>files.set(path,bytes),download:async()=>[files.get(path)]})};
 return {db,files,service:createService({db,bucket,clock:()=>1000000,sanitizeImage:async bytes=>bytes,
   encryptSelfie:bytes=>C.encrypt(bytes,secret),decryptSelfie:bytes=>C.decrypt(bytes,secret),
   getPlacesKey:()=> 'test-key',getAddressSigningKey:()=>secret,addressFetch,
   disableAuthUser:async()=>{},revokeAuthTokens:async()=>{},deleteAuthUser:async()=>{},...options})};}
const rejects=(promise,status)=>assert.rejects(promise,error=>error.status===status);
test('Only completed-order shoppers rate a shop; edits and repeat orders never inflate its count',async()=>{
 const {service,db}=fixture({'teyzaMobileOrders/done':{ownerUid:'seller1',shopperUid:'buyer1',status:'completed'},
  'teyzaMobileOrders/waiting':{ownerUid:'seller1',shopperUid:'buyer1',status:'requested'}});
 await rejects(service.execute(owner,'shop_rate',{orderId:'done',stars:5}),403);
 await rejects(service.execute(buyer,'shop_rate',{orderId:'waiting',stars:5}),409);
 await rejects(service.execute({...buyer,email_verified:false},'shop_rate',{orderId:'done',stars:5}),403);
 await rejects(service.execute(buyer,'shop_rate',{orderId:'done',stars:6}),422);
 await service.execute(buyer,'shop_rate',{orderId:'done',stars:5,ratingCount:1000});
 await service.execute(buyer,'shop_rate',{orderId:'done',stars:3});
 let s=db.records.get('teyzaPublicShops/seller1');assert.equal(s.ratingCount,1);assert.equal(s.rating,3);
 db.records.set('teyzaMobileOrders/second',{ownerUid:'seller1',shopperUid:'buyer2',status:'completed'});
 await service.execute({...buyer,uid:'buyer2'},'shop_rate',{orderId:'second',stars:5});
 s=db.records.get('teyzaPublicShops/seller1');assert.equal(s.ratingCount,2);assert.equal(s.rating,4);
 assert.equal(s.ratingSource,'teyza_completed_orders');
 db.records.set('teyzaPublicShops/seller1',{...s,status:'suspended'});
 await rejects(service.execute(buyer,'shop_rate',{orderId:'done',stars:5}),409);
});
test('Existing approved active shops reconcile old listing flags but suspended shops stay paused',async()=>{
 const {service,db}=fixture({'teyzaSellerAccounts/seller1':{...seller,listingStatus:'not_listed'},
  'teyzaMobileVerification/seller1':{ownerUid:'seller1',status:'approved'}});
 const summary=await service.execute(owner,'seller_summary');
 assert.equal(summary.publicationStatus,'active');assert.equal(summary.identityVerified,true);
 assert.equal(db.records.get('teyzaSellerAccounts/seller1').listingStatus,'active');
 db.records.set('teyzaPublicShops/seller1',{...db.records.get('teyzaPublicShops/seller1'),status:'suspended',identityVerified:false});
 assert.equal((await service.execute(owner,'seller_summary')).publicationStatus,'suspended');
 assert.equal(db.records.get('teyzaPublicShops/seller1').sellingEnabled,false);
});
const services={deliveryEnabled:true,pickupEnabled:true,cashback:true,cardPayments:true,liveChatEnabled:true,deliveryFeeCents:1500,deliveryRadiusKm:5,deliveryNotes:'Local area'};
test('Seller online choices are explicit, preserved by old clients and reported with real readiness',async()=>{
 const {service,db}=fixture({'teyzaShopSettings/seller1':services}, {getPaystackSecret:()=> 'sk_live_test_only'});
 const result=await service.execute(owner,'update_services',{onlineOrdersEnabled:false,onlinePaymentsEnabled:true});
 assert.equal(result.settings.onlineOrdersEnabled,false);
 assert.equal(result.commerce.onlinePaymentsReady,false);
 assert.equal(result.commerce.onlineOrdersReason,'online_orders_disabled');
 await service.execute(owner,'save_services',services);
 let settings=db.records.get('teyzaShopSettings/seller1');
 assert.equal(settings.onlineOrdersEnabled,false);assert.equal(settings.onlinePaymentsEnabled,true);
 const request={shopId:'seller1',mode:'collection',paymentMethod:'cash',items:[{id:'bread1',quantity:1}]};
 await rejects(service.execute(buyer,'order_quote',request),409);
 await rejects(service.execute(buyer,'order_request',{...request,requestId:'disabled',phone:'0712345678'}),409);
 const enabled=await service.execute(owner,'update_services',{onlineOrdersEnabled:true});
 assert.equal(enabled.commerce.onlineOrdersReady,true);assert.equal(enabled.commerce.onlinePaymentsReason,'settlement_pending');
 db.records.set('teyzaSellerPayouts/seller1',{ownerUid:'seller1',enabled:true,verifiedWithPaystack:true,
  mode:'live',code:'ACCT_test12345',accountName:'Private beneficiary'});
 const summary=await service.execute(owner,'seller_summary');
 assert.equal(summary.commerce.onlinePaymentsReady,true);
 const publicShop=(await service.publicDirectory()).entries[0];
 assert.equal(publicShop.commerce.onlinePaymentsReady,true);
 assert(!JSON.stringify(publicShop).includes('ACCT_'));assert(!JSON.stringify(publicShop).includes('Private beneficiary'));
 const quote=(await service.execute(buyer,'order_quote',{...request,paymentMethod:'card_online'})).quote;
 assert.equal(quote.commerce.shopperPaymentEligible,true);assert.equal(quote.totalCents,1800);
 const placed=await service.execute(buyer,'order_request',{...request,paymentMethod:'card_online',requestId:'modern',
  expectedQuoteId:quote.quoteId,phone:'0712345678',amountCents:1,paymentStatus:'paid'});
 const order=db.records.get('teyzaMobileOrders/'+placed.id);
 assert.equal(order.totalCents,1800);assert.equal(order.currency,'ZAR');assert.equal(order.commerceVersion,2);
 assert.equal(order.paymentStatus,'arrange_with_shop');
});
test('Unverified email shoppers see an online-payment requirement before placing an unpaid online order',async()=>{
 const {service}=fixture({'teyzaShopSettings/seller1':{onlinePaymentsEnabled:true},
  'teyzaSellerPayouts/seller1':{ownerUid:'seller1',enabled:true,verifiedWithPaystack:true,mode:'live',code:'ACCT_test12345'}},
  {getPaystackSecret:()=> 'sk_live_test_only'});
 const phoneBuyer={...buyer,email_verified:false,phone_number:'+27712345678'};
 const request={shopId:'seller1',mode:'collection',paymentMethod:'cash',items:[{id:'bread1',quantity:1}]};
 const quote=(await service.execute(phoneBuyer,'order_quote',request)).quote;
 assert.equal(quote.commerce.onlinePaymentsReady,true);assert.equal(quote.commerce.shopperPaymentEligible,false);
 assert.equal(quote.commerce.shopperPaymentReason,'shopper_email_required');
 await rejects(service.execute(phoneBuyer,'order_quote',{...request,paymentMethod:'card_online'}),403);
 await rejects(service.execute(phoneBuyer,'order_request',{...request,paymentMethod:'card_online',requestId:'email-needed',phone:'0712345678'}),403);
});
test('Old service edits never invent a new online-payment consent or reset modern preferences',async()=>{
 const {service,db}=fixture();
 await service.execute(owner,'save_services',services);
 assert.equal(db.records.get('teyzaShopSettings/seller1').onlinePaymentsEnabled,undefined);
 await service.execute(owner,'update_services',{onlinePaymentsEnabled:false});
 await service.execute(owner,'save_services',services);
 assert.equal(db.records.get('teyzaShopSettings/seller1').onlinePaymentsEnabled,false);
 await rejects(service.execute(owner,'update_services',{onlinePaymentsEnabled:'true'}),422);
 await rejects(service.execute(buyer,'update_services',{onlinePaymentsEnabled:true}),403);
});
test('A service business cannot accept shopper product orders from stale private catalogue data',async()=>{
 const {service}=fixture({'teyzaSellerAccounts/seller1':{...seller,category:'retail'},
  'teyzaPublicShops/seller1':{...shop,shopCategory:'retail'},
  'teyzaShopSettings/seller1':{onlineOrdersEnabled:true,cardPayments:true}});
 for(const paymentMethod of ['cash','card_at_shop','card_online']){
  const request={shopId:'seller1',mode:'collection',paymentMethod,items:[{id:'bread1',quantity:1}]};
  await rejects(service.execute(buyer,'order_quote',request),409);
  await rejects(service.execute(buyer,'order_request',{...request,requestId:'stale-service-'+paymentMethod,phone:'0712345678'}),409);
 }
});
test('An online order cannot be fulfilled unpaid and a paid cancellation flags review without promising a refund',async()=>{
 const order={ownerUid:'seller1',shopperUid:'buyer1',status:'confirmed',reserved:false,paymentMethod:'card_online',
  paymentStatus:'checkout_pending',paymentReference:'TZO_test',items:[],totalCents:1800};
 const {service,db}=fixture({'teyzaMobileOrders/online-order':order,
  'teyzaOrderPayments/TZO_test':{orderId:'online-order',ownerUid:'seller1',shopperUid:'buyer1',status:'pending'}});
 await rejects(service.execute(owner,'order_update',{orderId:'online-order',status:'preparing'}),409);
 db.records.get('teyzaMobileOrders/online-order').paymentStatus='test_paid';
 await rejects(service.execute(owner,'order_update',{orderId:'online-order',status:'preparing'}),409);
 db.records.get('teyzaMobileOrders/online-order').paymentStatus='paid';
 db.records.get('teyzaOrderPayments/TZO_test').status='paid';
 await service.execute(owner,'order_update',{orderId:'online-order',status:'cancelled'});
 assert.equal(db.records.get('teyzaMobileOrders/online-order').paymentStatus,'refund_review');
 assert.equal(db.records.get('teyzaOrderPayments/TZO_test').status,'refund_review');
 assert.equal(db.records.get('teyzaOrderPayments/TZO_test').refundId,undefined);
});
test('Seller chat lists customers only and cannot turn a shopper into an owner',async()=>{
 const {service}=fixture({
  'teyzaMobileChats/customer':{ownerUid:'seller1',shopperUid:'buyer1',shopperName:'Customer',shopName:'Corner Shop',updatedAt:20,ownerUnread:2},
  'teyzaMobileChats/purchase':{ownerUid:'otherSeller',shopperUid:'seller1',shopperName:'Owner',shopName:'Other shop',updatedAt:10,shopperUnread:1},
  'teyzaMobileChatIndex/seller1/threads/customer':{updatedAt:20},
  'teyzaMobileChatIndex/seller1/threads/purchase':{updatedAt:10},
 });
 const inbox=await service.execute(owner,'chat_list',{asOwner:true,ownerUid:'otherSeller'});
 assert.equal(inbox.scope,'owner');assert.deepEqual(inbox.threads.map(t=>t.id),['customer']);
 assert.equal(inbox.threads[0].name,'Customer');assert.equal(inbox.threads[0].unread,2);
 assert.equal((await service.execute(owner,'chat_list')).threads.length,2);
 await rejects(service.execute(buyer,'chat_list',{asOwner:true}),403);
});

test('Saved first-time shopper details permit secure orders and chat without a second registration',async()=>{
 const {service,db}=fixture();
 const guest={uid:'guest1',email_verified:false,phone_number:null};
 await rejects(service.execute(guest,'order_quote',{shopId:'seller1',
   mode:'collection',items:[{id:'bread1',quantity:1}]}),403);
 await rejects(service.execute(guest,'chat_open',{shopId:'seller1'}),403);
 const fields={address:'12 Main Road, Durban',area:'KwaMashu',city:'Durban',
   displayName:'New Shopper',email:'guest@example.test',phone:'0712345678',
   latitude:-29.74,longitude:30.99};
 const saved=await service.execute(guest,'shopper_profile_save',fields);
 assert.equal(saved.saved,true);
 assert.equal(saved.profile.contactEmail,'guest@example.test');
 assert.equal(saved.profile.emailVerified,false);
 const quote=(await service.execute(guest,'order_quote',{shopId:'seller1',
   mode:'delivery',paymentMethod:'cash',items:[{id:'bread1',quantity:1}]})).quote;
 await rejects(service.execute(guest,'order_request',{shopId:'seller1',
   mode:'delivery',paymentMethod:'cash',items:[{id:'bread1',quantity:1}],
   requestId:'wrong-contact',phone:'0712345677',address:fields.address,
   expectedQuoteId:quote.quoteId}),403);
 const placed=await service.execute(guest,'order_request',{shopId:'seller1',
   mode:'delivery',paymentMethod:'cash',items:[{id:'bread1',quantity:1}],
   requestId:'valid-order',phone:fields.phone,address:fields.address,
   expectedQuoteId:quote.quoteId});
 assert.equal(db.records.get('teyzaMobileOrders/'+placed.id).shopperName,'New Shopper');
 const thread=await service.execute(guest,'chat_open',{shopId:'seller1'});
 assert.equal(typeof thread.threadId,'string');
 await service.execute(guest,'chat_send',{threadId:thread.threadId,
   messageId:'msg-first',message:'Is it open?',senderUid:'seller1'});
 assert.equal((await service.execute(guest,'chat_list')).threads.length,1);
 await service.execute(guest,'notification_device_save',{token:'guest-valid-token-1234567890',
   platform:'android'});
 assert.equal((await service.execute(guest,'notification_list')).notifications.length,0);
});
test('Native seller registration binds the verified actor and cannot approve, activate or replace an existing shop',async()=>{
 const {service,db}=fixture();const data={category:'retail',shopName:'Local Retail',phone:'0712345678',address:'Durban',consent:true,
  uid:'seller1',ownerEmail:'forged@test',approvalStatus:'approved',listingStatus:'active'};
 await rejects(service.execute(buyer,'seller_register',{...data,consent:false}),422);
 await register(service,buyer,data);
 const saved=db.records.get('teyzaSellerAccounts/buyer1');assert.equal(saved.uid,'buyer1');assert.equal(saved.ownerEmail,buyer.email);
 assert.equal(saved.approvalStatus,'pending');assert.equal(saved.listingStatus,'not_listed');assert.equal(saved.category,'retail');
 await service.execute(buyer,'seller_register',{...data,shopName:'Replaced'});assert.equal(db.records.get('teyzaSellerAccounts/buyer1').shopName,'Local Retail');
 assert.equal(db.records.has('teyzaPublicShops/buyer1'),false);
});
test('New registration requires a full selected address and atomically saves its consented pin without approving the shop',async()=>{
 const {service,db}=fixture();const details={category:'spaza',shopName:'New Shop',phone:'0712345678',address:'Main Road',consent:true,locationConsent:true};
 await rejects(service.execute(buyer,'seller_register',details),422);assert(!db.records.has('teyzaSellerAccounts/buyer1'));
 const address=await chosen(service,buyer);
 await rejects(service.execute(buyer,'seller_register',{...details,...address,locationConsent:false}),422);
 await service.execute(buyer,'seller_register',{...details,...address,unit:'Shop 4',city:'Cape Town',latitude:0,approvalStatus:'approved'});
 const account=db.records.get('teyzaSellerAccounts/buyer1'),pin=db.records.get('teyzaShopLocations/buyer1');
 assert.equal(account.address,'Shop 4, '+addressPlace.formattedAddress);assert.equal(account.approvalStatus,'pending');
 assert.equal(pin.city,'Durban');assert.equal(pin.latitude,-29.7402);assert.equal(pin.ownerUid,'buyer1');
 assert(!db.records.has('teyzaPublicShops/buyer1'));
});
test('Coordinate refresh replaces provider coordinates while preserving the seller address and approval',async()=>{
 let now=1000000;const {service,db}=fixture({}, {clock:()=>now});
 await service.execute(owner,'seller_location_save',{...await chosen(service,owner),consent:true});
 const initial=db.records.get('teyzaShopLocations/seller1');now+=28*DAY;
 db.records.set('teyzaSellerAccounts/seller1',{...db.records.get('teyzaSellerAccounts/seller1'),listingPlan:'basic'});
 db.records.set('teyzaBilling/seller1',{ownerUid:'seller1',status:'paid',paymentProvider:'paystack',paymentEnvironment:'live',monthlyCents:9900,paidUntil:now+31*DAY,latestPeriod:P.period(now)});
 const result=await service.refreshShopLocations();assert.equal(result.refreshed,1);
 const updated=db.records.get('teyzaShopLocations/seller1');assert(updated.coordinatesExpireAt>initial.coordinatesExpireAt);
 assert.equal(updated.address,initial.address);assert.equal(db.records.get('teyzaSellerAccounts/seller1').approvalStatus,'approved');
 assert.equal((await service.publicDirectory()).entries[0].latitude,-29.7402);
});
test('Provider failure clears cached pins and retains the confirmed suburb without publishing or approving another shop',async()=>{
 let now=1000000,down=false;const {service,db}=fixture({}, {clock:()=>now,addressFetch:async(...args)=>{
  if(down)throw new Error('provider unavailable');return addressFetch(...args);
 }});
 await service.execute(owner,'seller_location_save',{...await chosen(service,owner),consent:true});
 now+=31*DAY;down=true;
 db.records.set('teyzaSellerAccounts/seller1',{...db.records.get('teyzaSellerAccounts/seller1'),listingPlan:'basic'});
 db.records.set('teyzaBilling/seller1',{ownerUid:'seller1',status:'paid',paymentProvider:'paystack',paymentEnvironment:'live',monthlyCents:9900,paidUntil:now+31*DAY,latestPeriod:P.period(now)});
 let entry=(await service.publicDirectory()).entries[0];assert.equal(entry.latitude,null);assert.equal(entry.city,'Durban');
 const result=await service.refreshShopLocations();assert.equal(result.cleared,1);
 assert.equal(db.records.get('teyzaShopLocations/seller1').latitude,null);assert(!('latitude' in db.records.get('teyzaPublicShops/seller1')));
 entry=(await service.publicDirectory()).entries[0];assert.equal(entry.area,'KwaMashu');assert.equal(entry.city,'Durban');
 assert.equal(db.records.get('teyzaSellerAccounts/seller1').approvalStatus,'approved');
 assert.equal((await service.refreshShopLocations()).checked,0);
});
test('A missing private Google pin cannot turn its public cached coordinates into a permanent legacy location',async()=>{
 let now=1000000;const {service,db}=fixture({'teyzaPublicShops/seller1':{...shop,latitude:-29.74,longitude:30.99,
  coordinateSource:'google_places',coordinatesExpireAt:now+DAY}}, {clock:()=>now});
 await service.synchronizeCatalogue('seller1');assert.equal(db.records.get('teyzaPublicShops/seller1').coordinateSource,'google_places');
 now+=2*DAY;assert.equal((await service.publicDirectory()).entries[0].latitude,null);
 await service.synchronizeCatalogue('seller1');assert(!('latitude' in db.records.get('teyzaPublicShops/seller1')));
});
test('Only recent trusted reviewers can see the queue and approve the exact selfie they viewed',async()=>{
 const {service,db}=fixture({'teyzaSellerAccounts/seller1':{...seller,approvalStatus:'pending',listingStatus:'not_listed'}});
 const jpeg=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(150,23)]);
 await service.execute(owner,'verification_selfie',{consent:true,imageBase64:jpeg.toString('base64')});
 const submissionId=db.records.get('teyzaMobileVerification/seller1').submissionId;
 const admin={...buyer,teyzaAdmin:true,auth_time:1000};
 await rejects(service.execute(owner,'admin_seller_queue'),403);
 await rejects(service.execute({...admin,auth_time:600},'admin_seller_queue'),401);
 await rejects(service.execute({...admin,auth_time:undefined},'admin_seller_queue'),401);
 assert.equal((await service.execute(admin,'admin_seller_queue')).sellers[0].shopName,'Corner Shop');
 const decision={sellerUid:'seller1',submissionId,status:'approved'};
 await rejects(service.execute(admin,'admin_seller_review',decision),409);
 await rejects(service.execute({...owner,teyzaAdmin:true,auth_time:1000},'admin_seller_review',decision),403);
 await service.execute(admin,'verification_read',{sellerUid:'seller1',submissionId});
 await service.execute(admin,'admin_seller_review',decision);
 const account=db.records.get('teyzaSellerAccounts/seller1');assert.equal(account.approvalStatus,'approved');assert.equal(account.listingStatus,'active');
 assert.equal(db.records.get('teyzaPublicShops/seller1').catalogueEnabled,true);
 assert.equal(db.records.get('teyzaSellerReviewAudit/'+submissionId).reviewedBy,'buyer1');
 await rejects(service.execute(admin,'admin_seller_review',decision),409);
});
test('Resubmission invalidates prior review; request-new-photo needs a note and suspends the old public shop',async()=>{
 const {service,db}=fixture();const admin={...buyer,teyzaAdmin:true,auth_time:1000};
 const jpeg=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(150,23)]);
 await service.execute(owner,'verification_selfie',{consent:true,imageBase64:jpeg.toString('base64')});
 const old=db.records.get('teyzaMobileVerification/seller1').submissionId;
 await service.execute(admin,'verification_read',{sellerUid:'seller1',submissionId:old});
 await service.execute(owner,'verification_selfie',{consent:true,imageBase64:jpeg.toString('base64')});
 await rejects(service.execute(admin,'admin_seller_review',{sellerUid:'seller1',submissionId:old,status:'approved'}),409);
 const submissionId=db.records.get('teyzaMobileVerification/seller1').submissionId;
 await rejects(service.execute(admin,'admin_seller_review',{sellerUid:'seller1',submissionId,status:'needs_new_photo'}),422);
 await service.execute(admin,'admin_seller_review',{sellerUid:'seller1',submissionId,status:'needs_new_photo',reason:'Please retake in good light.'});
 assert.equal(db.records.get('teyzaSellerAccounts/seller1').approvalStatus,'pending');assert.equal(db.records.get('teyzaPublicShops/seller1').status,'suspended');
 assert.equal(db.records.get('teyzaPublicShops/seller1').catalogueEnabled,true);
 assert.equal([...db.records.keys()].filter(k=>k.startsWith('teyzaVerificationPhotos/')).length,2);
});
test('Seller inbox, read actions, preferences and device tokens stay scoped to the authenticated owner',async()=>{
 const {service,db}=fixture({'teyzaSellerNotifications/seller1/items/n1':{title:'One',createdAt:10,read:false},
  'teyzaSellerNotifications/other/items/n2':{title:'Private',createdAt:20,read:false}});
 await rejects(service.execute(buyer,'notification_list'),403);
 assert.deepEqual((await service.execute(owner,'notification_list')).notifications.map(r=>r.id),['n1']);
 await service.execute(owner,'notification_read',{ids:['n1','n2'],ownerUid:'other'});
 assert.equal(db.records.get('teyzaSellerNotifications/seller1/items/n1').read,true);
 assert.equal(db.records.get('teyzaSellerNotifications/other/items/n2').read,false);
 await service.execute(owner,'notification_preferences',{orders:true,messages:true,stock:false,reviews:true});
 assert.equal((await service.execute(owner,'notification_list')).preferences.stock,false);
 const token='firebase-device-token-with-enough-entropy';
 await service.execute(owner,'notification_device_save',{token,platform:'android',ownerUid:'other'});
 const device=[...db.records].find(([k])=>k.startsWith('teyzaMobileDevices/'))[1];assert.equal(device.ownerUid,'seller1');assert(device.expiresAt>1000000);
 await service.execute(owner,'notification_device_delete',{token});assert.equal([...db.records].find(([k])=>k.startsWith('teyzaMobileDevices/'))[1].token,'');
 await rejects(service.execute(owner,'notification_read',{ids:['../other']}),422);
});

test('Notification events deduplicate, respect preferences and deliver generic seller-only phone alerts',async()=>{
 const {createNotifications,notificationFor}=require('./notifications');
 const {db}=fixture({'teyzaMobileDevices/d1':{ownerUid:'seller1',token:'owned-token',expiresAt:2000000},
  'teyzaMobileDevices/d2':{ownerUid:'other',token:'other-token',expiresAt:2000000},
  'teyzaMobileDevices/d3':{ownerUid:'seller1',token:'expired-token',expiresAt:1}});
 const sends=[];const notifications=createNotifications({db,clock:()=>1000000,messaging:{sendEachForMulticast:async value=>{sends.push(value);return {responses:[{success:true}]};}}});
 const value=notificationFor('order',null,{ownerUid:'seller1',status:'requested',shopperName:'PRIVATE CUSTOMER'},'order1');
 await notifications.queue('event1',value);await notifications.queue('event1',value);
 const entries=[...db.records.keys()].filter(k=>k.startsWith('teyzaSellerNotifications/'));assert.equal(entries.length,1);
 await notifications.deliver(db.doc(entries[0]));await notifications.deliver(db.doc(entries[0]));assert.equal(sends.length,1);
 assert.deepEqual(sends[0].tokens,['owned-token']);assert.equal(sends[0].data.ownerUid,'seller1');assert(!JSON.stringify(sends[0]).includes('PRIVATE CUSTOMER'));
 assert.equal(notificationFor('stock',{stockQty:5},{ownerUid:'seller1',status:'draft',stockQty:4},'p'),null);
 assert.equal(notificationFor('stock',{stockQty:6},{ownerUid:'seller1',status:'draft',stockQty:5},'p').category,'stock');
 assert.equal(notificationFor('stock',{stockQty:1},{ownerUid:'seller1',status:'draft',stockQty:0},'p').title,'Product sold out');
 assert.equal(notificationFor('message',null,{sender:'owner'},'thread').category,'messages');
 db.records.set('teyzaSellerNotificationPreferences/seller1',{preferences:{orders:false}});
 await notifications.queue('event2',value);
 const all=[...db.records.keys()].filter(k=>k.startsWith('teyzaSellerNotifications/'));assert.equal(all.length,2);
 const muted=all.find(k=>k!==entries[0]);await notifications.deliver(db.doc(muted));
 assert.equal(db.records.get(muted).pushStatus,'disabled');assert.equal(sends.length,1);
});
test('Service quick controls preserve other shop settings and cannot add a card-only surcharge',async()=>{
 const hours=D.hours(Array.from({length:7},()=>({closed:false,open:'08:00',close:'18:00'})));
 const {service,db}=fixture({'teyzaShopSettings/seller1':{...services,pickupEnabled:false,cashback:true,hours}});
 await service.execute(owner,'update_services',{deliveryEnabled:true,deliveryFeeCents:2700,deliveryRadiusKm:6,cardPayments:true,cashDiscountPercent:10});
 const saved=db.records.get('teyzaShopSettings/seller1');assert.equal(saved.pickupEnabled,false);assert.equal(saved.cashback,true);assert.deepEqual(saved.hours,hours);
 assert.equal(saved.cashDiscountPercent,10);assert.equal(saved.cardPaymentFeePercent,0);
 assert.equal(db.records.get('teyzaPublicShops/seller1').deliveryFeeCents,2700);
 await service.execute(owner,'save_services',services);
 assert.equal(db.records.get('teyzaShopSettings/seller1').cashDiscountPercent,10);
 await service.execute(owner,'save_services',{...services,cashDiscountPercent:0});
 assert.equal(db.records.get('teyzaShopSettings/seller1').cashDiscountPercent,0);
 await rejects(service.execute(owner,'update_services',{cardPaymentFeePercent:10}),422);
 await rejects(service.execute(owner,'update_services',{approvalStatus:'approved'}),422);
 await rejects(service.execute(owner,'update_services',{cashDiscountPercent:15}),422);
 await rejects(service.execute(buyer,'update_services',{deliveryEnabled:true}),403);
 assert.equal(db.records.get('teyzaShopSettings/seller1').cardPaymentFeePercent,0);
});
test('Quotes use the current shop delivery fee; cash discounts affect items and card payments stay at advertised prices',async()=>{
 const {service,db}=fixture({'teyzaShopSettings/seller1':{...services,deliveryFeeCents:2700,cashDiscountPercent:10}});
 const request={shopId:'seller1',mode:'delivery',paymentMethod:'cash',items:[{id:'bread1',quantity:2,priceCents:1}],cardFeeCents:999};
 const q=(await service.execute(buyer,'order_quote',request)).quote;
 assert.equal(q.subtotalCents,3600);assert.equal(q.cashDiscountCents,360);assert.equal(q.deliveryFeeCents,2700);assert.equal(q.totalCents,5940);assert.equal(q.cardFeeCents,0);
 const placed=await service.execute(buyer,'order_request',{...request,requestId:'quoted',phone:'0712345678',address:'12 Main Road, Durban',expectedQuoteId:q.quoteId,totalCents:1});
 const order=db.records.get('teyzaMobileOrders/'+placed.id);assert.equal(order.totalCents,5940);assert.equal(order.paymentMethod,'cash');assert.equal(order.paymentStatus,'arrange_with_shop');
 const card=(await service.execute(buyer,'order_quote',{...request,mode:'collection',paymentMethod:'card_at_shop'})).quote;
 assert.equal(card.totalCents,3600);assert.equal(card.cashDiscountCents,0);assert.equal(card.deliveryFeeCents,0);assert.equal(card.cardFeeCents,0);
 await rejects(service.execute(buyer,'order_quote',{...request,paymentMethod:'card_at_shop'}),409);
});
test('A changed fee or price requires a new accepted quote and disabled delivery cannot accept an old basket',async()=>{
 const {service,db}=fixture({'teyzaShopSettings/seller1':{...services}});
 const data={shopId:'seller1',mode:'delivery',paymentMethod:'cash',items:[{id:'bread1',quantity:1}]};
 const quote=(await service.execute(buyer,'order_quote',data)).quote;
 db.records.set('teyzaShopSettings/seller1',{...services,deliveryFeeCents:3500});
 await rejects(service.execute(buyer,'order_request',{...data,requestId:'stale',phone:'0712345678',address:'12 Main Road, Durban',expectedQuoteId:quote.quoteId}),409);
 assert(![...db.records.keys()].some(k=>k.startsWith('teyzaMobileOrders/')));
 db.records.set('teyzaShopSettings/seller1',{...services,deliveryEnabled:false});
 await rejects(service.execute(buyer,'order_quote',data),409);
 db.records.set('teyzaShopSettings/seller1',{...services,cardPayments:false});
 await rejects(service.execute(buyer,'order_quote',{...data,mode:'collection',paymentMethod:'card_at_shop'}),409);
 db.records.set('teyzaSellerAccounts/seller1',{...seller,approvalStatus:'pending'});
 await rejects(service.execute(buyer,'order_quote',{...data,mode:'collection'}),409);
});
test('A pending seller can read their photo metadata without exposing a public or private storage path',async()=>{
 const {service,db}=fixture({'teyzaSellerAccounts/seller1':{...seller,approvalStatus:'pending'}});
 const bytes=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(150,23)]);
 const result=await service.execute(owner,'shop_front_submit',{consent:true,imageBase64:bytes.toString('base64')});
 const summary=await service.execute(owner,'seller_summary');assert.deepEqual(summary.shopFront,{photoId:result.photoId});
 assert.equal(summary.identityVerified,false);assert.notEqual(summary.publicationStatus,'active');
 await rejects(service.execute(buyer,'seller_summary'),403);await rejects(service.publicShopPhoto('seller1',result.photoId),404);
 assert.equal(db.records.get('teyzaSellerAccounts/seller1').approvalStatus,'pending');
});
test('Repeated device registration rotates the oldest device instead of silently blocking new phone alerts',async()=>{
 const seed={};for(let i=0;i<20;i++)seed['teyzaMobileDevices/old'+i]={ownerUid:'seller1',token:'old-token-'+i,updatedAt:i,expiresAt:2000000};
 const {service,db}=fixture(seed);
 await service.execute(owner,'notification_device_save',{token:'new-device-registration-token',platform:'ios'});
 const current=[...db.records].filter(([k,v])=>k.startsWith('teyzaMobileDevices/')&&v.ownerUid==='seller1');
 assert.equal(current.length,20);assert(current.some(([,v])=>v.token==='new-device-registration-token'));
 assert.equal(db.records.get('teyzaMobileDevices/old0').ownerUid,'');
});
test('Selfie retention is recorded before private bytes are uploaded and failed storage never creates a reviewable submission',async()=>{
 const {db}=fixture();let attempted=false;
 const service=createService({db,clock:()=>1000000,sanitizeImage:async b=>b,encryptSelfie:async b=>b,
  bucket:{file:path=>({save:async()=>{attempted=true;assert([...db.records.values()].some(v=>v.objectPath===path&&v.expiresAt===1000000+90*86400000));throw new Error('storage unavailable');}})}});
 const jpeg=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(150,23)]);
 await assert.rejects(service.execute(owner,'verification_selfie',{consent:true,imageBase64:jpeg.toString('base64')}));
 assert(attempted);assert.equal(db.records.has('teyzaMobileVerification/seller1'),false);
});

test('Unverified users and signed-out callers cannot use private services',async()=>{
 const {service}=fixture();await rejects(service.execute(null,'seller_summary'),401);
 await rejects(service.execute({uid:'seller1',email_verified:false},'save_services',services),403);
});
test('A shopper selecting owner mode cannot save another shop settings',async()=>{
 const {service,db}=fixture();await rejects(service.execute(buyer,'save_services',{...services,ownerUid:'seller1'}),403);
 assert.equal(db.records.has('teyzaShopSettings/buyer1'),false);
});
test('Pending sellers can prepare settings but cannot activate a public listing',async()=>{
 const {service,db}=fixture({'teyzaSellerAccounts/seller1':{...seller,approvalStatus:'pending'}});
 await service.execute(owner,'save_services',{...services,status:'active',approvalStatus:'approved'});
 assert.equal(db.records.get('teyzaShopSettings/seller1').cashback,true);
 assert.equal(db.records.get('teyzaPublicShops/seller1').services,undefined);
 assert.equal(db.records.get('teyzaSellerAccounts/seller1').approvalStatus,'pending');
});
test('Active sellers publish only validated service settings and trading hours',async()=>{
 const {service,db}=fixture();await service.execute(owner,'save_services',services);
 assert.equal(db.records.get('teyzaPublicShops/seller1').services.payAndCollect,true);
 const days=Array.from({length:7},()=>({closed:false,open:'20:00',close:'02:00'}));
 await service.execute(owner,'save_hours',{hours:days});assert.deepEqual(db.records.get('teyzaPublicShops/seller1').hours,days);
 await rejects(service.execute(owner,'save_hours',{hours:[{closed:false,open:'99:99',close:'17:00'}]}),422);
});
test('Credit requires consent and remains an enquiry, never an approved loan',async()=>{
 const {service,db}=fixture();const data={amountCents:100000,purpose:'Restock essentials',phone:'0712345678'};
 await rejects(service.execute(owner,'credit_enquiry',data),422);
 const result=await service.execute(owner,'credit_enquiry',{...data,consent:true,status:'approved',ownerUid:'attacker'});
 assert.equal(result.status,'enquiry_received');
 const record=db.records.get('teyzaCreditEnquiries/seller1/requests/'+result.id);assert.equal(record.ownerUid,'seller1');assert.equal(record.status,'enquiry_received');
});
test('Firebase UID shops open authenticated conversations, with isolation and idempotent sends',async()=>{
 const {service,db}=fixture();const opened=await service.execute(buyer,'chat_open',{shopId:'seller1'});
 await service.execute(buyer,'chat_send',{threadId:opened.threadId,message:'Do you have bread?',messageId:'message1'});
 await service.execute(buyer,'chat_send',{threadId:opened.threadId,message:'Do you have bread?',messageId:'message1'});
 assert.equal((await service.execute(owner,'chat_read',{threadId:opened.threadId})).messages.length,1);
 await rejects(service.execute({...buyer,uid:'outsider'},'chat_read',{threadId:opened.threadId}),403);
 assert.equal(db.records.get('teyzaMobileChats/'+opened.threadId).ownerUid,'seller1');
 assert.equal((await service.execute(owner,'chat_list')).threads.length,1);
});
test('Chat users can report incoming messages and block both directions without impersonation',async()=>{
 const {service,db}=fixture();const opened=await service.execute(buyer,'chat_open',{shopId:'seller1'});
 await service.execute(buyer,'chat_send',{threadId:opened.threadId,message:'Is bread available?',messageId:'first'});
 await service.execute(owner,'chat_send',{threadId:opened.threadId,message:'Yes, please visit.',messageId:'second'});
 await rejects(service.execute(buyer,'chat_report',{threadId:opened.threadId,messageId:'first',reason:'spam'}),403);
 await rejects(service.execute({...buyer,uid:'stranger'},'chat_block',{threadId:opened.threadId,blocked:true}),403);
 await rejects(service.execute(buyer,'chat_report',{threadId:opened.threadId,messageId:'second',reason:'unknown'}),422);
 const report=await service.execute(buyer,'chat_report',{threadId:opened.threadId,messageId:'second',reason:'spam'});
 assert.equal(report.reported,true);
 await service.execute(buyer,'chat_report',{threadId:opened.threadId,messageId:'second',reason:'spam'});
 assert.equal(db.records.size>0,true);
 await rejects(service.execute(buyer,'chat_report_queue',{}),403);
 const adminActor={...buyer,uid:'moderator1',teyzaAdmin:true,auth_time:1000};
 const queue=await service.execute(adminActor,'chat_report_queue');
 assert.equal(queue.reports.length,1);
 assert.equal(queue.reports[0].reporterUid,'buyer1');
 assert.equal(queue.reports[0].reportedUid,'seller1');
 await service.execute(buyer,'chat_block',{threadId:opened.threadId,blocked:true});
 await rejects(service.execute(owner,'chat_send',{threadId:opened.threadId,message:'Reply',messageId:'third'}),403);
 await rejects(service.execute(buyer,'chat_send',{threadId:opened.threadId,message:'More',messageId:'fourth'}),403);
 assert.equal((await service.execute(buyer,'chat_read',{threadId:opened.threadId})).blockedByMe,true);
 await service.execute(buyer,'chat_block',{threadId:opened.threadId,blocked:false});
 await service.execute(owner,'chat_send',{threadId:opened.threadId,message:'Allowed again',messageId:'fifth'});
 await service.execute(adminActor,'chat_report_resolve',{reportId:report.reference,status:'resolved'});
 assert.equal((await service.execute(adminActor,'chat_report_queue')).reports.length,0);
});

test('Disabled chat and inactive shop listings reject new conversations',async()=>{
 const disabled=fixture({'teyzaShopSettings/seller1':{liveChatEnabled:false}});
 await rejects(disabled.service.execute(buyer,'chat_open',{shopId:'seller1'}),409);
 const inactive=fixture({'teyzaPublicShops/seller1':{...shop,status:'pending'}});
 await rejects(inactive.service.execute(buyer,'chat_open',{shopId:'seller1'}),409);
});
test('Order request ignores client pricing and binds the authenticated buyer and real fulfilment',async()=>{
 const {service,db}=fixture();const data={shopId:'seller1',requestId:'order1',mode:'delivery',address:'10 Test Road Durban',phone:'0712345678',
 items:[{id:'bread1',quantity:2,priceCents:1}],shopperUid:'attacker',totalCents:1};
 const result=await service.execute(buyer,'order_request',data),order=db.records.get('teyzaMobileOrders/'+result.id);
 assert.equal(order.shopperUid,'buyer1');assert.equal(order.totalCents,5100);assert.equal(order.status,'requested');assert.equal(order.reserved,false);
 assert.equal((await service.execute(buyer,'order_request',data)).id,result.id);
 assert.equal((await service.execute(owner,'order_list',{asOwner:true})).orders[0].id,result.id);
 assert.equal((await service.execute(buyer,'order_list')).orders[0].id,result.id);
 await rejects(service.execute({...buyer,uid:'outsider'},'order_update',{orderId:result.id,status:'cancelled'}),403);
});
test('Only owner confirmation reserves stock once; cancellation releases the reservation',async()=>{
 const {service,db}=fixture();const result=await service.execute(buyer,'order_request',{shopId:'seller1',requestId:'order2',mode:'collection',phone:'0712345678',items:[{id:'bread1',quantity:2}]});
 await rejects(service.execute(buyer,'order_update',{orderId:result.id,status:'confirmed'}),403);
 await service.execute(owner,'order_update',{orderId:result.id,status:'confirmed'});
 assert.equal(db.records.get('teyzaPublicShops/seller1').products[0].stock,3);
 await rejects(service.execute(owner,'order_update',{orderId:result.id,status:'confirmed'}),409);
 await service.execute(owner,'order_update',{orderId:result.id,status:'cancelled'});
 assert.equal(db.records.get('teyzaPublicShops/seller1').products[0].stock,5);
});
test('Invalid or disabled fulfilment and excess stock cannot create requests',async()=>{
 const {service}=fixture({'teyzaPublicShops/seller1':{...shop,deliveryEnabled:false}});
 const base={shopId:'seller1',requestId:'x',mode:'delivery',address:'Test address Durban',phone:'0712345678',items:[{id:'bread1',quantity:1}]};
 await rejects(service.execute(buyer,'order_request',base),409);
 await rejects(service.execute(buyer,'order_request',{...base,mode:'collection',items:[{id:'bread1',quantity:999}]}),422);
});
test('Private verification uses authenticated encryption and cannot self-approve',async()=>{
 const {service,db,files}=fixture();const jpeg=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(150,23)]);
 await service.execute(owner,'verification_selfie',{consent:true,imageBase64:jpeg.toString('base64'),status:'approved'});
 const record=db.records.get('teyzaMobileVerification/seller1');assert.equal(record.status,'pending_review');
 assert.equal(record.method,'selfie_manual_review');assert(!files.get(record.objectPath).includes(jpeg));
 await rejects(service.execute(owner,'verification_read',{sellerUid:'seller1'}),403);
 const admin={...buyer,teyzaAdmin:true,auth_time:1000};
 const photo=await service.execute(admin,'verification_read',{sellerUid:'seller1',submissionId:record.submissionId});assert.equal(photo.imageBase64,jpeg.toString('base64'));
 assert.equal(db.records.get('teyzaSellerAccounts/seller1').approvalStatus,'pending');
});
test('Encryption detects tampering; keys and image validation fail closed',()=>{
 const key=Buffer.alloc(32,5).toString('base64'),bytes=Buffer.from('private image');
 const encrypted=C.encrypt(bytes,key);encrypted[encrypted.length-1]^=1;assert.throws(()=>C.decrypt(encrypted,key));
 assert.throws(()=>C.encrypt(bytes,''));assert.throws(()=>D.imageBytes('not an image'));
});
test('Only trusted admins publish approved active shops and priced plans keep their entitlement',async()=>{
 const submission={ownerUid:'seller1',status:'pending_review',products:shop.products};
 const {service,db}=fixture({'teyzaCatalogueSubmissions/seller1':submission,
  'teyzaDraftProducts/seller1/items/bread1':{ownerUid:'seller1',status:'draft',stockQty:5}});
 await rejects(service.execute(owner,'catalogue_review',{sellerUid:'seller1'}),403);
 const admin={...buyer,teyzaAdmin:true,auth_time:1000};await service.execute(admin,'catalogue_review',{sellerUid:'seller1'});
 assert.equal(db.records.get('teyzaCatalogueSubmissions/seller1').status,'published');
 const basic=fixture({'teyzaCatalogueSubmissions/seller1':submission,'teyzaPublicShops/seller1':{...shop,catalogueEnabled:false},
   'teyzaDraftProducts/seller1/items/bread1':{ownerUid:'seller1',status:'draft',stockQty:5}});
 await basic.service.execute(admin,'catalogue_review',{sellerUid:'seller1'});
 assert.deepEqual(basic.db.records.get('teyzaPublicShops/seller1').products,[]);
 const highlight=basic.db.records.get('teyzaPublicShops/seller1').productHighlights[0];
 assert.equal(highlight.name,'Bread');assert.equal('priceCents' in highlight,false);
 const pending=fixture({'teyzaCatalogueSubmissions/seller1':submission,'teyzaSellerAccounts/seller1':{...seller,approvalStatus:'pending'}});
 await rejects(pending.service.execute(admin,'catalogue_review',{sellerUid:'seller1'}),409);
});
test('Closing times and duplicate products do not silently become invalid orders',()=>{
 assert.throws(()=>D.hours(Array(7).fill({closed:false,open:'08:00',close:'08:00'})));
 assert.throws(()=>D.orderItems([{id:'bread1',quantity:1},{id:'bread1',quantity:1}],shop.products));
 assert.notEqual(D.threadId('ab','c'),D.threadId('a','bc'));
});

test('Automatic publication cannot restore stock already reserved by an order',async()=>{
 const {service,db}=fixture({'teyzaDraftProducts/seller1/items/bread1':{ownerUid:'seller1',status:'draft',name:'Bread',category:'Groceries',priceCents:1800,stockQty:5}});
 const order=await service.execute(buyer,'order_request',{shopId:'seller1',requestId:'reservation',mode:'collection',phone:'0712345678',items:[{id:'bread1',quantity:2}]});
 await service.execute(owner,'order_update',{orderId:order.id,status:'confirmed'});
 await service.execute(owner,'catalogue_submit');
 await service.synchronizeCatalogue('seller1');
 assert.equal(db.records.get('teyzaPublicShops/seller1').products[0].stock,3);
 assert.equal(db.records.get('teyzaDraftProducts/seller1/items/bread1').stockQty,3);
});
test('The expanded catalogue has 378 products and 96 photo types without invented shop prices or stock',()=>{
 assert.equal(catalogue.templates.size,378);assert.equal(Object.keys(catalogue.data.photos).length,96);
 for(const p of catalogue.templates.values()){
   assert(catalogue.data.photos[p.photo]);assert.equal(p.priceCents,undefined);assert.equal(p.stockQty,undefined);
   assert(D.id(catalogue.prefix+p.id));
 }
});
test('Catalogue selection binds the actor and ignores submitted names, photos, owner and approval fields',async()=>{
 const {service,db}=fixture();
 await rejects(service.execute(buyer,'catalogue_add',{products:[{templateId:'milk-2-l',priceCents:3000,stockQty:4}]}),403);
 const result=await service.execute(owner,'catalogue_add',{ownerUid:'victim',products:[{
   templateId:'milk-2-l',priceCents:3000,stockQty:4,name:'Injected',imageUrl:'https://bad.test/x',status:'approved'}]});
 const id='catalog_milk-2-l',draft=db.records.get('teyzaDraftProducts/seller1/items/'+id);
 assert.equal(result.publication,'live');assert.equal(draft.name,'Full cream milk · 2 L');assert.equal(draft.ownerUid,'seller1');
 const publicProduct=db.records.get('teyzaPublicShops/seller1').products.find(p=>p.id===id);
 assert.equal(publicProduct.priceCents,3000);assert.equal(publicProduct.imageUrl,catalogue.photoUrl('milk'));
 assert.equal(db.records.has('teyzaDraftProducts/victim/items/'+id),false);
});
test('Pending shops cannot add products; approval and product access publish selected items',async()=>{
 const {service,db}=fixture({'teyzaSellerAccounts/seller1':{...seller,approvalStatus:'pending'}});
 const input={products:[{templateId:'white-bread-700-g',priceCents:1800,stockQty:2}]};
 await rejects(service.execute(owner,'catalogue_add',input),403);
 assert(!db.records.has('teyzaDraftProducts/seller1/items/catalog_white-bread-700-g'));
 db.records.set('teyzaSellerAccounts/seller1',seller);
 db.records.set('teyzaPublicShops/seller1',{...shop,catalogueEnabled:false});
 await service.execute(owner,'catalogue_add',input);
 await service.synchronizeCatalogue('seller1');
 const publicShop=db.records.get('teyzaPublicShops/seller1');
 assert.equal(publicShop.products.length,2,'Newly selected stock is published alongside existing legacy stock');
 const added=publicShop.products.find(p=>p.id==='catalog_white-bread-700-g');
 assert.equal(added.priceCents,1800);
 assert.equal(added.stock,2);
 assert.equal(publicShop.catalogueEnabled,true);
 const p=publicShop.productHighlights.find(p=>p.id==='catalog_white-bread-700-g');
 assert.equal(p.priceCents,undefined);assert.equal(p.stock,undefined);assert.equal(p.inStock,true);
 assert.equal(publicShop.productHighlights.some(p=>p.id==='catalog_rice-1-kg'),false);
});
test('Retail business products are never published into the spaza feed, even after a grant',async()=>{
 const f=fixture({
  'teyzaSellerAccounts/seller1':{...seller,category:'retail',listingPlan:'free'},
  'teyzaPublicShops/seller1':{...shop,shopCategory:'retail',products:[],catalogueEnabled:false,sellingEnabled:false},
  'teyzaBilling/seller1':{ownerUid:'seller1',status:'pending'},
  'teyzaDraftProducts/seller1/items/chair':{ownerUid:'seller1',status:'draft',
    name:'Furniture repair',category:'Furniture & Repairs',priceCents:45000,stockQty:3}
 });
 assert.deepEqual((await f.service.publicDirectory()).entries.find(p=>p.id==='seller1').products,[]);
 const reviewer={...buyer,uid:'admin1',teyzaAdmin:true,auth_time:1000};
 await f.service.execute(reviewer,'ops_complimentary_access',{
  sellerUid:'seller1',days:30,reason:'Verified seller temporary product access for QA',confirmed:true});
 assert.deepEqual((await f.service.publicDirectory()).entries.find(p=>p.id==='seller1').products,[],
  'Background grants must not expose unselected legacy drafts');
 const sync=await f.service.execute(owner,'catalogue_sync');
 assert.equal(sync.publication,'live');
 const publicShop=(await f.service.publicDirectory()).entries.find(p=>p.id==='seller1');
 assert.equal(publicShop.shopCategory,'retail');
 assert.deepEqual(publicShop.products,[],'A business must publish services rather than grocery products');
 assert.deepEqual(publicShop.serviceHighlights,[]);
});
test('The same template in two shops retains different prices and stock without cross-shop changes',async()=>{
 const otherSeller={...seller,uid:'seller2',category:'spaza'},otherShop={...shop,sellerUid:'seller2',name:'Other Shop'};
 const {service,db}=fixture({'teyzaSellerAccounts/seller2':otherSeller,'teyzaPublicShops/seller2':otherShop,
  'teyzaBilling/seller2':{ownerUid:'seller2',status:'paid',paymentProvider:'paystack',paymentEnvironment:'live',monthlyCents:9900,paidUntil:1000000+31*DAY,latestPeriod:P.period(1000000)}});
 await service.execute(owner,'catalogue_add',{products:[{templateId:'rice-1-kg',priceCents:2500,stockQty:8}]});
 await service.execute({...owner,uid:'seller2'},'catalogue_add',{products:[{templateId:'rice-1-kg',priceCents:2800,stockQty:3}]});
 for(const [uid,price,stock] of [['seller1',2500,8],['seller2',2800,3]]){
   const p=db.records.get('teyzaPublicShops/'+uid).products.find(p=>p.id==='catalog_rice-1-kg');
   assert.equal(p.priceCents,price);assert.equal(p.stock,stock);
 }
});
test('Retries preserve reserved stock and synchronization correctly exposes sold-out status',async()=>{
 const {service,db}=fixture();const input={products:[{templateId:'white-bread-700-g',priceCents:1800,stockQty:2}]};
 await service.execute(owner,'catalogue_add',input);
 const requested=await service.execute(buyer,'order_request',{shopId:'seller1',requestId:'catalogue-order',mode:'collection',phone:'0711234567',items:[{id:'catalog_white-bread-700-g',quantity:2}]});
 await service.execute(owner,'order_update',{orderId:requested.id,status:'confirmed'});
 await service.execute(owner,'catalogue_add',input);await service.synchronizeCatalogue('seller1');
 const publicShop=db.records.get('teyzaPublicShops/seller1');
 assert.equal(publicShop.products.find(p=>p.id==='catalog_white-bread-700-g').stock,0);
 assert.equal(publicShop.productHighlights.find(p=>p.id==='catalog_white-bread-700-g').inStock,false);
 assert.equal(db.records.get('teyzaDraftProducts/seller1/items/catalog_white-bread-700-g').stockQty,0);
});
test('Edits, removals and plan changes update the range without filling it with unselected templates',async()=>{
 const {service,db}=fixture();await service.execute(owner,'catalogue_add',{products:[{templateId:'milk-2-l',priceCents:3000,stockQty:4}]});
 const key='teyzaDraftProducts/seller1/items/catalog_milk-2-l';
 db.records.set(key,{...db.records.get(key),priceCents:3200,stockQty:1});await service.synchronizeCatalogue('seller1');
 assert.equal(db.records.get('teyzaPublicShops/seller1').products.find(p=>p.id==='catalog_milk-2-l').priceCents,3200);
 db.records.set('teyzaPublicShops/seller1',{...db.records.get('teyzaPublicShops/seller1'),catalogueEnabled:false});
 await service.synchronizeCatalogue('seller1');assert.equal(db.records.get('teyzaPublicShops/seller1').products.length,0);
 db.records.delete(key);await service.synchronizeCatalogue('seller1',{removedProductId:'catalog_milk-2-l'});
 assert.equal(db.records.get('teyzaPublicShops/seller1').productHighlights.some(p=>p.id==='catalog_milk-2-l'),false);
 assert.equal(db.records.get('teyzaPublicShops/seller1').productHighlights.some(p=>p.id==='catalog_rice-1-kg'),false);
});
test('Invalid selections and forged draft contents cannot publish a made-up catalogue item',async()=>{
 const {service,db}=fixture();
 for(const products of [[{templateId:'invented',priceCents:100,stockQty:1}],[{templateId:'milk-2-l',stockQty:1}],
   [{templateId:'milk-2-l',priceCents:100,stockQty:-1}]])await rejects(service.execute(owner,'catalogue_add',{products}),422);
 db.records.set('teyzaDraftProducts/seller1/items/catalog_milk-2-l',{ownerUid:'another',name:'Injected',category:'Dairy & Eggs',status:'draft',priceCents:100,stockQty:9});
 await service.synchronizeCatalogue('seller1');
 assert(!db.records.get('teyzaPublicShops/seller1').products.some(p=>p.id==='catalog_milk-2-l'));
});
test('Uploaded replacement photos publish automatically with current template price and stock',async()=>{
 const {service,db}=fixture();
 await service.execute(owner,'catalogue_add',{products:[{templateId:'milk-2-l',priceCents:3000,stockQty:4}]});
 const {url}=await service.execute(owner,'product_photo',{productId:'catalog_milk-2-l',consent:true,imageBase64:jpeg});
 await service.execute(owner,'catalogue_submit');
 const key='teyzaDraftProducts/seller1/items/catalog_milk-2-l';
 db.records.set(key,{...db.records.get(key),priceCents:3200,stockQty:2});
 await service.synchronizeCatalogue('seller1');
 const published=db.records.get('teyzaPublicShops/seller1');
 const milk=published.products.find(p=>p.id==='catalog_milk-2-l');
 assert.equal(milk.imageUrl,url);assert.equal(milk.priceCents,3200);assert.equal(milk.stock,2);
 assert.equal(published.productHighlights.find(p=>p.id==='catalog_milk-2-l').imageUrl,url);
 await service.synchronizeCatalogue('seller1');assert.deepEqual(db.records.get('teyzaPublicShops/seller1'),published);
});

const jpeg=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(150,23)]).toString('base64');
const mobile='+27712345678';
const phoneUser={uid:'buyer1',emailVerified:true,phoneNumber:mobile,providerData:[{providerId:'phone',phoneNumber:mobile}]};
const newOwner={...buyer,email_verified:false};
const registration={legalType:'individual',category:'spaza',shopName:'New Local Shop',phone:'0712345678',address:'KwaMashu, Durban',consent:true};
const personal={legalType:'individual',kind:'passport',documentNumber:'PRIVATE-PASSPORT-123',imageBase64:jpeg,consent:true};
const onboardFixture=(user=phoneUser)=>fixture({}, {getAuthUser:async()=>user});
async function ready(service,{company=false}={}){
 const details=company?{...registration,legalType:'company',companyName:'Local Trading Pty Ltd',registrationNumber:'2026/123456/07'}:registration;
 await register(service,newOwner,details);
 await service.execute(newOwner,'seller_identity_submit',company?{...details,imageBase64:jpeg}:personal);
 await service.execute(newOwner,'verification_selfie',{consent:true,imageBase64:jpeg});
 await service.execute(newOwner,'shop_front_submit',{consent:true,imageBase64:jpeg});
}
async function approve(service,db,uid='buyer1'){
 const reviewer={...owner,teyzaAdmin:true,auth_time:1000};
 const v=db.records.get('teyzaMobileVerification/'+uid),identity=db.records.get('teyzaSellerIdentity/'+uid);
 const decision={sellerUid:uid,submissionId:v.submissionId,evidenceId:identity.evidenceId,status:'approved'};
 await service.execute(reviewer,'verification_read',decision);await service.execute(reviewer,'seller_identity_read',decision);
 return service.execute(reviewer,'admin_seller_review',decision);
}
test('Google claim requires explicit reviewer confirmation, links the approved place and queues only opted-in WhatsApp',async()=>{
 const fetchBusiness=async(url)=>({ok:true,json:async()=>url.includes('places:autocomplete')?
  {suggestions:[{placePrediction:{placeId:addressPlace.id,text:{text:'New Local Shop, Durban'}}}]}:
  {...structuredClone(addressPlace),displayName:{text:'New Local Shop'},businessStatus:'OPERATIONAL'}});
 const {service,db}=fixture({}, {getAuthUser:async()=>phoneUser,addressFetch:fetchBusiness});
 const suggestions=await service.execute(newOwner,'seller_claim_suggest',{query:'New Local Shop Durban',sessionToken:'11111111-1111-4111-8111-111111111111'});
 const selected=(await service.execute(newOwner,'seller_claim_select',{predictionToken:suggestions.suggestions[0].predictionToken})).claim;
 await service.execute(newOwner,'seller_register',{...registration,locationConsent:true,whatsappConsent:true,
  googleClaimSelection:selected.claimSelection,addressSelection:selected.addressSelection.addressSelection,
  googleClaimAnswers:{authorized:true,canProvideEvidence:true,canVerifyContact:true}});
 await service.execute(newOwner,'seller_identity_submit',personal);await service.execute(newOwner,'verification_selfie',{consent:true,imageBase64:jpeg});
 await service.execute(newOwner,'shop_front_submit',{consent:true,imageBase64:jpeg});
 await service.execute(newOwner,'seller_onboarding_complete');
 const reviewer={...owner,teyzaAdmin:true,auth_time:1000};
 const v=db.records.get('teyzaMobileVerification/buyer1'),id=db.records.get('teyzaSellerIdentity/buyer1');
 const decision={sellerUid:'buyer1',submissionId:v.submissionId,evidenceId:id.evidenceId,status:'approved'};
 assert.equal((await service.execute(reviewer,'admin_seller_queue')).sellers[0].googlePlaceId,addressPlace.id);
 await service.execute(reviewer,'verification_read',decision);await service.execute(reviewer,'seller_identity_read',decision);
 await rejects(service.execute(reviewer,'admin_seller_review',decision),409);
 const result=await service.execute(reviewer,'admin_seller_review',{...decision,claimConfirmed:true});
 assert.equal(result.whatsappStatus,'queued');assert.equal(db.records.get('teyzaShopClaims/buyer1').status,'approved');
 assert.equal(db.records.get('teyzaWhatsAppApprovalOutbox/'+v.submissionId).status,'queued');
 assert.equal((await service.publicDirectory()).entries.find(x=>x.id==='buyer1').googlePlaceId,addressPlace.id);
 assert.equal([...db.records].filter(([k])=>k.startsWith('teyzaClaimedPlaces/')).length,1);
});
test('A previously approved Google claim cannot be taken by another owner',async()=>{
 const fetchBusiness=async(url)=>({ok:true,json:async()=>url.includes('places:autocomplete')?
  {suggestions:[{placePrediction:{placeId:addressPlace.id,text:{text:'New Local Shop, Durban'}}}]}:
  {...structuredClone(addressPlace),displayName:{text:'New Local Shop'}}});
 const crypto=require('node:crypto'),hash=crypto.createHash('sha256').update(addressPlace.id).digest('hex');
 const {service,db}=fixture({['teyzaClaimedPlaces/'+hash]:{sellerUid:'differentSeller',placeId:addressPlace.id}}, {addressFetch:fetchBusiness});
 const suggestions=await service.execute(newOwner,'seller_claim_suggest',{query:'New Local Shop Durban',sessionToken:'11111111-1111-4111-8111-111111111111'});
 const claim=(await service.execute(newOwner,'seller_claim_select',{predictionToken:suggestions.suggestions[0].predictionToken})).claim;
 await rejects(service.execute(newOwner,'seller_register',{...registration,locationConsent:true,googleClaimSelection:claim.claimSelection,
  addressSelection:claim.addressSelection.addressSelection,
  googleClaimAnswers:{authorized:true,canProvideEvidence:true,canVerifyContact:true}}),409);
 assert(!db.records.has('teyzaSellerAccounts/buyer1'));
});
test('A stale active flag cannot expose an unapproved shop, accept an order or open customer chat',async()=>{
 const {service,db}=fixture({'teyzaSellerAccounts/seller1':{...seller,approvalStatus:'pending'},
  'teyzaPublicShops/seller1':{...shop,sellingEnabled:true,identityVerified:true,approvalStatus:'approved'}});
 assert.deepEqual((await service.publicDirectory()).entries,[]);
 await rejects(service.execute(buyer,'chat_open',{shopId:'seller1'}),409);
 await rejects(service.execute(buyer,'order_request',{shopId:'seller1',requestId:'r1',mode:'collection',phone:'0712345678',items:[{id:'bread1',quantity:1}]}),409);
 const photo=await service.execute(owner,'shop_front_submit',{consent:true,imageBase64:jpeg});
 await rejects(service.publicShopPhoto('seller1',photo.photoId),404);
 const summary=await service.execute(owner,'seller_summary');assert.equal(summary.sellingEnabled,false);assert.equal(summary.identityVerified,false);
 assert.notEqual(summary.publicationStatus,'active');assert.notEqual(db.records.get('teyzaPublicShops/seller1').status,'active');
});
// A verified Paystack payment is simulated by trusted server-owned billing records.
const paidForTest=async(service,db)=>{
 db.records.set('teyzaBilling/buyer1',{ownerUid:'buyer1',status:'paid',paymentProvider:'paystack',paymentEnvironment:'live',monthlyCents:4900,
   paidUntil:Date.now()+100*DAY,latestPeriod:P.period(1000000)});
 db.records.set('teyzaSellerAccounts/buyer1',{...db.records.get('teyzaSellerAccounts/buyer1'),
   listingPlan:'basic'});
};
function seedHistoricalDraft(db,uid,templateId='milk-2-l'){
 const row=catalogue.selection([{templateId,priceCents:3000,stockQty:4}])[0];
 db.records.set('teyzaDraftProducts/'+uid+'/items/'+row.id,{...row,ownerUid:uid});
}
test('Final business approval requires completed onboarding, then publishes the free shop',async()=>{
 const {service,db}=onboardFixture();await ready(service);await paidForTest(service,db);
 await rejects(approve(service,db),409);
 assert.equal(db.records.get('teyzaSellerAccounts/buyer1').approvalStatus,'pending');
 assert(!(await service.publicDirectory()).entries.some(s=>s.id==='buyer1'));
 await service.execute(newOwner,'seller_onboarding_complete');
 await approve(service,db);
 assert.equal(db.records.get('teyzaSellerAccounts/buyer1').approvalStatus,'approved');
 assert((await service.publicDirectory()).entries.some(s=>s.id==='buyer1'));
});
test('Approval recreates a missing listing with the prepared products, services, shop photo and exact saved location',async()=>{
 const {service,db}=onboardFixture();await ready(service);await paidForTest(service,db);
 await service.execute({...newOwner,email_verified:true},'save_services',services);
 await service.execute(newOwner,'seller_location_save',{...await chosen(service,newOwner),consent:true});
 await service.execute(newOwner,'shop_front_submit',{consent:true,imageBase64:jpeg});
 seedHistoricalDraft(db,'buyer1'); // A private draft from an older app must not be lost.
 await service.execute(newOwner,'seller_onboarding_complete');db.records.delete('teyzaPublicShops/buyer1');
 await approve(service,db);
 const listing=(await service.publicDirectory()).entries.find(s=>s.id==='buyer1');
 assert.equal(listing.latitude,-29.7402);assert.equal(listing.longitude,30.992);assert.equal(listing.area,'KwaMashu');assert.equal(listing.city,'Durban');
 assert.equal(listing.products.length,1,'A paid seller publishes automatically when identity is approved');
 const approved=(await service.publicDirectory()).entries.find(x=>x.id==='buyer1');
 assert.equal(approved.products[0].priceCents,3000);
 assert.equal(listing.services.liveChat,true);assert.equal(listing.deliveryEnabled,true);
 assert(listing.photoUrl.includes('shopPhoto=buyer1'));assert(!('ownerEmail' in listing));assert(!('phone' in listing));
 assert(!JSON.stringify(listing).includes('PRIVATE-PASSPORT'));
});
test('Shop map location is consented, owner bound and cannot grant approval; moving address invalidates an old pin',async()=>{
 const {service,db}=fixture();const location={...await chosen(service,owner),consent:true};
 await rejects(service.execute(buyer,'seller_location_save',{...location,ownerUid:'seller1'}),403);
 for(const invalid of [{consent:false},{addressSelection:''},{addressSelection:'forged.token'}])await rejects(service.execute(owner,'seller_location_save',{...location,...invalid}),422);
 await service.execute(owner,'seller_location_save',{...location,ownerUid:'buyer1',approvalStatus:'approved',latitude:0,longitude:0,city:'Forged city'});
 assert.equal(db.records.get('teyzaShopLocations/seller1').city,'Durban');assert.equal(db.records.get('teyzaShopLocations/seller1').latitude,-29.7402);
 assert.equal(db.records.get('teyzaShopLocations/seller1').ownerUid,'seller1');assert(!db.records.has('teyzaShopLocations/buyer1'));
 assert.equal((await service.execute(owner,'seller_summary')).hasLocation,true);
 db.records.set('teyzaSellerAccounts/seller1',{...db.records.get('teyzaSellerAccounts/seller1'),address:'Cape Town',approvalStatus:'pending'});
 await service.execute(owner,'seller_location_save',{...location,approvalStatus:'approved'});
 assert.equal(db.records.get('teyzaSellerAccounts/seller1').approvalStatus,'pending');assert.equal((await service.publicDirectory()).entries.length,0);
 db.records.set('teyzaSellerAccounts/seller1',{...db.records.get('teyzaSellerAccounts/seller1'),address:'New address, Cape Town',approvalStatus:'approved'});
 await service.synchronizeCatalogue('seller1');
 assert.equal((await service.execute(owner,'seller_summary')).hasLocation,false);assert(!('latitude' in db.records.get('teyzaPublicShops/seller1')));
});
test('An unrelated administrator hold cannot be lifted by replacing evidence or a fresh owner review',async()=>{
 const {service,db}=onboardFixture();await ready(service);await service.execute(newOwner,'seller_onboarding_complete');await approve(service,db);
 db.records.set('teyzaPublicShops/buyer1',{...db.records.get('teyzaPublicShops/buyer1'),status:'suspended',moderationSource:'operator_hold'});
 await service.execute(newOwner,'verification_selfie',{consent:true,imageBase64:jpeg});
 await rejects(approve(service,db),409);
 await rejects(service.execute(newOwner,'seller_onboarding_complete'),409);
 assert.equal(db.records.get('teyzaPublicShops/buyer1').status,'suspended');assert(!(await service.publicDirectory()).entries.some(s=>s.id==='buyer1'));
});
test('Pausing for a new owner review preserves approved product photos and the reserved stock',async()=>{
 const {service,db}=onboardFixture();await ready(service);await paidForTest(service,db);
 await service.execute(newOwner,'seller_onboarding_complete');await approve(service,db);
 await service.execute(newOwner,'catalogue_add',{products:[{templateId:'milk-2-l',priceCents:3000,stockQty:4}]});
 const order=await service.execute({...buyer,uid:'customer2'},'order_request',{shopId:'buyer1',requestId:'reserved',mode:'collection',phone:'0712345678',items:[{id:'catalog_milk-2-l',quantity:1}]});
 await service.execute({...newOwner,email_verified:true},'order_update',{orderId:order.id,status:'confirmed'});
 const ref='teyzaPublicShops/buyer1',published=db.records.get(ref),url='https://example.test/approved-product.jpg';
 db.records.set(ref,{...published,products:published.products.map(p=>({...p,imageUrl:url,customPhotoApproved:true}))});
 await service.execute(newOwner,'verification_selfie',{consent:true,imageBase64:jpeg});await service.synchronizeCatalogue('buyer1');
 assert.equal((await service.publicDirectory()).entries.some(s=>s.id==='buyer1'),false);
 await service.execute(newOwner,'seller_onboarding_complete');await approve(service,db);
 assert.equal(db.records.get(ref).products[0].imageUrl,url);assert.equal(db.records.get(ref).products[0].stock,3);
});
test('Historical publication repair is bounded, idempotent and never approves pending sellers',async()=>{
 const seed={};for(let n=0;n<101;n++){const uid='pending'+String(n).padStart(3,'0');
  seed['teyzaSellerAccounts/'+uid]={...seller,uid,approvalStatus:'pending'};
  seed['teyzaPublicShops/'+uid]={...shop,sellerUid:uid,sellingEnabled:true,identityVerified:true};}
 const {service,db}=fixture(seed);assert.deepEqual((await service.publicDirectory()).entries.map(s=>s.id),[]);
 const first=await service.reconcilePublicationBatch();assert.equal(first.checked,100);assert.equal(first.complete,false);
 const second=await service.reconcilePublicationBatch();assert.equal(second.complete,true);
 const before=JSON.stringify([...db.records]);await service.reconcilePublicationBatch();assert.equal(JSON.stringify([...db.records]),before);
 for(let n=0;n<101;n++){const uid='pending'+String(n).padStart(3,'0');assert.equal(db.records.get('teyzaSellerAccounts/'+uid).approvalStatus,'pending');assert.notEqual(db.records.get('teyzaPublicShops/'+uid).status,'active');}
 assert.deepEqual((await service.publicDirectory()).entries.map(s=>s.id),['seller1']);
});
test('Free registration cannot add products or bypass identity and publication gates',async()=>{
 const {service,db}=onboardFixture(null);
 await register(service,newOwner,registration);
 await rejects(service.execute(newOwner,'catalogue_add',{
  products:[{templateId:'milk-2-l',priceCents:3000,stockQty:4}]}),403);
 assert(!db.records.has('teyzaDraftProducts/buyer1/items/catalog_milk-2-l'));
 assert(!db.records.has('teyzaPublicShops/buyer1'));
 await rejects(service.execute(newOwner,'seller_onboarding_complete',{phoneVerified:true,status:'active'}),409);
 assert(!db.records.has('teyzaPublicShops/buyer1'));
});
test('Completion requires real linked phone, document and selfie; forged completion fields grant nothing',async()=>{
 const {service,db}=onboardFixture();await register(service,newOwner,registration);
 await rejects(service.execute(newOwner,'seller_onboarding_complete',{identityVerified:true,selfie:true}),409);
 await service.execute(newOwner,'seller_identity_submit',personal);
 await rejects(service.execute(newOwner,'seller_onboarding_complete'),409);
 assert(!db.records.has('teyzaPublicShops/buyer1'));
 for(const user of [null,{...phoneUser,phoneNumber:'+27829999999'},{...phoneUser,providerData:[]},{...phoneUser,disabled:true}]){
  const f=onboardFixture(user);await ready(f.service);await rejects(f.service.execute(newOwner,'seller_onboarding_complete',{phoneVerified:true}),409);
  assert(!f.db.records.has('teyzaPublicShops/buyer1'));
 }
});
test('Registration progress resumes from saved evidence and requires a valid owner photo and current address pin',async()=>{
 const {service,db}=onboardFixture();await ready(service);
 const initial=(await service.execute(newOwner,'seller_onboarding')).registrationProgress;
 assert.deepEqual(initial.steps.map(step=>step.id),['identity','selfie','phone','photo','location']);
 assert.equal(initial.completed,5);assert.equal(initial.readyToSubmit,true);
 assert.equal(initial.submitted,false);assert.equal(initial.status,'in_progress');
 const frontPath='teyzaShopFrontPhotos/buyer1',front=structuredClone(db.records.get(frontPath));
 const pinPath='teyzaShopLocations/buyer1',pin=structuredClone(db.records.get(pinPath));
 const setup=structuredClone(db.records.get('teyzaSellerOnboarding/buyer1'));
 for(const invalid of [null,{...front,ownerUid:'seller1'},{...front,objectPath:'teyza/shop-fronts/seller1/other.jpg'}]){
  if(invalid)db.records.set(frontPath,invalid);else db.records.delete(frontPath);
  const result=await service.execute(newOwner,'seller_onboarding');
  assert.equal(result.shopFront,null);assert.equal(result.registrationProgress.nextStep,'photo');
  await rejects(service.execute(newOwner,'seller_onboarding_complete',{photo:true,location:true}),409);
  assert.deepEqual(db.records.get('teyzaSellerOnboarding/buyer1'),setup);
  assert(!db.records.has('teyzaPublicShops/buyer1'));
 }
 db.records.set(frontPath,front);
 for(const invalid of [null,{...pin,ownerUid:'seller1'},{...pin,address:'Different address'},
   {...pin,coordinatesExpireAt:999999},{...pin,consentAt:null}]){
  if(invalid)db.records.set(pinPath,invalid);else db.records.delete(pinPath);
  const result=await service.execute(newOwner,'seller_onboarding');
  assert.equal(result.locationSaved,false);assert.equal(result.registrationProgress.nextStep,'location');
  await rejects(service.execute(newOwner,'seller_onboarding_complete',{locationSaved:true}),409);
  assert.deepEqual(db.records.get('teyzaSellerOnboarding/buyer1'),setup);
 }
 db.records.set(pinPath,pin);
 const result=await service.execute(newOwner,'seller_onboarding_complete');
 assert.equal(result.registrationProgress.submitted,true);
 assert.equal(result.registrationProgress.readyToSubmit,false);
 assert.equal(result.registrationProgress.status,'pending_review');
 assert.equal(db.records.get('teyzaSellerAccounts/buyer1').approvalStatus,'pending');
});
test('Repeated completion keeps the original submission and replacement evidence needs a fresh submission',async()=>{
 let stamp=1000000;
 const {service,db}=fixture({}, {clock:()=>stamp,getAuthUser:async()=>phoneUser});
 await ready(service);
 await service.execute(newOwner,'seller_onboarding_complete');
 const saved=structuredClone(db.records.get('teyzaSellerOnboarding/buyer1'));
 const publicShop=structuredClone(db.records.get('teyzaPublicShops/buyer1'));
 stamp+=1000;
 const repeated=await service.execute(newOwner,'seller_onboarding_complete');
 assert.equal(repeated.alreadySubmitted,true);
 assert.equal(repeated.registrationProgress.submittedAt,saved.completedAt);
 assert.deepEqual(db.records.get('teyzaSellerOnboarding/buyer1'),saved);
 assert.deepEqual(db.records.get('teyzaPublicShops/buyer1'),publicShop);
 await service.execute(newOwner,'seller_identity_submit',personal);
 const changed=await service.execute(newOwner,'seller_onboarding');
 assert.equal(changed.registrationProgress.submitted,false);
 assert.equal(changed.registrationProgress.readyToSubmit,true);
 await rejects(approve(service,db),409);
 await service.execute(newOwner,'seller_onboarding_complete');
 assert.equal(db.records.get('teyzaSellerOnboarding/buyer1').completedAt,stamp);
 await approve(service,db);
 const approved=await service.execute(newOwner,'seller_onboarding');
 assert.equal(approved.registrationProgress.status,'approved');
 assert.equal(approved.registrationProgress.submitted,true);
});
test('Approved registration survives private evidence retention without granting fresh approval to expired pending evidence',async()=>{
 const {service,db}=onboardFixture();await ready(service);
 await service.execute(newOwner,'seller_onboarding_complete');await approve(service,db);
 const setup=structuredClone(db.records.get('teyzaSellerOnboarding/buyer1'));
 const paths=['teyzaSellerIdentity/buyer1','teyzaMobileVerification/buyer1'];
 for(const path of paths){
  const record=db.records.get(path);delete record.objectPath;delete record.expiresAt;delete record.detailsEncrypted;
  record.photoRemovedAt=1000000;
 }
 let progress=(await service.execute(newOwner,'seller_onboarding')).registrationProgress;
 assert.equal(progress.status,'approved');assert.equal(progress.submitted,true);
 assert.equal(progress.readyToSubmit,false);assert.equal(progress.completed,5);
 assert.equal((await service.execute(newOwner,'seller_onboarding_complete')).alreadySubmitted,true);
 assert.deepEqual(db.records.get('teyzaSellerOnboarding/buyer1'),setup);
 // A location needing maintenance does not erase an already recorded approval.
 // The checklist still exposes the missing current pin truthfully.
 const pin=db.records.get('teyzaShopLocations/buyer1');db.records.delete('teyzaShopLocations/buyer1');
 progress=(await service.execute(newOwner,'seller_onboarding')).registrationProgress;
 assert.equal(progress.status,'approved');assert.equal(progress.submitted,true);
 assert.equal(progress.nextStep,'location');assert.equal(progress.completed,4);
 assert.equal((await service.execute(newOwner,'seller_onboarding_complete')).alreadySubmitted,true);
 db.records.set('teyzaShopLocations/buyer1',pin);
 const selfie=db.records.get(paths[1]);selfie.status='pending_review';
 progress=(await service.execute(newOwner,'seller_onboarding')).registrationProgress;
 assert.equal(progress.status,'in_progress');assert.equal(progress.submitted,false);
 await rejects(service.execute(newOwner,'seller_onboarding_complete'),409);
 await rejects(approve(service,db),404);
 await rejects(service.execute({...owner,teyzaAdmin:true,auth_time:1000},'admin_seller_review',{
  sellerUid:'buyer1',submissionId:selfie.submissionId,evidenceId:db.records.get(paths[0]).evidenceId,status:'approved'}),409);
 selfie.status='approved';
 const identity=db.records.get(paths[0]);identity.evidenceId='different-evidence';
 progress=(await service.execute(newOwner,'seller_onboarding')).registrationProgress;
 assert.equal(progress.submitted,false);assert.equal(progress.status,'in_progress');
 assert.deepEqual(db.records.get('teyzaSellerOnboarding/buyer1'),setup);
});
test('Paid products publish on seller verification without a second approval',async()=>{
 const {service,db}=onboardFixture();await ready(service);await paidForTest(service,db);
 seedHistoricalDraft(db,'buyer1'); // Existing data from before this rule remains recoverable.
 const result=await service.execute(newOwner,'seller_onboarding_complete',{ownerUid:'seller1',catalogueEnabled:true,approvalStatus:'approved'});
 let shop=db.records.get('teyzaPublicShops/buyer1');assert.equal(result.sellingStatus,'pending_approval');assert.equal(shop.sellerUid,'buyer1');
 assert.equal(shop.identityVerified,false);assert.equal(shop.catalogueEnabled,false);assert.equal(shop.status,'pending_review');
 assert.equal(shop.sellingEnabled,false);assert.equal(shop.products.length,0);assert.equal((await service.publicDirectory()).entries.some(s=>s.id==='buyer1'),false);
 const shopper={...buyer,uid:'customer1'};
 await rejects(service.execute(shopper,'chat_open',{shopId:'buyer1'}),409);
 await rejects(service.execute(shopper,'order_request',{shopId:'buyer1',requestId:'x1',mode:'collection',phone:'0712345678',items:[{id:'catalog_milk-2-l',quantity:1}]}),409);
 assert.equal((await service.execute(newOwner,'seller_summary')).publicationStatus,'pending_review');
 assert.equal((await service.execute(newOwner,'seller_onboarding_complete')).sellingStatus,'pending_approval');
 await approve(service,db);
 shop=db.records.get('teyzaPublicShops/buyer1');assert.equal(shop.status,'active');
 assert.equal(shop.products.length,1,'Verified paid sellers publish products without another review');
 assert.equal((await service.execute({...newOwner,email_verified:true},'catalogue_submit')).status,'published');
 shop=db.records.get('teyzaPublicShops/buyer1');
 assert.equal(shop.products[0].priceCents,3000);assert.equal(shop.products.length,1);
 assert.equal(shop.approvalStatus,'approved');assert.equal(shop.identityVerified,true);assert.equal(shop.sellingEnabled,true);
 assert((await service.publicDirectory()).entries.some(s=>s.id==='buyer1'));
 assert(!JSON.stringify(shop).includes('PRIVATE-PASSPORT'));assert(!('phone' in shop));assert(!('objectPath' in shop));assert(!('detailsEncrypted' in shop));
});
test('Company sellers must provide company registration details and the matching certificate type',async()=>{
 const {service,db}=onboardFixture();
 await rejects(service.execute(newOwner,'seller_register',{...registration,legalType:'company'}),422);
 await register(service,newOwner,{...registration,legalType:'company',companyName:'Local Trading Pty Ltd',registrationNumber:'2026/123456/07'});await paidForTest(service,db);
 await rejects(service.execute(newOwner,'seller_identity_submit',personal),409);
 await rejects(service.execute(newOwner,'seller_identity_submit',{legalType:'company',imageBase64:jpeg,consent:true}),422);
 await service.execute(newOwner,'seller_identity_submit',{legalType:'company',companyName:'Local Trading Pty Ltd',registrationNumber:'2026/123456/07',imageBase64:jpeg,consent:true});
 await service.execute(newOwner,'verification_selfie',{consent:true,imageBase64:jpeg});
 await service.execute(newOwner,'shop_front_submit',{consent:true,imageBase64:jpeg});
 await service.execute(newOwner,'seller_onboarding_complete');
 assert.equal(db.records.get('teyzaSellerIdentity/buyer1').kind,'company');assert.equal(db.records.get('teyzaPublicShops/buyer1').sellingEnabled,false);
 await approve(service,db);assert.equal(db.records.get('teyzaPublicShops/buyer1').sellingEnabled,true);
});
test('Identity numbers and document images are encrypted, private, consented and bound to the actor',async()=>{
 const {service,db,files}=onboardFixture();await register(service,newOwner,registration);
 await rejects(service.execute(newOwner,'seller_identity_submit',{...personal,consent:false}),422);
 await service.execute(newOwner,'seller_identity_submit',{...personal,sellerUid:'seller1',status:'approved'});
 const record=db.records.get('teyzaSellerIdentity/buyer1');
 assert(!JSON.stringify(record).includes(personal.documentNumber));assert(!files.get(record.objectPath).includes(Buffer.from(jpeg,'base64')));
 assert.equal(db.records.has('teyzaSellerIdentity/seller1'),false);assert(record.objectPath.startsWith('teyza-private/mobile-verification/buyer1/'));
 await rejects(service.execute(owner,'seller_identity_read',{sellerUid:'buyer1',evidenceId:record.evidenceId}),403);
 const reviewer={...owner,teyzaAdmin:true,auth_time:1000};
 const opened=await service.execute(reviewer,'seller_identity_read',{sellerUid:'buyer1',evidenceId:record.evidenceId});
 assert.equal(opened.details.documentNumber,personal.documentNumber);assert.equal(opened.imageBase64,jpeg);
 await rejects(service.execute({...newOwner,teyzaAdmin:true,auth_time:1000},'seller_identity_read',{sellerUid:'buyer1',evidenceId:record.evidenceId}),403);
});
test('Missing seller compliance is shown in admin queue and sent for correction without rejecting valid selfies',async()=>{
 const {service,db}=onboardFixture(null);
 await register(service,newOwner,registration);
 await service.execute(newOwner,'verification_selfie',{consent:true,imageBase64:jpeg});
 const reviewer={...owner,teyzaAdmin:true,auth_time:1000};
 const queue=await service.execute(reviewer,'admin_seller_queue');
 const sellerRow=queue.sellers.find(x=>x.sellerUid==='buyer1');
 assert(sellerRow,'Incomplete selfie submission remains visible to admin');
 assert(sellerRow.missingCompliance.includes('identity'));
 assert(sellerRow.missingCompliance.includes('phone'));
 assert.equal(sellerRow.phoneVerified,false);
 const submissionId=sellerRow.submissionId;
 const note='Please upload your ID or passport and verify the registered mobile number using the SMS code.';
 await rejects(service.execute(reviewer,'admin_seller_review',{
   sellerUid:'buyer1',submissionId,status:'needs_correction',reason:'short'}),422);
 const outcome=await service.execute(reviewer,'admin_seller_review',{
   sellerUid:'buyer1',submissionId,status:'needs_correction',reason:note});
 assert.equal(outcome.status,'needs_correction');assert.equal(outcome.pendingReview,true);
 const existing=db.records.get('teyzaMobileVerification/buyer1');
 assert.equal(existing.status,'pending_review');
 assert.equal(existing.reviewNote,note);
 assert(existing.complianceRequestedAt>0);
 assert.equal(db.records.get('teyzaSellerAccounts/buyer1').approvalStatus,'pending');
 assert.equal(db.records.has('teyzaPublicShops/buyer1'),false);
 const after=await service.execute(reviewer,'admin_seller_queue');
 assert.equal(after.sellers[0].reviewNote,note);
 assert.deepEqual(after.sellers[0].missingCompliance.sort(),['email','identity','onboarding','phone','shop_front']);
 const ownerStatus=await service.execute(newOwner,'seller_onboarding');
 assert.equal(ownerStatus.selfie.reviewNote,note);
 await rejects(service.execute(reviewer,'admin_seller_review',{sellerUid:'buyer1',submissionId,status:'approved'}),409);
 assert.equal(db.records.get('teyzaMobileVerification/buyer1').status,'pending_review');
});
test('A missing document can be rejected with a clear recommendation, but never approved',async()=>{
 const {service,db}=onboardFixture();await ready(service);db.records.delete('teyzaSellerIdentity/buyer1');
 const reviewer={...owner,teyzaAdmin:true,auth_time:1000};
 const decision={sellerUid:'buyer1',submissionId:db.records.get('teyzaMobileVerification/buyer1').submissionId};
 await rejects(service.execute(reviewer,'admin_seller_review',{...decision,status:'approved'}),409);
 await rejects(service.execute(reviewer,'admin_seller_review',{...decision,status:'rejected',reason:'Missing'}),422);
 await service.execute(reviewer,'admin_seller_review',{...decision,status:'rejected',reason:'Please upload a clear identity document.'});
 const summary=await service.execute(newOwner,'seller_summary');
 assert.equal(summary.verification.status,'rejected');
 assert.equal(summary.verification.reviewNote,'Please upload a clear identity document.');
 assert.equal(summary.sellingEnabled,false);
});
test('Version 2 admin approval requires both current private views and actual OTP, then adds the badge',async()=>{
 const {service,db}=onboardFixture();await ready(service);await paidForTest(service,db);await service.execute(newOwner,'seller_onboarding_complete');
 const reviewer={...owner,teyzaAdmin:true,auth_time:1000};
 const selfie=db.records.get('teyzaMobileVerification/buyer1'),id=db.records.get('teyzaSellerIdentity/buyer1');
 const decision={sellerUid:'buyer1',submissionId:selfie.submissionId,evidenceId:id.evidenceId,status:'approved'};
 await service.execute(reviewer,'verification_read',decision);
 await rejects(service.execute(reviewer,'admin_seller_review',decision),409);
 await service.execute(reviewer,'seller_identity_read',decision);await service.execute(reviewer,'admin_seller_review',decision);
 assert.equal(db.records.get('teyzaPublicShops/buyer1').identityVerified,true);
 assert.equal(db.records.get('teyzaSellerAccounts/buyer1').listingStatus,'active');
 assert.equal(db.records.get('teyzaPublicShops/buyer1').status,'active');
 assert.equal(db.records.get('teyzaPublicShops/buyer1').catalogueEnabled,false);
});
test('Moderation cannot be bypassed by completing again, uploading replacement files or claiming approval',async()=>{
 const {service,db}=onboardFixture();await ready(service);await service.execute(newOwner,'seller_onboarding_complete');
 const reviewer={...owner,teyzaAdmin:true,auth_time:1000};
 const decision={sellerUid:'buyer1',submissionId:db.records.get('teyzaMobileVerification/buyer1').submissionId,
  evidenceId:db.records.get('teyzaSellerIdentity/buyer1').evidenceId,status:'needs_new_photo',reason:'Please take a clearer selfie.'};
 await service.execute(reviewer,'admin_seller_review',decision);
 await service.execute(newOwner,'seller_identity_submit',personal);await service.execute(newOwner,'verification_selfie',{consent:true,imageBase64:jpeg});
 await rejects(service.execute(newOwner,'seller_onboarding_complete',{approvalStatus:'approved'}),409);
 assert.equal(db.records.get('teyzaPublicShops/buyer1').status,'suspended');
});
test('Phone edits pause selling and synchronization cannot turn the listing back on',async()=>{
 const {service,db}=onboardFixture();await ready(service);await service.execute(newOwner,'seller_onboarding_complete');
 const account=db.records.get('teyzaSellerAccounts/buyer1');db.records.set('teyzaSellerAccounts/buyer1',{...account,phone:'+27829999999'});
 await service.synchronizeCatalogue('buyer1');assert.notEqual(db.records.get('teyzaPublicShops/buyer1').status,'active');
 await service.synchronizeCatalogue('buyer1');assert.notEqual(db.records.get('teyzaPublicShops/buyer1').status,'active');
 await rejects(service.execute(newOwner,'seller_onboarding_complete'),409);
});
test('Phone proof is checked against the account read inside the completion transaction',async()=>{
 const {service,db}=onboardFixture();await ready(service);
 const other=createService({db,clock:()=>1000000,getAuthUser:async()=>{
  db.records.set('teyzaSellerAccounts/buyer1',{...db.records.get('teyzaSellerAccounts/buyer1'),phone:'+27829999999'});return phoneUser;
 }});
 await rejects(other.execute(newOwner,'seller_onboarding_complete'),409);assert(!db.records.has('teyzaPublicShops/buyer1'));
});
test('Replacing evidence invalidates stale administrator decisions and expired documents cannot start selling',async()=>{
 const {service,db}=onboardFixture();await ready(service);
 const reviewer={...owner,teyzaAdmin:true,auth_time:1000},old=db.records.get('teyzaSellerIdentity/buyer1');
 const decision={sellerUid:'buyer1',submissionId:db.records.get('teyzaMobileVerification/buyer1').submissionId,evidenceId:old.evidenceId,status:'approved'};
 await service.execute(reviewer,'seller_identity_read',decision);await service.execute(reviewer,'verification_read',decision);
 await service.execute(newOwner,'seller_identity_submit',personal);
 await rejects(service.execute(reviewer,'admin_seller_review',decision),409);
 const id=db.records.get('teyzaSellerIdentity/buyer1');db.records.set('teyzaSellerIdentity/buyer1',{...id,expiresAt:1});
 await rejects(service.execute(newOwner,'seller_onboarding_complete'),409);
});
test('Instant phone bootstrap is owner-bound, grants no OTP status and cannot renew administrator review access',async()=>{
 const issued=[];const f=fixture({}, {getAuthUser:async uid=>({uid}),createPhoneToken:async uid=>{issued.push(uid);return 'native-link-token';}});
 await register(f.service,newOwner,registration);
 const result=await f.service.execute(newOwner,'seller_phone_session',{uid:'seller1',phoneVerified:true});
 assert.equal(result.uid,'buyer1');assert.equal(result.token,'native-link-token');assert.deepEqual(issued,['buyer1']);
 assert.equal(f.db.records.get('teyzaSellerOnboarding/buyer1').sellingStatus,'not_started');
 await rejects(f.service.execute({...owner,teyzaAdmin:true,teyzaPhoneBootstrap:true,auth_time:1000},'admin_seller_queue'),401);
 await rejects(f.service.execute({...newOwner,uid:'unregistered'},'seller_phone_session'),403);
});

test('Upload readiness checks the real bucket and encryption configuration',async()=>{
 const {uploadReadiness}=require('./upload-storage'),secret=Buffer.alloc(32,1).toString('base64');
 assert.equal((await uploadReadiness({getMetadata:async()=>[{}]},secret)).verificationUploads,true);
 for(const [code,expected] of [[404,'UPLOAD_STORAGE_MISSING'],[403,'UPLOAD_STORAGE_ACCESS'],[500,'UPLOAD_STORAGE_UNAVAILABLE']]){
  const result=await uploadReadiness({getMetadata:async()=>{throw Object.assign(new Error('private details'),{code});}},secret);
  assert.equal(result.verificationUploads,false);assert.equal(result.uploadStatus,expected);assert(!JSON.stringify(result).includes('private details'));
 }
 assert.equal((await uploadReadiness({},'bad')).uploadStatus,'VERIFICATION_KEY_NOT_CONFIGURED');
});
test('A missing bucket gives an actionable error without accepting private evidence',async()=>{
 const bucket={file:()=>({save:async()=>{throw Object.assign(new Error('bucket missing'),{code:404});}})};
 const {service,db}=fixture({}, {bucket});const imageBase64=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(150,23)]).toString('base64');
 await assert.rejects(service.execute(owner,'verification_selfie',{imageBase64,consent:true}),e=>e.status===503&&e.code==='UPLOAD_STORAGE_MISSING');
 assert.equal(db.records.has('teyzaMobileVerification/seller1'),false);
 await assert.rejects(service.execute(owner,'seller_identity_submit',{legalType:'individual',kind:'id',documentNumber:'test-id',imageBase64,consent:true}),e=>e.code==='UPLOAD_STORAGE_MISSING');
 assert.equal(db.records.has('teyzaSellerIdentity/seller1'),false);
});
test('Shop-front upload binds the owner, requires public-photo consent and preserves stock and plan',async()=>{
 const {service,db}=fixture();const imageBase64=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(150,23)]).toString('base64');
 await rejects(service.execute(owner,'shop_front_submit',{imageBase64}),422);
 await rejects(service.execute(buyer,'shop_front_submit',{imageBase64,consent:true,ownerUid:'seller1'}),403);
 const saved=await service.execute(owner,'shop_front_submit',{imageBase64,consent:true,ownerUid:'other'});
 const record=db.records.get('teyzaShopFrontPhotos/seller1');assert.equal(record.ownerUid,'seller1');assert(record.objectPath.startsWith('teyza/shop-fronts/seller1/'));
 const published=db.records.get('teyzaPublicShops/seller1');assert(published.photoUrl.includes('shopPhoto=seller1'));
 assert.deepEqual(published.products,shop.products);assert.equal(published.catalogueEnabled,true);
 assert.equal((await service.execute(owner,'shop_front_read')).shopFront.imageBase64,imageBase64);
 assert((await service.publicShopPhoto('seller1',saved.photoId)).length>0);
 await rejects(service.publicShopPhoto('seller1','wrong-photo'),404);
 db.records.set('teyzaPublicShops/seller1',{...published,status:'suspended'});
 await rejects(service.publicShopPhoto('seller1',saved.photoId),404);
});
test('A pending shop can prepare its front photo without publishing it or exposing identity images',async()=>{
 const {service,db}=fixture({'teyzaPublicShops/seller1':{...shop,status:'not_listed'}});
 const imageBase64=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(150,23)]).toString('base64');
 const saved=await service.execute({...owner,email_verified:false},'shop_front_submit',{imageBase64,consent:true});
 assert.equal(db.records.get('teyzaPublicShops/seller1').photoUrl,undefined);
 await rejects(service.publicShopPhoto('seller1',saved.photoId),404);
 db.records.set('teyzaPublicShops/seller1',shop);
 db.records.set('teyzaShopFrontPhotos/seller1',{ownerUid:'seller1',photoId:saved.photoId,objectPath:'teyza-private/mobile-verification/seller1/private.enc'});
 await rejects(service.publicShopPhoto('seller1',saved.photoId),404);
});

test('account deletion bypasses shop approval for approved, pending and rejected owners and users without a shop',async()=>{
 for(const status of ['approved','pending','rejected']){
   const {service,db}=fixture({'teyzaSellerAccounts/seller1':{...seller,approvalStatus:status}});
   const result=await service.execute({...owner,auth_time:940},'account_deletion_request',{confirmation:'DELETE'});
   assert.equal(result.requested,true);
   assert.match(result.reference,/^TZ-DEL-/);
   assert.equal(db.records.get('teyzaSellerAccounts/seller1').deletionPending,true);
 }
 const {service}=fixture();
 const result=await service.execute({...buyer,uid:'newShopper',auth_time:940,email_verified:false},
   'account_deletion_request',{confirmation:'DELETE'});
 assert.equal(result.requested,true);
});
test('Netcash collection is retired and Paystack seller checkout is closed by default',async()=>{
  const {service,db}=fixture();
  await rejects(service.execute(owner,'seller_mandate_submit',{}),410);
  await rejects(service.execute(owner,'ops_mandate_provider_confirm',{}),403);
  await rejects(service.execute({...buyer,uid:'retirement-reviewer',teyzaAdmin:true,auth_time:1000},'ops_mandate_provider_confirm',{}),410);
  if(process.env.TEYZA_SELLER_PAYSTACK_ENABLED!=='true')
    await rejects(service.execute(owner,'billing_checkout',{checkoutChannel:'web'}),503);
  await rejects(service.execute(owner,'promote_checkout',{}),410);
  assert.equal([...db.records.keys()].some(key=>key.startsWith('teyzaPaystackPayments/')),false);
});
test('New business registration is free and no trial is activated',async()=>{
 const {service,db}=fixture();
 const data={category:'spaza',shopName:'Another local shop',phone:'0712345678',
  consent:true,locationConsent:true,...await chosen(service,buyer)};
 await service.execute(buyer,'seller_register',data);
 assert.equal(db.records.get('teyzaSellerAccounts/buyer1').listingPlan,'free');
 await rejects(service.execute(buyer,'seller_plan_select',{plan:'trial'}),410);
 await rejects(service.execute(buyer,'seller_mandate_submit',{}),410);
 assert.equal(db.records.has('teyzaBilling/buyer1'),false);
 // Existing trials cannot recur or unlock private catalogues.
 const legacy=fixture({'teyzaSellerAccounts/seller1':{...seller,listingPlan:'trial'}});
 await legacy.service.execute(owner,'seller_summary');
 assert.equal(legacy.db.records.get('teyzaSellerAccounts/seller1').listingPlan,'free');
 assert.equal(legacy.db.records.get('teyzaSellerAccounts/seller1').trialStartedAt,undefined);
});
test('Approved unpaid sellers need product access before adding items',async()=>{
 const {service,db}=fixture({'teyzaSellerAccounts/seller1':{...seller,listingPlan:'free'}});
 const input={products:[{templateId:'milk-2-l',priceCents:3000,stockQty:4}]};
 await rejects(service.execute(owner,'catalogue_add',input),403);
 assert.equal(db.records.has('teyzaDraftProducts/seller1/items/catalog_milk-2-l'),false);
 db.records.set('teyzaSellerAccounts/seller1',seller);
 assert.equal((await service.execute(owner,'catalogue_add',input)).publication,'live');
});
test('Custom products publish automatically with a paid plan or a recorded temporary exception',async()=>{
 const draft={ownerUid:'seller1',status:'draft',name:'Local jam',category:'Groceries',description:'Small jar',priceCents:2300,stockQty:6};
 const f=fixture({'teyzaSellerAccounts/seller1':{...seller,listingPlan:'free',catalogueApprovalRequired:true},
  'teyzaPublicShops/seller1':{...shop,products:[],reviewedProductIds:[]},
  'teyzaBilling/seller1':{ownerUid:'seller1',status:'unpaid'},
  'teyzaDraftProducts/seller1/items/jam1':draft});
 await f.service.synchronizeCatalogue('seller1');
 assert.equal(f.db.records.get('teyzaPublicShops/seller1').products.length,0);
 const admin={...buyer,teyzaAdmin:true,auth_time:1000};
 await f.service.execute(admin,'ops_complimentary_access',{sellerUid:'seller1',days:7,
  reason:'Pilot seller testing exception',confirmed:true});
 const product=f.db.records.get('teyzaPublicShops/seller1').products.find(p=>p.id==='jam1');
 assert.equal(product.priceCents,2300);assert.equal(product.stock,6);
 const summary=await f.service.execute(owner,'seller_summary');
 assert.equal(summary.complimentaryAccess,true);assert.equal(summary.listingPaid,false);
 await f.service.execute(admin,'ops_complimentary_revoke',{sellerUid:'seller1',
  reason:'Pilot testing is now complete',confirmed:true});
 assert.equal(f.db.records.get('teyzaPublicShops/seller1').products.length,0);
 assert.equal(f.db.records.get('teyzaDraftProducts/seller1/items/jam1').name,'Local jam');
 assert.equal((await f.service.execute(owner,'seller_summary')).complimentaryAccess,false);
});
test('Only valid owner drafts and server-stored product photos are published',async()=>{
 const f=fixture({'teyzaPublicShops/seller1':{...shop,products:[]},
  'teyzaDraftProducts/seller1/items/good':{ownerUid:'seller1',status:'draft',name:'Soap',category:'Essentials',priceCents:1200,stockQty:2},
  'teyzaDraftProducts/seller1/items/other':{ownerUid:'somebody_else',status:'draft',name:'Injected',category:'Essentials',priceCents:1200,stockQty:2},
  'teyzaDraftProducts/seller1/items/bad':{ownerUid:'seller1',status:'draft',name:'Bad price',category:'Essentials',priceCents:-1,stockQty:2},
  'teyzaProductPhotos/seller1/items/good':{ownerUid:'seller1',objectPath:'teyza/product-photos/seller1/good/fake.jpg',url:'https://evil.example/photo'}});
 await f.service.synchronizeCatalogue('seller1');
 const products=f.db.records.get('teyzaPublicShops/seller1').products;
 assert.deepEqual(products.map(x=>x.id),['good']);assert.equal(products[0].imageUrl,undefined);
});
test('wholesale directory protects supplier prices and only approved spaza owners can request stock',async()=>{
 const supplier={...seller,category:'wholesale',shopName:'KwaMashu Bulk Depot'};
 const wholesaleShop={...shop,shopCategory:'wholesale',deliveryFeeCents:0,
   products:[{id:'bulk1',name:'Rice 10kg bulk',priceCents:12500,stock:20}]};
 const spaza={uid:'buyer1',category:'spaza',shopName:'Spaza Buyer',
   approvalStatus:'approved',listingStatus:'active',listingPlan:'basic'};
 const spazaShop={sellerUid:'buyer1',status:'active',name:'Spaza Buyer',shopCategory:'spaza',products:[]};
 const {service,db}=fixture({'teyzaSellerAccounts/seller1':supplier,'teyzaPublicShops/seller1':wholesaleShop,
   'teyzaSellerAccounts/buyer1':spaza,'teyzaPublicShops/buyer1':spazaShop,
    'teyzaBilling/buyer1':{ownerUid:'buyer1',status:'paid',paymentProvider:'paystack',paymentEnvironment:'live',monthlyCents:9900,paidUntil:1000000+31*DAY,latestPeriod:P.period(1000000)}});
 const publicSupplier=(await service.publicDirectory()).entries.find(p=>p.id==='seller1');
 assert(publicSupplier,'Approved wholesalers should appear with other nearby businesses');
 assert.deepEqual(publicSupplier.products,[]);
 assert.deepEqual(publicSupplier.productHighlights,[]);
 const rows=await service.execute(buyer,'wholesale_directory');
 assert.equal(rows.entries.length,1);
 assert.equal(rows.entries[0].shopCategory,'wholesale');
 assert.deepEqual(rows.entries[0].products,[],
   'Private supplier prices are hidden until the connection is accepted');
 const req={shopId:'seller1',mode:'delivery',paymentMethod:'cash',
   items:[{id:'bulk1',quantity:2}]};
 await rejects(service.execute(buyer,'order_quote',req),403);
 const connection=await service.execute(buyer,'wholesale_connection_request',{supplierUid:'seller1'});
 assert.equal(connection.status,'pending');
 await rejects(service.execute(buyer,'order_quote',req),403);
 await service.execute(owner,'wholesale_connection_respond',{spazaUid:'buyer1',
   status:'approved',discountPercent:10,deliveryFeeCents:2500});
 const connected=(await service.execute(buyer,'wholesale_directory')).entries[0];
 assert.equal(connected.connected,true);
 const chatFromSpaza=await service.execute(buyer,'wholesale_connection_chat_open',
   {supplierUid:'seller1'});
 const chatFromWholesaler=await service.execute(owner,'wholesale_connection_chat_open',
   {spazaUid:'buyer1'});
 assert.equal(chatFromSpaza.threadId,chatFromWholesaler.threadId);
 await service.execute(owner,'chat_send',{threadId:chatFromSpaza.threadId,
   messageId:'partnership-hello',message:'Hello partner'});
 assert.equal((await service.execute(buyer,'chat_read',
   {threadId:chatFromSpaza.threadId})).messages[0].text,'Hello partner');
 assert.equal(connected.discountPercent,10);
 assert.equal(connected.products[0].priceCents,11250);
 const quote=(await service.execute(buyer,'order_quote',req)).quote;
 assert.equal(quote.deliveryFeeCents,2500);
 assert.equal(quote.subtotalCents,22500);
 assert.equal(quote.totalCents,25000);
 const order=await service.execute(buyer,'order_request',{...req,requestId:'bulk-order-one',
   phone:'0712345678',address:'12 Main Road KwaMashu Durban',
   expectedQuoteId:quote.quoteId});
 assert.equal(db.records.get('teyzaMobileOrders/'+order.id).orderType,'wholesale_stock');
 await rejects(service.execute({uid:'outsider',email_verified:true},'wholesale_directory'),403);
 await rejects(service.execute({uid:'outsider',email_verified:true},'order_quote',req),403);
 await rejects(service.execute({uid:'outsider',email_verified:true},'order_request',
   {...req,requestId:'bulk-order-two',phone:'0712345678',address:'12 Main Road KwaMashu Durban'}),403);
 db.records.set('teyzaSellerAccounts/buyer1',{...spaza,listingPlan:'free'});
 await rejects(service.execute(buyer,'wholesale_directory'),403);
 await rejects(service.execute(buyer,'order_quote',req),403);
 db.records.set('teyzaSellerAccounts/buyer1',{...spaza,listingPlan:'basic'});
  db.records.delete('teyzaBilling/buyer1');
 await rejects(service.execute(buyer,'wholesale_directory'),403);
 db.records.set('teyzaBilling/buyer1',{ownerUid:'buyer1',status:'paid',paymentProvider:'paystack',paymentEnvironment:'live',monthlyCents:9900,paidUntil:1000000+31*DAY,latestPeriod:P.period(1000000)});
 assert.equal((await service.execute(buyer,'wholesale_directory')).entries.length,1,
   'Active paid Basic is eligible for wholesale sourcing');
 db.records.set('teyzaSellerAccounts/buyer1',{...spaza,listingPlan:'basic',approvalStatus:'pending'});
 await rejects(service.execute(buyer,'wholesale_directory'),403);
 await rejects(service.execute(buyer,'order_quote',req),403);
});

test('wholesalers can register as a distinct unapproved seller category',async()=>{
 const {service,db}=fixture();
 await register(service,buyer,{category:'wholesale',shopName:'Local Cash and Carry',
   phone:'0712345678',consent:true});
 const created=db.records.get('teyzaSellerAccounts/buyer1');
 assert.equal(created.category,'wholesale');
 assert.equal(created.approvalStatus,'pending');
 assert.equal(created.listingPlan,'free');
});

test('spaza owner requests a Google wholesaler link without forging a Teyza partnership',async()=>{
 const {service,db}=fixture();
 const input={placeId:'ChIJwholesale123456',name:'Durban Cash and Carry',address:'Durban, South Africa'};
 const result=await service.execute(owner,'wholesale_link_request',input);
 assert.equal(result.requested,true);
 const record=db.records.get('teyzaWholesaleLinkRequests/'+result.reference);
 assert.equal(record.status,'awaiting_supplier_outreach');
 assert.equal(record.requesterUid,'seller1');
 assert.equal(record.source,'google_places');
 const again=await service.execute(owner,'wholesale_link_request',input);
 assert.equal(again.alreadyRequested,true);
 const nonSpaza={...owner,uid:'buyer1'};
 await rejects(service.execute(nonSpaza,'wholesale_link_request',input),403);
 await rejects(service.execute(owner,'wholesale_link_request',{...input,placeId:'oops!'}),422);
});

test('Shopper delivery profile is UID-bound, stores full address and contacts, and does not accept forged email verification',async()=>{
 const {service,db}=fixture();
 const payload={displayName:'A Shopper',phone:'082 123 4567',
   address:'12 Main Road, KwaMashu, Durban',area:'KwaMashu',city:'Durban',
   latitude:-29.7402,longitude:30.992,email:'forged@example.test',
   emailVerified:true};
 const saved=await service.execute({...buyer,email_verified:false},'shopper_profile_save',payload);
 assert.equal(saved.saved,true);
 assert.equal(saved.profile.ownerUid,'buyer1');
 assert.equal(saved.profile.email,'buyer@example.test');
 assert.equal(saved.profile.emailVerified,false);
 assert.equal((await service.execute(buyer,'shopper_profile_read')).profile.address,payload.address);
 assert.equal((await service.execute({...buyer,uid:'other-shopper'},'shopper_profile_read')).profile,null);
 assert(db.records.has('teyzaShopperProfiles/buyer1'));
 const withoutEmail=await service.execute({...buyer,email:null,email_verified:false},'shopper_profile_save',{...payload,email:''});
 assert.equal(withoutEmail.profile.contactEmail,'');
 assert.equal((await service.execute(buyer,'shopper_profile_read')).profile.contactEmail,'');
 await rejects(service.execute(buyer,'shopper_profile_save',{...payload,email:'not-email'}),422);
 await rejects(service.execute(buyer,'shopper_profile_save',{...payload,phone:'123'}),422);
 await rejects(service.execute(buyer,'shopper_profile_save',{...payload,latitude:0,longitude:0}),422);
});

test('Local business can save service types and consented photos without exposing grocery products',async()=>{
 const f=fixture({
  'teyzaSellerAccounts/seller1':{...seller,category:'retail'},
  'teyzaPublicShops/seller1':{...shop,shopCategory:'retail',products:[],productHighlights:[]}
 });
 const added=await f.service.execute(owner,'business_service_save',{
   type:'Plumbing',name:'Blocked drain repair',description:'Household plumbing and drain repairs'});
 assert.equal(added.saved,true);
 const listing=(await f.service.publicDirectory()).entries.find(x=>x.id==='seller1');
 assert.equal(listing.shopCategory,'retail');
 assert.deepEqual(listing.products,[]);
 assert.equal(listing.serviceHighlights[0].name,'Blocked drain repair');
 const preview=await f.service.execute(owner,'business_services_list');
 assert.equal(preview.services.length,1);
 await rejects(f.service.execute(buyer,'business_services_list'),403);
 await rejects(f.service.execute(owner,'business_service_photo',{
   serviceId:added.serviceId,imageBase64:jpeg,consent:false}),422);
 const uploaded=await f.service.execute(owner,'business_service_photo',{
   serviceId:added.serviceId,imageBase64:jpeg,consent:true});
 assert(uploaded.imageUrl.startsWith('https://firebasestorage.googleapis.com/'));
 const published=(await f.service.publicDirectory()).entries.find(x=>x.id==='seller1');
 assert.equal(published.serviceHighlights[0].imageUrl,uploaded.imageUrl);
});
test('A non-business and expired/unapproved business cannot publish services',async()=>{
 const f=fixture();
 await rejects(f.service.execute(owner,'business_service_save',{type:'Plumbing',name:'Drain help'}),403);
 f.db.records.set('teyzaSellerAccounts/seller1',{...seller,category:'retail',approvalStatus:'pending'});
 await rejects(f.service.execute(owner,'business_service_save',{type:'Plumbing',name:'Drain help'}),403);
 f.db.records.set('teyzaSellerAccounts/seller1',{...seller,category:'retail'});
 f.db.records.set('teyzaBilling/seller1',{ownerUid:'seller1',status:'pending'});
 await rejects(f.service.execute(owner,'business_service_save',{type:'Plumbing',name:'Drain help'}),403);
});

test('Public business cover requires explicit photo consent and never publishes private identity selfie',async()=>{
 const f=fixture({
   'teyzaSellerAccounts/seller1':{...seller,category:'retail'},
   'teyzaPublicShops/seller1':{...shop,shopCategory:'retail',products:[]},
   'teyzaMobileVerification/seller1':{ownerUid:'seller1',status:'approved',
     objectPath:'teyza-private/mobile-verification/seller1/selfie.enc',expiresAt:1000000+DAY}
 });
 await rejects(f.service.execute(owner,'business_cover_upload',{
   photoType:'portrait',imageBase64:jpeg,consent:false}),422);
 const image=await f.service.execute(owner,'business_cover_upload',{
   photoType:'portrait',imageBase64:jpeg,consent:true});
 assert(image.imageUrl.startsWith('https://firebasestorage.googleapis.com/'));
 const summary=await f.service.execute(owner,'seller_summary');
 assert.equal(summary.businessCoverUrl,image.imageUrl);
 const listing=(await f.service.publicDirectory()).entries.find(x=>x.id==='seller1');
 assert.equal(listing.photoUrl,image.imageUrl);
 assert(!JSON.stringify(listing).includes('teyza-private/mobile-verification'));
 const privatePhoto=f.db.records.get('teyzaMobileVerification/seller1');
 assert.equal(privatePhoto.objectPath,'teyza-private/mobile-verification/seller1/selfie.enc');
});

test('Business owner registration stores detailed type without changing approval or account category',async()=>{
 const f=fixture();
 await register(f.service,buyer,{category:'retail',businessType:'salon',
   shopName:'Neighbourhood Hair Studio',phone:'0712345678',consent:true});
 const saved=f.db.records.get('teyzaSellerAccounts/buyer1');
 assert.equal(saved.category,'retail');
 assert.equal(saved.businessType,'salon');
 assert.equal(saved.approvalStatus,'pending');
 assert.equal(saved.listingPlan,'free');
 const wrong=fixture();
 await rejects(register(wrong.service,buyer,{category:'retail',businessType:'wholesale_supplier',
   shopName:'Fake Supplier',phone:'0712345678',consent:true}),422);
 assert(!wrong.db.records.has('teyzaSellerAccounts/buyer1'));
});
test('An eligible catalogue item is sold as a truthful non-scale portion throughout the shopper listing',async()=>{
 const f=fixture();
 const row={templateId:'tomatoes-500-g',priceCents:1300,stockQty:7,saleUnit:'small_bag'};
 await f.service.execute(owner,'catalogue_add',{products:[row]});
 const draft=f.db.records.get('teyzaDraftProducts/seller1/items/catalog_tomatoes-500-g');
 assert.equal(draft.saleUnit,'small_bag');
 assert.match(draft.description,/not a measured weight/);
 const published=f.db.records.get('teyzaPublicShops/seller1').products.find(p=>
   p.id==='catalog_tomatoes-500-g');
 assert.equal(published.name,'Tomatoes · Small bag (seller portion)');
 assert.equal(published.unit,'Small bag (seller portion)');
 assert.equal(published.priceCents,1300);
 assert.equal(published.stock,7);
});


test('Manufacturer product offerings publish validated category, enquiry price and fulfilment terms without checkout',async()=>{
 const f=fixture({
  'teyzaSellerAccounts/seller1':{...seller,category:'retail',businessType:'manufacturing_clothing'},
  'teyzaPublicShops/seller1':{...shop,shopCategory:'retail',products:[],productHighlights:[]}
 });
 const added=await f.service.execute(owner,'business_service_save',{
  kind:'product',type:'Fashion & accessories',name:'Custom uniforms',
  description:'Made to order',priceCents:45000,
  paymentMethods:['eft','cash'],fulfilmentTypes:['collection','courier']});
 assert.equal(added.saved,true);
 const row=(await f.service.publicDirectory()).entries.find(x=>x.id==='seller1');
 assert.deepEqual(row.products,[]);
 const offering=row.serviceHighlights.find(x=>x.id===added.serviceId);
 assert.equal(offering.kind,'product');
 assert.equal(offering.type,'Fashion & accessories');
 assert.equal(offering.priceCents,45000);
 assert.deepEqual(offering.paymentMethods,['eft','cash']);
 assert.deepEqual(offering.fulfilmentTypes,['collection','courier']);
 assert.equal(offering.checkoutAvailable,false);
 await rejects(f.service.execute(owner,'business_service_save',{
  kind:'product',type:'Fashion & accessories',name:'Uniforms',paymentMethods:['card_online']}),422);
 await rejects(f.service.execute(owner,'business_service_save',{
  kind:'product',type:'Plumbing',name:'Uniforms'}),422);
 await rejects(f.service.execute(owner,'business_service_save',{
  kind:'product',type:'Fashion & accessories',name:'Uniforms',fulfilmentTypes:['remote']}),422);
});

test('Raw dispatcher requires a live password-bound session for every privileged action family',async()=>{
 const actor={uid:'phaseAadmin',email_verified:true,teyzaAdmin:true,auth_time:1000,firebase:{sign_in_provider:'password'}};
 let now=1000000,enabled=true,adminRole=true;
 const {service}=fixture({}, {rawAdminFixture:true,clock:()=>now,getAuthUser:async uid=>({uid,disabled:!enabled,emailVerified:true,customClaims:{teyzaAdmin:adminRole}})});
 const modules=['operations','admin-users','field-agents','mandate','billing-paystack','order-paystack','account-deletion','seller-experience','onboarding','shopper-ads','wholesale-advertising'];
 const {protectedAdminAction}=require('./admin-session');
 const endpoints=[...new Set([...modules.flatMap(name=>[...require('./'+name).actions].filter(action=>protectedAdminAction(action))),...require('./shop-address').adminAreaActions,'verification_read','catalogue_review','chat_report_queue','chat_report_resolve'])];
 assert(endpoints.length>40);
 for(const action of endpoints)await rejects(service.execute(actor,action,{}),401);
 const google={...actor,firebase:{sign_in_provider:'google.com'}};
 await rejects(service.execute(google,'admin_session_start'),401);
 await rejects(service.execute(google,'ops_sellers'),401);
 const {sessionToken}=await service.execute(actor,'admin_session_start');
 await rejects(service.execute(google,'chat_report_queue',{},sessionToken),401);
 await rejects(service.execute(actor,'chat_report_queue',{},'f'.repeat(64)),401);
 assert.deepEqual(await service.execute(actor,'chat_report_queue',{},sessionToken),{reports:[]});
 await rejects(service.execute(actor,'chat_report_queue'),401);
 now+=240000;await service.execute(actor,'admin_session_touch',{activityId:1},sessionToken);
 now+=120000;assert.deepEqual(await service.execute(actor,'chat_report_queue',{},sessionToken),{reports:[]});
 await service.execute(actor,'admin_session_end',{},sessionToken);
 await rejects(service.execute(actor,'chat_report_queue',{},sessionToken),401);
 await rejects(service.execute(actor,'admin_session_start'),401);
 const fresh={...actor,auth_time:now/1000};
 const next=(await service.execute(fresh,'admin_session_start')).sessionToken;
 await rejects(service.execute(actor,'chat_report_queue',{},next),401);
 adminRole=false;await rejects(service.execute(fresh,'chat_report_queue',{},next),403);
 adminRole=true;enabled=false;await rejects(service.execute(fresh,'chat_report_queue',{},next),403);
});
test('Restricted support agent stays restricted; current or dual-role admins cannot use the legacy support path',async()=>{
 const agent={uid:'supportSynthetic',email_verified:true,teyzaSupportAgent:true,auth_time:1000,firebase:{sign_in_provider:'google.com'}};
 let claims={teyzaSupportAgent:true};
 const {service}=fixture({}, {rawAdminFixture:true,getAuthUser:async uid=>({uid,emailVerified:true,disabled:false,customClaims:claims})});
 assert(Array.isArray((await service.execute(agent,'ops_whatsapp_support_inbox')).tickets));
 await rejects(service.execute(agent,'ops_sellers'),403);
 await rejects(service.execute(agent,'chat_report_queue'),403);
 await rejects(service.execute({...agent,teyzaAdmin:true},'ops_whatsapp_support_inbox'),401);
 claims={teyzaSupportAgent:true,teyzaAdmin:true};
 await rejects(service.execute(agent,'ops_whatsapp_support_inbox'),401);
 claims={};await rejects(service.execute(agent,'ops_whatsapp_support_inbox'),403);
 assert.deepEqual(await service.execute({...buyer,firebase:{sign_in_provider:'google.com'}},'admin_access'),{admin:false});
});
test('Remote Admin area autocomplete is password/session gated and prediction receipts are UID- and purpose-bound',async()=>{
 const area={id:'RemoteLocality123',formattedAddress:'Synthetic Remote, KwaZulu-Natal, South Africa',types:['locality'],location:{latitude:-29.8579,longitude:31.0292},addressComponents:[{types:['locality'],longText:'Synthetic Remote'},{types:['administrative_area_level_1'],longText:'KwaZulu-Natal'},{types:['country'],shortText:'ZA'}]};
 const requests=[],actor={uid:'areaAdmin1',teyzaAdmin:true,email_verified:true,auth_time:1000,firebase:{sign_in_provider:'password'}};
 const sessionToken='11111111-1111-4111-8111-111111111111';
 const {service}=fixture({}, {rawAdminFixture:true,getAuthUser:async uid=>({uid,emailVerified:true,customClaims:{teyzaAdmin:true}}),addressFetch:async(url,options)=>{
  requests.push({url,options});return {ok:true,json:async()=>url.includes('places:autocomplete')?{suggestions:[{placePrediction:{placeId:area.id,text:{text:area.formattedAddress}}}]}:area};
 }});
 const query={query:'Synthetic Remote',sessionToken};
 await rejects(service.execute(actor,'admin_area_suggest',query),401);assert.equal(requests.length,0);
 const adminToken=(await service.execute(actor,'admin_session_start')).sessionToken;
 const suggested=await service.execute(actor,'admin_area_suggest',query,adminToken);
 assert.deepEqual(JSON.parse(requests[0].options.body).includedRegionCodes,['za']);
 assert.deepEqual(JSON.parse(requests[0].options.body).includedPrimaryTypes,['(regions)']);
 const predictionToken=suggested.suggestions[0].predictionToken;
 await rejects(service.execute(actor,'seller_address_select',{predictionToken}),422);
 const other={...actor,uid:'areaAdmin2'},otherToken=(await service.execute(other,'admin_session_start')).sessionToken;
 await rejects(service.execute(other,'admin_area_select',{predictionToken},otherToken),422);
 const selected=await service.execute(actor,'admin_area_select',{predictionToken},adminToken);
 assert.equal(selected.area.area,'Synthetic Remote');assert.equal(selected.area.province,'KwaZulu-Natal');assert.equal(selected.area.radius,10000);
 assert(requests.at(-1).url.includes('sessionToken='+sessionToken));
});

test('Acquisition-only user cannot call any unrelated privileged endpoint, even with a valid session',async()=>{
 const actor={uid:'acquisitionSynthetic',email_verified:true,teyzaAcquisitionAdmin:true,auth_time:1000,firebase:{sign_in_provider:'password'}};
 let now=1000000,claims={teyzaAcquisitionAdmin:true},enabled=true;
 const {service,db}=fixture({}, {rawAdminFixture:true,clock:()=>now,getAuthUser:async uid=>({uid,disabled:!enabled,emailVerified:true,customClaims:claims}),addressFetch:async url=>({ok:true,json:async()=>url.includes('places:autocomplete')?{suggestions:[{placePrediction:{placeId:'syntheticArea123',text:{text:'Synthetic Durban'}}}]}:{id:'syntheticArea123',formattedAddress:'Durban, KwaZulu-Natal, South Africa',types:['locality'],location:{latitude:-29.85,longitude:31.02},addressComponents:[{types:['locality'],longText:'Durban'},{types:['administrative_area_level_1'],longText:'KwaZulu-Natal'},{types:['country'],shortText:'ZA'}]}})});
 const {protectedAdminAction,acquisitionAction}=require('./admin-session');
 const modules=['operations','admin-users','field-agents','mandate','billing-paystack','order-paystack','account-deletion','seller-experience','onboarding','shopper-ads','wholesale-advertising'];
 const denied=[...new Set([...modules.flatMap(n=>[...require('./'+n).actions].filter(a=>protectedAdminAction(a)&&!acquisitionAction(a))), 'verification_read','catalogue_review','chat_report_queue','chat_report_resolve','ops_acquisition_future','shopper_profile_save','seller_register'])];
 assert(denied.length>40);
 await rejects(service.execute(actor,'ops_map_shops'),401);
 const {sessionToken,scope}=await service.execute(actor,'admin_session_start');assert.equal(scope,'acquisition');
 assert.deepEqual(await service.execute(actor,'admin_session_status',{},sessionToken),{active:true,scope:'acquisition'});
 assert.equal((await service.execute(actor,'ops_map_shops',{},sessionToken)).scope,'published_teyza_shops_only');
 const a=await service.execute(actor,'admin_area_suggest',{query:'Synthetic Durban',sessionToken:'11111111-1111-4111-8111-111111111111'},sessionToken);
 assert(a.suggestions.length===1);
 assert((await service.execute(actor,'admin_area_select',{predictionToken:a.suggestions[0].predictionToken},sessionToken)).area);
 const before=JSON.stringify([...db.records]);
 for(const action of denied){await rejects(service.execute(actor,action,{},sessionToken),403);await rejects(service.execute(actor,action,{}),403);}
 assert.equal(JSON.stringify([...db.records]),before);
 assert.deepEqual(await service.execute(actor,'admin_access'),{admin:false});
 await rejects(service.execute({...actor,teyzaAdmin:true},'ops_users',{},sessionToken),403);
 claims={};await rejects(service.execute(actor,'ops_map_shops',{},sessionToken),403);
 claims={teyzaAcquisitionAdmin:true};enabled=false;await rejects(service.execute(actor,'ops_map_shops',{},sessionToken),403);
 enabled=true;now+=300000;await rejects(service.execute(actor,'ops_map_shops',{},sessionToken),401);
});

test('Registration-only consultant sees own province and reserved sender but cannot access operational data',async()=>{
 const uid='registrationSynthetic',actor={uid,email_verified:true,teyzaNbcOnboarding:true,auth_time:1000,firebase:{sign_in_provider:'password'}};
 let claims={teyzaNbcOnboarding:true},enabled=true;
 const {service,db}=fixture({
  ['teyzaAdminProvisionedUsers/'+uid]:{ownerUid:uid,requestedRole:'acquisition_admin',registrationOnly:true,requiresNbcAllocation:true,invitationStatus:'sent'},
  ['teyzaNbcConsultants/'+uid]:{uid,active:true,provinces:['Gauteng']},
  'teyzaNbcControl/manualSenders':{enabled:true,entries:[{uid,sender:'+27700000001',active:false,shared:true},{uid:'another',sender:'+27700000001',active:true,shared:true}]}
 },{rawAdminFixture:true,getAuthUser:async id=>({uid:id,disabled:!enabled,emailVerified:true,customClaims:claims})});
 await rejects(service.execute({...actor,email_verified:false},'admin_session_start'),403);
 const {sessionToken,scope}=await service.execute(actor,'admin_session_start');assert.equal(scope,'acquisition');
 const expected={active:true,scope:'acquisition',registration:{onboardingOnly:true,provinces:['Gauteng'],manualSender:'+27700000001',shared:true,sendingEnabled:false}};
 assert.deepEqual(await service.execute(actor,'admin_session_status',{uid:'another'},sessionToken),expected);
 await rejects(service.execute(actor,'admin_session_status',{},'f'.repeat(64)),401);
 for(const action of ['ops_acquisition_list','ops_acquisition_command_page','ops_acquisition_detail','ops_acquisition_create','ops_acquisition_event','ops_acquisition_send','ops_acquisition_manual_whatsapp','ops_map_shops','admin_area_suggest','ops_users','ops_user_create','ops_user_reserve_sender','ops_seller_detail','ops_payment','seller_register','shopper_profile_save','agent_admin_profiles','ops_support_list']){
  await rejects(service.execute(actor,action,{id:'another'},sessionToken),403);
 }
 assert.deepEqual(await service.execute(actor,'admin_access'),{admin:false});
 await rejects(service.execute({...actor,teyzaAdmin:true},'ops_users',{},sessionToken),403);
 db.records.set('teyzaNbcControl/scope',{enforce:true,operationalPilot:{geographyPolicy:'admin-reviewed-province-v1',province:'Gauteng',enabled:true,consultantUids:[uid]}});
 const ready=await service.execute(actor,'admin_session_status',{},sessionToken);assert.equal(ready.registration.onboardingOnly,false);assert.equal(ready.registration.sendingEnabled,false);
 const list=await service.execute(actor,'ops_acquisition_list',{},sessionToken);assert.equal(list.scope.uid,uid);assert.deepEqual(list.scope.provinces,['Gauteng']);
 await rejects(service.execute(actor,'ops_acquisition_locality_browse',{province:'KwaZulu-Natal'},sessionToken),403);
 await rejects(service.execute(actor,'ops_users',{},sessionToken),403);
 await rejects(service.execute(actor,'ops_acquisition_nbc_pilot_approval',{consultantUid:uid,enabled:true,confirmed:true,note:'Forged'},sessionToken),403);
 await rejects(service.execute(actor,'ops_acquisition_nbc_wa_intro_send',{},sessionToken),403);
 db.records.set('teyzaNbcControl/scope',{enforce:true,operationalPilot:{geographyPolicy:'admin-reviewed-province-v1',province:'Gauteng',enabled:false,consultantUids:[uid]}});
 await rejects(service.execute(actor,'ops_acquisition_list',{},sessionToken),403);
 assert.equal((await service.execute(actor,'admin_session_status',{},sessionToken)).registration.onboardingOnly,true);
 claims={teyzaAcquisitionAdmin:true};await rejects(service.execute(actor,'admin_session_status',{},sessionToken),403);
 claims={teyzaNbcOnboarding:true};db.records.delete('teyzaNbcConsultants/'+uid);
 await rejects(service.execute(actor,'admin_session_status',{},sessionToken),403);
 enabled=false;await rejects(service.execute(actor,'admin_session_status',{},sessionToken),403);
});

test('Complimentary listing introduction is owner-only, requires the active grant, and does not enable selling',async()=>{
 const Credit=require('./listing-credit'),key='a'.repeat(64),now=1000000;
 const a={...seller,listingPlan:'free',address:'Synthetic address',nbcRegistrationInviteId:key};
 a.businessListingCredit=Credit.approved('seller1',key,now-200,now-100,a);
 const {service,db}=fixture({'teyzaSellerAccounts/seller1':a,'teyzaPublicShops/seller1':{...shop,approvalStatus:'approved'}});
 await rejects(service.execute(buyer,'seller_listing_intro_save',{introduction:'Wrong owner'}),403);
 const r=await service.execute(owner,'seller_listing_intro_save',{introduction:'Local business introduction'});
 assert.equal(r.saved,true);
 assert.equal(db.records.get('teyzaPublicShops/seller1').businessListingIntroduction,'Local business introduction');
 assert.equal(P.eligible('seller1',db.records.get('teyzaSellerAccounts/seller1'),null,now),false);
 const stored=db.records.get('teyzaSellerAccounts/seller1');db.records.set('teyzaSellerAccounts/seller1',{...stored,address:'Different business'});
 await rejects(service.execute(owner,'seller_listing_intro_save',{introduction:'Moved credit'}),403);
});

test('Owner account routing distinguishes confirmed absence from forbidden records and ignores supplied target UID',async()=>{
 const {service,db}=fixture({'teyzaSellerAccounts/invalid':{...seller,uid:'someoneElse'},'teyzaSellerAccounts/closed':{...seller,uid:'closed'},'teyzaAccountDeletionRequests/closed':{status:'pending'}});
 const size=db.records.size;
 assert.deepEqual(await service.execute(buyer,'seller_account_read',{uid:'seller1'}),{account:null});
 const account=(await service.execute(owner,'seller_account_read')).account;
 assert.equal(account.uid,'seller1');assert.equal(account.shopName,'Corner Shop');assert.equal(account.listingPlan,undefined);
 await rejects(service.execute({uid:'invalid'},'seller_account_read'),403);
 await rejects(service.execute({uid:'closed'},'seller_account_read'),403);
 await rejects(service.execute({uid:'nbc',teyzaNbcOnboarding:true},'seller_account_read'),403);
 assert.equal(db.records.size,size);
});

test('Address match preview uses signed owner address, finds a genuine named business, and never creates a claim',async()=>{
 const matching={...addressPlace,id:'place-match-1',displayName:{text:'Corner Shop'},businessStatus:'OPERATIONAL'};
 const fetcher=async url=>url.includes('places:searchText')?{ok:true,json:async()=>({places:[matching]})}:url.includes('places/'+matching.id+'?')?{ok:true,json:async()=>matching}:addressFetch(url);
 const {service,db}=fixture({}, {addressFetch:fetcher});
 const address=await chosen(service,buyer);
 const result=await service.execute(buyer,'seller_address_match',{...address,businessName:'Corner Shop'});
 assert.equal(result.matched,true);assert.equal(result.claim.name,'Corner Shop');assert.equal(typeof result.claim.claimSelection,'string');
 assert(!db.records.has('teyzaShopClaims/buyer1'));assert(!db.records.has('teyzaSellerAccounts/buyer1'));
 assert.deepEqual(await service.execute(buyer,'seller_address_match',{...address,businessName:'Different Shop'}),{matched:false,claim:null});
 await rejects(service.execute(owner,'seller_address_match',{...address,businessName:'Corner Shop'}),422);
});

test('Account directory recognises a restricted NBC without treating the absent seller as a forbidden login',async()=>{
 const uid='dual_owner_nbc',claims={teyzaNbcOnboarding:true},actor={uid,...claims,email_verified:true,email:'nbc@example.test',firebase:{sign_in_provider:'google.com'}};
 const {service,db}=fixture({}, {rawAdminFixture:true,getAuthUser:async id=>({uid:id,emailVerified:true,customClaims:claims})});
 const size=db.records.size;
 const directory=await service.execute(actor,'account_directory_read',{uid:'seller1'});
 assert.deepEqual(directory,{schema:1,uid,staffRole:'nbc',staffApplicationOnly:true,shopperAvailable:false,agentApproved:false,sellerAccount:null,sellerUsable:false,canApplySeller:true,canUseShopper:false});
 assert.equal(db.records.size,size);
 const normal=await service.execute(owner,'account_directory_read');
 assert.equal(normal.sellerAccount.shopName,'Corner Shop');assert.equal(normal.canApplySeller,false);assert.equal(normal.staffApplicationOnly,false);
 const apply=(operation,input={},session)=>service.execute(actor,'personal_owner_application',{operation,input},session);
 await rejects(service.execute(actor,'seller_register',{}),403);
 for(const action of ['ops_users','admin_seller_review','seller_identity_read','verification_read','billing_checkout','catalogue_add','seller_plan_select','shopper_profile_save','personal_owner_application'])
  await rejects(apply(action),403);
 await rejects(apply('seller_register',{sellerUid:'seller1'}),403);
 await rejects(apply('seller_address_suggest',{},'f'.repeat(64)),403);
 const result=await apply('seller_address_suggest',{query:'12 Main Road Durban',sessionToken:'11111111-1111-4111-8111-111111111111'});
 const picked=await apply('seller_address_select',{predictionToken:result.suggestions[0].predictionToken});
 const registration={category:'spaza',shopName:'My own test shop',phone:'0820000000',consent:true,locationConsent:true,addressSelection:picked.selection.addressSelection};
 const created=await apply('seller_register',registration);assert.equal(created.registered,true);
 assert.equal(db.records.get('teyzaSellerAccounts/'+uid).approvalStatus,'pending');
 assert.equal(db.records.get('teyzaSellerAccounts/seller1').shopName,'Corner Shop');
 const after=await service.execute(actor,'account_directory_read');assert.equal(after.canApplySeller,false);assert.equal(after.sellerAccount.uid,uid);
 assert.equal((await apply('seller_register',registration)).alreadyRegistered,true);
 assert.equal((await apply('seller_onboarding')).registrationProgress.submitted,false);
 assert.equal((await apply('seller_summary')).verification.status,'not_submitted');
 db.records.set('teyzaAccountDeletionRequests/'+uid,{status:'pending'});
 await rejects(service.execute(actor,'account_directory_read'),403);await rejects(apply('seller_onboarding'),403);
});
test('Personal application is denied for revoked, conflicting or anonymous identities',async()=>{
 const uid='restricted_staff',actor={uid,teyzaNbcOnboarding:true,email_verified:true};
 let claims={teyzaNbcOnboarding:true},disabled=false;
 const {service}=fixture({}, {rawAdminFixture:true,getAuthUser:async id=>({uid:id,emailVerified:true,disabled,customClaims:claims})});
 await rejects(service.execute({...actor,teyzaAdmin:true},'account_directory_read'),403);
 await rejects(service.execute(buyer,'personal_owner_application',{operation:'seller_register',input:{}}),403);
 await rejects(service.execute({...buyer,firebase:{sign_in_provider:'anonymous'}},'account_directory_read'),403);
 disabled=true;await rejects(service.execute(actor,'account_directory_read'),403);
 disabled=false;claims={};await rejects(service.execute(actor,'personal_owner_application',{operation:'seller_register',input:{}}),403);
});

test('Open-directory owner registers pending with GPS, without a Places call; refresh disabled and public pin gated',async()=>{
 const {service,db}=fixture({}, {allowLegacyPlaces:false,addressFetch:async()=>{throw Error('Paid lookup forbidden');}});
 const selected=await service.execute(buyer,'seller_owner_address_preview',{address:'Stand 12',area:'KwaMashu',city:'Durban',province:'KwaZulu-Natal',latitude:-29.74,longitude:30.99,accuracyMeters:15,confirmedOnSite:true,locationConsent:true});
 const ownerAddressReceipt=selected.selection.ownerAddressReceipt;
 await service.execute(buyer,'seller_register',{category:'spaza',shopName:'New owner shop',phone:'0820000000',consent:true,locationConsent:true,ownerAddressReceipt});
 const a=db.records.get('teyzaSellerAccounts/buyer1'),l=db.records.get('teyzaShopLocations/buyer1');
 assert.equal(a.approvalStatus,'pending');assert.equal(l.locationVerified,false);assert.equal(l.source,'owner_submitted_gps');
 assert(P.locationFor('buyer1',a,l,null,1000000));assert.equal(P.publicLocationFor('buyer1',a,l,null,1000000),null);
 assert(P.publicLocationFor('buyer1',a,{...l,locationVerified:true},null,1000000));
 assert.equal((await service.refreshShopLocations()).disabled,true);
 assert(!db.records.has('teyzaPublicShops/buyer1'));
});

test('Independent directory claim requires live verification, matching reviewed GPS and explicit claim confirmation before publication',async()=>{
 const placeId='ovt_'+'b'.repeat(64);
 const {service,db}=fixture({}, {getAuthUser:async()=>phoneUser,allowLegacyPlaces:false,addressFetch:async()=>{throw Error('Paid lookup forbidden');},directoryFetch:async()=>({ok:true,json:async()=>({ok:true,provider:'overture_maps',listing:{id:placeId,name:registration.shopName,address:registration.address}})})});
 const {selection}=await service.execute(newOwner,'seller_owner_address_preview',{address:'Stand 12, KwaMashu, Durban',area:'KwaMashu',city:'Durban',province:'KwaZulu-Natal',latitude:-29.74,longitude:30.99,accuracyMeters:15,confirmedOnSite:true,locationConsent:true});
 const {claim}=await service.execute(newOwner,'seller_directory_claim_by_id',{placeId});
 const payload={...registration,ownerAddressReceipt:selection.ownerAddressReceipt,directoryClaimSelection:claim.claimSelection,locationConsent:true,directoryClaimAnswers:{authorized:true,canProvideEvidence:true,canVerifyContact:true}};
 await rejects(service.execute(newOwner,'seller_register',{...payload,directoryClaimAnswers:{authorized:true}}),422);
 await service.execute(newOwner,'seller_register',payload);
 assert.equal(db.records.get('teyzaShopClaims/buyer1').provider,'overture_maps');
 await service.execute(newOwner,'seller_identity_submit',personal);await service.execute(newOwner,'verification_selfie',{consent:true,imageBase64:jpeg});await service.execute(newOwner,'shop_front_submit',{consent:true,imageBase64:jpeg});await service.execute(newOwner,'seller_onboarding_complete');
 const reviewer={...owner,teyzaAdmin:true,auth_time:1000};
 const row=(await service.execute(reviewer,'admin_seller_queue')).sellers.find(x=>x.sellerUid==='buyer1');
 assert.equal(row.googlePlaceId,null);assert.equal(row.directoryClaim.placeId,placeId);assert.match(row.ownerGps.reviewDigest,/^[a-f0-9]{64}$/);
 const decision={sellerUid:'buyer1',submissionId:row.submissionId,evidenceId:row.evidenceId,status:'approved'};
 await service.execute(reviewer,'verification_read',decision);await service.execute(reviewer,'seller_identity_read',decision);
 await rejects(service.execute(reviewer,'admin_seller_review',{...decision,claimConfirmed:true}),409);
 await rejects(service.execute(reviewer,'admin_seller_review',{...decision,claimConfirmed:true,locationConfirmed:true,locationReviewDigest:'wrong'}),409);
 await rejects(service.execute(reviewer,'admin_seller_review',{...decision,locationConfirmed:true,locationReviewDigest:row.ownerGps.reviewDigest}),409);
 assert.equal(db.records.get('teyzaShopLocations/buyer1').locationVerified,false);
 const result=await service.execute(reviewer,'admin_seller_review',{...decision,claimConfirmed:true,locationConfirmed:true,locationReviewDigest:row.ownerGps.reviewDigest});
 assert.equal(result.status,'approved');assert.equal(result.whatsappStatus,'not_requested');assert.equal(db.records.get('teyzaShopLocations/buyer1').locationVerified,true);
 const shop=db.records.get('teyzaPublicShops/buyer1');assert.equal(shop.directoryPlaceId,placeId);assert.equal(shop.googlePlaceId,undefined);
 assert.equal((await service.publicDirectory()).entries.find(x=>x.id==='buyer1').directoryPlaceId,placeId);
 await rejects(service.execute(newOwner,'seller_location_save',{ownerAddressReceipt:selection.ownerAddressReceipt,consent:true}),409);
});
