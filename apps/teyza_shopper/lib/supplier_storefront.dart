import 'markets.dart';
import 'community_public_browse.dart';
import 'local_feed.dart' show CommunityProductTile;
import 'dart:typed_data' show BytesBuilder;
import 'package:flutter/foundation.dart' show compute;
import 'package:xml/xml.dart' as xml;
import 'approved_promotions.dart';
import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'live_market_policy.dart';
import 'supplier_categories.dart';
import 'shopper_design.dart';
import 'product_image_viewer.dart';
import 'vps_supplier_checkout.dart';
part 'shop_discovery.dart';

const supplierFeedUri = 'https://teyza.co.za/api/supplier-catalogue-v1.json';
const gadgetGyzFeedUri = 'https://teyza.co.za/api/gadgetgyz-catalogue-v1.json';
const marketplaceIvory = Colors.white;
const marketplaceGold = Color(0xFFD6B36A);
String marketRand(int cents) => 'R${(cents / 100).toStringAsFixed(2)}';

/// Only the explicitly published, fresh public projection is accepted.
class SupplierOffer {
 final String id,title,category,imageUrl,postalCode,estimatedDays;
 final int _base,deliveryCents;
 final ApprovedPromotion? promotion;
 int get regular=>_base;
 bool get onSale=>promotion?.applies(_base,DateTime.now())==true;
 bool get verified=>promotion!=null&&promotion!.regular==_base&&promotion!.until.isAfter(DateTime.now());
 int get priceCents=>onSale?promotion!.sale:verified?promotion!.approvedRegular:_base;
 SupplierOffer applyPromotion(ApprovedPromotion? promo)=>promo==null||!domestic?this:SupplierOffer(
  id:id,title:title,category:category,imageUrl:imageUrl,postalCode:postalCode,estimatedDays:estimatedDays,
  priceCents:_base,deliveryCents:deliveryCents,validUntil:validUntil,merchandiseOnly:true,indicative:true,domestic:true,promotion:promo);
 final DateTime validUntil;
 final DateTime? estimatedArrivalFrom,estimatedArrivalTo;
 final bool preview,indicative,merchandiseOnly,domestic;
 final String? parentGroup;
 const SupplierOffer({required this.id,required this.title,required this.category,
  required this.imageUrl,required this.postalCode,required this.estimatedDays,
  required int priceCents,this.promotion,required this.deliveryCents,required this.validUntil,this.estimatedArrivalFrom,this.estimatedArrivalTo,this.preview=false,this.indicative=false,this.merchandiseOnly=false,this.domestic=false,this.parentGroup}):_base=priceCents;
 int get totalCents=>priceCents+deliveryCents;
 bool get checkoutCandidate=>domestic&&verified&&!preview&&priceCents>0;
 bool get fresh=>validUntil.isAfter(DateTime.now().toUtc());
 bool quoteFor(String postcode)=>!preview&&!indicative&&!merchandiseOnly&&fresh&&postcode.trim()==postalCode;
 String get priceLabel=>domestic?marketRand(priceCents):preview?'Coming soon':merchandiseOnly?'From ${marketRand(priceCents)}':indicative?'Est. ${marketRand(totalCents)}':'Est. ${marketRand(priceCents)}';
 static DateTime? _strictDay(Object? raw){
  if(raw is! String||!RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(raw))return null;
  final day=DateTime.tryParse('${raw}T00:00:00Z');
  return day!=null&&day.toIso8601String().substring(0,10)==raw?day:null;
 }
 static String _dayLabel(DateTime date){
  const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return '${date.day} ${months[date.month-1]}';
 }
 String get arrivalLabel{
  if(merchandiseOnly)return 'Calculated live';
  final from=estimatedArrivalFrom,to=estimatedArrivalTo;
  if(from==null||to==null)return '$estimatedDays days';
  return from==to?_dayLabel(from):'${_dayLabel(from)}–${_dayLabel(to)}';
 }
 // Until the customer's actual postcode is checked, clearly indicate the quoted scope.
 String get deliveryLabel=>domestic?'South African stock · Delivery at checkout':preview?'Checkout unavailable':merchandiseOnly?'Delivery calculated live':indicative?'Before import costs':'Est. $arrivalLabel · $postalCode';
 static SupplierOffer? parseMerchandise(Object? raw,DateTime now){
  const fields={'id','parentGroup','title','category','imageUrl','source','published','orderable','checkoutCandidate','currency','priceCents','quantity','priceScope','validUntil'};
  if(raw is! Map||raw.length!=fields.length||!fields.every(raw.containsKey)||raw['source']!='supplier_merchandise_preview'||
     raw['priceScope']!='item_only_delivery_live'||raw['published']!=true||raw['orderable']!=false||raw['checkoutCandidate'] is! bool||raw['currency']!='ZAR'||raw['quantity']!=1||
     hiddenMarketRow(raw)||!retailProduct(raw['category'],raw['title']))return null;
  final id=raw['id'],parent=raw['parentGroup'],title=raw['title'],category=raw['category'],image=raw['imageUrl'],price=raw['priceCents'],until=raw['validUntil'];
  bool hash(dynamic x)=>x is String&&RegExp(r'^[a-f0-9]{64}$').hasMatch(x);
  if(!hash(id)||!hash(parent)||title is! String||title.trim().isEmpty||title.length>300||category is! String||category.trim().isEmpty||category.length>500||
     image is! String||price is! int||price<=0||price>10000000||until is! String)return null;
  final uri=Uri.tryParse(image),expiry=DateTime.tryParse(until);
  if(uri==null||uri.scheme!='https'||uri.host!='teyza.co.za'||uri.port!=443||uri.userInfo.isNotEmpty||uri.hasQuery||uri.hasFragment||
    !RegExp(r'^/supplier-catalogue-images/[a-f0-9]{64}\.(jpg|jpeg|png|webp)$').hasMatch(uri.path)||expiry==null||!expiry.isAfter(now)||expiry.difference(now)>const Duration(hours:24))return null;
  return SupplierOffer(id:id as String,title:title,category:category,imageUrl:image,postalCode:'',estimatedDays:'',
    priceCents:price,deliveryCents:0,validUntil:expiry,merchandiseOnly:true,indicative:raw['checkoutCandidate']!=true,parentGroup:parent as String);
 }
 static SupplierOffer? parseIndicative(Object? raw,DateTime now){
  const fields={'id','parentGroup','title','category','imageUrl','source','published','orderable','currency','priceCents','freightCents','totalBeforeImportCents','quantity','postalCode','transitDays','importPending','priceScope','validUntil'};
  if(raw is! Map||raw.length!=fields.length||!fields.every(raw.containsKey)||raw['source']!='indicative_supplier'||raw['importPending']!=true||
     raw['priceScope']!='excludes_import_costs'||raw['published']!=true||raw['orderable']!=false||raw['currency']!='ZAR'||raw['quantity']!=1||
     hiddenMarketRow(raw)||!retailProduct(raw['category'],raw['title']))return null;
  final id=raw['id'],parent=raw['parentGroup'],title=raw['title'],category=raw['category'],image=raw['imageUrl'],postal=raw['postalCode'],transit=raw['transitDays'],price=raw['priceCents'],shipping=raw['freightCents'],until=raw['validUntil'];
  bool hash(dynamic x)=>x is String&&RegExp(r'^[a-f0-9]{64}$').hasMatch(x);
  if(!hash(id)||!hash(parent)||title is! String||title.trim().isEmpty||title.length>300||category is! String||category.trim().isEmpty||category.length>500||
     image is! String||postal is! String||!RegExp(r'^\d{4}$').hasMatch(postal)||transit is! String||!RegExp(r'^\d{1,3}(?:-\d{1,3})?$').hasMatch(transit)||
     price is! int||price<=0||shipping is! int||shipping<0||price+shipping>10000000||raw['totalBeforeImportCents']!=price+shipping||until is! String)return null;
  final uri=Uri.tryParse(image),expiry=DateTime.tryParse(until),duration=transit.split('-').map(int.parse).toList();
  if(uri==null||uri.scheme!='https'||uri.host!='teyza.co.za'||uri.port!=443||uri.userInfo.isNotEmpty||uri.hasQuery||uri.hasFragment||
    !RegExp(r'^/supplier-catalogue-images/[a-f0-9]{64}\.(jpg|jpeg|png|webp)$').hasMatch(uri.path)||expiry==null||!expiry.isAfter(now)||expiry.difference(now)>const Duration(hours:24)||
    duration.first<1||duration.last<duration.first||duration.last>21)return null;
  return SupplierOffer(id:id as String,title:title,category:category,imageUrl:image,postalCode:postal,estimatedDays:transit,
   priceCents:price,deliveryCents:shipping,validUntil:expiry,indicative:true,parentGroup:parent as String);
 }
 static SupplierOffer? parsePreview(Object? raw,DateTime now){
  const fields={'id','title','category','imageUrl','source','published','orderable','validUntil'};
  if(raw is! Map||raw.length!=fields.length||!fields.every(raw.containsKey)||
     raw['source']!='approved_supplier_preview'||raw['published']!=true||raw['orderable']!=false||
     hiddenMarketRow(raw)||!retailProduct(raw['category'],raw['title']))return null;
  final id=raw['id'],title=raw['title'],category=raw['category'],image=raw['imageUrl'],until=raw['validUntil'];
  if(id is! String||!RegExp(r'^[a-f0-9]{64}$').hasMatch(id)||
     title is! String||title.trim().isEmpty||title.length>300||RegExp(r'\b(dummy|test product|example listing|mockup)\b',caseSensitive:false).hasMatch(title)||
     category is! String||category.trim().isEmpty||category.length>500||image is! String||until is! String)return null;
  final uri=Uri.tryParse(image),expires=DateTime.tryParse(until);
  if(uri==null||uri.scheme!='https'||uri.host!='teyza.co.za'||uri.port!=443||uri.userInfo.isNotEmpty||
     uri.hasQuery||uri.hasFragment||!RegExp(r'^/supplier-catalogue-images/[a-f0-9]{64}\.(jpg|jpeg|png|webp)$').hasMatch(uri.path)||
     expires==null||!expires.isAfter(now)||expires.difference(now)>const Duration(hours:24))return null;
  return SupplierOffer(id:id,title:title,category:category,imageUrl:image,postalCode:'',estimatedDays:'',
    priceCents:0,deliveryCents:0,validUntil:expires,preview:true);
 }
 static SupplierOffer? parse(Object? raw,DateTime now){
  if(raw is! Map||raw['published']!=true||raw['orderable']!=false||
     raw['currency']!='ZAR'||raw['source']!='approved_supplier'||
     raw['quantity']!=1||hiddenMarketRow(raw)||!retailProduct(raw['category'],raw['title']))return null;
  final id=raw['id'],title=raw['title'],category=raw['category'],
   image=raw['imageUrl'],postal=raw['postalCode'],days=raw['estimatedDays'],
   price=raw['priceCents'],delivery=raw['deliveryCents'],until=raw['validUntil'];
  if(id is! String||!RegExp(r'^[a-f0-9]{64}$').hasMatch(id)||
     title is! String||title.trim().isEmpty||title.length>300||RegExp(r'\b(dummy|test product|example listing|mockup)\b',caseSensitive:false).hasMatch(title)||
     category is! String||category.trim().isEmpty||category.length>500||
     image is! String||postal is! String||!RegExp(r'^\d{4}$').hasMatch(postal)||
     days is! String||!RegExp(r'^\d{1,3}(?:-\d{1,3})?$').hasMatch(days)||
     price is! int||price<=0||delivery is! int||delivery<0||price+delivery>100000000||
     raw['totalCents']!=price+delivery||until is! String)return null;
  final imageUri=Uri.tryParse(image),expires=DateTime.tryParse(until);
  if(imageUri==null||imageUri.scheme!='https'||imageUri.host!='teyza.co.za'||
     imageUri.port!=443||imageUri.userInfo.isNotEmpty||imageUri.hasQuery||imageUri.hasFragment||
     !RegExp(r'^/supplier-catalogue-images/[a-f0-9]{64}\.(jpg|jpeg|png|webp)$').hasMatch(imageUri.path)||
     expires==null||!expires.isAfter(now)||expires.difference(now)>const Duration(hours:24))return null;
  final duration=days.split('-').map(int.parse).toList();
  if(duration.first<1||duration.last<duration.first||duration.last>365)return null;
  DateTime? from,to;
  if(raw.containsKey('estimatedArrivalFrom')||raw.containsKey('estimatedArrivalTo')){
   from=_strictDay(raw['estimatedArrivalFrom']);to=_strictDay(raw['estimatedArrivalTo']);
   final today=DateTime.utc(now.toUtc().year,now.toUtc().month,now.toUtc().day);
   if(from==null||to==null||from.isBefore(today)||to.isBefore(from)||
      to.isAfter(today.add(const Duration(days:21))))return null;
  }
  return SupplierOffer(id:id,title:title,category:category,imageUrl:image,postalCode:postal,
    estimatedDays:days,priceCents:price,deliveryCents:delivery,validUntil:expires,
    estimatedArrivalFrom:from,estimatedArrivalTo:to);
 }
}
List<SupplierOffer> parseSupplierFeed(Object? raw,{DateTime? now}){
 final clock=now??DateTime.now().toUtc();
 if(raw is! Map||raw['schema']!=1||raw['scope']!='public_supplier_catalogue'||
    raw['orderable']!=false||raw['entries'] is! List||(raw['entries'] as List).length>500) {
  throw const FormatException('Invalid supplier catalogue');
 }
 final generated=DateTime.tryParse(raw['generatedAt']?.toString()??'');
 if(generated==null||generated.isAfter(clock.add(const Duration(minutes:2)))||
    clock.difference(generated)>const Duration(minutes:20))throw const FormatException('Catalogue expired');
 final result=<SupplierOffer>[],ids=<String>{};
 for(final row in raw['entries'] as List){
  final item=SupplierOffer.parse(row,clock);
  if(item==null||!ids.add(item.id))throw const FormatException('Invalid public offer');
  result.add(item);
 }
 if(raw['publicationAllowed']!=true&&result.isNotEmpty)throw const FormatException('Catalogue not published');
 if(raw.containsKey('previews')){
  final previews=raw['previews'];
  if(raw['previewPublicationAllowed']!=true||previews is! List||previews.length>100)throw const FormatException('Invalid preview catalogue');
  for(final row in previews){
   final item=SupplierOffer.parsePreview(row,clock);
   if(item==null||!ids.add(item.id))throw const FormatException('Invalid public preview');
   result.add(item);
  }
 }
 if(raw.containsKey('merchandiseOffers')&&raw.containsKey('indicativeOffers'))throw const FormatException('Conflicting supplier price formats');
 if(raw.containsKey('merchandiseOffers')){
  final merchandise=raw['merchandiseOffers'];
  if(raw['merchandisePublicationAllowed']!=true||merchandise is! List||merchandise.length>100)throw const FormatException('Invalid merchandise catalogue');
  final seen=<String>{};
  for(final e in merchandise){
   final item=SupplierOffer.parseMerchandise(e,clock);
   if(item==null||!seen.add(item.id))throw const FormatException('Invalid merchandise price');
   final index=result.indexWhere((p)=>p.id==item.id);
   if(index<0||!result[index].preview||result[index].title!=item.title||result[index].imageUrl!=item.imageUrl)throw const FormatException('Merchandise lacks approved preview');
   result[index]=item;
  }
 }
 if(raw.containsKey('indicativeOffers')){
  final estimates=raw['indicativeOffers'];
  if(raw['indicativePublicationAllowed']!=true||estimates is! List||estimates.length>100)throw const FormatException('Invalid indicative supplier catalogue');
  final seen=<String>{};
  for(final e in estimates){
   final item=SupplierOffer.parseIndicative(e,clock);
   if(item==null||!seen.add(item.id))throw const FormatException('Invalid estimate');
   final index=result.indexWhere((p)=>p.id==item.id);
   if(index<0||!result[index].preview||result[index].title!=item.title||result[index].imageUrl!=item.imageUrl)throw const FormatException('Estimate lacks approved preview');
   result[index]=item;
  }
 }
 return List.unmodifiable(result);
}
// Group confirmed colour/size variants by the surrogate parent ID, not by title.
List<SupplierOffer> supplierProductCards(Iterable<SupplierOffer> offers){
 final products=<String,SupplierOffer>{};
 for(final p in offers){
  final group=p.parentGroup??p.id,old=products[group];
  if(old==null||(!p.indicative&&old.indicative)||p.indicative==old.indicative&&p.totalCents<old.totalCents)products[group]=p;
 }
 return List.unmodifiable(products.values);
}
/// GadgetGyz is a separate domestic browse projection; do not let failure disable CJ.
List<SupplierOffer> parseGadgetGyzFeed(Object? raw,{DateTime? now}){
 final clock=now??DateTime.now().toUtc();
 if(raw is! Map||raw['schema']!=1||raw['scope']!='gadgetgyz_domestic_browse'||raw['checkoutEnabled']!=false||
    raw['orderable']!=false||raw['currency']!='ZAR'||raw['entries'] is! List||(raw['entries'] as List).length>18000)throw const FormatException('Invalid domestic catalogue');
 final generated=DateTime.tryParse(raw['generatedAt']?.toString()??''),expires=DateTime.tryParse(raw['validUntil']?.toString()??'');
 if(generated==null||expires==null||generated.isAfter(clock.add(const Duration(minutes:2)))||
    clock.difference(generated)>const Duration(minutes:30)||!expires.isAfter(clock)||
    expires.difference(generated)>const Duration(minutes:30)||expires.isBefore(generated))throw const FormatException('Domestic catalogue expired');
 final result=<SupplierOffer>[],ids=<String>{};
 const fields={'id','title','category','imageUrl','priceCents','currency','published','orderable','source','priceScope','validUntil'};
 for(final row in raw['entries'] as List){
  if(row is! Map||row.length!=fields.length||!fields.every(row.containsKey)||row['published']!=true||row['orderable']!=false||
     row['source']!='gadgetgyz_domestic_browse'||row['priceScope']!='item_only_delivery_unconfirmed'||row['currency']!='ZAR'||
     row['validUntil']!=raw['validUntil'])throw const FormatException('Invalid domestic offer');
  final id=row['id'],title=row['title'],category=row['category'],price=row['priceCents'],img=row['imageUrl'];
  if(id is! String||!RegExp(r'^[a-f0-9]{64}$').hasMatch(id)||!ids.add(id)||title is! String||title.trim().isEmpty||title.length>300||
    category is! String||category.trim().isEmpty||category.length>500||price is! int||price<1||price>10000000||img is! String||img.length>1800)throw const FormatException('Invalid domestic offer fields');
  final u=Uri.tryParse(img);
  if(u==null||u.scheme!='https'||u.host!='gadgetgyz.com'||u.port!=443||u.userInfo.isNotEmpty||u.hasQuery||u.hasFragment||
     !u.path.startsWith('/wp-content/uploads/')||!RegExp(r'\.(jpe?g|png|webp)$',caseSensitive:false).hasMatch(u.path))throw const FormatException('Invalid domestic image');
  // Existing market policy is an additional client-side exclusion, not an offer to order.
  if(hiddenMarketRow(row)||!retailProduct(category,title))continue;
  result.add(SupplierOffer(id:id,title:title,category:category,imageUrl:img,postalCode:'',estimatedDays:'',
    priceCents:price,deliveryCents:0,validUntil:expires,merchandiseOnly:true,indicative:true,domestic:true));
 }
 return List.unmodifiable(result);
}
Future<Object?> _fetchCatalogue(String uri,int limit)async{
 final client=http.Client();
 try{
  final request=http.Request('GET',Uri.parse(uri))..followRedirects=false..headers['Accept']='application/json';
  final response=await client.send(request).timeout(const Duration(seconds:12));
  if(response.statusCode!=200)throw StateError('Catalogue unavailable');
  final data=<int>[];
  await for(final part in response.stream.timeout(const Duration(seconds:12))){
   if(data.length+part.length>limit)throw const FormatException('Catalogue too large');
   data.addAll(part);
  }
  return jsonDecode(utf8.decode(data));
 }finally{client.close();}
}
/// Separate failure boundaries and lazy SliverGrid rendering support thousands of domestic rows.
Future<List<SupplierOffer>> combineSupplierFeeds(
 Future<List<SupplierOffer>> Function() cj, Future<List<SupplierOffer>> Function() domestic)async{
 Future<List<SupplierOffer>?> attempt(Future<List<SupplierOffer>> Function() fetch)async{
  try{return await fetch();}catch(_){return null;}
 }
 final values=await Future.wait([attempt(cj),attempt(domestic)]);
 final a=values[0],b=values[1];
 if(a==null&&b==null)throw StateError('Supplier catalogues unavailable');
 final result=<SupplierOffer>[],ids=<String>{};
 // Interleave the first six actual entries to represent both sources on Home.
 for(var i=0;i<3;i++){
  if(a!=null&&i<a.length&&ids.add(a[i].id))result.add(a[i]);
  if(b!=null&&i<b.length&&ids.add(b[i].id))result.add(b[i]);
 }
 for(final p in [...?a?.skip(3),...?b?.skip(3)]){
  if(ids.add(p.id))result.add(p);
 }
 return List.unmodifiable(result);
}
// Build 165 sells only the South African catalogue. A listing never grants
// authority to take payment. The dedicated service must admit the exact basket.
Future<List<SupplierOffer>> fetchSupplierFeed() async {
 final discounts=fetchPromotions();
 final rows=parseGadgetGyzFeed(await _fetchCatalogue(gadgetGyzFeedUri,8*1024*1024));
 final promos=await discounts;
 return [for(final row in rows)row.applyPromotion(promos[row.id])];
}
typedef SupplierFeedLoader=Future<List<SupplierOffer>> Function();
class SupplierStore extends ChangeNotifier{
 final SupplierFeedLoader loader;
 final VpsSupplierCheckout? checkoutApi;
 final SupplierCart? supplierCart;
 bool checkoutAvailable=false;
 String? _checkoutUid;
 final Future<bool> Function()? onSignIn;
 bool openingCheckout=false;
 int _healthRequest=0;
 bool get signedIn {
  final session=checkoutApi?.session;
  return session!=null&&session.userId!=null&&session.idToken!=null&&!session.anonymousShopper;
 }
 SupplierStore({this.loader=fetchSupplierFeed,this.checkoutApi,this.supplierCart,this.onSignIn}){
  _checkoutUid=checkoutApi?.session.userId;
  checkoutApi?.session.addListener(_checkoutSessionChanged);
 }
 void _checkoutSessionChanged(){
  final uid=checkoutApi?.session.userId;
  if(uid!=_checkoutUid||checkoutApi?.session.anonymousShopper==true){
   _recent.clear();remember=false;
   _checkoutUid=uid;checkoutAvailable=false;
   if(!_disposed){notifyListeners();unawaited(_checkCheckout());}
  }
 }
 Future<bool> _checkCheckout()async{
  final api=checkoutApi;if(api==null||_disposed)return false;
  final request=++_healthRequest;
  final uid=api.session.userId,result=await api.available();
  if(_disposed||request!=_healthRequest||api.session.userId!=uid)return false;
  if(checkoutAvailable!=result){checkoutAvailable=result;notifyListeners();}
  return result;
 }
 void openSupplierCart(BuildContext context){
  final api=checkoutApi,cart=supplierCart;
  if(api==null||cart==null||!signedIn||!checkoutAvailable)return;
  if(cart.count==0){
   ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Your nationwide basket is empty.')));
   return;
  }
  Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>SupplierCheckoutPage(cart:cart,api:api)));
 }
 Future<void> addToBasket(BuildContext context,SupplierOffer item) async {
  if(openingCheckout||_disposed||!item.checkoutCandidate||!item.fresh||
     checkoutApi==null||supplierCart==null)return;
  void explain(String message){
   if(context.mounted)ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(message)));
  }
  openingCheckout=true;
  notifyListeners();
  try {
   if(!signedIn && await onSignIn?.call()!=true)return;
   if(_disposed||!context.mounted||!signedIn)return;
   final uid=checkoutApi!.session.userId;
   final ready=await _checkCheckout();
   if(_disposed||!context.mounted||!signedIn||uid!=checkoutApi!.session.userId||ModalRoute.of(context)?.isCurrent==false)return;
   if(!ready||!checkoutAvailable){
    explain('Live delivery quotes are temporarily unavailable. Please try again later.');
    return;
   }
   // A refresh or a variant change may have invalidated the displayed offer.
   final current=items.where((p)=>p.id==item.id).firstOrNull;
   if(current==null||!item.fresh||!current.checkoutCandidate||
      current.priceCents!=item.priceCents||current.title!=item.title){
    explain('This offer has changed. Refresh the shop and select the product again.');
    return;
   }
   if(!supplierCart!.add(current.id,current.title,imageUrl:current.imageUrl,approvedUnitCents:current.priceCents,approvalUntil:current.promotion!.until)){
    explain('Could not add this item. Check your basket and try again.');
    return;
   }
   unawaited(recordDemand("ZA",item.id,"basket"));
   // Stay in the catalogue; Buy opens the basket for review.
  } finally {
   openingCheckout=false;
   if(!_disposed)notifyListeners();
  }
 }
 List<SupplierOffer> _items=[];
 final _saved=<String>{};
 bool remember=false;
 final _recent=<String>[];
 Future<Map<String,String>>? _descriptions;
 DateTime? _readAt;
 Future<Map<String,String>> descriptions(){
   if(loader!=fetchSupplierFeed)return Future.value(<String,String>{});
   final now=DateTime.now();
   if(_readAt==null||now.difference(_readAt!)>=const Duration(minutes:15)){
     _readAt=now;
     _descriptions=_readDescriptions();
   }
   return _descriptions!;
 }
 List<SupplierOffer> get recent{
   if(!remember)return [];
   final current={for(final p in items)if(p.domestic)p.id:p};
   return [for(final id in _recent)if(current.containsKey(id))current[id]!];
 }
 void recordView(String? id){
   if(_disposed)return;
   remember=id!=null;
   if(id==null){
     _recent.clear();
   }else{
     _recent.remove(id);
     _recent.insert(0,id);
     if(_recent.length>6)_recent.removeLast();
   }
   notifyListeners();
 }
 bool loading=false,failed=false,_disposed=false;
 int _serial=0;
 DateTime? _loadedAt;
 Timer? _expiry;
 Future<void>? _refreshing;
 List<SupplierOffer> get items=>_loadedAt==null||DateTime.now().difference(_loadedAt!)>const Duration(minutes:15)
  ?const []:_items.where((p)=>p.fresh).toList(growable:false);
 bool saved(String id)=>_saved.contains(id);
 void toggle(String id){if(!_saved.remove(id))_saved.add(id);notifyListeners();}
 void clearSaved(){_saved.clear();notifyListeners();}
 Future<void> refresh(){
  if(_disposed)return Future<void>.value();
  return _refreshing??=_runRefresh().whenComplete((){_refreshing=null;});
 }
 Future<void> _runRefresh()async{
  if(loading||_disposed)return;
  final request=++_serial;loading=true;failed=false;notifyListeners();unawaited(_checkCheckout());
  try{
   final result=await loader().timeout(const Duration(seconds:18));
   if(_disposed||request!=_serial)return;
   // A feed can expire while its response is in flight. Drop stale rows
   // before scheduling the automatic price refresh; otherwise an expired
   // result can trigger a zero-delay refresh loop, even without a Buy link.
   _items=discoveryOrder(result.where((p)=>p.fresh).toList(growable:false),_hour);_loadedAt=DateTime.now();_expiry?.cancel();
   if(_items.isNotEmpty){
    final now=DateTime.now();
    final until=[now.add(const Duration(minutes:5)),for(final p in _items)p.validUntil,
      for(final p in _items)if(p.verified)p.promotion!.until].reduce((a,b)=>a.isBefore(b)?a:b);
    final delay=until.difference(now);
    _expiry=Timer(delay< const Duration(minutes:15)?(delay.isNegative?Duration.zero:delay):const Duration(minutes:15),(){
     if(!_disposed){_items=_items.where((p)=>p.fresh).toList();notifyListeners();unawaited(refresh());}
    });
   }
  }catch(_){if(!_disposed&&request==_serial){_items=[];failed=true;_loadedAt=null;}}
  finally{if(!_disposed&&request==_serial){loading=false;notifyListeners();}}
 }
 @override void dispose(){_disposed=true;_serial++;_expiry?.cancel();checkoutApi?.session.removeListener(_checkoutSessionChanged);supplierCart?.dispose();super.dispose();}
}
// Explicit supplier taxonomy comes first so, for example, a pet sleeping bag
// cannot accidentally become a fashion accessory. Labels do not grant checkout.
class ShopAisle {
 final String id,label;
 final IconData icon;
 const ShopAisle(this.id,this.label,this.icon);
}
const shopAisles=<ShopAisle>[
 ShopAisle('All','All products',Icons.grid_view_rounded),
 ShopAisle('Tech','Tech & electronics',Icons.devices_other_rounded),
 ShopAisle('Fashion','Fashion',Icons.checkroom_rounded),
 ShopAisle('Home','Home & living',Icons.chair_outlined),
 ShopAisle('Bags','Bags & travel',Icons.work_outline_rounded),
 ShopAisle('Beauty','Beauty & hair',Icons.face_retouching_natural),
 ShopAisle('Hardware','Tools & hardware',Icons.handyman_outlined),
 ShopAisle('Pets','Pet supplies',Icons.pets_rounded),
 ShopAisle('Sports','Sports & outdoor',Icons.sports_soccer_rounded),
 ShopAisle('Kids','Kids & toys',Icons.toys_outlined),
 ShopAisle('Jewellery','Jewellery & watches',Icons.diamond_outlined),
 ShopAisle('Auto','Auto accessories',Icons.directions_car_outlined),
 ShopAisle('Stationery','Office & stationery',Icons.menu_book_outlined),
 ShopAisle('Crafts','Arts & crafts',Icons.brush_outlined),
 ShopAisle('Garden','Garden & outdoors',Icons.yard_outlined),
 ShopAisle('More','Other products',Icons.widgets_outlined),
];
// Offers are immutable. Avoid reclassifying thousands of rows on every keypress.
final _classification=Expando<ProductCategory>();
ProductCategory _categoryOf(SupplierOffer p) =>
    _classification[p] ??= productCategory(p.category,p.title);
