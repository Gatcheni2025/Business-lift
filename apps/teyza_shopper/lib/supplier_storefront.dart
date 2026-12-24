import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'live_market_policy.dart';
import 'shopper_design.dart';
import 'vps_supplier_checkout.dart';

const supplierFeedUri = 'https://teyza.co.za/api/supplier-catalogue-v1.json';
const marketplaceIvory = Color(0xFFFCF8F0);
const marketplaceGold = Color(0xFFD6B36A);
String marketRand(int cents) => 'R${(cents / 100).toStringAsFixed(2)}';

/// Only the explicitly published, fresh public projection is accepted.
class SupplierOffer {
 final String id,title,category,imageUrl,postalCode,estimatedDays;
 final int priceCents,deliveryCents;
 final DateTime validUntil;
 final DateTime? estimatedArrivalFrom,estimatedArrivalTo;
 final bool preview,indicative,merchandiseOnly;
 final String? parentGroup;
 const SupplierOffer({required this.id,required this.title,required this.category,
  required this.imageUrl,required this.postalCode,required this.estimatedDays,
  required this.priceCents,required this.deliveryCents,required this.validUntil,this.estimatedArrivalFrom,this.estimatedArrivalTo,this.preview=false,this.indicative=false,this.merchandiseOnly=false,this.parentGroup});
 int get totalCents=>priceCents+deliveryCents;
 bool get fresh=>validUntil.isAfter(DateTime.now().toUtc());
 bool quoteFor(String postcode)=>!preview&&!indicative&&!merchandiseOnly&&fresh&&postcode.trim()==postalCode;
 String get priceLabel=>preview?'Coming soon':merchandiseOnly?'From ${marketRand(priceCents)}':indicative?'Est. ${marketRand(totalCents)}':'Est. ${marketRand(priceCents)}';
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
 String get deliveryLabel=>preview?'Checkout unavailable':merchandiseOnly?'Delivery calculated live':indicative?'Before import costs':'Est. $arrivalLabel · $postalCode';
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
Future<List<SupplierOffer>> fetchSupplierFeed()async{
 final client=http.Client();
 try{
  final request=http.Request('GET',Uri.parse(supplierFeedUri))
   ..followRedirects=false..headers['Accept']='application/json';
  final response=await client.send(request).timeout(const Duration(seconds:12));
  if(response.statusCode!=200)throw StateError('Catalogue unavailable');
  final data=<int>[];
  await for(final part in response.stream.timeout(const Duration(seconds:12))){
   if(data.length+part.length>1024*1024)throw const FormatException('Catalogue too large');
   data.addAll(part);
  }
  return parseSupplierFeed(jsonDecode(utf8.decode(data)));
 }finally{client.close();}
}
typedef SupplierFeedLoader=Future<List<SupplierOffer>> Function();
class SupplierStore extends ChangeNotifier{
 final SupplierFeedLoader loader;
 final VpsSupplierCheckout? checkoutApi;
 final SupplierCart? supplierCart;
 bool checkoutAvailable=false;
 String? _checkoutUid;
 SupplierStore({this.loader=fetchSupplierFeed,this.checkoutApi,this.supplierCart}){
  _checkoutUid=checkoutApi?.session.userId;
  checkoutApi?.session.addListener(_checkoutSessionChanged);
 }
 void _checkoutSessionChanged(){
  final uid=checkoutApi?.session.userId;
  if(uid!=_checkoutUid||checkoutApi?.session.anonymousShopper==true){
   _checkoutUid=uid;checkoutAvailable=false;
   if(!_disposed){notifyListeners();unawaited(_checkCheckout());}
  }
 }
 Future<void> _checkCheckout()async{
  final api=checkoutApi;if(api==null||_disposed)return;
  final uid=api.session.userId,result=await api.available();
  if(!_disposed&&api.session.userId==uid&&checkoutAvailable!=result){checkoutAvailable=result;notifyListeners();}
 }
 void openSupplierCart(BuildContext context){
  final api=checkoutApi,cart=supplierCart;
  if(api==null||cart==null||!checkoutAvailable)return;
  Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>SupplierCheckoutPage(cart:cart,api:api)));
 }
 void addSupplierCart(BuildContext context,SupplierOffer item){
  if(item.preview||item.indicative||!item.fresh||!checkoutAvailable||supplierCart?.add(item.id,item.title)!=true)return;
  openSupplierCart(context);
 }
 List<SupplierOffer> _items=[];
 final _saved=<String>{};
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
   _items=result;_loadedAt=DateTime.now();_expiry?.cancel();
   if(_items.isNotEmpty){
    final now=DateTime.now();
    final until=_items.map((p)=>p.validUntil).reduce((a,b)=>a.isBefore(b)?a:b);
    final delay=until.difference(now);
    _expiry=Timer(delay< const Duration(minutes:15)?(delay.isNegative?Duration.zero:delay):const Duration(minutes:15),(){
     if(!_disposed){_items=[];notifyListeners();}
    });
   }
  }catch(_){if(!_disposed&&request==_serial){_items=[];failed=true;_loadedAt=null;}}
  finally{if(!_disposed&&request==_serial){loading=false;notifyListeners();}}
 }
 @override void dispose(){_disposed=true;_serial++;_expiry?.cancel();checkoutApi?.session.removeListener(_checkoutSessionChanged);supplierCart?.dispose();super.dispose();}
}
String shopGroup(SupplierOffer p){
 final key='${p.category} ${p.title}'.toLowerCase();
 if(RegExp(r'phone|computer|electron|audio|headphone|charger|tech').hasMatch(key))return 'Tech';
 if(RegExp(r'fashion|cloth|apparel|footwear|shoe|bag|watch|jewel').hasMatch(key))return 'Fashion';
 if(RegExp(r'beauty|hair|cosmetic|makeup').hasMatch(key))return 'Beauty';
 if(RegExp(r'home|furniture|decor|lighting|kitchen|storage|garden|appliance').hasMatch(key))return 'Home';
 return 'More';
}
class SupplierPhoto extends StatelessWidget{
 final SupplierOffer item;
 const SupplierPhoto(this.item,{super.key});
 @override Widget build(BuildContext context)=>ColoredBox(color:const Color(0xFFF0EAE0),child:Image.network(
  item.imageUrl,fit:BoxFit.cover,width:double.infinity,height:double.infinity,
  errorBuilder:(_,__,___)=>const Center(child:Icon(Icons.shopping_bag_outlined,color:TeyzaDesign.forest))));
}
class MarketplaceHeader extends StatelessWidget{
 final String location;
 final VoidCallback onLocation,onBag;
 final int basketCount;
 final Widget? search;
 const MarketplaceHeader({super.key,required this.location,required this.onLocation,required this.onBag,this.basketCount=0,this.search});
 @override Widget build(BuildContext context)=>ColoredBox(color:TeyzaDesign.forest,child:Padding(
  padding:const EdgeInsets.fromLTRB(12,4,8,8),child:Column(mainAxisSize:MainAxisSize.min,children:[
   Row(children:[
    const TeyzaWordmark(width:104,darkSurface:true),
    const SizedBox(width:8),
    Expanded(child:InkWell(key:const ValueKey('directory-header-location'),onTap:onLocation,child:Row(children:[
     const Icon(Icons.location_on_outlined,color:Colors.white,size:18),const SizedBox(width:4),
     Expanded(child:Text(location,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(color:Colors.white,fontSize:14,fontWeight:FontWeight.w700))),
     const Icon(Icons.expand_more,color:Colors.white,size:19)
    ]))),
    IconButton(key:const ValueKey('marketplace-bag'),tooltip:'Shopping bag',onPressed:onBag,
     icon:Badge(isLabelVisible:basketCount>0,label:Text('$basketCount'),child:const Icon(Icons.shopping_bag_outlined,color:Colors.white)))
   ]),
   if(search!=null)search!,
  ])));
}
void openSupplierOffer(BuildContext context,SupplierStore store,SupplierOffer item){
 Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>SupplierDetailPage(store:store,item:item)));
}
class SupplierShelf extends StatelessWidget{
 final SupplierStore store;
 final VoidCallback onShop;
 const SupplierShelf({super.key,required this.store,required this.onShop});
 @override Widget build(BuildContext context)=>ListenableBuilder(listenable:store,builder:(_,__) {
  final products=supplierProductCards(store.items).take(6).toList();
  return ColoredBox(color:marketplaceIvory,child:Padding(padding:const EdgeInsets.fromLTRB(12,2,12,5),child:Column(
   crossAxisAlignment:CrossAxisAlignment.start,children:[
    Row(children:[const Expanded(child:Text('Shop nationwide',style:TextStyle(fontSize:18,fontWeight:FontWeight.w800,color:TeyzaDesign.forest),maxLines:1,overflow:TextOverflow.ellipsis)),
     TextButton(key:const ValueKey('home-shop-nationwide'),style:TextButton.styleFrom(foregroundColor:const Color(0xFF795416),visualDensity:VisualDensity.compact),onPressed:onShop,child:const Text('View all ›'))]),
    if(products.isEmpty)Expanded(child:InkWell(onTap:onShop,child:Row(children:[
     const Icon(Icons.shopping_bag_outlined,size:34,color:TeyzaDesign.forest),const SizedBox(width:10),
     Expanded(child:Text(store.loading?'Loading available products…':store.failed?'Catalogue temporarily unavailable. Browse Shop to retry.':'New products are being verified. Explore shopping and local offers.',maxLines:3,overflow:TextOverflow.ellipsis,style:const TextStyle(color:TeyzaDesign.muted,fontSize:12))),
     const Icon(Icons.chevron_right,color:TeyzaDesign.forest),
    ])))else Expanded(child:LayoutBuilder(builder:(_,limits)=>ListView.separated(
     scrollDirection:Axis.horizontal,itemCount:products.length,separatorBuilder:(_,__)=>const SizedBox(width:8),
     itemBuilder:(_,i){final item=products[i];return SizedBox(width:(limits.maxWidth-16)/3,child:InkWell(
      key:ValueKey('home-supplier-${item.id}'),onTap:()=>openSupplierOffer(context,store,item),
      child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
       Expanded(child:ClipRRect(borderRadius:BorderRadius.circular(10),child:SupplierPhoto(item))),
       Text(item.title,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:11,fontWeight:FontWeight.w700)),
       Text(item.priceLabel,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:13,fontWeight:FontWeight.w800,color:TeyzaDesign.forest)),
       if(!item.preview)Text(item.deliveryLabel,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:10,color:TeyzaDesign.muted))
      ])));}))),
   ])));
 });
}
class SupplierShopPage extends StatefulWidget{
 final SupplierStore store;
 final String location;
 final VoidCallback onLocation,onBag,onNearby;
 final int basketCount;
 final VoidCallback? onServices;
 const SupplierShopPage({super.key,required this.store,required this.location,required this.onLocation,required this.onBag,required this.onNearby,this.basketCount=0,this.onServices});
 @override State<SupplierShopPage> createState()=>_SupplierShopPageState();
}
class _SupplierShopPageState extends State<SupplierShopPage>{
 String query='',category='All';
 bool onlySaved=false;
 final controller=TextEditingController();
 @override void initState(){super.initState();WidgetsBinding.instance.addPostFrameCallback((_){if(mounted)unawaited(widget.store.refresh());});}
 @override void dispose(){controller.dispose();super.dispose();}
 @override Widget build(BuildContext context)=>ListenableBuilder(listenable:widget.store,builder:(_,__){
  final store=widget.store,all=store.items;
  final results=supplierProductCards(all.where((p)=>(category=='All'||shopGroup(p)==category)&&
   (!onlySaved||store.saved(p.id))&&'${p.title} ${p.category}'.toLowerCase().contains(query.trim().toLowerCase())));
  final hero=all.firstOrNull;
  return ColoredBox(color:marketplaceIvory,child:Column(children:[
   MarketplaceHeader(location:widget.location,onLocation:widget.onLocation,onBag:widget.onBag,basketCount:widget.basketCount,
    search:TextField(key:const ValueKey('supplier-search'),controller:controller,onChanged:(v)=>setState(()=>query=v),
     decoration:InputDecoration(hintText:'Search products',prefixIcon:const Icon(Icons.search),filled:true,fillColor:marketplaceIvory,isDense:true,
      contentPadding:const EdgeInsets.symmetric(vertical:10),border:OutlineInputBorder(borderRadius:BorderRadius.circular(12),borderSide:BorderSide.none)))),
   Expanded(child:RefreshIndicator(onRefresh:store.refresh,child:CustomScrollView(physics:const AlwaysScrollableScrollPhysics(),slivers:[
    SliverToBoxAdapter(child:Padding(padding:const EdgeInsets.fromLTRB(14,12,14,4),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
     Row(children:[const Expanded(child:Text('Shop',style:TextStyle(fontSize:30,fontWeight:FontWeight.w800,color:TeyzaDesign.forest))),
      FilledButton(style:FilledButton.styleFrom(visualDensity:VisualDensity.compact),onPressed:()=>setState((){category='All';onlySaved=false;}),
       child:const Text('Nationwide')),
      TextButton(key:const ValueKey('shop-nearby'),onPressed:widget.onNearby,child:const Text('Near you'))]),
     Text(store.checkoutAvailable?'Supplier checkout available for eligible priced products':all.any((p)=>p.merchandiseOnly)?'Product prices shown; delivery and final total calculated live.':all.any((p)=>p.indicative)?'Estimated prices include quoted freight, not import charges. No payment yet.':all.any((p)=>p.preview)?'Browse products · supplier checkout is not yet available':'Delivery cost and arrival estimate checked by postcode',style:const TextStyle(fontSize:12,color:TeyzaDesign.muted)),
     if(store.checkoutAvailable&&store.supplierCart!=null)ListenableBuilder(listenable:store.supplierCart!,builder:(_,__)=>OutlinedButton.icon(key:const ValueKey('supplier-bag-160'),onPressed:()=>store.openSupplierCart(context),icon:const Icon(Icons.shopping_bag_outlined),label:Text('Supplier basket (${store.supplierCart!.count})'))),
     if(widget.onServices!=null)OutlinedButton.icon(key:const ValueKey('shop-business-services-158'),onPressed:widget.onServices,icon:const Icon(Icons.home_repair_service_outlined),label:const Text('Services near you')),
     const SizedBox(height:10),
     Material(color:const Color(0xFFEEDDB6),borderRadius:BorderRadius.circular(16),clipBehavior:Clip.antiAlias,child:InkWell(
      onTap:hero==null?()=>unawaited(store.refresh()):()=>openSupplierOffer(context,store,hero),
      child:SizedBox(height:104,child:Row(children:[
       const Expanded(child:Padding(padding:EdgeInsets.all(12),child:Align(alignment:Alignment.centerLeft,
        child:FittedBox(fit:BoxFit.scaleDown,alignment:Alignment.centerLeft,
         child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.start,children:[
          Text('Everyday\nfinds',style:TextStyle(fontSize:23,fontWeight:FontWeight.w800,color:TeyzaDesign.forest)),
          Text('Explore ›',style:TextStyle(color:TeyzaDesign.forest,fontSize:13)),
         ]))))),
       Expanded(child:hero==null?const Center(child:Icon(Icons.shopping_bag_outlined,color:TeyzaDesign.forest,size:52)):SupplierPhoto(hero)),
      ])))),
     const SizedBox(height:10),
     SizedBox(height:94,child:ListView(scrollDirection:Axis.horizontal,children:[
      for(final group in ['All','Tech','Fashion','Home','Beauty','More'])
       Padding(padding:const EdgeInsets.only(right:8),child:InkWell(key:ValueKey('supplier-category-$group'),onTap:()=>setState(()=>category=group),
        child:SizedBox(width:72,child:Column(children:[
         Container(width:54,height:54,decoration:BoxDecoration(shape:BoxShape.circle,color:const Color(0xFFF2E9DA),
          border:Border.all(color:group==category?TeyzaDesign.forest:Colors.transparent,width:2)),clipBehavior:Clip.antiAlias,
          child:all.any((p)=>group=='All'||shopGroup(p)==group)
           ? SupplierPhoto(all.firstWhere((p)=>group=='All'||shopGroup(p)==group)) : Icon(switch(group){'Tech'=>Icons.headphones,'Fashion'=>Icons.checkroom,'Home'=>Icons.chair_outlined,'Beauty'=>Icons.face_retouching_natural,'More'=>Icons.widgets_outlined,_=>Icons.apps},color:TeyzaDesign.forest)),
         const SizedBox(height:3),Flexible(child:FittedBox(fit:BoxFit.scaleDown,child:Text(group,maxLines:1,style:TextStyle(fontSize:12,fontWeight:group==category?FontWeight.w800:FontWeight.w500))))
        ])))),
     ])),
     Row(children:[Expanded(child:Text(onlySaved?'Saved products':'Explore products',style:const TextStyle(fontSize:20,fontWeight:FontWeight.w800,color:TeyzaDesign.forest))),
      IconButton(tooltip:onlySaved?'Show all products':'Show saved products',onPressed:()=>setState(()=>onlySaved=!onlySaved),icon:Icon(onlySaved?Icons.favorite:Icons.favorite_border,color:TeyzaDesign.forest))]),
     if(store.loading)const LinearProgressIndicator(),
     if(results.isEmpty&&!store.loading)Padding(padding:const EdgeInsets.symmetric(vertical:12),child:Column(children:[
      Text(store.failed?'The supplier catalogue is temporarily unavailable.':all.isEmpty?'Products are being verified for sale. Check back soon.':'No matching products.',textAlign:TextAlign.center),
      TextButton(onPressed:()=>unawaited(store.refresh()),child:const Text('Refresh products')),
      OutlinedButton.icon(onPressed:widget.onNearby,icon:const Icon(Icons.location_on_outlined),label:const Text('Shop near you')),
      // Business services has its own consistent entry above the product list.
     ])),
    ]))),
    SliverPadding(padding:const EdgeInsets.fromLTRB(14,4,14,20),sliver:SliverLayoutBuilder(builder:(context,box){
     final columns=box.crossAxisExtent>650?3:box.crossAxisExtent<280||MediaQuery.textScalerOf(context).scale(14)>20?1:2;
     return SliverGrid(delegate:SliverChildBuilderDelegate((_,i)=>_SupplierTile(store:store,item:results[i]),childCount:results.length),
      gridDelegate:SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount:columns,crossAxisSpacing:10,mainAxisSpacing:12,mainAxisExtent:236.0+(MediaQuery.textScalerOf(context).scale(14)-14).clamp(0.0,30.0).toDouble()*4));
    })),
   ])))
  ]));
 });
}
class _SupplierTile extends StatelessWidget{
 final SupplierStore store;final SupplierOffer item;
 const _SupplierTile({required this.store,required this.item});
 @override Widget build(BuildContext context)=>Material(color:Colors.white,borderRadius:BorderRadius.circular(14),clipBehavior:Clip.antiAlias,
  child:InkWell(key:ValueKey('supplier-product-${item.id}'),onTap:()=>openSupplierOffer(context,store,item),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
   Expanded(child:Stack(fit:StackFit.expand,children:[SupplierPhoto(item),
    Positioned(top:2,right:2,child:IconButton(tooltip:store.saved(item.id)?'Remove saved item':'Save item',onPressed:()=>store.toggle(item.id),
     icon:Icon(store.saved(item.id)?Icons.favorite:Icons.favorite_border,color:TeyzaDesign.forest),style:IconButton.styleFrom(backgroundColor:Colors.white))),
   ])),
   Padding(padding:const EdgeInsets.all(8),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    Text(item.title,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(fontWeight:FontWeight.w700,fontSize:14)),
    Row(children:[Expanded(child:Text(item.priceLabel,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:18,fontWeight:FontWeight.w800,color:TeyzaDesign.forest))),
      IconButton(tooltip:'View product',onPressed:()=>openSupplierOffer(context,store,item),icon:const Icon(Icons.arrow_circle_right,color:TeyzaDesign.forest))]),
    Text(item.deliveryLabel,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:12,color:TeyzaDesign.muted)),
   ])),
  ])));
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
  return Scaffold(backgroundColor:marketplaceIvory,appBar:AppBar(backgroundColor:TeyzaDesign.forest,foregroundColor:Colors.white,title:const TeyzaWordmark(width:108,darkSurface:true)),
   body:ListView(padding:const EdgeInsets.all(16),children:[
    AspectRatio(aspectRatio:1.25,child:ClipRRect(borderRadius:BorderRadius.circular(17),child:SupplierPhoto(p))),
    const SizedBox(height:16),Text(p.title,style:const TextStyle(fontWeight:FontWeight.w800,fontSize:25,color:TeyzaDesign.forest)),
    Text(p.priceLabel,style:const TextStyle(fontWeight:FontWeight.w800,fontSize:28,color:TeyzaDesign.forest)),
    if(variants.length>1&&variants.any((v)=>v.id==p.id))DropdownButton<String>(isExpanded:true,value:p.id,items:variants.map((v)=>DropdownMenuItem(value:v.id,child:Text(v.title,maxLines:1,overflow:TextOverflow.ellipsis))).toList(),onChanged:(id){if(id!=null)setState((){selected=variants.firstWhere((v)=>v.id==id);checked=false;quote=null;});}),
    const SizedBox(height:12),
    if(p.merchandiseOnly)Card(child:Padding(padding:const EdgeInsets.all(14),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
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
    ExpansionTile(title:const Text('Product details'),children:[ListTile(title:Text(p.category))]),
    ListenableBuilder(listenable:widget.store,builder:(_,__)=>!p.preview&&!p.indicative&&p.fresh&&widget.store.checkoutAvailable
      ?FilledButton.icon(key:const ValueKey('supplier-buy-160'),onPressed:()=>widget.store.addSupplierCart(context,p),icon:const Icon(Icons.shopping_bag_outlined),label:const Text('Add to supplier basket'))
      :const Padding(padding:EdgeInsets.all(8),child:Text('Supplier orders will open once address-specific fulfilment, returns and payment are confirmed. No payment is taken here.'))),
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
