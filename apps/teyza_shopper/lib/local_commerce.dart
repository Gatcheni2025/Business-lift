// Shopper commerce is separate from business listing approval. Only the
// existing server-published merchant catalogue can supply orderable stock.
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';
import 'nearby_marketplace.dart' show validNearbyPoint,nearbyDistanceKm;
import 'shopper_home.dart' show Shop,Product,ShopProduct,fetchCatalogue,teyzaProductCategory,rand;
import 'shopper_auth.dart';
import 'shop_orders.dart';
import 'vps_commerce_api.dart';
import 'shopper_chat.dart';
import 'shopper_design.dart';
import 'business_registration_link.dart';
import 'sample_storefront.dart';
import 'premium_product_tile.dart';
import 'business_services_page.dart' show businessOfferTerms;
import 'local_market_categories.dart';
import 'shopper_discovery.dart' show OnlineShop;
import 'public_discovery_card.dart';
import 'listing_chat.dart';
import 'shop_directions.dart';


List<Shop> parseVpsCatalogue(List<Map<String,dynamic>> rows){
 final result=<Shop>[],seen=<String>{};
 for(final r in rows){
  final id=r['id'],lat=r['latitude'],lon=r['longitude'],category=r['shopCategory'],commerce=r['commerce'];
  if(r['source']!='vps_commerce_v1'||r['identityVerified']!=true||!vpsCommerceId(id)||!seen.add(id as String)||
   r['name'] is! String||(r['name'] as String).trim().isEmpty||!const ['spaza','variety'].contains(category)||
   lat is! num||lon is! num||!validNearbyPoint(lat.toDouble(),lon.toDouble())||
   commerce is! Map||commerce['onlineOrdersEnabled']!=true||commerce['onlineOrdersReady']!=true||commerce['onlinePaymentsReady'] is! bool||
   r['deliveryFeeCents']!=3700||r['products'] is! List)continue;
  final products=<Product>[],ids=<String>{};
  for(final p in r['products'] as List){
   if(p is! Map<String,dynamic>||!vpsCommerceId(p['id'])||!ids.add(p['id'] as String)||p['name'] is! String||
    (p['name'] as String).trim().isEmpty||p['priceCents'] is! int||(p['priceCents'] as int)<1||
    p['stock'] is! int||(p['stock'] as int)<1||p['inStock']!=true)continue;
   products.add(Product.fromJson(p));
  }
  if(products.isEmpty||(r['pickupEnabled']!=true&&r['deliveryEnabled']!=true))continue;
  final cardReady=commerce['onlinePaymentsReady']==true&&commerce['onlinePaymentsEnabled']==true;
  final cashAccepted=r['cashAccepted']!=false;
  if(!cashAccepted&&!cardReady)continue;
  final public=PublicCardDetails.parse(r);
  result.add(Shop(id,r['name'] as String,(r['area']??'').toString(),public.logoUrl,public.phone,r['pickupEnabled']==true,r['deliveryEnabled']==true,products,
   latitude:lat.toDouble(),longitude:lon.toDouble(),shopCategory:category as String,identityVerified:true,vpsCommerce:true,
   logo:public.logoUrl,businessListingIntroduction:public.aboutBusiness,businessType:(r['businessType']??'').toString(),address:(r['address']??'').toString(),city:(r['city']??'').toString(),
   deliveryFeeCents:3700,onlineOrdersEnabled:true,onlineOrdersReady:true,onlinePaymentsEnabled:cardReady,onlinePaymentsReady:cardReady,
   cashAccepted:cashAccepted,onlinePaymentsReason:cardReady?'':(commerce['onlinePaymentsReason'] is String?commerce['onlinePaymentsReason'] as String:'settlement_pending'),acceptsCard:false,liveChat:r['services'] is Map&&(r['services'] as Map)['liveChat']==true));
 }
 return result;
}

typedef LocalCatalogueLoader=Future<List<Shop>> Function();
typedef LocalDirectoryLoader=Future<List<OnlineShop>> Function(LatLng point,String kind,int radiusKm,String query);
typedef LocalCheckoutOpener=Future<bool?> Function(BuildContext context,Shop shop,List<Map<String,dynamic>> items);
bool localMerchantWithin(Shop shop,LatLng point,int radiusKm){
 final lat=shop.latitude,lon=shop.longitude;
 return shop.identityVerified&&validNearbyPoint(lat,lon)&&lat!=null&&lon!=null&&
   nearbyDistanceKm(point,LatLng(lat,lon))<=radiusKm;
}
List<ShopProduct> localSaleableProducts(Iterable<Shop> shops,LatLng point,int radiusKm){
 final result=<ShopProduct>[],seen=<String>{};
 for(final shop in shops){
  if(!localMerchantWithin(shop,point,radiusKm)||!shop.canShop)continue;
  for(final p in shop.products){
   if(p.id.isNotEmpty&&p.name.trim().isNotEmpty&&p.priceCents>0&&p.inStock&&p.stock>0&&seen.add(shop.id+'/'+p.id))result.add(ShopProduct(shop,p));
  }
 }
 result.sort((a,b){
  final x=nearbyDistanceKm(point,LatLng(a.shop.latitude!,a.shop.longitude!));
  final y=nearbyDistanceKm(point,LatLng(b.shop.latitude!,b.shop.longitude!));
  final d=x.compareTo(y);return d==0?a.product.name.compareTo(b.product.name):d;
 });
 return result;
}
/// Use existing catalogue category names for matching examples to live stock.
String localCatalogueCategory(String value){
 final normalized=teyzaProductCategory(value).trim();
 final key=normalized.toLowerCase();
 const aliases={'groceries':'Pantry','staples':'Pantry','toiletries':'Personal Care',
  'soft drinks':'Drinks','beverages':'Drinks','household goods':'Household'};
 if(aliases.containsKey(key))return aliases[key]!;
 const known=['Fruit & Veg','Dairy & Eggs','Bakery','Meat','Pantry','Tea & Coffee','Drinks','Snacks',
  'Personal Care','Household','Baby Care','General Goods','Stationery','Pet Care'];
 for(final category in known){if(category.toLowerCase()==key)return category;}
 return normalized.isEmpty||key=='all'?'Other':normalized;
}

