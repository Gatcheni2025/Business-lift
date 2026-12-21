import 'dart:async';
import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

// A native account must never be passed to Firebase/custom-token exchange or
// substituted for the legacy ShopperSession. Feature off until integration
// and production acceptance; the server's full gate must also be true.
const nativeOwnerBuildReady = bool.fromEnvironment('TEYZA_NATIVE_AGENT_OWNER_READY');
const _origin = 'https://teyza.co.za';
const _endpoint = '$_origin/api/registration/v1/agent-native/';
final _bearerShape = RegExp(r'^vps1\.[A-Za-z0-9_-]{43}$');
const nativeSellingTerms='teyza-selling-r99-monthly-v1';
final _sellingReference=RegExp(r'^TZG-[0-9a-f]{32}$');
final _challengeShape = RegExp(r'^[A-Za-z0-9_-]{43}$');

class NativeOwnerUnavailable implements Exception {
  final int status;
  const NativeOwnerUnavailable(this.status);
}

abstract class NativeOwnerTokenStore {
  Future<String?> read();
  Future<void> write(String value);
  Future<void> clear();
}

class SecureNativeOwnerStore implements NativeOwnerTokenStore {
  static const _key = 'teyza.vps.native.owner.session.v1';
  final FlutterSecureStorage storage;
  const SecureNativeOwnerStore({this.storage = const FlutterSecureStorage()});
  @override Future<String?> read() => storage.read(key:_key);
  @override Future<void> write(String value) => storage.write(key:_key,value:value);
  @override Future<void> clear() => storage.delete(key:_key);
}

class NativeBusinessProfile {
  final String name,category,address,area,city,province;
  final bool locationReady;
  const NativeBusinessProfile._(this.name,this.category,this.address,this.area,this.city,this.province,this.locationReady);
  static NativeBusinessProfile? parse(Object? value){
    if(value is! Map<String,dynamic>)return null;
    String field(String key){final v=value[key];return v is String&&v.length<=500?v.trim():'';}
    final name=field('name');
    if(name.isEmpty||value['locationReady'] is! bool)return null;
    return NativeBusinessProfile._(name,field('category'),field('address'),field('area'),field('city'),field('province'),value['locationReady']==true);
  }
}
class NativeOwnerStatus {
  final String state;
  final int? revision;
  final bool businessApproved, membershipActive;
  final NativeBusinessProfile? profile;
  final String? registrationId;
  const NativeOwnerStatus._(this.state,this.revision,this.businessApproved,this.membershipActive,this.profile,this.registrationId);
  static NativeOwnerStatus parse(Map<String,dynamic> json) {
    final state=json['state'],revision=json['revision'],approved=json['businessApproved'],active=json['membershipActive'];
    if (json['schema']!=1 || !const ['not_submitted','withdrawn','pending_review','approved','needs_correction','rejected','verification_expired'].contains(state) ||
        (revision!=null&&(revision is! int || revision<0 || (state!='not_submitted'&&revision==0))) ||
        approved is! bool || active is! bool || approved!=(state=='approved') || (active&&!approved)) {
      throw const NativeOwnerUnavailable(503);
    }
    final id=json['registrationId'];
    final registrationId=approved&&id is String&&RegExp(r'^[a-f0-9-]{36}
  }
}

class NativeOwnerClient {
  final http.Client _http;
  final NativeOwnerTokenStore _store;
  final bool allowControlledPilot;
  NativeOwnerClient({http.Client? client,NativeOwnerTokenStore? store,this.allowControlledPilot=false})
    : _http=client??http.Client(),_store=store??const SecureNativeOwnerStore();

  Future<Map<String,dynamic>> _call(String path,{Map<String,dynamic>? body,String? token}) async {
    const routes={'readiness','owner_password_login','owner_login_otp_start','owner_login_otp_confirm','owner_status','owner_location','owner_logout','owner_otp','owner_password_setup','owner_password_ticket','owner_review_context','owner_review_submit','owner_free_final_submit'};
    if (!routes.contains(path) || (token!=null&&!_bearerShape.hasMatch(token))) {
      throw const NativeOwnerUnavailable(400);
    }
    return _request(Uri.parse('$_endpoint$path'),body:body,token:token);
  }

  Future<Map<String,dynamic>> _request(Uri uri,{Map<String,dynamic>? body,String? token,int maxBytes=65536}) async {
    final request=http.Request(body==null?'GET':'POST',uri)
      ..followRedirects=false
      ..headers['Accept']='application/json';
    if(body!=null){
      request.headers['Content-Type']='application/json';
      request.body=jsonEncode(body);
    }
    if(token!=null)request.headers['Authorization']='Bearer $token';
    return _send(request,maxBytes:maxBytes);
  }
  Future<Map<String,dynamic>> _send(http.Request request,{int maxBytes=65536}) async {
    try {
      final result=await _http.send(request).timeout(const Duration(seconds:45));
      if(result.statusCode!=200){
        await result.stream.take(1).drain<void>().timeout(const Duration(seconds:8));
        throw NativeOwnerUnavailable(result.statusCode);
      }
      if(!(result.headers['content-type']??'').toLowerCase().startsWith('application/json'))throw const NativeOwnerUnavailable(503);
      final bytes=<int>[];
      await for(final chunk in result.stream.timeout(const Duration(seconds:12))){
        if(bytes.length+chunk.length>maxBytes)throw const NativeOwnerUnavailable(503);
        bytes.addAll(chunk);
      }
      final decoded=jsonDecode(utf8.decode(bytes));
      if(decoded is! Map<String,dynamic>||decoded['schema']!=1)throw const NativeOwnerUnavailable(503);
      return decoded;
    } on NativeOwnerUnavailable {rethrow;} catch(_){throw const NativeOwnerUnavailable(503);}
  }
  Future<Map<String,dynamic>> _commerce(String action,Map<String,dynamic> data) async {
    const actions={'native_business_status','native_billing_begin','native_billing_confirm','native_selling_start','native_selling_status','native_selling_verify','native_selling_manage'};
    final token=await _store.read();
    if(token==null||!_bearerShape.hasMatch(token))throw const NativeOwnerUnavailable(401);
    if(!actions.contains(action))throw const NativeOwnerUnavailable(400);
    final result=await _request(Uri.parse('$_origin/api/commerce/v1/payment'),body:{'action':action,'data':data},token:token);
    if(result['ok']!=true)throw const NativeOwnerUnavailable(503);
    return result;
  }
  Future<NativeSellingStatus> sellingStatus() async=>NativeSellingStatus.parse(await _commerce('native_business_status',{}));
  Future<void> beginBillingEmail(String email) async {
    final address=email.trim();
    if(address.length>254||!RegExp(r'^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$').hasMatch(address))throw const NativeOwnerUnavailable(400);
    if((await _commerce('native_billing_begin',{'email':address}))['deliveryAccepted']!=true)throw const NativeOwnerUnavailable(503);
  }
  Future<void> confirmBillingEmail(String code) async {
    if(!_challengeShape.hasMatch(code.trim()))throw const NativeOwnerUnavailable(400);
    await _commerce('native_billing_confirm',{'token':code.trim()});
  }
  Future<NativeSellingPayment> startSelling({required bool recurringConsent}) async {
    if(!recurringConsent)throw const NativeOwnerUnavailable(400);
    return NativeSellingPayment.parse(await _commerce('native_selling_start',{'confirm':true,'recurringConsent':true,'termsVersion':nativeSellingTerms}));
  }
  Future<NativeSellingPayment> readSelling(String reference,{bool verify=false}) async {
    if(!_sellingReference.hasMatch(reference))throw const NativeOwnerUnavailable(400);
    final payment=NativeSellingPayment.parse(await _commerce(verify?'native_selling_verify':'native_selling_status',{'reference':reference}));
    if(payment.reference!=reference)throw const NativeOwnerUnavailable(503);
    return payment;
  }
  Future<Uri> manageSelling(String reference) async {
    if(!_sellingReference.hasMatch(reference))throw const NativeOwnerUnavailable(400);
    return _paymentUrl((await _commerce('native_selling_manage',{'reference':reference}))['manageUrl'],'paystack.com');
  }

