import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/nearby_marketplace.dart';
import 'package:teyza_shopper/supplier_storefront.dart';
import 'package:teyza_shopper/premium_discovery_ui.dart';

final id=List.filled(64,'a').join();
Map<String,dynamic> envelope(DateTime now,{Map<String,dynamic> overrides=const {}})=> {
 'schema':1,'scope':'public_supplier_catalogue','generatedAt':now.toIso8601String(),
 'publicationAllowed':true,'orderable':false,'entries':[
  {'id':id,'title':'Phone stand','category':'Phone accessories','source':'approved_supplier',
   'imageUrl':'https://teyza.co.za/supplier-catalogue-images/$id.jpg',
   'currency':'ZAR','priceCents':12900,'deliveryCents':5900,'totalCents':18800,
   'postalCode':'4001','estimatedDays':'7-13','quantity':1,'published':true,'orderable':false,
   'validUntil':now.add(const Duration(minutes:10)).toIso8601String(),...overrides}
 ]
};
void main(){
 testWidgets('Coming soon preview has no price, delivery quote or payment action',(t)async{
  t.view.physicalSize=const Size(390,820);
  t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
  final now=DateTime.now().toUtc();
  final preview={'id':id,'title':'Phone stand','category':'Phone accessories','source':'approved_supplier_preview',
   'imageUrl':'https://teyza.co.za/supplier-catalogue-images/$id.jpg','published':true,'orderable':false,
   'validUntil':now.add(const Duration(minutes:10)).toIso8601String()};
  final feed={...envelope(now),'publicationAllowed':false,'entries':[],'previewPublicationAllowed':true,'previews':[preview]};
  final offer=parseSupplierFeed(feed,now:now).single;
  expect(offer.preview,true);
  expect(offer.priceLabel,'Coming soon');
  expect(offer.quoteFor('4001'),false);
  expect(()=>parseSupplierFeed({...feed,'previews':[{...preview,'priceCents':100}]},now:now),throwsFormatException);
  expect(()=>parseSupplierFeed({...feed,'previews':[{...preview,'orderable':true}]},now:now),throwsFormatException);
  final store=SupplierStore(loader:()async=>[offer]);
  await t.pumpWidget(MaterialApp(home:SupplierDetailPage(store:store,item:offer)));
  await t.pumpAndSettle();
  await t.scrollUntilVisible(find.text('Coming soon'),100);
  expect(find.text('Coming soon'),findsOneWidget);
  await t.scrollUntilVisible(find.textContaining('Pricing and delivery are being confirmed'),100);
  expect(find.byKey(const ValueKey('supplier-check-delivery')),findsNothing);
  expect(find.text('Continue to payment'),findsNothing);
  await t.pumpWidget(const SizedBox.shrink());
  store.dispose();
 });
 test('Only approved current scoped offers may appear with no hidden fees',(){
  final now=DateTime.now().toUtc(),feed=envelope(DateTime.now().toUtc());
  final item=parseSupplierFeed(feed,now:now).single;
  expect(item.totalCents,18800);
  expect(item.quoteFor('4001'),true);
  expect(item.quoteFor('3201'),false);
  for(final change in <Map<String,dynamic>>[
   {'published':false},{'orderable':true},{'source':'sandbox'},{'category':'Groceries'},
   {'totalCents':12900},{'postalCode':'US'},{'estimatedDays':'50-12'},
   {'imageUrl':'https://example.invalid/product.jpg'},
   {'validUntil':now.subtract(const Duration(minutes:1)).toIso8601String()},
  ]){
   expect(()=>parseSupplierFeed(envelope(now,overrides:change),now:now),throwsFormatException);
  }
  expect(()=>parseSupplierFeed({...feed,'orderable':true},now:now),throwsFormatException);
  expect(()=>parseSupplierFeed({...feed,'publicationAllowed':false},now:now),throwsFormatException);
  expect(()=>parseSupplierFeed(envelope(now.subtract(const Duration(hours:1))),now:now),throwsFormatException);
 });
 testWidgets('Buy opens the existing Shop; Sell uses the business-account action and all other destinations remain', (t)async{
  var selected=-1, sellerActions=0;
  t.view.physicalSize=const Size(320,700);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  await t.pumpWidget(MaterialApp(home:Scaffold(body:TeyzaExploreNavigation(selectedIndex:0,marketplace:true,onSelect:(i)=>selected=i,onGrow:()=>sellerActions++))));
  expect(find.text('Home'),findsOneWidget);
  expect(find.text('Discover'),findsNothing);
  expect(find.text('Buy'),findsOneWidget);
  expect(find.text('Sell'),findsOneWidget);
  expect(find.text('Orders'),findsOneWidget);
  expect(find.text('Account'),findsOneWidget);
  await t.tap(find.byKey(const ValueKey('nav-shop')));
  expect(selected,1);
  await t.tap(find.byKey(const ValueKey('nav-sell')));
  expect(sellerActions,1);expect(selected,1);
  for(final entry in {'nav-home':0,'nav-orders':3,'nav-account':4}.entries){
   await t.tap(find.byKey(ValueKey(entry.key)));expect(selected,entry.value);
  }
  expect(t.takeException(),isNull);
 });
 testWidgets('V2 white header preserves location and basket actions',(t)async{
  t.view.physicalSize=const Size(320,700);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  var locations=0,bags=0;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:MarketplaceHeader(
   location:'Avoca Hills, Durban',onLocation:()=>locations++,onBag:()=>bags++,basketCount:2))));
  expect(t.widget<ColoredBox>(find.byKey(const ValueKey('home-header-white-v2'))).color,Colors.white);
  await t.tap(find.byKey(const ValueKey('directory-header-location')));
  await t.tap(find.byKey(const ValueKey('marketplace-bag')));
  expect(locations,1);expect(bags,1);expect(t.takeException(),isNull);
 });
 testWidgets('Compact map exposes radius, shelf, shop and existing orders', (t)async{
  t.view.physicalSize=const Size(390,820);
  t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
  SharedPreferences.setMockInitialValues({});
  final store=SupplierStore(loader:()async=>[]);
  var orders=0;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:TeyzaNearbyMarketplace(
   origin:const LatLng(-29.85,31.02),locationLabel:'Durban',
   loadDirectory:(_,__,___)async=>[],compose:(_)=>[],
   onChooseLocation:(){},requestSpacing:Duration.zero,premiumDiscovery:true,
   supplierStore:store,shopBuilder:()=>const Center(child:Text('Supplier shop screen')),
   onLocalOrders:()=>orders++,
  ))));
  await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('nearby-radius-3')),findsOneWidget);
  expect(find.byKey(const ValueKey('home-shop-nationwide')),findsOneWidget);
  expect(find.byKey(const ValueKey('home-map-frame-white-v2')),findsOneWidget);
  expect(t.widget<ColoredBox>(find.byKey(const ValueKey('home-supplier-shelf-white-v2'))).color,Colors.white);
  await t.tap(find.byKey(const ValueKey('nav-shop')));
  await t.pumpAndSettle();
  expect(find.text('Supplier shop screen'),findsOneWidget);
  await t.tap(find.byKey(const ValueKey('nav-orders')));
  expect(orders,1);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
  store.dispose();
 });
 testWidgets('Empty supplier shop remains useful and never invents products',(t)async{
  final store=SupplierStore(loader:() async=>[]);
  var near=false;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:SupplierShopPage(store:store,location:'Durban',onLocation:(){},onBag:(){},onNearby:()=>near=true))));
  await t.pumpAndSettle();
  expect(find.text('Products are being verified for sale. Check back soon.'),findsOneWidget);
  await t.tap(find.byKey(const ValueKey('shop-nearby')));
  expect(near,true);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
  store.dispose();
 });
 testWidgets('Approved live offers display on the mobile Shop grid and do not become local orders',(t)async{
  t.view.physicalSize=const Size(390,820);
  t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
  final offer=parseSupplierFeed(envelope(DateTime.now().toUtc())).single;
  final store=SupplierStore(loader:()async=>[offer]);
  await t.pumpWidget(MaterialApp(home:Scaffold(body:SupplierShopPage(store:store,location:'Durban',onLocation:(){},onBag:(){},onNearby:(){}))));
  await t.pumpAndSettle();
  await t.drag(find.byType(CustomScrollView), const Offset(0, -520));
  await t.pumpAndSettle();
  expect(find.byKey(ValueKey('supplier-product-$id')),findsOneWidget);
  expect(find.descendant(of:find.byKey(ValueKey('supplier-product-$id')),matching:find.text('Est. R129.00')),findsOneWidget);
  expect(find.byKey(const ValueKey('supplier-category-Home')),findsNothing);
  await t.ensureVisible(find.byKey(const ValueKey('supplier-category-Tech')));
  await t.tap(find.byKey(const ValueKey('supplier-category-Tech')));
  await t.enterText(find.byKey(const ValueKey('supplier-search')), 'no matching model');
  await t.pumpAndSettle();
  expect(find.byKey(ValueKey('supplier-product-$id')),findsNothing);
  expect(find.text('No matching products.'),findsOneWidget);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
  store.dispose();
 });
 testWidgets('Order review item plus delivery exactly equals estimate, payment disabled',(t)async{
  final offer=parseSupplierFeed(envelope(DateTime.now().toUtc())).single;
  await t.pumpWidget(MaterialApp(home:SupplierQuotePage(offer:offer)));
  await t.pumpAndSettle();
  expect(find.text('R188.00'),findsOneWidget);
  await t.scrollUntilVisible(find.text('Continue to payment'),100);
  final button=t.widget<FilledButton>(find.widgetWithText(FilledButton,'Continue to payment'));
  expect(button.onPressed,isNull);
  expect(t.takeException(),isNull);
 });
}