/// The example catalogue is deliberately never converted into ShopProduct.
/// Every live item consumes one example slot in its own category; no search
/// query or selected tab can make displaced examples reappear.
List<SampleProduct> remainingLocalExamples(Iterable<ShopProduct> live,Iterable<SampleProduct> examples){
 final remaining=examples.toList();
 final counts=<String,int>{};
 String clean(String s)=>s.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]+'),' ').trim();
 bool similar(String a,String b){
  final x=clean(a),y=clean(b);
  return x.length>=3&&y.length>=3&&(' '+x+' ').contains(' '+y+' ')||
   x.length>=3&&y.length>=3&&(' '+y+' ').contains(' '+x+' ');
 }
 for(final item in live){
  final group=localCatalogueCategory(item.product.category);
  final match=remaining.indexWhere((p)=>p.category==group&&similar(p.name,item.product.name));
  if(match>=0)remaining.removeAt(match);
  else counts[group]=(counts[group]??0)+1;
 }
 final skipped=<String,int>{};
 return [for(final example in remaining)
  if((skipped.update(example.category,(n)=>n+1,ifAbsent:()=>1))>(counts[example.category]??0))example];
}

class LocalCommerceBasket extends ChangeNotifier {
 final ShopperSession session;
 late String? _account=_signedUid;
 Shop? shop;
 final quantities=<String,int>{};
 String? get _signedUid=>session.idToken!=null&&!session.anonymousShopper?session.userId:null;
 LocalCommerceBasket(this.session){_account=_signedUid;session.addListener(_accountChanged);}
 void _accountChanged(){
  final next=_signedUid;
  if(_account!=null&&_account!=next)clear();
  _account=next;
 }
 @override void dispose(){session.removeListener(_accountChanged);super.dispose();}
 int get count=>quantities.values.fold(0,(a,b)=>a+b);
 List<Product> get items=>shop?.products.where((p)=>(quantities[p.id]??0)>0).toList()??[];
 int get total=>items.fold(0,(n,p)=>n+p.priceCents*(quantities[p.id]??0));
 void clear(){shop=null;quantities.clear();notifyListeners();}
 bool add(Shop merchant,Product product,{bool replace=false}){
  if(!merchant.canShop||!merchant.products.any((p)=>p.id==product.id&&p.priceCents==product.priceCents&&p.priceCents>0&&p.inStock&&p.stock>0))return false;
  if(shop!=null&&shop!.id!=merchant.id&&count>0&&!replace)return false;
  if(shop?.id!=merchant.id)quantities.clear();
  final n=quantities[product.id]??0;
  if(n>=product.stock)return false;
  shop=merchant;quantities[product.id]=n+1;notifyListeners();return true;
 }
 void remove(String id){
  final n=quantities[id]??0;if(n<=1)quantities.remove(id);else quantities[id]=n-1;
  if(quantities.isEmpty)shop=null;notifyListeners();
 }
 // A changed/removed product, merchant, stock count or price must be reviewed.
 bool reconcile(List<ShopProduct> current){
  if(shop==null)return false;
  final old=shop!,before=Map<String,int>.of(quantities);
  final rows=current.where((e)=>e.shop.id==old.id).toList();
  if(rows.isEmpty){clear();return true;}
  final next=rows.first.shop;bool changed=false;
  for(final id in before.keys){
   final valid=rows.where((e)=>e.product.id==id).toList();
   if(valid.isEmpty){quantities.remove(id);changed=true;continue;}
   final p=valid.first.product,previous=old.products.where((p)=>p.id==id).toList();
   final n=before[id]!;
   if(n>p.stock){quantities[id]=p.stock;changed=true;}
   if(previous.isEmpty||previous.first.priceCents!=p.priceCents)changed=true;
  }
  if(old.pickup!=next.pickup||old.delivery!=next.delivery||old.deliveryFeeCents!=next.deliveryFeeCents||
    old.onlinePaymentsEnabled!=next.onlinePaymentsEnabled||old.onlinePaymentsReady!=next.onlinePaymentsReady)changed=true;
  shop=quantities.isEmpty?null:next;notifyListeners();return changed;
 }
 List<Map<String,dynamic>> orderItems()=>items.map((p)=><String,dynamic>{
  'id':p.id,'name':p.name,'quantity':quantities[p.id]??0,'priceCents':p.priceCents}).toList();
}
class LocalCommercePage extends StatefulWidget {
 final LatLng point;
 final int radiusKm;
 final String area;
 final ShopperSession session;
 final LocalCommerceBasket basket;
 final bool initialCart,preferDelivery;
 final String? merchantId,merchantName;
 final LocalCatalogueLoader? loader;
 final LocalDirectoryLoader? directoryLoader;
 final Future<bool> Function() onSignIn;
 final LocalCheckoutOpener? checkoutOpener;
 const LocalCommercePage({super.key,required this.point,required this.radiusKm,required this.area,required this.session,required this.basket,
  required this.onSignIn,this.initialCart=false,this.preferDelivery=false,this.loader,this.directoryLoader,this.checkoutOpener,this.merchantId,this.merchantName});
 @override State<LocalCommercePage> createState()=>_LocalCommercePageState();
}
class _LocalCommercePageState extends State<LocalCommercePage> {
 late bool cart=widget.initialCart;
 late String? deliveryShop=widget.preferDelivery?widget.basket.shop?.id:null;
 bool get delivering{
  final shop=basket.shop;
  return shop!=null&&shop.delivery&&(!shop.pickup||deliveryShop==shop.id);
 }
 late int radiusKm=widget.radiusKm;
 bool loading=true,working=false,services=false;
 String category='All',marketCategory='All',query='',notice='';
 final directory=<String,OnlineShop>{};
 final loadedDirectoryQueries=<String>{};
 bool directoryLoading=false,directoryIncomplete=false;
 int directoryGeneration=0,visibleBusinessLimit=6;
 String? error;
 List<ShopProduct> products=[];
 List<Shop> merchants=[];
 int generation=0;
 LocalCommerceBasket get basket=>widget.basket;
 bool get signedIn=>widget.session.idToken!=null&&widget.session.userId!=null&&!widget.session.anonymousShopper;
 @override void initState(){super.initState();basket.addListener(changed);unawaited(load());unawaited(loadDirectory(reset:true));}
 @override void dispose(){generation++;directoryGeneration++;basket.removeListener(changed);super.dispose();}
 void changed(){if(mounted)setState((){});}
 Future<bool> load()async{
  final seq=++generation;setState((){loading=true;error=null;});
  try{
   final rows=await (widget.loader?.call()??(teyzaVpsCommerceEnabled?fetchVpsCommerceFeed('catalogue',widget.point,radiusKm).then(parseVpsCatalogue):fetchCatalogue())).timeout(const Duration(seconds:45));
   if(!mounted||seq!=generation)return false;
   final all=localSaleableProducts(rows,widget.point,radiusKm);
   final list=all.where((p)=>widget.merchantId==null||p.shop.id==widget.merchantId).toList();
   final changed=widget.merchantId!=null&&basket.shop!=null&&basket.shop!.id!=widget.merchantId?false:basket.reconcile(all);
   setState((){products=list;merchants=rows.where((s)=>(widget.merchantId==null||s.id==widget.merchantId)&&localMerchantWithin(s,widget.point,radiusKm)).toList();loading=false;
    if(changed)notice='Your basket was updated to current prices and stock. Please review it before checkout.';});
   return !changed;
  }catch(_){if(mounted&&seq==generation)setState((){loading=false;error='Local products could not refresh. Check your connection and try again.';});return false;}
 }
 /// Read-only discovery is separate from orderable stock and checkout.
 Future<void> loadDirectory({bool reset=false})async{
  final loader=widget.directoryLoader;
  if(loader==null||widget.merchantId!=null||cart)return;
  final seq=++directoryGeneration,areaRadius=radiusKm;
  final selected=marketCategory;
  final groups=services?serviceMarketCategories:shoppingMarketCategories;
  final terms=groups.where((g)=>g.label==selected).expand((g)=>g.terms.take(2)).toList();
  if(reset){directory.clear();loadedDirectoryQueries.clear();}
  final requests=<(String,String)>[
   for(final k in ['variety','spaza','wholesale']) (k,''),
   if(selected!='All')for(final q in terms)(selected=='Wholesale'?'wholesale':'variety',q),
   if(selected=='Groceries')for(final q in terms)('spaza',q),
  ];
  final pending=requests.where((r)=>!loadedDirectoryQueries.contains(r.$1+'/'+r.$2)).toList();
  if(pending.isEmpty){if(mounted)setState(()=>directoryLoading=false);return;}
  setState((){directoryLoading=true;directoryIncomplete=false;});
  bool incomplete=false;
  for(final request in pending){
   if(!mounted||seq!=directoryGeneration)return;
   try{
    final rows=await loader(widget.point,request.$1,areaRadius,request.$2).timeout(const Duration(seconds:25));
    if(!mounted||seq!=directoryGeneration)return;
    for(final r in rows){
     if(r.id.trim().isEmpty||r.name.trim().isEmpty||
       !(r.origin=='overture_maps'||r.origin=='teyza_verified'&&r.verifiedListing)||
       !validNearbyPoint(r.lat,r.lng)||nearbyDistanceKm(widget.point,LatLng(r.lat!,r.lng!))>areaRadius)continue;
     if(r.verifiedListing&&r.origin=='teyza_verified'&&r.placeId.isNotEmpty)directory.remove(r.placeId);
     if(r.origin=='overture_maps'&&directory.values.any((v)=>v.origin=='teyza_verified'&&v.verifiedListing&&v.placeId==r.id))continue;
     directory[r.id]=r;
    }
    loadedDirectoryQueries.add(request.$1+'/'+request.$2);
   }catch(_){incomplete=true;}
   if(mounted&&seq==directoryGeneration)setState(()=>directoryIncomplete=incomplete);
  }
  if(mounted&&seq==directoryGeneration)setState(()=>directoryLoading=false);
 }
 void selectMarket(String value){
  if(marketCategory==value)return;
  setState((){marketCategory=value;category='All';visibleBusinessLimit=6;});
  unawaited(loadDirectory());
 }
 void expandSearch(){
  setState(()=>radiusKm=10);
  unawaited(load());unawaited(loadDirectory(reset:true));
 }
 String? businessGroup(OnlineShop item)=>localDirectoryMarketGroup(
  services:services,shopCategory:item.shopCategory,businessType:item.businessType,types:item.types,name:item.name);
 bool businessMatches(OnlineShop item){
  final group=businessGroup(item);
  return group!=null&&(marketCategory=='All'||group==marketCategory)&&
   matches(item.name+' '+group+' '+item.address+' '+item.types.join(' '));
 }
 List<OnlineShop> get nearbyBusinesses{
  final rows=directory.values.where(businessMatches).toList();
  rows.sort((a,b){
   final d=nearbyDistanceKm(widget.point,LatLng(a.lat!,a.lng!)).compareTo(nearbyDistanceKm(widget.point,LatLng(b.lat!,b.lng!)));
   return d==0?a.name.compareTo(b.name):d;
  });
  return rows;
 }
 Future<void> buy(ShopProduct e)async{
  if(working||loading||error!=null||!products.contains(e))return;
  bool replace=false;
  if(basket.shop!=null&&basket.shop!.id!=e.shop.id&&basket.count>0){
   replace=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Start a new basket?'),
    content:Text('Your basket has items from '+basket.shop!.name+'. Orders are placed with one shop at a time.'),
    actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Keep basket')),
      FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Start new basket'))]))??false;
   if(!mounted||!replace)return;
  }
  if(!mounted||loading||error!=null||working||!products.contains(e)||!basket.add(e.shop,e.product,replace:replace))return;
  setState((){notice='Added to your basket';});
 }
 Future<void> checkout()async{
  if(working||loading||error!=null||basket.count==0||(widget.merchantId!=null&&basket.shop?.id!=widget.merchantId))return;
  setState(()=>working=true);
  try{
   if(!signedIn){if(!await widget.onSignIn()||!mounted||!signedIn)return;}
   final uid=widget.session.userId;
   if(!await load()||!mounted||uid!=widget.session.userId||!signedIn||basket.count==0)return;
   final shop=basket.shop!;
   if(!shop.canShop)return;
   final items=basket.orderItems();
   final open=widget.checkoutOpener;
   final result=open!=null?await open(context,shop,items):
     await Navigator.of(context).push<bool>(MaterialPageRoute(builder:(_)=>ShopperCheckoutPage(
      session:widget.session,shopId:shop.id,shopName:shop.name,items:items,
      api:shop.vpsCommerce?VpsCommerceApi(widget.session):null,
      preferDelivery:delivering,
      delivery:shop.delivery,collection:shop.pickup,deliveryFeeCents:shop.deliveryFeeCents,acceptsCard:shop.acceptsCard==true,cashAccepted:shop.cashAccepted,
      onlineOrdersEnabled:shop.onlineOrdersEnabled&&shop.onlineOrdersReady,
      onlinePaymentsEnabled:shop.onlinePaymentsEnabled,onlinePaymentsReady:shop.onlinePaymentsReady,onlinePaymentsReason:shop.onlinePaymentsReason,
      cashDiscountPercent:shop.cashDiscountPercent,savedPhone:widget.session.phoneNumber??'')));
   if(mounted&&result==true&&uid==widget.session.userId){basket.clear();setState(()=>notice='Order submitted. Check My orders for confirmation.');}
  }finally{if(mounted)setState(()=>working=false);}
 }
 Future<void> enquire(Shop shop,Map<String,dynamic> offer)async{
  if(working||!shop.identityVerified)return;
  if(!signedIn&&(!await widget.onSignIn()||!mounted||!signedIn))return;
  if(!mounted)return;
  Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>ShopperChatPage(session:widget.session,
   api:shop.vpsCommerce?VpsCommerceApi(widget.session):null,initialShop:ShopperConversation(shop.id,shop.name),initialMessage:'Hi, please confirm availability and a quote for '+(offer['name']??'this service').toString()+'.')));
 }
 List<SampleProduct> get catalogueExamples=>widget.merchantId==null&&!services&&!loading&&error==null?
   remainingLocalExamples(products,sampleMarketCatalogue.products):const [];
 bool productMarketMatches(String value)=>marketCategory=='All'||localShoppingGroup(value)==marketCategory;
 List<String> get categories{
  if(services)return ['All',...serviceMarketCategories.map((g)=>g.label)];
  final live=(loading||error!=null?<ShopProduct>[]:products).where((p)=>productMarketMatches(p.product.category)).map((p)=>localCatalogueCategory(p.product.category)).toSet().toList()..sort();
  final examples=catalogueExamples.where((p)=>productMarketMatches(p.category)).map((p)=>p.category).where((g)=>!live.contains(g)).toSet().toList()..sort();
  return ['All',...live,...examples];
 }
 List<LocalMarketCategory> get marketGroups=>services?serviceMarketCategories:shoppingMarketCategories;
 Widget categoryIcon(String label){
  for(final g in marketGroups){if(g.label==label)return Icon(g.icon,color:TeyzaDesign.forest,size:30);}
  return const Icon(Icons.grid_view_rounded,color:TeyzaDesign.forest);
 }
 Future<void> chooseCategory()async{
  final chosen=await showModalBottomSheet<String>(context:context,useSafeArea:true,isScrollControlled:true,showDragHandle:true,
   builder:(ctx)=>FractionallySizedBox(heightFactor:.82,child:Column(children:[
    Padding(padding:const EdgeInsets.symmetric(horizontal:16,vertical:8),child:Row(children:[
     Expanded(child:Text(services?'All service categories':'All shopping categories',style:Theme.of(ctx).textTheme.titleLarge)),
     IconButton(onPressed:()=>Navigator.pop(ctx),icon:const Icon(Icons.close),tooltip:'Close categories')])),
    Expanded(child:GridView.builder(padding:const EdgeInsets.all(12),
     gridDelegate:const SliverGridDelegateWithMaxCrossAxisExtent(maxCrossAxisExtent:170,mainAxisExtent:96,crossAxisSpacing:8,mainAxisSpacing:8),
     itemCount:marketGroups.length+1,itemBuilder:(_,i){
      final label=i==0?'All':marketGroups[i-1].label;
      return Card(margin:EdgeInsets.zero,color:label==marketCategory?const Color(0xFFEAF4F2):Colors.white,child:InkWell(
       key:ValueKey('all-market-category-'+label),onTap:()=>Navigator.pop(ctx,label),
       child:Padding(padding:const EdgeInsets.all(6),child:Column(mainAxisAlignment:MainAxisAlignment.center,children:[
        categoryIcon(label),const SizedBox(height:4),Text(label,textAlign:TextAlign.center,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:11,fontWeight:FontWeight.w700)),
       ]))));
     })),
   ])));
  if(mounted&&chosen!=null)selectMarket(chosen);
 }
 bool matches(String value)=>value.toLowerCase().contains(query.trim().toLowerCase());
 Widget productImage(Product p)=>PremiumPublishedProductImage(p.picture);
 Widget productRow(ShopProduct e){
  final p=e.product;
  return PremiumProductTile(key:ValueKey('local-product-'+e.shop.id+'-'+p.id),
   name:p.name,subtitle:e.shop.name,price:rand(p.priceCents),image:productImage(p),
   buyKey:ValueKey('local-buy-'+e.shop.id+'-'+p.id),onBuy:working?null:()=>buy(e));
 }
 Widget exampleTile(SampleProduct example){
  void preview()=>unawaited(openSampleStorefront(context,onRegister:()=>unawaited(openLocalMerchantRegistration(context))));
  return PremiumProductTile(key:ValueKey('local-example-'+example.name),
   name:example.name,subtitle:example.detail,price:example.price,image:SampleProductImage(example),
   example:true,buyKey:ValueKey('local-example-buy-'+example.name),onView:preview);
 }
 Widget emptyNearby(){
  final sample=services?sampleLaundry:sampleStorefront;
  void register()=>unawaited(openLocalMerchantRegistration(context));
  void preview()=>unawaited(openSampleStorefront(context,onRegister:register,services:services));
  return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
   Card(color:const Color(0xFFEAF4F2),elevation:0,child:Padding(padding:const EdgeInsets.all(10),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    Row(children:[Icon(services?Icons.home_repair_service_outlined:Icons.shopping_basket_outlined,size:32,color:const Color(0xFF0D5456)),const SizedBox(width:8),
      Expanded(child:Text(marketCategory!='All'?'Explore $marketCategory':services?'Discover more local services':'No products on sale near you',key:const ValueKey('local-products-empty'),style:const TextStyle(fontSize:16,fontWeight:FontWeight.w800)))]),
    Text(marketCategory=='All'?'No live ${services?'service offers':'products'} within $radiusKm km.':'No published ${services?'service offers':'products'} in $marketCategory within $radiusKm km.',style:const TextStyle(fontSize:12)),
    if(widget.merchantId==null&&radiusKm<10)FilledButton(key:const ValueKey('local-expand-10km'),onPressed:expandSearch,child:const Text('Expand search to 10 km')),
   ]))),
   if(services&&(marketCategory=='All'||marketCategory=='Laundry & dry cleaning')&&query.trim().isEmpty)...[
    const SizedBox(height:6),Row(children:[Expanded(child:Text(sample.name,style:const TextStyle(fontSize:16,fontWeight:FontWeight.w800))),
     TextButton(onPressed:preview,child:const Text('View business'))]),
    const Text('Unverified · Illustrative catalogue · View only',style:TextStyle(fontSize:11,color:TeyzaDesign.muted)),
    const SizedBox(height:6),SampleCatalogueGrid(store:sample,limit:6,onPreview:(_)=>preview()),
   ],
  ]);
 }
 Widget directoryCard(OnlineShop item){
  final verified=item.origin=='teyza_verified'&&item.verifiedListing;
  final label=businessGroup(item)??'Local business';
  final distance=nearbyDistanceKm(widget.point,LatLng(item.lat!,item.lng!)).toStringAsFixed(1);
  final address=verifiedPublicAddress(item.address,[item.area]);
  void open(){
   showModalBottomSheet<void>(context:context,useSafeArea:true,isScrollControlled:true,showDragHandle:true,
    builder:(ctx)=>SingleChildScrollView(padding:const EdgeInsets.all(18),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
     Text(item.name,style:Theme.of(ctx).textTheme.headlineSmall),Text(label),
     Text(verified?'Teyza Verified':'Not yet verified by Teyza'),Text(address),Text('$distance km away'),
     const SizedBox(height:12),const Text('No published prices available. Confirm prices and availability directly with the business.'),
     Wrap(spacing:8,children:[
      OutlinedButton.icon(onPressed:businessChatAction(ctx,verified:verified,onChat:ListingChat.forBusiness(context,item.id,item.name)),icon:const Icon(Icons.chat_bubble_outline),label:const Text('Chat')),
      OutlinedButton.icon(onPressed:businessCallAction(ctx,verified:verified,phone:verified?item.publicDetails.phone:''),icon:const Icon(Icons.call_outlined),label:const Text('Call')),
      OutlinedButton.icon(onPressed:(){
       final uri=shopDirectionsUri(name:item.name,address:item.address,latitude:item.lat!,longitude:item.lng!);
       if(uri!=null)unawaited(openPublicContact(ctx,uri));
      },icon:const Icon(Icons.directions_outlined),label:const Text('Directions')),
     ]),
    ])));
  }
  return Column(key:ValueKey('local-directory-'+item.id),crossAxisAlignment:CrossAxisAlignment.stretch,children:[
   PublicDiscoveryCard(name:item.name,description:label,location:'$distance km · $address',verified:verified,compact:true,
    details:verified?item.publicDetails:const PublicCardDetails(),onOpen:open,artwork:categoryIcon(label),
    onChat:ListingChat.forBusiness(context,item.id,item.name)),
   Padding(padding:const EdgeInsets.fromLTRB(12,0,12,12),child:Text(verified?'Request a quote · Price not published':'Price not published',style:const TextStyle(fontSize:12,fontWeight:FontWeight.w700,color:TeyzaDesign.muted))),
  ]);
 }
 Widget registrationPromotion()=>Card(color:const Color(0xFFEAF4F2),elevation:0,
  child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    const Row(children:[Icon(Icons.storefront,color:Color(0xFF0D5456)),SizedBox(width:7),Expanded(child:Text('Own a local business?',style:TextStyle(fontWeight:FontWeight.w800)))]),
    const Text('Register for R0. After approval, Listing costs R59 a month. Business Plus includes selling for R59 in month one, then R99 a month.'),
    OutlinedButton(key:const ValueKey('local-register-business'),onPressed:()=>unawaited(openLocalMerchantRegistration(context)),child:const Text('Register your business →')),
    const Text('Subject to eligibility, approval and voucher redemption.',style:TextStyle(fontSize:11)),
  ])));
 Widget catalogue(){
  final groups=categories;
  final active=groups.contains(category)?category:'All';
  final available=(loading||error!=null?<ShopProduct>[]:products).where((e)=>productMarketMatches(e.product.category)&&(active=='All'||localCatalogueCategory(e.product.category)==active)&&
    matches(e.product.name+' '+e.shop.name+' '+localCatalogueCategory(e.product.category)+' '+localShoppingGroup(e.product.category))).toList();
  final examples=catalogueExamples.where((p)=>productMarketMatches(p.category)&&(active=='All'||p.category==active)&&
    matches(p.name+' '+p.detail+' '+p.category+' '+localShoppingGroup(p.category))).toList();
  final offers=<(Shop,Map<String,dynamic>)>[for(final s in (loading||error!=null?<Shop>[]:merchants))for(final e in s.serviceHighlights)
    if(e['kind']!='product'&&e['name'] is String&&(e['name'] as String).trim().isNotEmpty&&
      (marketCategory=='All'||localServiceGroup((e['type']??'').toString(),name:e['name'] as String)==marketCategory)&&
      matches(e['name'].toString()+' '+s.name+' '+(e['type']??'').toString()))(s,e)];
  final businesses=nearbyBusinesses.where((b)=>!(services?offers.any((o)=>o.$1.id==b.id):available.any((p)=>p.shop.id==b.id))).toList();
  Widget? categoryArtwork(String group){
   if(services)return group=='All'?const Icon(Icons.grid_view_rounded,color:TeyzaDesign.forest):const Icon(Icons.home_repair_service_outlined,color:TeyzaDesign.forest);
   for(final item in products){if(localCatalogueCategory(item.product.category)==group)return productImage(item.product);}
   for(final example in catalogueExamples){if(example.category==group)return SampleProductImage(example);}
   return null;
  }
  return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
   Text(widget.merchantName==null?'Discover '+(services?'services':'products')+' within '+radiusKm.toString()+' km':widget.merchantName!,
    style:Theme.of(context).textTheme.titleMedium),
   const SizedBox(height:8),
   TextField(onChanged:(v)=>setState(()=>query=v),decoration:InputDecoration(
    prefixIcon:const Icon(Icons.search),hintText:services?'Search local services':'Search products')),
   const SizedBox(height:12),
   SegmentedButton<bool>(segments:const [ButtonSegment(value:false,label:Text('Products'),icon:Icon(Icons.shopping_bag_outlined)),
    ButtonSegment(value:true,label:Text('Services'),icon:Icon(Icons.home_repair_service_outlined))],selected:{services},onSelectionChanged:(v){setState((){services=v.first;marketCategory='All';category='All';visibleBusinessLimit=6;});unawaited(loadDirectory());}),
   const SizedBox(height:12),
   Row(children:[
    const Expanded(child:Text('Categories',style:TextStyle(fontSize:18,fontWeight:FontWeight.w800))),
    if(widget.merchantId==null)TextButton(key:const ValueKey('market-all-categories'),onPressed:chooseCategory,child:const Text('See all')),
   ]),
   const SizedBox(height:8),
   if(widget.merchantId==null)PremiumProductCategories(
    keyPrefix:'market-category-',categories:['All',...marketGroups.map((g)=>g.label)],selected:marketCategory,
    onSelect:selectMarket,artwork:categoryIcon),
   if(!services&&groups.length>1)...[
    if(widget.merchantId==null)Padding(padding:const EdgeInsets.only(top:12,bottom:6),child:Text(marketCategory=='All'?'Popular product types':marketCategory+' · Product types',style:const TextStyle(fontWeight:FontWeight.w700))),
    PremiumProductCategories(categories:groups,selected:active,onSelect:(g)=>setState(()=>category=g),artwork:categoryArtwork),
   ],
   const SizedBox(height:14),
   if(!services&&examples.isNotEmpty)const Padding(padding:EdgeInsets.only(bottom:10),
    child:Text('Live local stock comes first. Example products and prices are illustrative and cannot be purchased.',
     key:ValueKey('local-example-disclosure'),style:TextStyle(fontSize:12,color:TeyzaDesign.muted))),
   if(!services&&available.isEmpty&&!loading&&error==null&&widget.merchantId==null&&query.trim().isEmpty&&active=='All')emptyNearby(),
   if(!services&&products.isEmpty&&!loading&&error==null&&widget.merchantId!=null)const Padding(padding:EdgeInsets.symmetric(vertical:25),
    child:Text('No products on sale at this business',key:ValueKey('local-products-empty'),textAlign:TextAlign.center)),
   if(!services&&available.isEmpty&&examples.isEmpty&&products.isNotEmpty)const Text('No products match this category or search.'),
   if(!services&&available.isEmpty&&examples.isEmpty&&products.isEmpty&&query.trim().isNotEmpty)const Text('No products match this category or search.'),
   if(services&&offers.isNotEmpty)...[
    const Text('Published service offers',style:TextStyle(fontSize:19,fontWeight:FontWeight.w900)),
    for(final offer in offers)Card(key:ValueKey('local-service-'+offer.$1.id+'-'+offer.$2['name'].toString()),child:ListTile(title:Text(offer.$2['name'].toString()),
      subtitle:Text(offer.$1.name+'\n'+businessOfferTerms(offer.$2)),
      trailing:OutlinedButton(onPressed:working?null:()=>enquire(offer.$1,offer.$2),child:const Text('Enquire')))),
   ],
   if(widget.merchantId==null&&widget.directoryLoader!=null)...[
    if(directoryLoading)const LinearProgressIndicator(),
    if(directoryIncomplete)const Text('Some directory results are unavailable. Refresh to try again.'),
    if(businesses.isNotEmpty)...[
     const SizedBox(height:8),Text(services?'Nearby service providers':'Nearby shops & businesses',style:const TextStyle(fontSize:19,fontWeight:FontWeight.w900)),
     const Text('Directory listings do not guarantee availability or prices.',style:TextStyle(fontSize:12,color:TeyzaDesign.muted)),
     for(final item in businesses.take(visibleBusinessLimit))directoryCard(item),
     if(businesses.length>visibleBusinessLimit)TextButton(onPressed:()=>setState(()=>visibleBusinessLimit+=12),child:const Text('Show more businesses')),
    ],
    if(!directoryLoading&&businesses.isEmpty&&(services?offers.isEmpty:available.isEmpty)&&marketCategory!='All')Text('No matching businesses found within $radiusKm km.'),
   ],
   if(services&&offers.isEmpty&&!loading&&error==null)(widget.merchantId==null?emptyNearby():const Text('No published services match this area and category.')),
   if(!services)for(final g in groups.where((g)=>g!='All'&&(active=='All'||active==g)))...[
    if(available.any((e)=>localCatalogueCategory(e.product.category)==g)||examples.any((p)=>p.category==g))...[
     Padding(padding:const EdgeInsets.fromLTRB(1,8,1,10),child:Text(g,style:const TextStyle(fontSize:19,fontWeight:FontWeight.w900))),
     PremiumProductGrid(key:ValueKey('local-grid-'+g),children:[
      for(final e in available.where((e)=>localCatalogueCategory(e.product.category)==g))productRow(e),
      for(final p in examples.where((p)=>p.category==g))exampleTile(p),
     ]),
     const SizedBox(height:12),
    ],
   ],
   if(widget.merchantId==null&&!loading&&error==null&&(services?offers.isEmpty:available.isEmpty))registrationPromotion(),
  ]);
 }
 Widget _fulfilment(bool delivery,String title,String subtitle){
  final selected=delivering==delivery;
  return Padding(padding:const EdgeInsets.only(top:8),child:Material(
    color:selected?const Color(0xffe4f4ec):Colors.white,
    shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(16),side:BorderSide(color:selected?TeyzaDesign.forest:TeyzaDesign.border)),
    child:ListTile(key:ValueKey(delivery?'basket-delivery':'basket-collection'),
      selected:selected,leading:Icon(delivery?Icons.local_shipping_outlined:Icons.storefront_outlined),
      title:Text(title,style:const TextStyle(fontWeight:FontWeight.bold)),subtitle:Text(subtitle),
      trailing:Icon(selected?Icons.check_circle:Icons.radio_button_off,color:selected?TeyzaDesign.forest:TeyzaDesign.muted),
      onTap:loading||working?null:()=>setState(()=>deliveryShop=delivery?basket.shop!.id:null))));
 }
 Widget cartPage()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
  if(basket.shop!=null)Text(basket.shop!.name,style:Theme.of(context).textTheme.headlineSmall),
  if(basket.count==0)const Padding(padding:EdgeInsets.all(20),child:Text('Your basket is empty.')),
  for(final p in basket.items)Card(child:ListTile(title:Text(p.name),subtitle:Text(rand(p.priceCents)+' × '+(basket.quantities[p.id]??0).toString()),
    trailing:Row(mainAxisSize:MainAxisSize.min,children:[
      IconButton(tooltip:'Remove one '+p.name,onPressed:working?null:()=>basket.remove(p.id),icon:const Icon(Icons.remove_circle_outline)),
      IconButton(tooltip:'Add one '+p.name,onPressed:working||loading||error!=null||(basket.quantities[p.id]??0)>=p.stock?null:()=>basket.add(basket.shop!,p),icon:const Icon(Icons.add_circle_outline))
    ]))),
  if(basket.count>0)...[
   Text('Subtotal '+rand(basket.total),style:Theme.of(context).textTheme.titleLarge),
   if(basket.shop!.delivery||basket.shop!.pickup)...[
    const SizedBox(height:20),
    const Text('How would you like your order?',style:TextStyle(fontSize:17,fontWeight:FontWeight.bold)),
    if(basket.shop!.delivery)
     _fulfilment(true,'Delivery · '+rand(basket.shop!.deliveryFeeCents),'Confirm your address at checkout to check the delivery area.'),
    if(basket.shop!.pickup)
     _fulfilment(false,'Free collection','Collect from '+basket.shop!.name+' when your order is ready.'),
   ],
   const SizedBox(height:12),
   if(delivering)...[
    Text('Estimated total '+rand(basket.total+basket.shop!.deliveryFeeCents),
     key:const ValueKey('delivery-estimate'),style:Theme.of(context).textTheme.titleLarge),
    const SizedBox(height:4),
   ],
   const Text('Checkout confirms stock, prices and the final total.'),
   const SizedBox(height:12),FilledButton.icon(key:const ValueKey('local-basket-checkout'),onPressed:working||loading||error!=null?null:checkout,
     icon:const Icon(Icons.lock_outline),label:const Text('Continue to checkout')),
  ],
  TextButton(onPressed:working?null:(){if(widget.initialCart&&Navigator.of(context).canPop()){Navigator.of(context).pop();}else{setState(()=>cart=false);}},child:const Text('Continue shopping')),
 ]);
 @override Widget build(BuildContext context)=>Scaffold(
  backgroundColor:const Color(0xFFFCFDFC),
  appBar:AppBar(backgroundColor:const Color(0xFF0D5456),foregroundColor:Colors.white,title:Text(cart?'Your basket':widget.merchantName??'Products near you'),actions:[
   IconButton(tooltip:'Refresh products',onPressed:loading||working?null:(){unawaited(load());unawaited(loadDirectory(reset:true));},icon:const Icon(Icons.refresh)),
  ]),
  floatingActionButton:!cart&&basket.count>0&&(widget.merchantId==null||basket.shop?.id==widget.merchantId)?FloatingActionButton.extended(
   key:const ValueKey('local-cart-open'),onPressed:working?null:()=>setState(()=>cart=true),
   icon:const Icon(Icons.shopping_cart_outlined),label:Text('View basket · '+basket.count.toString()+' · '+rand(basket.total))):null,
  body:SafeArea(child:ListView(padding:EdgeInsets.fromLTRB(12,8,12,!cart&&basket.count>0?100:12),children:[
   if(loading||working)const LinearProgressIndicator(),
   if(error!=null)Card(child:ListTile(title:Text(error!),trailing:TextButton(onPressed:working?null:()=>unawaited(load()),child:const Text('Retry')))),
   if(notice.isNotEmpty)Padding(padding:const EdgeInsets.symmetric(vertical:8),child:Text(notice)),
   if(cart)cartPage()else catalogue(),
  ])));
}