  Future<Map<String,dynamic>> _shop(String action,Map<String,dynamic> data) async {
    const actions={'merchant_products','merchant_product_save','order_list','order_update'};
    final token=await _store.read();
    if(token==null||!_bearerShape.hasMatch(token))throw const NativeOwnerUnavailable(401);
    if(!actions.contains(action))throw const NativeOwnerUnavailable(400);
    final r=await _request(Uri.parse('$_origin/api/commerce/v1'),body:{'action':action,'data':data},token:token,maxBytes:2097152);
    if(r['ok']!=true)throw const NativeOwnerUnavailable(503);
    return r;
  }
  Future<NativeShopCatalogue> shopCatalogue() async=>NativeShopCatalogue.parse(await _shop('merchant_products',{}));
  Future<NativeShopCatalogue> saveShopProduct({NativeShopProduct? existing,required String name,required String category,required int priceCents,required int stock,required bool published}) async {
    final n=name.trim(),c=category.trim();
    if(n.isEmpty||n.length>120||c.isEmpty||c.length>80||priceCents<1||priceCents>5000000||stock<0||stock>1000000)throw const NativeOwnerUnavailable(400);
    return NativeShopCatalogue.parse(await _shop('merchant_product_save',{'id':existing?.id,'revision':existing?.revision??0,'product':{'name':n,'category':c,'priceCents':priceCents,'stock':stock,'published':published}}));
  }
  Future<List<NativeShopOrder>> shopOrders() async {
    final r=await _shop('order_list',{'asOwner':true}),items=r['orders'];
    if(items is! List||items.length>100)throw const NativeOwnerUnavailable(503);
    return List.unmodifiable(items.map(NativeShopOrder.parse));
  }
  Future<void> updateShopOrder(NativeShopOrder order,String next) async {
    if(!order.nextStates.contains(next))throw const NativeOwnerUnavailable(400);
    final r=NativeShopOrder.parse(await _shop('order_update',{'orderId':order.id,'status':next}));
    if(r.id!=order.id||r.status!=next)throw const NativeOwnerUnavailable(503);
  }