String shopGroup(SupplierOffer p)=>_categoryOf(p).aisle;
final _labels={for(final g in shopAisles)g.id:g.label};
String _categoryLabel(SupplierOffer p){
 final c=_categoryOf(p);
 return [ _labels[c.aisle]!, if(c.section.isNotEmpty&&c.section!='Other')c.section ].join(' › ');
}

ImageProvider supplierOfferImage(SupplierOffer item)=>item.imageUrl.startsWith('asset:')
  ? AssetImage(item.imageUrl.substring(6))
  : NetworkImage(item.imageUrl);
class SupplierPhoto extends StatelessWidget{
 final SupplierOffer item;
 final Color background;
 const SupplierPhoto(this.item,{super.key,this.background=Colors.white});
 @override Widget build(BuildContext context){
  final image=supplierOfferImage(item);
  return ColoredBox(
    color:background,child:Center(child:AspectRatio(aspectRatio:1,
     child:ProductImageFrame(image:image,label:item.title,
      padding:const EdgeInsets.all(3),background:background,fitProduct:true))));
 }
}
class MarketplaceHeader extends StatelessWidget{
 final String location;
 final VoidCallback onLocation,onBag;
 final int basketCount;
 final Widget? search,footer;
 const MarketplaceHeader({super.key,required this.location,required this.onLocation,required this.onBag,this.basketCount=0,this.search,this.footer});
 @override Widget build(BuildContext context)=>ColoredBox(key:const ValueKey('home-header-white-v2'),color:Colors.white,child:Padding(
  padding:const EdgeInsets.fromLTRB(16,8,12,10),child:Column(mainAxisSize:MainAxisSize.min,children:[
   Row(children:[
    const TeyzaWordmark(width:104),
    const Spacer(),
    IconButton(key:const ValueKey('marketplace-bag'),tooltip:'Shopping bag',onPressed:onBag,
     style:IconButton.styleFrom(backgroundColor:const Color(0xFFF3F6F4),foregroundColor:TeyzaDesign.forest),
     icon:Badge(isLabelVisible:basketCount>0,label:Text('$basketCount'),child:const Icon(Icons.shopping_bag_outlined)))
   ]),
   const SizedBox(height:8),
   Material(color:const Color(0xFFF4F7F5),borderRadius:BorderRadius.circular(18),child:InkWell(key:const ValueKey('directory-header-location'),onTap:onLocation,
    borderRadius:BorderRadius.circular(18),child:Padding(padding:const EdgeInsets.fromLTRB(12,10,12,10),child:Row(children:[
     const Icon(Icons.location_on_rounded,color:TeyzaDesign.forest,size:20),const SizedBox(width:8),
     Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      const Text('Near you',style:TextStyle(fontFamily:'PT Sans',color:TeyzaDesign.muted,fontSize:11,fontWeight:FontWeight.w700)),
      Text(location,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontFamily:'PT Sans',color:TeyzaDesign.ink,fontSize:15,fontWeight:FontWeight.w800)),
     ])),
     const Text('Change',style:TextStyle(fontFamily:'PT Sans',color:TeyzaDesign.forest,fontWeight:FontWeight.w800,fontSize:13)),
    ])))),
   if(search!=null)Padding(padding:const EdgeInsets.only(top:10),child:search!),
   if(footer!=null)footer!,
  ])));
}
class TeyzaNearYouMapNotification extends Notification {
 final bool open;
 const TeyzaNearYouMapNotification(this.open);
}
void openSupplierOffer(BuildContext context,SupplierStore store,SupplierOffer item){
 if(item.domestic)unawaited(recordDemand("ZA",item.id,"view"));
 Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>SupplierDetailPage(store:store,item:item)));
}
class SupplierShelf extends StatelessWidget{
 final SupplierStore store;
 final VoidCallback onShop;
 final List<Map<String,dynamic>> communityItems;
 final ValueChanged<String>? onCommunityItem;