  Future<String> locationStatus({Map<String,dynamic>? capture,Map<String,dynamic>? address}) async {
    final token=await _store.read();
    if(token==null||!_bearerShape.hasMatch(token))throw const NativeOwnerUnavailable(401);
    if((capture==null)!=(address==null))throw const NativeOwnerUnavailable(400);
    final r=await _call('owner_location',token:token,body:capture==null?{}:{'capture':capture,'address':address});
    final state=r['state'];
    if(state is! String||!const ['capture_required','pending_review','needs_correction','approved','not_required'].contains(state))throw const NativeOwnerUnavailable(503);
    return state;
  }
  Future<bool> ready() async {
    try{
      final r=await _call('readiness');
      return r['native']==true&&r['enabled']==true&&r['ownerLoginEnabled']==true&&r['pilotEnabled']!=true;
    }catch(_){return false;}
  }
  Future<bool> onboardingReady() async {
    try{
      final r=await _call('readiness');
      return r['native']==true&&(r['enabled']==true&&r['ownerLoginEnabled']==true&&r['pilotEnabled']!=true||
        allowControlledPilot&&r['pilotEnabled']==true&&r['agentLoginEnabled']==true);
    }catch(_){return false;}
  }
  Future<bool> accountReady() async {
    try{final r=await _call('readiness');return r['native']==true&&(r['approvedOwnerLoginEnabled']==true||r['enabled']==true&&r['ownerLoginEnabled']==true&&r['pilotEnabled']!=true||allowControlledPilot&&r['pilotEnabled']==true&&r['agentLoginEnabled']==true);}catch(_){return false;}
  }
  Future<void> _requireAccountReady() async {if(!await accountReady())throw const NativeOwnerUnavailable(503);}
  Future<void> _requireReady() async {
    if (!await onboardingReady()) throw const NativeOwnerUnavailable(503);
  }
  static String? invitationFromLink(String value){
    final u=Uri.tryParse(value.trim());
    if(u==null||u.scheme!='https'||u.host!='teyza.co.za'||u.hasPort||u.userInfo.isNotEmpty||
       u.path!='/agent-native-owner.html'||u.hasQuery)return null;
    final f=u.fragment;
    return _challengeShape.hasMatch(f)||(f.startsWith('setup.')&&_challengeShape.hasMatch(f.substring(6)))?f:null;
  }
  Future<String> verifyInvitation(String invitation,String code,{required bool consent}) async {
    await _requireReady();
    if(!_challengeShape.hasMatch(invitation)||!RegExp(r'^\d{6}$').hasMatch(code)||!consent)throw const NativeOwnerUnavailable(400);
    final r=await _call('owner_otp',body:{'token':invitation,'code':code,'consent':true});
    final token=r['sessionToken'];
    if(r['state']!='draft'||r['passwordRequired']!=true||token is! String||!_bearerShape.hasMatch(token))throw const NativeOwnerUnavailable(503);
    return token;
  }
  Future<void> requestInvitationSms(String invitation,String mobile,{required bool consent}) async {
    await _requireReady();
    if(!_challengeShape.hasMatch(invitation)||!consent)throw const NativeOwnerUnavailable(400);
    final r=await _call('owner_otp',body:{'token':invitation,'mobile':_mobile(mobile),'consent':true,'delivery':'sms'});
    if(r['state']!='sms_requested')throw const NativeOwnerUnavailable(503);
  }
  Future<void> createPassword(String password,{String? verificationSession,String? ticket}) async{
    await _requireReady();
    if(password.length<12||password.length>128||(verificationSession==null)==(ticket==null))throw const NativeOwnerUnavailable(400);
    if(ticket!=null&&!_challengeShape.hasMatch(ticket))throw const NativeOwnerUnavailable(400);
    final r=await (ticket!=null?_call('owner_password_ticket',body:{'ticket':ticket,'password':password}):
       _call('owner_password_setup',body:{'password':password},token:verificationSession));
    if(r['state']!='password_created')throw const NativeOwnerUnavailable(503);
  }
  Future<String> _ownerToken() async{
    final token=await _store.read();
    if(token==null||!_bearerShape.hasMatch(token))throw const NativeOwnerUnavailable(401);
    return token;
  }
  Future<Map<String,dynamic>> reviewContext() async=>_call('owner_review_context',body:{},token:await _ownerToken());
  Future<Map<String,dynamic>> evidenceStatus() async=>_evidence();
  Future<Map<String,dynamic>> uploadEvidence(String slot,String kind,List<int> bytes,{required bool consent}) async{
    const kinds={'legal':['id','passport'],'selfie':['selfie'],'frontage':['shop_front']};
    if(!consent||!(kinds[slot]?.contains(kind)??false)||bytes.isEmpty||bytes.length>10*1024*1024)throw const NativeOwnerUnavailable(400);
    final jpeg=bytes.length>=3&&bytes[0]==255&&bytes[1]==216&&bytes[2]==255;
    final png=bytes.length>=8&&const [137,80,78,71,13,10,26,10].asMap().entries.every((e)=>bytes[e.key]==e.value);
    if(!jpeg&&!png)throw const NativeOwnerUnavailable(400);
    final r=await _evidence(slot:slot,kind:kind,bytes:bytes,mime:jpeg?'image/jpeg':'image/png');
    if(r['saved']!=true||!(r['assets'] as List).any((x)=>x is Map&&x['slot']==slot&&x['kind']==kind))throw const NativeOwnerUnavailable(503);
    return r;
  }
  Future<Map<String,dynamic>> _evidence({String? slot,String? kind,List<int>? bytes,String? mime}) async{
    final token=await _ownerToken();
    final endpoint=bytes==null?'owner_evidence_status':'owner_evidence_upload';
    final req=http.Request('POST',Uri.parse('$_endpoint$endpoint'))..followRedirects=false;
    req.headers.addAll({'Authorization':'Bearer $token','Origin':_origin,'Accept':'application/json'});
    if(bytes!=null){
      req.headers.addAll({'Content-Type':mime!,'X-Teyza-Evidence-Slot':slot!,'X-Teyza-Evidence-Kind':kind!,'X-Teyza-Evidence-Consent':'true'});
      req.bodyBytes=bytes;
    }
    final r=await _send(req);
    final assets=r['assets'];
    const slots={'legal','selfie','frontage'};
    if(assets is! List||assets.length>3||assets.any((a)=>a is! Map||!slots.contains(a['slot']))||
      assets.map((a)=>a['slot']).toSet().length!=assets.length||r['complete']!=(assets.length==3)||
      r['approvalEnabled']!=false||r['paymentEnabled']!=false)throw const NativeOwnerUnavailable(503);
    return r;
  }
  Future<void> submitReview({required String contextHash,required String category,required String businessType,
    required String whatsapp,required bool serviceConsent,required bool genuine,required bool publicationConsent,required bool ownerAuthority}) async{
    if(!genuine||!publicationConsent||!ownerAuthority)throw const NativeOwnerUnavailable(400);
    final r=await _call('owner_review_submit',token:await _ownerToken(),body:{'contextHash':contextHash,'category':category,'businessType':businessType,'whatsapp':whatsapp,'serviceConsent':serviceConsent,'termsVersion':'agent-free-owner-review-v1','genuine':genuine,'publicationConsent':publicationConsent,'ownerAuthority':ownerAuthority});
    if(r['state']!='pending_review'||r['businessApproved']!=false)throw const NativeOwnerUnavailable(503);
  }
  Future<void> submitFreeListing(int revision,{required bool confirm}) async{
    if(!confirm||revision<1)throw const NativeOwnerUnavailable(400);
    final r=await _call('owner_free_final_submit',token:await _ownerToken(),body:{'revision':revision,'termsVersion':'agent-free-listing-v1','confirm':true});
    if(r['state']!='pending_review'||r['businessApproved']!=false||r['listingMonthlyCents']!=0)throw const NativeOwnerUnavailable(503);
  }
  String _mobile(String value){
    var n=value.trim().replaceAll(RegExp(r'[ ()-]'),'');
    if(RegExp(r'^0[1-9][0-9]{8}$').hasMatch(n))n='+27${n.substring(1)}';
    if(!RegExp(r'^\+27[1-9][0-9]{8}$').hasMatch(n))throw const NativeOwnerUnavailable(400);
    return n;
  }
  Future<void> _save(Map<String,dynamic> r) async{
    final token=r['sessionToken'];
    if(token is! String||!_bearerShape.hasMatch(token)||r.containsKey('customToken'))throw const NativeOwnerUnavailable(503);
    await _store.write(token);
  }
  Future<void> password(String mobile,String password) async{
    await _requireAccountReady();
    if(password.isEmpty||utf8.encode(password).length>512)throw const NativeOwnerUnavailable(400);
    await _save(await _call('owner_password_login',body:{'mobile':_mobile(mobile),'password':password}));
  }
  Future<String> startOtp(String mobile) async{
    await _requireReady();
    final r=await _call('owner_login_otp_start',body:{'mobile':_mobile(mobile)});
    final challenge=r['challenge'];
    if(challenge is! String||!_challengeShape.hasMatch(challenge))throw const NativeOwnerUnavailable(503);
    return challenge;
  }
  Future<void> confirmOtp(String challenge,String code) async{
    await _requireReady();
    if(!_challengeShape.hasMatch(challenge)||!RegExp(r'^\d{6}$').hasMatch(code))throw const NativeOwnerUnavailable(400);
    await _save(await _call('owner_login_otp_confirm',body:{'challenge':challenge,'code':code}));
  }
  Future<NativeOwnerStatus?> status() async{
    final token=await _store.read();
    if(token==null)return null;
    if(!_bearerShape.hasMatch(token)){await _store.clear();return null;}
    // Do not claim account expiry if the entire service is unavailable.
    await _requireAccountReady();
    try{
      return NativeOwnerStatus.parse(await _call('owner_status',token:token,body:{}));
    } on NativeOwnerUnavailable catch(e){
      if(e.status==401||e.status==403){await _store.clear();return null;}
      rethrow;
    }
  }
  // Always clear local token; return whether remote revocation was confirmed.
  Future<bool> logout() async{
    final token=await _store.read();
    await _store.clear();
    if(token==null)return true;
    if(!_bearerShape.hasMatch(token))return false;
    try{
      final r=await _call('owner_logout',body:{},token:token);
      return r['state']=='signed_out';
    }catch(_){return false;}
  }
  void dispose()=>_http.close();
}


Uri _paymentUrl(Object? value,String host){
  final uri=value is String?Uri.tryParse(value):null;
  if(uri==null||uri.scheme!='https'||uri.host!=host||uri.userInfo.isNotEmpty||uri.hasPort||uri.path.isEmpty)throw const NativeOwnerUnavailable(503);
  return uri;
}
class NativeSellingStatus {
  final bool approved,freeListing,sellingActive,available,billingRequired;
  final String? reference;
  const NativeSellingStatus._(this.approved,this.freeListing,this.sellingActive,this.available,this.billingRequired,this.reference);
  static NativeSellingStatus parse(Map<String,dynamic> json){
    final a=json['businessApproved'],l=json['freeListingActive'],s=json['sellingActive'],v=json['sellingAvailable'],b=json['billingEmailVerificationRequired'],r=json['sellingReference'];
    if(json['schema']!=1||json['listingMonthlyCents']!=0||json['sellingMonthlyCents']!=9900||json['currency']!='ZAR'||json['termsVersion']!=nativeSellingTerms||
       a is! bool||l is! bool||s is! bool||v is! bool||b is! bool||!json.containsKey('sellingReference')||(r!=null&&(r is! String||!_sellingReference.hasMatch(r)))||
       (l&&!a)||(s&&!l)||(v&&(!l||s))||(r!=null&&!a))throw const NativeOwnerUnavailable(503);
    return NativeSellingStatus._(a,l,s,v,b,r as String?);
  }
}
class NativeSellingPayment{
  final String reference,state,renewalState;
  final Uri? checkout;
  final bool manageAvailable;
  const NativeSellingPayment._(this.reference,this.state,this.renewalState,this.checkout,this.manageAvailable);
  static NativeSellingPayment parse(Map<String,dynamic> json){
    final ref=json['reference'],state=json['state'],renewal=json['renewalState'],url=json['authorizationUrl'],manage=json['manageAvailable'];
    if(json['schema']!=1||json['service']!='sell'||json['amountCents']!=9900||json['currency']!='ZAR'||json['termsVersion']!=nativeSellingTerms||
       ref is! String||!_sellingReference.hasMatch(ref)||state is! String||!const ['initializing','pending','paid','test_paid','refund_review'].contains(state)||
       renewal is! String||!const ['awaiting_payment','setup_required','creating','scheduled','action_required','non_renewing','cancelled','payment_failed','refund_review'].contains(renewal)||
       manage is! bool||(state=='pending'?(url is! String):url!=null)||state=='test_paid')throw const NativeOwnerUnavailable(503);
    final link=url==null?null:_paymentUrl(url,'checkout.paystack.com');
    return NativeSellingPayment._(ref,state,renewal,link,manage);
  }
}


final _shopUuid=RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
class NativeShopProduct {
  final String id,name,category;
  final int priceCents,stock,revision;
  final bool published;
  const NativeShopProduct._(this.id,this.name,this.category,this.priceCents,this.stock,this.revision,this.published);
  static NativeShopProduct parse(Object? value){
    if(value is! Map<String,dynamic>)throw const NativeOwnerUnavailable(503);
    final id=value['id'],name=value['name'],category=value['category'],price=value['priceCents'],stock=value['stock'],revision=value['revision'],published=value['published'];
    if(id is! String||!_shopUuid.hasMatch(id)||name is! String||name.isEmpty||name.length>120||category is! String||category.isEmpty||category.length>80||price is! int||price<1||price>5000000||stock is! int||stock<0||stock>1000000||revision is! int||revision<1||revision>999999999||published is! bool)throw const NativeOwnerUnavailable(503);
    return NativeShopProduct._(id,name,category,price,stock,revision,published);
  }
}
class NativeShopCatalogue {
  final String registrationId;
  final bool sellingActive;
  final List<NativeShopProduct> products;
  const NativeShopCatalogue._(this.registrationId,this.sellingActive,this.products);
  static NativeShopCatalogue parse(Map<String,dynamic> r){
    final id=r['registrationId'],active=r['sellingActive'],products=r['products'];
    if(id is! String||!_shopUuid.hasMatch(id)||active is! bool||products is! List||products.length>500)throw const NativeOwnerUnavailable(503);
    return NativeShopCatalogue._(id,active,List.unmodifiable(products.map(NativeShopProduct.parse)));
  }
}
class NativeShopOrder {
  final String id,status,mode;
  final int? totalCents;
  const NativeShopOrder._(this.id,this.status,this.mode,this.totalCents);
  static NativeShopOrder parse(Object? value){
    if(value is! Map<String,dynamic>)throw const NativeOwnerUnavailable(503);
    final id=value['id']??value['orderId'],status=value['status'],mode=value['mode'],total=value['totalCents'];
    if(id is! String||!_shopUuid.hasMatch(id)||(value['id']!=null&&value['orderId']!=null&&value['id']!=value['orderId'])||status is! String||!const ['requested','confirmed','preparing','ready','out_for_delivery','completed','cancelled'].contains(status)||mode is! String||!const ['collection','delivery'].contains(mode)||(total!=null&&(total is! int||total<0)))throw const NativeOwnerUnavailable(503);
    return NativeShopOrder._(id,status,mode,total as int?);
  }
  List<String> get nextStates=>switch(status){
    'requested'=>const ['confirmed','cancelled'],
    'confirmed'=>const ['preparing','cancelled'],
    'preparing'=>mode=='delivery'?const ['out_for_delivery','cancelled']:const ['ready','cancelled'],
    'ready'=>const ['completed','cancelled'],
    'out_for_delivery'=>const ['completed'],
    _=>const [],
  };
}
).hasMatch(id)?id:null;
    return NativeOwnerStatus._(state as String,revision as int?,approved,active,approved?NativeBusinessProfile.parse(json['profile']):null,registrationId);
  }
}

class NativeOwnerClient {
  final http.Client _http;
  final NativeOwnerTokenStore _store;
  final bool allowControlledPilot;
  NativeOwnerClient({http.Client? client,NativeOwnerTokenStore? store,this.allowControlledPilot=false})
    : _http=client??http.Client(),_store=store??const SecureNativeOwnerStore();

  Future<Map<String,dynamic>> _call(String path,{Map<String,dynamic>? body,String? token}) async {
    const routes={'readiness','owner_password_login','owner_login_otp_start','owner_login_otp_confirm','owner_status','owner_location','owner_logout','owner_otp','owner_password_setup','owner_password_ticket','owner_review_context','owner_review_submit','owner_free_final_submit'};
    if (!routes.contains(path) || (token!=null&&!_bearerShape.hasMatch(token))) {
      throw const NativeOwnerUnavailable(400);
    }
    return _request(Uri.parse('$_endpoint$path'),body:body,token:token);
  }

  Future<Map<String,dynamic>> _request(Uri uri,{Map<String,dynamic>? body,String? token,int maxBytes=65536}) async {
    final request=http.Request(body==null?'GET':'POST',uri)
      ..followRedirects=false
      ..headers['Accept']='application/json';
    if(body!=null){
      request.headers['Content-Type']='application/json';
      request.body=jsonEncode(body);
    }
    if(token!=null)request.headers['Authorization']='Bearer $token';
    return _send(request,maxBytes:maxBytes);
  }
  Future<Map<String,dynamic>> _send(http.Request request,{int maxBytes=65536}) async {
    try {
      final result=await _http.send(request).timeout(const Duration(seconds:45));
      if(result.statusCode!=200){
        await result.stream.take(1).drain<void>().timeout(const Duration(seconds:8));
        throw NativeOwnerUnavailable(result.statusCode);
      }
      if(!(result.headers['content-type']??'').toLowerCase().startsWith('application/json'))throw const NativeOwnerUnavailable(503);
      final bytes=<int>[];
      await for(final chunk in result.stream.timeout(const Duration(seconds:12))){
        if(bytes.length+chunk.length>maxBytes)throw const NativeOwnerUnavailable(503);
        bytes.addAll(chunk);
      }
      final decoded=jsonDecode(utf8.decode(bytes));
      if(decoded is! Map<String,dynamic>||decoded['schema']!=1)throw const NativeOwnerUnavailable(503);
      return decoded;
    } on NativeOwnerUnavailable {rethrow;} catch(_){throw const NativeOwnerUnavailable(503);}
  }
  Future<Map<String,dynamic>> _commerce(String action,Map<String,dynamic> data) async {
    const actions={'native_business_status','native_billing_begin','native_billing_confirm','native_selling_start','native_selling_status','native_selling_verify','native_selling_manage'};
    final token=await _store.read();
    if(token==null||!_bearerShape.hasMatch(token))throw const NativeOwnerUnavailable(401);
    if(!actions.contains(action))throw const NativeOwnerUnavailable(400);
    final result=await _request(Uri.parse('$_origin/api/commerce/v1/payment'),body:{'action':action,'data':data},token:token);
    if(result['ok']!=true)throw const NativeOwnerUnavailable(503);
    return result;
  }
  Future<NativeSellingStatus> sellingStatus() async=>NativeSellingStatus.parse(await _commerce('native_business_status',{}));
  Future<void> beginBillingEmail(String email) async {
    final address=email.trim();
    if(address.length>254||!RegExp(r'^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$').hasMatch(address))throw const NativeOwnerUnavailable(400);
    if((await _commerce('native_billing_begin',{'email':address}))['deliveryAccepted']!=true)throw const NativeOwnerUnavailable(503);
  }
  Future<void> confirmBillingEmail(String code) async {
    if(!_challengeShape.hasMatch(code.trim()))throw const NativeOwnerUnavailable(400);
    await _commerce('native_billing_confirm',{'token':code.trim()});
  }
  Future<NativeSellingPayment> startSelling({required bool recurringConsent}) async {
    if(!recurringConsent)throw const NativeOwnerUnavailable(400);
    return NativeSellingPayment.parse(await _commerce('native_selling_start',{'confirm':true,'recurringConsent':true,'termsVersion':nativeSellingTerms}));
  }
  Future<NativeSellingPayment> readSelling(String reference,{bool verify=false}) async {
    if(!_sellingReference.hasMatch(reference))throw const NativeOwnerUnavailable(400);
    final payment=NativeSellingPayment.parse(await _commerce(verify?'native_selling_verify':'native_selling_status',{'reference':reference}));
    if(payment.reference!=reference)throw const NativeOwnerUnavailable(503);
    return payment;
  }
  Future<Uri> manageSelling(String reference) async {
    if(!_sellingReference.hasMatch(reference))throw const NativeOwnerUnavailable(400);
    return _paymentUrl((await _commerce('native_selling_manage',{'reference':reference}))['manageUrl'],'paystack.com');
  }