 const SupplierShelf({super.key,required this.store,required this.onShop,this.communityItems=const [],this.onCommunityItem});
 @override Widget build(BuildContext context)=>ListenableBuilder(listenable:store,builder:(_,__) {
  final nationwide=supplierProductCards(store.items).where((p)=>!_imageHolds.contains(p.id)).take(6).toList();
  final seen=<String>{};
  final local=onCommunityItem==null?<Map<String,dynamic>>[]:communityItems.where((r)=>publicRowValid(r)&&seen.add(r['id'] as String)).take(6).toList();
  // One shared shelf, not a second community banner. Interleave local
  // listings with nationwide stock so both kinds remain discoverable.
  final products=<Object>[for(var i=0;i<6;i++)...[
   if(i<local.length)local[i],if(i<nationwide.length)nationwide[i],
  ]];
  const pastels=[Color(0xFFE5F5ED),Color(0xFFFBF4E3),Color(0xFFECE9FA)];
  return ColoredBox(key:const ValueKey('home-supplier-shelf-white-v2'),color:Colors.white,child:Padding(padding:const EdgeInsets.fromLTRB(12,2,12,3),child:Column(
   crossAxisAlignment:CrossAxisAlignment.start,children:[
    Row(children:[Expanded(child:Text(local.isEmpty?'Shop nationwide':'Shop products',style:const TextStyle(fontSize:19,fontWeight:FontWeight.w800,color:TeyzaDesign.ink),maxLines:1,overflow:TextOverflow.ellipsis)),
     TextButton(key:const ValueKey('home-shop-nationwide'),style:TextButton.styleFrom(foregroundColor:TeyzaDesign.leaf,visualDensity:VisualDensity.compact),onPressed:onShop,child:const Text('View all ›'))]),
    if(products.isEmpty)Expanded(child:InkWell(onTap:onShop,child:Row(children:[
     const Icon(Icons.shopping_bag_outlined,size:34,color:TeyzaDesign.forest),const SizedBox(width:10),
     Expanded(child:Text(store.loading?'Loading available products…':store.failed?'Catalogue temporarily unavailable. Browse Shop to retry.':'New products are being verified. Explore shopping and local offers.',maxLines:3,overflow:TextOverflow.ellipsis,style:const TextStyle(color:TeyzaDesign.muted,fontSize:12))),
     const Icon(Icons.chevron_right,color:TeyzaDesign.forest),
    ])))else Expanded(child:LayoutBuilder(builder:(_,limits)=>ListView.separated(
     scrollDirection:Axis.horizontal,itemCount:products.length,separatorBuilder:(_,__)=>const SizedBox(width:8),
     itemBuilder:(_,i){final row=products[i];
      if(row is Map<String,dynamic>)return SizedBox(width:(limits.maxWidth-16)/3,child:CommunityProductTile(key:ValueKey('home-community-product-'+(row['id'] as String)),item:row,compact:true,onOpen:()=>onCommunityItem!(row['id'] as String)));
      final item=row as SupplierOffer;final tint=pastels[i%pastels.length];return SizedBox(width:(limits.maxWidth-16)/3,child:Material(
      color:Colors.white,shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(13),side:const BorderSide(color:Color(0xFFE7EEEA))),clipBehavior:Clip.antiAlias,
      child:InkWell(key:ValueKey('home-supplier-${item.id}'),onTap:()=>openSupplierOffer(context,store,item),child:Padding(padding:const EdgeInsets.symmetric(horizontal:4,vertical:1),
      child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
       Expanded(child:ClipRRect(borderRadius:BorderRadius.circular(11),child:SupplierPhoto(item,background:tint))),
       Text(item.title,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:11,fontWeight:FontWeight.w700)),
       Text(item.priceLabel,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:14,fontWeight:FontWeight.w800,color:TeyzaDesign.forest)),
       if(!item.preview)Text(item.deliveryLabel,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:10,color:TeyzaDesign.muted))
      ]))))); }))),
   ])));
 });
}
/// Shared shop header: selectable shopping modes, real delivery location, and
/// the local basket remain distinct from the authenticated supplier basket.
class ShopModeHeader extends StatelessWidget {
 final bool nearby;
 final VoidCallback onNationwide,onNearby;
 const ShopModeHeader({super.key,required this.nearby,required this.onNationwide,required this.onNearby});
 Widget tab(String label,IconData icon,bool selected,VoidCallback tap,String key)=>Expanded(
  child:Semantics(button:true,selected:selected,child:InkWell(key:ValueKey(key),onTap:tap,
   child:Container(margin:const EdgeInsets.all(3),padding:const EdgeInsets.symmetric(horizontal:7,vertical:11),
    decoration:BoxDecoration(color:selected?TeyzaDesign.forest:Colors.transparent,borderRadius:BorderRadius.circular(22)),
    child:Row(mainAxisAlignment:MainAxisAlignment.center,children:[
     Icon(icon,color:selected?Colors.white:TeyzaDesign.muted,size:18),const SizedBox(width:6),
     Flexible(child:Text(label,maxLines:1,overflow:TextOverflow.ellipsis,style:TextStyle(fontFamily:'PT Sans',color:selected?Colors.white:TeyzaDesign.ink,fontSize:15,fontWeight:FontWeight.w800))),
    ])))));
 @override Widget build(BuildContext context)=>Material(color:Colors.white,child:Padding(
  padding:const EdgeInsets.fromLTRB(16,4,16,8),child:DecoratedBox(
   decoration:BoxDecoration(color:const Color(0xFFF1F4F2),borderRadius:BorderRadius.circular(26)),
   child:Row(children:[
    tab('Nationwide',Icons.local_shipping_outlined,!nearby,onNationwide,'shop-nationwide'),
    tab('Near You',Icons.location_on_outlined,nearby,onNearby,'shop-nearby'),
   ]))));
}
class SupplierShopPage extends StatefulWidget{
 final SupplierStore store;
 final String location;
 final VoidCallback onLocation,onBag,onNearby;
 final int basketCount;
 final String basketLabel;
 final VoidCallback? onServices;
 final Widget? localFeed; final VoidCallback? onBorrow,onCommunityMap;
 final Widget Function()? nearbyBuilder;
 final String? linkedProductId;
 final VoidCallback? onLinkedProductConsumed;
 const SupplierShopPage({super.key,required this.store,required this.location,required this.onLocation,required this.onBag,required this.onNearby,this.basketCount=0,this.basketLabel='',this.onServices,this.localFeed,this.onBorrow,this.onCommunityMap,this.nearbyBuilder,this.linkedProductId,this.onLinkedProductConsumed});
 @override State<SupplierShopPage> createState()=>_SupplierShopPageState();
}
class _SupplierShopPageState extends State<SupplierShopPage>{
 String query='',category='All',section='';
 String order='Featured';
 void chooseAisle(String id){
  FocusScope.of(context).unfocus();
  setState((){category=id;section='';});
 }
 Future<void> chooseOrder() async {
  final value=await showModalBottomSheet<String>(context:context,useSafeArea:true,
   showDragHandle:true,builder:(ctx)=>SafeArea(child:Column(mainAxisSize:MainAxisSize.min,children:[
    const Padding(padding:EdgeInsets.all(12),child:Text('Sort products',style:TextStyle(fontSize:21,fontWeight:FontWeight.w800))),
    for(final label in ['Featured','Price: low to high','Price: high to low','Name: A to Z'])
     ListTile(key:ValueKey('supplier-sort-$label'),title:Text(label),
       trailing:order==label?const Icon(Icons.check_rounded,color:TeyzaDesign.forest):null,
       onTap:()=>Navigator.pop(ctx,label)),
   ])));
  if(mounted&&value!=null)setState(()=>order=value);
 }
 bool onlySaved=false,nearby=false;
 final controller=TextEditingController();
 @override void initState(){
  super.initState();
  WidgetsBinding.instance.addPostFrameCallback((_){
   if(!mounted)return;
   final id=widget.linkedProductId;
   if(id==null){unawaited(widget.store.refresh());return;}
   // Consume the request once even if the user navigates away during loading.
   widget.onLinkedProductConsumed?.call();
   unawaited(_openLinkedProduct(id));
  });
 }
 Future<void> _openLinkedProduct(String id)async{
  // The website sends only a public ID. Refresh/coalesce with the existing
  // supplier loader, never accept a URL, price, title or checkout command.
  await widget.store.refresh();
  if(!mounted||nearby||ModalRoute.of(context)?.isCurrent!=true)return;
  final item=widget.store.items.where((p)=>p.id==id&&p.domestic&&p.fresh).firstOrNull;
  if(item!=null){openSupplierOffer(context,widget.store,item);return;}
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(
    widget.store.failed?'Catalogue temporarily unavailable. Refresh Shop to try again.':
      'This product is no longer available. Explore Nationwide Shop.')));
 }
 @override void dispose(){controller.dispose();super.dispose();}
 void selectNearby(){
  FocusScope.of(context).unfocus();
  const TeyzaNearYouMapNotification(true).dispatch(context);
  if(widget.nearbyBuilder==null){widget.onNearby();return;}
  setState(()=>nearby=true);
 }
 void selectNationwide(){
  FocusScope.of(context).unfocus();
  const TeyzaNearYouMapNotification(false).dispatch(context);
  if(nearby){setState(()=>nearby=false);unawaited(widget.store.refresh());}
 }
 Widget quickAction(String label,IconData icon,VoidCallback tap,{Key? key,bool selected=false})=>Padding(
  padding:const EdgeInsets.only(right:7),child:ActionChip(key:key,label:Text(label,maxLines:1),
   avatar:Icon(icon,color:TeyzaDesign.forest,size:17),onPressed:tap,
   labelStyle:const TextStyle(fontFamily:'PT Sans',fontSize:13,fontWeight:FontWeight.w700,color:TeyzaDesign.ink),
   backgroundColor:selected?TeyzaDesign.softMint:Colors.white,
   side:BorderSide(color:selected?TeyzaDesign.forest:TeyzaDesign.border),shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(11))));
 Widget locationRow()=>Material(color:Colors.white,child:InkWell(key:const ValueKey('directory-header-location'),onTap:widget.onLocation,
  child:Padding(padding:const EdgeInsets.fromLTRB(16,8,16,10),child:Row(children:[
   const Icon(Icons.location_on_rounded,color:TeyzaDesign.forest,size:22),
   const SizedBox(width:8),Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    Text(nearby?'Shopping near':'Deliver to',style:const TextStyle(fontFamily:'PT Sans',fontSize:12,color:TeyzaDesign.muted,fontWeight:FontWeight.w700)),
    Text(widget.location,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontFamily:'PT Sans',color:TeyzaDesign.ink,fontSize:16,fontWeight:FontWeight.w800)),
   ])),const Text('Change',style:TextStyle(fontFamily:'PT Sans',color:TeyzaDesign.forest,fontWeight:FontWeight.w800)),
  ]))));
 Widget aisle(ShopAisle group,SupplierOffer? example,String active){
  final selected=group.id==active;
  return Padding(padding:const EdgeInsets.only(right:10),child:Semantics(button:true,selected:selected,child:InkWell(
   key:ValueKey('supplier-category-${group.id}'),onTap:()=>chooseAisle(group.id),borderRadius:BorderRadius.circular(22),
   child:SizedBox(width:92,child:Column(children:[
    Container(width:84,height:84,padding:const EdgeInsets.all(8),
     decoration:BoxDecoration(color:Colors.white,borderRadius:BorderRadius.circular(24),
       border:Border.all(color:selected?TeyzaDesign.forest:const Color(0xFFE6ECE8),width:selected?2:1),
       boxShadow:TeyzaDesign.cardShadows),
     child:DecoratedBox(decoration:BoxDecoration(color:TeyzaDesign.shopAisleTint(group.id),shape:BoxShape.circle),
      child:Icon(group.icon,color:TeyzaDesign.shopAisleInk(group.id),size:34))),
    const SizedBox(height:6),
    Expanded(child:Text(group.label,textAlign:TextAlign.center,maxLines:2,overflow:TextOverflow.ellipsis,
     style:TextStyle(fontFamily:'PT Sans',fontSize:12,height:1.15,color:TeyzaDesign.ink,fontWeight:selected?FontWeight.w800:FontWeight.w600))),
   ])))));
 }
 @override Widget build(BuildContext context)=>ListenableBuilder(listenable:widget.store,builder:(_,__){
  final store=widget.store,all=store.items;
  final examples=<String,SupplierOffer>{};
  final counts=<String,int>{};
  final products=supplierProductCards(all);
  for(final p in products){
   final id=shopGroup(p);
   examples[id]??=p;
   counts[id]=(counts[id]??0)+1;
  }
  final active=examples.containsKey(category)?category:'All';
  final categoryCards=shopAisles.where((g)=>g.id=='All'||examples.containsKey(g.id)).toList();
  final term=query.trim().toLowerCase();
  final matching=supplierProductCards(all.where((p)=>
    (active=='All'||shopGroup(p)==active)&&(!onlySaved||store.saved(p.id))&&
    (term.isEmpty||'${p.title} ${p.category} ${_categoryLabel(p)}'.toLowerCase().contains(term))));
  final sections=<String,int>{};
  if(active!='All'){
   for(final p in matching){
    final name=_categoryOf(p).section;
    if(name.isNotEmpty)sections[name]=(sections[name]??0)+1;
   }
  }
  final sectionNames=sections.keys.toList()..sort((a,b){
   if(a==b)return 0;
   if(a=='Other')return 1;
   if(b=='Other')return -1;
   final order=sections[b]!.compareTo(sections[a]!);
   return order==0?a.compareTo(b):order;
  });
  final selectedSection=sections.containsKey(section)?section:'';
  final results=selectedSection.isEmpty?matching:
    matching.where((p)=>_categoryOf(p).section==selectedSection).toList();
  final hero=results.where((p)=>!_imageHolds.contains(p.id)).take(3).toList();
  final displayed=List<SupplierOffer>.of(results);
  if(order=='Name: A to Z'){
   displayed.sort((a,b){final byName=a.title.toLowerCase().compareTo(b.title.toLowerCase());return byName!=0?byName:a.id.compareTo(b.id);});
  }else if(order!='Featured'){
   // Product prices are not delivered totals. Place unpriced previews last.
   displayed.sort((a,b){
    if(a.preview!=b.preview)return a.preview?1:-1;
    int displayedPrice(SupplierOffer p)=>p.indicative&&!p.merchandiseOnly&&!p.domestic?p.totalCents:p.priceCents;
    final byPrice=displayedPrice(a).compareTo(displayedPrice(b));
    return byPrice==0?a.id.compareTo(b.id):order=='Price: low to high'?byPrice:-byPrice;
   });
  }
  final recent=store.recent;
  return ColoredBox(color:const Color(0xFFF6F7F6),child:Column(children:[
   Material(color:Colors.white,child:Padding(padding:const EdgeInsets.fromLTRB(16,6,10,0),child:Row(children:[
    const TeyzaWordmark(width:108),
    if(marketRunning)const MarketButton(),
    const Spacer(),
    if(nearby)IconButton(key:const ValueKey('marketplace-bag'),tooltip:'Local shopping bag',onPressed:widget.onBag,
     icon:Badge(isLabelVisible:widget.basketCount>0,label:Text('${widget.basketCount}'),child:const Icon(Icons.shopping_bag_outlined,color:TeyzaDesign.forest)))
    else if(store.checkoutAvailable&&store.supplierCart!=null)ListenableBuilder(listenable:store.supplierCart!,builder:(_,__)=>IconButton(
     key:const ValueKey('supplier-bag-160'),tooltip:'Nationwide shopping bag',onPressed:()=>store.openSupplierCart(context),
     icon:Badge(isLabelVisible:store.supplierCart!.count>0,label:Text('${store.supplierCart!.count}'),child:const Icon(Icons.shopping_bag_outlined,color:TeyzaDesign.forest))))
    else const Padding(padding:EdgeInsets.symmetric(vertical:12,horizontal:10),child:Icon(Icons.shopping_bag_outlined,color:TeyzaDesign.muted)),
   ]))),
   ShopModeHeader(nearby:nearby,onNationwide:selectNationwide,onNearby:selectNearby),
   if(nearby)...[
    locationRow(),
    if(!communityPublicBrowseQa&&widget.onBorrow!=null)Padding(padding:const EdgeInsets.symmetric(horizontal:14,vertical:6),child:OutlinedButton.icon(key:const ValueKey('community-borrow-profile'),onPressed:widget.onBorrow,icon:const Icon(Icons.verified_user_outlined),label:const Text('Borrow items · Verify your profile'))),
    if(!communityPublicBrowseQa&&widget.onCommunityMap!=null)Padding(padding:const EdgeInsets.symmetric(horizontal:14,vertical:4),child:OutlinedButton.icon(key:const ValueKey('community-nearby-map'),onPressed:widget.onCommunityMap,icon:const Icon(Icons.map_outlined),label:const Text('View sale and rental items on map'))),
    if(!communityPublicBrowseQa&&widget.localFeed!=null)widget.localFeed!,
    Expanded(child:widget.nearbyBuilder?.call()??const SizedBox.shrink()),
   ]else Expanded(child:Stack(children:[Positioned.fill(child:RefreshIndicator(onRefresh:store.refresh,child:CustomScrollView(physics:const AlwaysScrollableScrollPhysics(),slivers:[
    SliverToBoxAdapter(child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
     locationRow(),
     Padding(padding:const EdgeInsets.fromLTRB(16,4,16,0),child:TextField(key:const ValueKey('supplier-search'),controller:controller,onChanged:(v)=>setState((){query=v;section='';}),
      decoration:InputDecoration(hintText:'Search products or brands',hintStyle:const TextStyle(fontFamily:'PT Sans',fontWeight:FontWeight.w600),prefixIcon:const Icon(Icons.search_rounded,color:TeyzaDesign.forest),filled:true,fillColor:Colors.white,isDense:true,
       contentPadding:const EdgeInsets.symmetric(vertical:14),border:OutlineInputBorder(borderRadius:BorderRadius.circular(28),borderSide:BorderSide.none),enabledBorder:OutlineInputBorder(borderRadius:BorderRadius.circular(28),borderSide:const BorderSide(color:Color(0xFFE4EAE6))),focusedBorder:OutlineInputBorder(borderRadius:BorderRadius.circular(28),borderSide:const BorderSide(color:TeyzaDesign.forest,width:1.4))))),
     Padding(padding:const EdgeInsets.fromLTRB(14,3,0,4),child:SizedBox(height:44,child:ListView(scrollDirection:Axis.horizontal,children:[
      quickAction('Categories',Icons.grid_view_rounded,(){controller.clear();setState((){query='';category='All';section='';onlySaved=false;});}),
      quickAction(switch(order){'Price: low to high'=>'Price ↑','Price: high to low'=>'Price ↓','Name: A to Z'=>'Name A–Z',_=>'Sort'},Icons.sort_rounded,chooseOrder,key:const ValueKey('supplier-sort'),selected:order!='Featured'),
      quickAction('Saved',onlySaved?Icons.favorite:Icons.favorite_border,()=>setState((){onlySaved=!onlySaved;section='';}),selected:onlySaved),
      if(widget.onServices!=null)quickAction('Services near you',Icons.home_repair_service_outlined,widget.onServices!,key:const ValueKey('shop-business-services-158')),
      if(widget.onBorrow!=null)quickAction('Lend',Icons.key_rounded,widget.onBorrow!),
      if(store.checkoutAvailable&&store.supplierCart!=null)quickAction('My basket',Icons.shopping_bag_outlined,()=>store.openSupplierCart(context)),
     ]))),
     if(active=='All'&&term.isEmpty&&!onlySaved&&recent.isNotEmpty)
       Padding(padding:const EdgeInsets.symmetric(horizontal:14),child:_DiscoveryStrip('Recently viewed',recent,store)),
     if(active=='All'&&term.isEmpty&&!onlySaved)Padding(padding:const EdgeInsets.symmetric(horizontal:14),child:_ShopHero(store:store,items:hero)),
     if(active=='All'&&term.isEmpty&&!onlySaved)Padding(padding:const EdgeInsets.fromLTRB(16,14,16,4),child:Row(children:[
      Expanded(child:_ActionCard(title:'Cash for Goods',subtitle:'Lend or sell nearby',icon:Icons.payments_outlined,tint:const Color(0xFFFFE8D5),ink:const Color(0xFFB44D00),onTap:widget.onBorrow??selectNearby)),
      const SizedBox(width:12),
      Expanded(child:_ActionCard(title:'Lend & Earn',subtitle:'Daily rates nearby',icon:Icons.key_rounded,tint:const Color(0xFFE5F5ED),ink:TeyzaDesign.forest,onTap:widget.onBorrow??selectNearby)),
     ])),
     Padding(padding:const EdgeInsets.fromLTRB(14,11,14,6),child:Row(children:[
      const Expanded(child:Text('Shop your favourite aisles',style:TextStyle(fontSize:19,fontWeight:FontWeight.w800,color:TeyzaDesign.ink))),
      TextButton(onPressed:()=>showModalBottomSheet<void>(context:context,useSafeArea:true,showDragHandle:true,builder:(ctx)=>ListView(children:[
       const Padding(padding:EdgeInsets.all(14),child:Text('All shopping categories',style:TextStyle(fontSize:21,fontWeight:FontWeight.w800))),
       for(final g in categoryCards)ListTile(leading:Icon(g.icon,color:TeyzaDesign.forest),title:Text(g.label),
        trailing:Text('${counts[g.id]??products.length}'),selected:active==g.id,
        onTap:(){Navigator.pop(ctx);chooseAisle(g.id);}),
      ])),child:const Text('See all')),
     ])),
     Padding(padding:const EdgeInsets.only(left:16),child:SizedBox(height:128,child:ListView(scrollDirection:Axis.horizontal,children:[for(final group in categoryCards)aisle(group,examples[group.id],active)]))),
     if(active=='All'&&term.isEmpty&&!onlySaved&&products.isNotEmpty)Padding(padding:const EdgeInsets.fromLTRB(16,12,0,4),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Padding(padding:const EdgeInsets.only(right:16),child:Row(children:[
       const Expanded(child:Text('Best Sellers',style:TextStyle(fontFamily:'PT Sans',fontSize:20,fontWeight:FontWeight.w800,color:TeyzaDesign.ink))),
       TextButton(onPressed:()=>chooseAisle('All'),child:const Text('View all')),
      ])),
      const SizedBox(height:4),
      SizedBox(height:188,child:ListView.separated(scrollDirection:Axis.horizontal,itemCount:products.take(8).length,separatorBuilder:(_,__)=>const SizedBox(width:10),itemBuilder:(_,i){
       final item=products[i];
       return SizedBox(width:138,child:Material(color:Colors.white,borderRadius:BorderRadius.circular(20),clipBehavior:Clip.antiAlias,child:InkWell(onTap:()=>openSupplierOffer(context,store,item),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Expanded(child:Stack(children:[
         Positioned.fill(child:SupplierPhoto(item)),
         Positioned(right:8,bottom:8,child:Material(color:TeyzaDesign.forest,shape:const CircleBorder(),child:InkWell(customBorder:const CircleBorder(),onTap:()=>item.checkoutCandidate?store.addToBasket(context,item):openSupplierOffer(context,store,item),child:const SizedBox(width:34,height:34,child:Icon(Icons.add,color:Colors.white,size:22))))),
        ])),
        Padding(padding:const EdgeInsets.fromLTRB(8,6,8,8),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
         Text(item.title,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontFamily:'PT Sans',fontWeight:FontWeight.w700,fontSize:13)),
         Text(item.priceLabel,style:const TextStyle(fontFamily:'PT Sans',fontWeight:FontWeight.w800,color:TeyzaDesign.forest)),
        ])),
       ]))));
      })),
     ])),
     if(active=='All'&&term.isEmpty&&!onlySaved&&products.isNotEmpty)Padding(padding:const EdgeInsets.fromLTRB(16,8,16,4),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Text(recent.isNotEmpty?'Buy again':'Buy again',style:const TextStyle(fontFamily:'PT Sans',fontSize:20,fontWeight:FontWeight.w800,color:TeyzaDesign.ink)),
      const SizedBox(height:8),
      SizedBox(height:118,child:ListView.separated(scrollDirection:Axis.horizontal,itemCount:(recent.isNotEmpty?recent:products).take(6).length,separatorBuilder:(_,__)=>const SizedBox(width:10),itemBuilder:(_,i){
       final item=(recent.isNotEmpty?recent:products)[i];
       return SizedBox(width:220,child:Material(color:Colors.white,borderRadius:BorderRadius.circular(18),clipBehavior:Clip.antiAlias,child:InkWell(onTap:()=>openSupplierOffer(context,store,item),child:Row(children:[
        SizedBox(width:88,child:SupplierPhoto(item)),
        Expanded(child:Padding(padding:const EdgeInsets.all(8),child:Column(crossAxisAlignment:CrossAxisAlignment.start,mainAxisAlignment:MainAxisAlignment.center,children:[
         Text(item.title,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(fontFamily:'PT Sans',fontWeight:FontWeight.w700)),
         Text(item.priceLabel,style:const TextStyle(fontFamily:'PT Sans',fontWeight:FontWeight.w800,color:TeyzaDesign.forest)),
        ]))),
       ]))));
      })),
      const SizedBox(height:12),
     ])),
     if(sections.length>1)SingleChildScrollView(scrollDirection:Axis.horizontal,
      key:ValueKey('sections-$active'),padding:const EdgeInsets.symmetric(horizontal:14),
      child:Row(children:[
       for(final name in ['',...sectionNames])Padding(padding:const EdgeInsets.only(right:8),
        child:ChoiceChip(key:ValueKey('section-$name'),selected:selectedSection==name,
         label:Text(name.isEmpty?'All (${matching.length})':'$name (${sections[name]})'),
         onSelected:(v)=>setState(()=>section=v?name:''))),
      ])),
     Padding(padding:const EdgeInsets.fromLTRB(14,2,14,5),child:Row(children:[Expanded(child:Text(onlySaved?'Saved products':active=='All'?'Explore products':_labels[active]!,style:const TextStyle(fontSize:20,fontWeight:FontWeight.w800,color:TeyzaDesign.forest))),
      Text(results.length==1?'1 product':'${results.length} products',style:const TextStyle(fontSize:12,color:TeyzaDesign.muted))])),
     if(store.loading)const LinearProgressIndicator(),
     if(results.isEmpty&&!store.loading)Padding(padding:const EdgeInsets.symmetric(horizontal:14,vertical:12),child:Column(children:[
      Text(store.failed?'The supplier catalogue is temporarily unavailable.':all.isEmpty?'Products are being verified for sale. Check back soon.':'No matching products.',textAlign:TextAlign.center),
      TextButton(onPressed:()=>unawaited(store.refresh()),child:const Text('Refresh products')),
      OutlinedButton.icon(onPressed:selectNearby,icon:const Icon(Icons.location_on_outlined),label:const Text('Shop near you')),
     ])),
    ])),
    SliverPadding(padding:EdgeInsets.fromLTRB(14,4,14,(store.checkoutAvailable||widget.basketCount>0)?96:20),sliver:SliverLayoutBuilder(builder:(context,box){
     final columns=box.crossAxisExtent>650?3:box.crossAxisExtent<280||MediaQuery.textScalerOf(context).scale(14)>20?1:2;
     final edge=(box.crossAxisExtent-10*(columns-1))/columns;
     final scaler=MediaQuery.textScalerOf(context);
     final details=16+scaler.scale(14)*2.6+scaler.scale(12)*2.6+
       (scaler.scale(18)*1.4).clamp(44.0,double.infinity)+
       (scaler.scale(14)*1.6+10).clamp(48.0,double.infinity)+8;
     return SliverGrid(delegate:SliverChildBuilderDelegate((_,i)=>_SupplierTile(key:ValueKey('supplier-tile-${displayed[i].id}'),store:store,item:displayed[i]),childCount:displayed.length),
      gridDelegate:SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount:columns,crossAxisSpacing:10,mainAxisSpacing:12,mainAxisExtent:edge+details));
    })),
   ]))),
   Positioned(left:0,right:0,bottom:12,child:ListenableBuilder(listenable:store.supplierCart??store,builder:(_,__){
    final cartCount=store.supplierCart?.count??0;
    final count=cartCount>0?cartCount:widget.basketCount;
    if(count==0)return const SizedBox.shrink();
    final total=store.supplierCart?.approvedSubtotal;
    final noun=count==1?'item':'items';
    final label=total==null?(widget.basketLabel.isEmpty?'Basket · $count $noun':'Basket · $count · ${widget.basketLabel}'):'Basket · $count · ${marketRand(total)}';
    return Center(child:FloatingActionButton.extended(
     heroTag:'nationwide-basket',key:const ValueKey('supplier-floating-basket'),backgroundColor:TeyzaDesign.forest,foregroundColor:Colors.white,
     onPressed:cartCount>0?()=>store.openSupplierCart(context):widget.onBag,
     icon:Badge(label:Text('$count'),child:const Icon(Icons.shopping_cart_outlined)),label:Text(label)));
   })),
   ])),
  ]));
 });
}
class _ActionCard extends StatelessWidget {
 final String title,subtitle;
 final IconData icon;
 final Color tint,ink;
 final VoidCallback onTap;
 const _ActionCard({required this.title,required this.subtitle,required this.icon,required this.tint,required this.ink,required this.onTap});
  @override Widget build(BuildContext context)=>Material(color:Colors.white,elevation:0,borderRadius:BorderRadius.circular(22),child:InkWell(onTap:onTap,borderRadius:BorderRadius.circular(22),child:Ink(
   decoration:BoxDecoration(color:Colors.white,borderRadius:BorderRadius.circular(22),border:Border.all(color:const Color(0xFFE6ECE8)),boxShadow:TeyzaDesign.cardShadows),
   child:Padding(padding:const EdgeInsets.fromLTRB(14,16,14,16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    Container(width:48,height:48,decoration:BoxDecoration(color:tint,shape:BoxShape.circle),child:Icon(icon,color:ink,size:26)),
    const SizedBox(height:12),
    Text(title,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontFamily:'PT Sans',fontWeight:FontWeight.w800,fontSize:16,color:TeyzaDesign.ink)),
    const SizedBox(height:2),
    Text(subtitle,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(fontFamily:'PT Sans',fontSize:13,height:1.25,color:TeyzaDesign.muted)),
   ])))));
}
class _ShopHero extends StatefulWidget {
 final SupplierStore store; final List<SupplierOffer> items;
 const _ShopHero({required this.store,required this.items});
 @override State<_ShopHero> createState()=>_ShopHeroState();
}
class _ShopHeroState extends State<_ShopHero>{
 int active=0;
 @override Widget build(BuildContext context){
  final count=widget.items.isEmpty?1:widget.items.length;
  return Column(children:[
   SizedBox(height:176,child:PageView.builder(key:const ValueKey('shop-featured-banner'),itemCount:count,onPageChanged:(i)=>setState(()=>active=i),itemBuilder:(_,index){
    final item=widget.items.isEmpty?null:widget.items[index];
    return Padding(padding:const EdgeInsets.fromLTRB(16,10,16,0),child:Material(color:Colors.transparent,borderRadius:BorderRadius.circular(24),clipBehavior:Clip.antiAlias,child:InkWell(
     onTap:item==null?()=>unawaited(widget.store.refresh()):()=>openSupplierOffer(context,widget.store,item),
     child:Stack(fit:StackFit.expand,children:[
      if(item==null)const ColoredBox(color:Color(0xFFE7F3EC),child:Center(child:Icon(Icons.shopping_bag_outlined,size:48,color:TeyzaDesign.forest)))
      else ProductImageFrame(image:supplierOfferImage(item),label:item.title,padding:EdgeInsets.zero,fitProduct:true),
      const DecoratedBox(decoration:BoxDecoration(gradient:LinearGradient(begin:Alignment.centerLeft,end:Alignment.centerRight,colors:[Color(0xCC142F29),Color(0x66142F29),Color(0x22142F29)]))),
      Padding(padding:const EdgeInsets.fromLTRB(18,16,18,16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,mainAxisAlignment:MainAxisAlignment.end,children:[
       Text(item==null?'Fresh picks, ready nearby':item.title,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(fontFamily:'PT Sans',color:Colors.white,fontSize:26,height:1.05,fontWeight:FontWeight.w800)),
       const SizedBox(height:10),
       DecoratedBox(decoration:BoxDecoration(color:TeyzaDesign.forest,borderRadius:BorderRadius.circular(22)),
        child:Padding(padding:const EdgeInsets.symmetric(horizontal:14,vertical:8),
         child:Text(item==null?'Refresh':'View product',maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontFamily:'PT Sans',color:Colors.white,fontWeight:FontWeight.w800,fontSize:13)))),
      ])),
     ]))));
   })),
   const SizedBox(height:8),
   Row(mainAxisAlignment:MainAxisAlignment.center,children:[for(var i=0;i<count;i++)Container(width:i==active%count?18:6,height:6,margin:const EdgeInsets.symmetric(horizontal:2),decoration:BoxDecoration(color:i==active%count?TeyzaDesign.forest:TeyzaDesign.border,borderRadius:BorderRadius.circular(4)))]),
  ]);
 }
}
class _DealPhoto extends StatelessWidget{
 final SupplierOffer item;
 const _DealPhoto(this.item);
 @override Widget build(BuildContext context)=>Stack(fit:StackFit.expand,children:[
   SupplierPhoto(item),
   if(item.onSale)Positioned(left:5,top:5,child:DecoratedBox(
    decoration:BoxDecoration(color:TeyzaDesign.forest,borderRadius:BorderRadius.circular(8)),
    child:Padding(padding:const EdgeInsets.symmetric(horizontal:6,vertical:3),
     child:Text('${item.promotion!.percent}% OFF',style:const TextStyle(fontWeight:FontWeight.bold,fontSize:11,color:Colors.white))))),
 ]);
}
class _SupplierTile extends StatelessWidget{
 final SupplierStore store;final SupplierOffer item;
 const _SupplierTile({super.key,required this.store,required this.item});
 @override Widget build(BuildContext context)=>Material(color:Colors.white,elevation:1,shadowColor:const Color(0x24142F29),shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(22),side:const BorderSide(color:Color(0xFFE6ECEA))),clipBehavior:Clip.antiAlias,
  child:InkWell(key:ValueKey('supplier-product-${item.id}'),onTap:()=>openSupplierOffer(context,store,item),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
   AspectRatio(aspectRatio:1,child:Padding(padding:const EdgeInsets.all(6),child:Stack(children:[
    Positioned.fill(child:ClipRRect(borderRadius:BorderRadius.circular(18),child:_DealPhoto(item))),
    Positioned(right:6,bottom:6,child:Material(color:TeyzaDesign.forest,shape:const CircleBorder(),child:InkWell(customBorder:const CircleBorder(),onTap:()=>item.checkoutCandidate?store.addToBasket(context,item):openSupplierOffer(context,store,item),child:const SizedBox(width:34,height:34,child:Icon(Icons.add,color:Colors.white,size:22))))),
   ]))),
   Expanded(child:Padding(padding:const EdgeInsets.all(8),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    SizedBox(height:MediaQuery.textScalerOf(context).scale(14)*2.6,child:Text(item.title,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(height:1.25,fontWeight:FontWeight.w700,fontSize:14))),
    Row(children:[Expanded(child:FittedBox(fit:BoxFit.scaleDown,alignment:Alignment.centerLeft,child:Text(item.priceLabel,maxLines:1,style:const TextStyle(fontSize:18,fontWeight:FontWeight.w800,color:TeyzaDesign.forest)))),
      IconButton(constraints:const BoxConstraints.tightFor(width:40,height:42),padding:EdgeInsets.zero,tooltip:store.saved(item.id)?'Remove saved item':'Save item',onPressed:()=>store.toggle(item.id),icon:Icon(store.saved(item.id)?Icons.favorite:Icons.favorite_border,color:TeyzaDesign.forest))]),
    if(item.onSale)Text('Was ${marketRand(item.regular)}',maxLines:1,style:const TextStyle(fontSize:12,decoration:TextDecoration.lineThrough,color:TeyzaDesign.muted))
    else Text(item.deliveryLabel,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(height:1.25,fontSize:12,color:TeyzaDesign.muted)),
    const Spacer(),
    if(item.checkoutCandidate)SizedBox(width:double.infinity,child:_CheckoutButton(store:store,item:item,compact:true))
    else Padding(padding:const EdgeInsets.symmetric(vertical:7),child:Text(
      item.preview?'Coming soon':item.domestic?'Price check pending':'Estimate only',
      style:const TextStyle(fontSize:12,fontWeight:FontWeight.w700,color:TeyzaDesign.forest))),

   ]))),
  ])));
}
class _CheckoutButton extends StatelessWidget {
 final SupplierStore store;
 final SupplierOffer item;
 final bool compact;
 const _CheckoutButton({super.key,required this.store,required this.item,this.compact=false});
 @override Widget build(BuildContext context)=>ListenableBuilder(
  listenable:Listenable.merge([store,store.supplierCart]),builder:(context,_){
   final configured=store.checkoutApi!=null&&store.supplierCart!=null;
   final signIn=configured&&!store.signedIn;
   final enabled=configured&&item.checkoutCandidate&&item.fresh&&!store.openingCheckout&&
     (!signIn||store.onSignIn!=null);
   final added=store.supplierCart?.items.any((line)=>line.productId==item.id)??false;
   return FilledButton(
    key:ValueKey(compact?'checkout-${item.id}':item.checkoutCandidate&&item.fresh?'supplier-buy-160':'supplier-checkout-unavailable'),
    style:FilledButton.styleFrom(backgroundColor:TeyzaDesign.forest,
     foregroundColor:Colors.white,minimumSize:const Size(0,48),padding:const EdgeInsets.symmetric(horizontal:8),shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(24))),
    onPressed:enabled?()=>store.addToBasket(context,item):null,
    child:Row(mainAxisSize:MainAxisSize.min,children:[
     Icon(added?Icons.check:Icons.add,size:20),
     const SizedBox(width:4),
     Flexible(child:Text(added?(compact?'Added':'Added to basket'):
       compact?'Add':enabled&&signIn?'Sign in to add':'Add to basket',
       maxLines:1,overflow:TextOverflow.ellipsis)),
    ]),
   );
  });
}