  Future<Map<String,dynamic>> _shop(String action,Map<String,dynamic> data) async {
    const actions={'merchant_products','merchant_product_save','order_list','order_update'};
    final token=await _store.read();
    if(token==null||!_bearerShape.hasMatch(token))throw const NativeOwnerUnavailable(401);
    if(!actions.contains(action))throw const NativeOwnerUnavailable(400);
    final r=await _request(Uri.parse('$_origin/api/commerce/v1'),body:{'action':action,'data':data},token:token,maxBytes:2097152);
    if(r['ok']!=true)throw const NativeOwnerUnavailable(503);
    return r;
  }
  Future<NativeShopCatalogue> shopCatalogue() async=>NativeShopCatalogue.parse(await _shop('merchant_products',{}));
  Future<NativeShopCatalogue> saveShopProduct({NativeShopProduct? existing,required String name,required String category,required int priceCents,required int stock,required bool published}) async {
    final n=name.trim(),c=category.trim();
    if(n.isEmpty||n.length>120||c.isEmpty||c.length>80||priceCents<1||priceCents>5000000||stock<0||stock>1000000)throw const NativeOwnerUnavailable(400);
    return NativeShopCatalogue.parse(await _shop('merchant_product_save',{'id':existing?.id,'revision':existing?.revision??0,'product':{'name':n,'category':c,'priceCents':priceCents,'stock':stock,'published':published}}));
  }
  Future<List<NativeShopOrder>> shopOrders() async {
    final r=await _shop('order_list',{'asOwner':true}),items=r['orders'];
    if(items is! List||items.length>100)throw const NativeOwnerUnavailable(503);
    return List.unmodifiable(items.map(NativeShopOrder.parse));
  }
  Future<void> updateShopOrder(NativeShopOrder order,String next) async {
    if(!order.nextStates.contains(next))throw const NativeOwnerUnavailable(400);
    final r=NativeShopOrder.parse(await _shop('order_update',{'orderId':order.id,'status':next}));
    if(r.id!=order.id||r.status!=next)throw const NativeOwnerUnavailable(503);
  }

  Future<String> locationStatus({Map<String,dynamic>? capture,Map<String,dynamic>? address}) async {
    final token=await _store.read();
    if(token==null||!_bearerShape.hasMatch(token))throw const NativeOwnerUnavailable(401);
    if((capture==null)!=(address==null))throw const NativeOwnerUnavailable(400);
    final r=await _call('owner_location',token:token,body:capture==null?{}:{'capture':capture,'address':address});
    final state=r['state'];
    if(state is! String||!const ['capture_required','pending_review','needs_correction','approved','not_required'].contains(state))throw const NativeOwnerUnavailable(503);
    return state;
  }
  Future<bool> ready() async {
    try{
      final r=await _call('readiness');
      return r['native']==true&&r['enabled']==true&&r['ownerLoginEnabled']==true&&r['pilotEnabled']!=true;
    }catch(_){return false;}
  }
  Future<bool> onboardingReady() async {
    try{
      final r=await _call('readiness');
      return r['native']==true&&(r['enabled']==true&&r['ownerLoginEnabled']==true&&r['pilotEnabled']!=true||
        allowControlledPilot&&r['pilotEnabled']==true&&r['agentLoginEnabled']==true);
    }catch(_){return false;}
  }
  Future<bool> accountReady() async {
    try{final r=await _call('readiness');return r['native']==true&&(r['approvedOwnerLoginEnabled']==true||r['enabled']==true&&r['ownerLoginEnabled']==true&&r['pilotEnabled']!=true||allowControlledPilot&&r['pilotEnabled']==true&&r['agentLoginEnabled']==true);}catch(_){return false;}
  }
  Future<void> _requireAccountReady() async {if(!await accountReady())throw const NativeOwnerUnavailable(503);}
  Future<void> _requireReady() async {
    if (!await onboardingReady()) throw const NativeOwnerUnavailable(503);
  }
  static String? invitationFromLink(String value){
    final u=Uri.tryParse(value.trim());
    if(u==null||u.scheme!='https'||u.host!='teyza.co.za'||u.hasPort||u.userInfo.isNotEmpty||
       u.path!='/agent-native-owner.html'||u.hasQuery)return null;
    final f=u.fragment;
    return _challengeShape.hasMatch(f)||(f.startsWith('setup.')&&_challengeShape.hasMatch(f.substring(6)))?f:null;
  }
  Future<String> verifyInvitation(String invitation,String code,{required bool consent}) async {
    await _requireReady();
    if(!_challengeShape.hasMatch(invitation)||!RegExp(r'^\d{6}$').hasMatch(code)||!consent)throw const NativeOwnerUnavailable(400);
    final r=await _call('owner_otp',body:{'token':invitation,'code':code,'consent':true});
    final token=r['sessionToken'];
    if(r['state']!='draft'||r['passwordRequired']!=true||token is! String||!_bearerShape.hasMatch(token))throw const NativeOwnerUnavailable(503);
    return token;
  }
  Future<void> requestInvitationSms(String invitation,String mobile,{required bool consent}) async {
    await _requireReady();
    if(!_challengeShape.hasMatch(invitation)||!consent)throw const NativeOwnerUnavailable(400);
    final r=await _call('owner_otp',body:{'token':invitation,'mobile':_mobile(mobile),'consent':true,'delivery':'sms'});
    if(r['state']!='sms_requested')throw const NativeOwnerUnavailable(503);
  }
  Future<void> createPassword(String password,{String? verificationSession,String? ticket}) async{
    await _requireReady();
    if(password.length<12||password.length>128||(verificationSession==null)==(ticket==null))throw const NativeOwnerUnavailable(400);
    if(ticket!=null&&!_challengeShape.hasMatch(ticket))throw const NativeOwnerUnavailable(400);
    final r=await (ticket!=null?_call('owner_password_ticket',body:{'ticket':ticket,'password':password}):
       _call('owner_password_setup',body:{'password':password},token:verificationSession));
    if(r['state']!='password_created')throw const NativeOwnerUnavailable(503);
  }
  Future<String> _ownerToken() async{
    final token=await _store.read();
    if(token==null||!_bearerShape.hasMatch(token))throw const NativeOwnerUnavailable(401);
    return token;
  }
  Future<Map<String,dynamic>> reviewContext() async=>_call('owner_review_context',body:{},token:await _ownerToken());
  Future<Map<String,dynamic>> evidenceStatus() async=>_evidence();
  Future<Map<String,dynamic>> uploadEvidence(String slot,String kind,List<int> bytes,{required bool consent}) async{
    const kinds={'legal':['id','passport'],'selfie':['selfie'],'frontage':['shop_front']};
    if(!consent||!(kinds[slot]?.contains(kind)??false)||bytes.isEmpty||bytes.length>10*1024*1024)throw const NativeOwnerUnavailable(400);
    final jpeg=bytes.length>=3&&bytes[0]==255&&bytes[1]==216&&bytes[2]==255;
    final png=bytes.length>=8&&const [137,80,78,71,13,10,26,10].asMap().entries.every((e)=>bytes[e.key]==e.value);
    if(!jpeg&&!png)throw const NativeOwnerUnavailable(400);
    final r=await _evidence(slot:slot,kind:kind,bytes:bytes,mime:jpeg?'image/jpeg':'image/png');
    if(r['saved']!=true||!(r['assets'] as List).any((x)=>x is Map&&x['slot']==slot&&x['kind']==kind))throw const NativeOwnerUnavailable(503);
    return r;
  }
  Future<Map<String,dynamic>> _evidence({String? slot,String? kind,List<int>? bytes,String? mime}) async{
    final token=await _ownerToken();
    final endpoint=bytes==null?'owner_evidence_status':'owner_evidence_upload';
    final req=http.Request('POST',Uri.parse('$_endpoint$endpoint'))..followRedirects=false;
    req.headers.addAll({'Authorization':'Bearer $token','Origin':_origin,'Accept':'application/json'});
    if(bytes!=null){
      req.headers.addAll({'Content-Type':mime!,'X-Teyza-Evidence-Slot':slot!,'X-Teyza-Evidence-Kind':kind!,'X-Teyza-Evidence-Consent':'true'});
      req.bodyBytes=bytes;
    }
    final r=await _send(req);
    final assets=r['assets'];
    const slots={'legal','selfie','frontage'};
    if(assets is! List||assets.length>3||assets.any((a)=>a is! Map||!slots.contains(a['slot']))||
      assets.map((a)=>a['slot']).toSet().length!=assets.length||r['complete']!=(assets.length==3)||
      r['approvalEnabled']!=false||r['paymentEnabled']!=false)throw const NativeOwnerUnavailable(503);
    return r;
  }
  Future<void> submitReview({required String contextHash,required String category,required String businessType,
    required String whatsapp,required bool serviceConsent,required bool genuine,required bool publicationConsent,required bool ownerAuthority}) async{
    if(!genuine||!publicationConsent||!ownerAuthority)throw const NativeOwnerUnavailable(400);
    final r=await _call('owner_review_submit',token:await _ownerToken(),body:{'contextHash':contextHash,'category':category,'businessType':businessType,'whatsapp':whatsapp,'serviceConsent':serviceConsent,'termsVersion':'agent-free-owner-review-v1','genuine':genuine,'publicationConsent':publicationConsent,'ownerAuthority':ownerAuthority});
    if(r['state']!='pending_review'||r['businessApproved']!=false)throw const NativeOwnerUnavailable(503);
  }
  Future<void> submitFreeListing(int revision,{required bool confirm}) async{
    if(!confirm||revision<1)throw const NativeOwnerUnavailable(400);
    final r=await _call('owner_free_final_submit',token:await _ownerToken(),body:{'revision':revision,'termsVersion':'agent-free-listing-v1','confirm':true});
    if(r['state']!='pending_review'||r['businessApproved']!=false||r['listingMonthlyCents']!=0)throw const NativeOwnerUnavailable(503);
  }
  String _mobile(String value){
    var n=value.trim().replaceAll(RegExp(r'[ ()-]'),'');
    if(RegExp(r'^0[1-9][0-9]{8}$').hasMatch(n))n='+27${n.substring(1)}';
    if(!RegExp(r'^\+27[1-9][0-9]{8}$').hasMatch(n))throw const NativeOwnerUnavailable(400);
    return n;
  }
  Future<void> _save(Map<String,dynamic> r) async{
    final token=r['sessionToken'];
    if(token is! String||!_bearerShape.hasMatch(token)||r.containsKey('customToken'))throw const NativeOwnerUnavailable(503);
    await _store.write(token);
  }
  Future<void> password(String mobile,String password) async{
    await _requireAccountReady();
    if(password.isEmpty||utf8.encode(password).length>512)throw const NativeOwnerUnavailable(400);
    await _save(await _call('owner_password_login',body:{'mobile':_mobile(mobile),'password':password}));
  }
  Future<String> startOtp(String mobile) async{
    await _requireReady();
    final r=await _call('owner_login_otp_start',body:{'mobile':_mobile(mobile)});
    final challenge=r['challenge'];
    if(challenge is! String||!_challengeShape.hasMatch(challenge))throw const NativeOwnerUnavailable(503);
    return challenge;
  }
  Future<void> confirmOtp(String challenge,String code) async{
    await _requireReady();
    if(!_challengeShape.hasMatch(challenge)||!RegExp(r'^\d{6}$').hasMatch(code))throw const NativeOwnerUnavailable(400);
    await _save(await _call('owner_login_otp_confirm',body:{'challenge':challenge,'code':code}));
  }
  Future<NativeOwnerStatus?> status() async{
    final token=await _store.read();
    if(token==null)return null;
    if(!_bearerShape.hasMatch(token)){await _store.clear();return null;}
    // Do not claim account expiry if the entire service is unavailable.
    await _requireAccountReady();
    try{
      return NativeOwnerStatus.parse(await _call('owner_status',token:token,body:{}));
    } on NativeOwnerUnavailable catch(e){
      if(e.status==401||e.status==403){await _store.clear();return null;}
      rethrow;
    }
  }
  // Always clear local token; return whether remote revocation was confirmed.
  Future<bool> logout() async{
    final token=await _store.read();
    await _store.clear();
    if(token==null)return true;
    if(!_bearerShape.hasMatch(token))return false;
    try{
      final r=await _call('owner_logout',body:{},token:token);
      return r['state']=='signed_out';
    }catch(_){return false;}
  }
  void dispose()=>_http.close();
}