class SupplierDetailPage extends StatefulWidget{
 final SupplierStore store;final SupplierOffer item;
 const SupplierDetailPage({super.key,required this.store,required this.item});
 @override State<SupplierDetailPage> createState()=>_SupplierDetailPageState();
}
class _SupplierDetailPageState extends State<SupplierDetailPage>{
 final postcode=TextEditingController();
 bool checking=false,checked=false;
 SupplierOffer? quote,selected;
 @override void dispose(){postcode.dispose();super.dispose();}
 Future<void> check()async{
  FocusScope.of(context).unfocus();
  final code=postcode.text.trim();
  if(!RegExp(r'^\d{4}$').hasMatch(code)){setState((){checked=true;quote=null;});return;}
  setState((){checking=true;checked=false;quote=null;});
  await widget.store.refresh();
  if(!mounted)return;
  if(postcode.text.trim()!=code){setState(()=>checking=false);return;}
  final current=widget.store.items.where((x)=>x.id==(selected??widget.item).id&&x.quoteFor(code)).firstOrNull;
  setState((){checking=false;checked=true;quote=current;});
 }
 @override Widget build(BuildContext context){
  final p=selected??widget.item,q=quote;
  final variants=p.parentGroup==null?<SupplierOffer>[]:widget.store.items.where((x)=>x.parentGroup==p.parentGroup).toList();
  return Scaffold(backgroundColor:const Color(0xFFF6F7F6),appBar:AppBar(backgroundColor:Colors.white,foregroundColor:TeyzaDesign.forest,title:const TeyzaWordmark(width:108)),
   bottomNavigationBar:ListenableBuilder(listenable:Listenable.merge([widget.store,widget.store.supplierCart]),builder:(_,__){
    final store=widget.store;
    final reason=!p.fresh?'Offer expired. Refresh the shop.':
      !p.domestic?'Browse only · Checkout unavailable for this supplier.':
      p.preview?'Coming soon · Price and delivery pending.':
      store.checkoutApi==null||store.supplierCart==null?'Checkout unavailable in this version.':
      store.openingCheckout?'Checking availability…':
      store.signedIn&&!store.checkoutAvailable?'Tap Add to recheck availability.':
      !p.verified?'Price confirmation pending. Browse only.':'Review your basket and request a delivery quote.';
    return SafeArea(top:false,child:Padding(padding:const EdgeInsets.fromLTRB(16,8,16,10),
     child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      Text(reason,textAlign:TextAlign.center,style:const TextStyle(fontSize:13,color:TeyzaDesign.muted)),
      const SizedBox(height:6),_CheckoutButton(key:ValueKey(p.id),store:store,item:p),
      if(store.checkoutAvailable&&(store.supplierCart?.count??0)>0)...[
       const SizedBox(height:6),
       FilledButton.icon(key:const ValueKey('supplier-detail-buy'),
        onPressed:store.openingCheckout?null:()=>store.openSupplierCart(context),
        style:FilledButton.styleFrom(backgroundColor:TeyzaDesign.marketplaceBlue,foregroundColor:Colors.white),
        icon:const Icon(Icons.shopping_cart_outlined),
        label:Text('Basket · ${store.supplierCart!.count} ${store.supplierCart!.count==1?"item":"items"}')),
      ],
     ])));
   }),
   body:ListView(padding:const EdgeInsets.all(16),children:[
    AspectRatio(aspectRatio:1,child:ClipRRect(borderRadius:BorderRadius.circular(17),child:ZoomableProductImage(image:supplierOfferImage(p),label:p.title,fitProduct:true))),
    const SizedBox(height:16),Text(p.title,style:const TextStyle(fontWeight:FontWeight.w800,fontSize:25,color:TeyzaDesign.forest)),
    Text(p.priceLabel,style:const TextStyle(fontWeight:FontWeight.w800,fontSize:28,color:TeyzaDesign.forest)),
    if(p.onSale)Wrap(spacing:12,children:[
      Text('Was ${marketRand(p.regular)}',style:const TextStyle(decoration:TextDecoration.lineThrough,color:TeyzaDesign.muted)),
      Text('Save ${marketRand(p.regular-p.priceCents)} • ${p.promotion!.percent}% off',style:const TextStyle(color:TeyzaDesign.forest,fontWeight:FontWeight.bold))]),
    if(variants.length>1&&variants.any((v)=>v.id==p.id))DropdownButton<String>(isExpanded:true,value:p.id,items:variants.map((v)=>DropdownMenuItem(value:v.id,child:Text(v.title,maxLines:1,overflow:TextOverflow.ellipsis))).toList(),onChanged:(id){if(id!=null)setState((){selected=variants.firstWhere((v)=>v.id==id);checked=false;quote=null;});}),
    const SizedBox(height:12),
    if(p.domestic)Card(child:Padding(padding:const EdgeInsets.all(14),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
     const Text('South African stock',style:TextStyle(fontWeight:FontWeight.bold)),
     Text('Product price: ${marketRand(p.priceCents)}'),
     if(!p.verified)const Text('Price awaiting verification; unavailable for checkout.'),
     const Text('See delivery cost and estimated dates for your address before paying.'),
     const Text('Pricing and delivery are calculated for your exact basket and address. Payment is offered only when the server confirms your quote.'),
    ])))else if(p.merchandiseOnly)Card(child:Padding(padding:const EdgeInsets.all(14),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
     const Text('Product price',style:TextStyle(fontWeight:FontWeight.bold)),
     Text('From ${marketRand(p.priceCents)}'),
     const Text('Delivery is calculated live using your address. You will see the final delivered price and estimated arrival before payment.'),
     if(p.indicative)const Text('This product is not yet available to order.'),
    ])))else if(p.indicative)Card(child:Padding(padding:const EdgeInsets.all(14),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
     const Text('Indicative price only',style:TextStyle(fontWeight:FontWeight.bold)),
     Text('Product estimate: ${marketRand(p.priceCents)}'),
     Text('Freight estimate to ${p.postalCode}: ${marketRand(p.deliveryCents)}'),
     Text('Estimated total before import costs: ${marketRand(p.totalCents)}'),
     Text('Quoted transit: ${p.estimatedDays} days. Processing, duties, VAT and clearance costs are not yet confirmed.'),
     const Text('Not a final checkout quote. No payment is available for this estimate.'),
    ])))else if(p.preview)const Card(child:Padding(padding:EdgeInsets.all(14),child:Text('Coming soon. Pricing and delivery are being confirmed. This product is not yet available to order.')))else Card(child:Padding(padding:const EdgeInsets.all(14),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
     const Row(children:[Icon(Icons.local_shipping_outlined,color:TeyzaDesign.forest),SizedBox(width:8),Text('Delivery',style:TextStyle(fontSize:18,fontWeight:FontWeight.w800))]),
     const SizedBox(height:8),const Text('Enter your South African postcode to check the supplier delivery estimate.'),
     const SizedBox(height:10),
     TextField(key:const ValueKey('supplier-postcode'),controller:postcode,keyboardType:TextInputType.number,maxLength:4,onChanged:(_)=>setState((){checked=false;quote=null;}),
      decoration:const InputDecoration(labelText:'Postcode',prefixIcon:Icon(Icons.location_on_outlined),counterText:'')),
     FilledButton(key:const ValueKey('supplier-check-delivery'),onPressed:checking?null:()=>unawaited(check()),child:Text(checking?'Checking…':'Check delivery')),
     if(checked&&q==null)const Text('No current delivery estimate for this postcode. Please try again later.',style:TextStyle(color:TeyzaDesign.muted)),
     if(q!=null&&q.fresh)...[
      Text('Standard delivery · Estimated ${q.arrivalLabel}',style:const TextStyle(fontWeight:FontWeight.bold)),
      Text('Delivery & import charges: ${marketRand(q.deliveryCents)}'),
      FilledButton.tonal(onPressed:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>SupplierQuotePage(offer:q))),child:const Text('Review order total'))
     ],
    ]))),
    if(p.domestic)_DiscoveryPanel(widget.store,p,key:ValueKey(p.id))else ExpansionTile(title:const Text('Product details'),children:[ListTile(title:Text(_categoryLabel(p)),subtitle:Text(p.category))]),
    ListenableBuilder(listenable:widget.store,builder:(_,__)=>OutlinedButton.icon(onPressed:()=>widget.store.toggle(p.id),icon:Icon(widget.store.saved(p.id)?Icons.favorite:Icons.favorite_border),label:Text(widget.store.saved(p.id)?'Saved':'Save item'))),
   ]));
 }
}
class SupplierQuotePage extends StatelessWidget{
 final SupplierOffer offer;
 const SupplierQuotePage({super.key,required this.offer});
 @override Widget build(BuildContext context)=>(offer.preview||offer.indicative||offer.merchandiseOnly)?Scaffold(appBar:AppBar(title:const Text('Product preview')),body:const Center(child:Text('Checkout unavailable'))):Scaffold(backgroundColor:marketplaceIvory,
  appBar:AppBar(title:const Text('Delivery & checkout'),backgroundColor:TeyzaDesign.forest,foregroundColor:Colors.white),
  body:ListView(padding:const EdgeInsets.all(18),children:[
   ListTile(leading:SizedBox(width:66,height:66,child:ClipRRect(borderRadius:BorderRadius.circular(10),child:SupplierPhoto(offer))),title:Text(offer.title),subtitle:Text(marketRand(offer.priceCents))),
   const SizedBox(height:14),Card(child:ListTile(leading:const Icon(Icons.location_on_outlined),title:const Text('Deliver to postcode'),subtitle:Text(offer.postalCode))),
   Card(color:const Color(0xFFE8EFE0),child:ListTile(leading:const Icon(Icons.local_shipping_outlined),title:const Text('Standard delivery'),subtitle:Text('Estimated ${offer.arrivalLabel}'),trailing:Text(marketRand(offer.deliveryCents)))),
   const SizedBox(height:16),const Text('Order summary',style:TextStyle(fontSize:23,fontWeight:FontWeight.w800,color:TeyzaDesign.forest)),
   ListTile(contentPadding:EdgeInsets.zero,title:const Text('Product'),trailing:Text(marketRand(offer.priceCents))),
   ListTile(contentPadding:EdgeInsets.zero,title:const Text('Delivery & import charges'),trailing:Text(marketRand(offer.deliveryCents))),
   const Divider(),ListTile(contentPadding:EdgeInsets.zero,title:const Text('Estimated total',style:TextStyle(fontWeight:FontWeight.w800)),trailing:Text(marketRand(offer.totalCents),style:const TextStyle(fontSize:23,fontWeight:FontWeight.w800,color:TeyzaDesign.forest))),
   const Text('Estimate only. A confirmed delivery address, final quote and payment service are required before placing an order.'),
   const SizedBox(height:18),const FilledButton(onPressed:null,child:Text('Continue to payment')),
  ]));
}