Uri _paymentUrl(Object? value,String host){
  final uri=value is String?Uri.tryParse(value):null;
  if(uri==null||uri.scheme!='https'||uri.host!=host||uri.userInfo.isNotEmpty||uri.hasPort||uri.path.isEmpty)throw const NativeOwnerUnavailable(503);
  return uri;
}
class NativeSellingStatus {
  final bool approved,freeListing,sellingActive,available,billingRequired;
  final String? reference;
  const NativeSellingStatus._(this.approved,this.freeListing,this.sellingActive,this.available,this.billingRequired,this.reference);
  static NativeSellingStatus parse(Map<String,dynamic> json){
    final a=json['businessApproved'],l=json['freeListingActive'],s=json['sellingActive'],v=json['sellingAvailable'],b=json['billingEmailVerificationRequired'],r=json['sellingReference'];
    if(json['schema']!=1||json['listingMonthlyCents']!=0||json['sellingMonthlyCents']!=9900||json['currency']!='ZAR'||json['termsVersion']!=nativeSellingTerms||
       a is! bool||l is! bool||s is! bool||v is! bool||b is! bool||!json.containsKey('sellingReference')||(r!=null&&(r is! String||!_sellingReference.hasMatch(r)))||
       (l&&!a)||(s&&!l)||(v&&(!l||s))||(r!=null&&!a))throw const NativeOwnerUnavailable(503);
    return NativeSellingStatus._(a,l,s,v,b,r as String?);
  }
}
class NativeSellingPayment{
  final String reference,state,renewalState;
  final Uri? checkout;
  final bool manageAvailable;
  const NativeSellingPayment._(this.reference,this.state,this.renewalState,this.checkout,this.manageAvailable);
  static NativeSellingPayment parse(Map<String,dynamic> json){
    final ref=json['reference'],state=json['state'],renewal=json['renewalState'],url=json['authorizationUrl'],manage=json['manageAvailable'];
    if(json['schema']!=1||json['service']!='sell'||json['amountCents']!=9900||json['currency']!='ZAR'||json['termsVersion']!=nativeSellingTerms||
       ref is! String||!_sellingReference.hasMatch(ref)||state is! String||!const ['initializing','pending','paid','test_paid','refund_review'].contains(state)||
       renewal is! String||!const ['awaiting_payment','setup_required','creating','scheduled','action_required','non_renewing','cancelled','payment_failed','refund_review'].contains(renewal)||
       manage is! bool||(state=='pending'?(url is! String):url!=null)||state=='test_paid')throw const NativeOwnerUnavailable(503);
    final link=url==null?null:_paymentUrl(url,'checkout.paystack.com');
    return NativeSellingPayment._(ref,state,renewal,link,manage);
  }
}


final _shopUuid=RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
class NativeShopProduct {
  final String id,name,category;
  final int priceCents,stock,revision;
  final bool published;
  const NativeShopProduct._(this.id,this.name,this.category,this.priceCents,this.stock,this.revision,this.published);
  static NativeShopProduct parse(Object? value){
    if(value is! Map<String,dynamic>)throw const NativeOwnerUnavailable(503);
    final id=value['id'],name=value['name'],category=value['category'],price=value['priceCents'],stock=value['stock'],revision=value['revision'],published=value['published'];
    if(id is! String||!_shopUuid.hasMatch(id)||name is! String||name.isEmpty||name.length>120||category is! String||category.isEmpty||category.length>80||price is! int||price<1||price>5000000||stock is! int||stock<0||stock>1000000||revision is! int||revision<1||revision>999999999||published is! bool)throw const NativeOwnerUnavailable(503);
    return NativeShopProduct._(id,name,category,price,stock,revision,published);
  }
}
class NativeShopCatalogue {
  final String registrationId;
  final bool sellingActive;
  final List<NativeShopProduct> products;
  const NativeShopCatalogue._(this.registrationId,this.sellingActive,this.products);
  static NativeShopCatalogue parse(Map<String,dynamic> r){
    final id=r['registrationId'],active=r['sellingActive'],products=r['products'];
    if(id is! String||!_shopUuid.hasMatch(id)||active is! bool||products is! List||products.length>500)throw const NativeOwnerUnavailable(503);
    return NativeShopCatalogue._(id,active,List.unmodifiable(products.map(NativeShopProduct.parse)));
  }
}
class NativeShopOrder {
  final String id,status,mode;
  final int? totalCents;
  const NativeShopOrder._(this.id,this.status,this.mode,this.totalCents);
  static NativeShopOrder parse(Object? value){
    if(value is! Map<String,dynamic>)throw const NativeOwnerUnavailable(503);
    final id=value['id']??value['orderId'],status=value['status'],mode=value['mode'],total=value['totalCents'];
    if(id is! String||!_shopUuid.hasMatch(id)||(value['id']!=null&&value['orderId']!=null&&value['id']!=value['orderId'])||status is! String||!const ['requested','confirmed','preparing','ready','out_for_delivery','completed','cancelled'].contains(status)||mode is! String||!const ['collection','delivery'].contains(mode)||(total!=null&&(total is! int||total<0)))throw const NativeOwnerUnavailable(503);
    return NativeShopOrder._(id,status,mode,total as int?);
  }
  List<String> get nextStates=>switch(status){
    'requested'=>const ['confirmed','cancelled'],
    'confirmed'=>const ['preparing','cancelled'],
    'preparing'=>mode=='delivery'?const ['out_for_delivery','cancelled']:const ['ready','cancelled'],
    'ready'=>const ['completed','cancelled'],
    'out_for_delivery'=>const ['completed'],
    _=>const [],
  };
}
