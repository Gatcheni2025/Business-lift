import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:teyza_shopper/community_public_browse.dart';
import 'package:teyza_shopper/local_commerce.dart';
import 'package:teyza_shopper/local_feed.dart';
import 'package:teyza_shopper/premium_product_tile.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/shopper_home.dart' show Shop, Product;
import 'package:teyza_shopper/supplier_storefront.dart';

const point=LatLng(-29.85,31.02);
const rentalId='00000000-0000-4000-8000-000000000001';
const saleId='00000000-0000-4000-8000-000000000002';
const invalidId='00000000-0000-4000-8000-000000000003';
const farId='00000000-0000-4000-8000-000000000004';
Map<String,dynamic> rental()=>{'id':rentalId,'title':'Pressure washer','description':'Used washer, working',
 'category':'Home appliances','area':'Approximate pickup area','kind':'lend','condition':'used',
 'cents':10000,'lat':-29.85,'lng':31.02,'approximate':true,'bookable':false,'orderable':false};
Map<String,dynamic> sale()=>{...rental(),'id':saleId,'title':'New blender','description':'Boxed blender',
 'kind':'sell','condition':'new','cents':25000};
List<Map<String,dynamic>> examples()=>[rental(),sale(),rental(),{...sale(),'id':invalidId,'approximate':false},
 {...rental(),'id':farId,'lat':-26.2,'lng':28.0}];

void phone(WidgetTester t, {double height=1400,double width=430}){
 t.view.physicalSize=Size(width,height);t.view.devicePixelRatio=1;
 addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
}

void main(){
 test('marketplace cards keep condition and rental daily price distinct, with existing aisle aliases',(){
  expect(communityProductLabel(rental()),'For rent · Used');
  expect(communityProductPrice(rental()),'R100.00 / day');
  expect(communityProductLabel(sale()),'For sale · New');
  expect(communityProductPrice(sale()),'R250.00');
  expect(communityLocalMarketGroup('Home appliances'),'Electronics & appliances');
  expect(communityLocalMarketGroup('Cars and vehicles'),'Automotive');
  expect(publicNearbyRows(examples(),point,3).map((x)=>x['id']),[rentalId,saleId]);
 });
 testWidgets('Home uses one shelf with both community and supplier products, and exact item tap',(t)async{
  phone(t);
  final offer=SupplierOffer(id:'domestic',title:'Desk lamp',category:'Electronics',imageUrl:'https://teyza.co.za/example.jpg',
   postalCode:'',estimatedDays:'',priceCents:19900,deliveryCents:0,validUntil:DateTime.now().add(const Duration(minutes:10)),domestic:true);
  final store=SupplierStore(loader:()async=>[offer]);
  await store.refresh();
  String? opened;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:SizedBox(height:146,child:SupplierShelf(
    store:store,onShop:(){},communityItems:publicNearbyRows(examples(),point,3),onCommunityItem:(id)=>opened=id)))));
  await t.pumpAndSettle();
  final shelf=find.byKey(const ValueKey('home-supplier-shelf-white-v2'));
  final first=find.byKey(const ValueKey('home-community-product-'+rentalId));
  expect(shelf,findsOneWidget);
  expect(find.descendant(of:shelf,matching:first),findsOneWidget);
  expect(find.descendant(of:shelf,matching:find.byKey(const ValueKey('home-supplier-domestic'))),findsOneWidget);
  expect(find.byKey(const ValueKey('home-community-product-'+invalidId)),findsNothing);
  expect(find.byKey(const ValueKey('home-community-product-'+farId)),findsNothing);
  await t.tap(first);
  expect(opened,rentalId);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
  store.dispose();
 });
 testWidgets('Near You removes legacy top strip and places approved items in the existing product grid',(t)async{
  // Ordinary full-suite runs leave the legacy public feature turned off.
  if(!communityPublicBrowseQa)return;
  phone(t,height:1800);
  final store=SupplierStore(loader:()async=>[]);
  final session=ShopperSession(),opened=<String>[];
  final basket=LocalCommerceBasket(session);
  final merchant=Shop('local','Local appliance shop','Durban','','',true,false,
   const [Product('toaster','Compact toaster','Home appliances','',34900,3)],
   latitude:point.latitude,longitude:point.longitude,identityVerified:true,shopCategory:'variety',vpsCommerce:true);
  await t.pumpWidget(MaterialApp(home:Scaffold(body:SupplierShopPage(store:store,location:'Durban',
   onLocation:(){},onBag:(){},onNearby:(){},onBorrow:(){},onCommunityMap:(){},
   localFeed:const Text('Legacy separate feed'),
   nearbyBuilder:()=>LocalCommercePage(point:point,radiusKm:3,area:'Durban',session:session,basket:basket,
    embedded:true,onSignIn:()async=>false,loader:()async=>[merchant],communityLoader:(_,__)async=>examples(),
    onCommunityItem:(id,center,radius){expect(center,point);expect(radius,3);opened.add(id);},
   )))));
  await t.pumpAndSettle();
  await t.tap(find.byKey(const ValueKey('shop-nearby')));
  await t.pumpAndSettle();
  final grid=find.byKey(ValueKey('local-grid-'+localCatalogueCategory('Home appliances')));
  final rentalCard=find.byKey(const ValueKey('local-community-product-'+rentalId));
  final saleCard=find.byKey(const ValueKey('local-community-product-'+saleId));
  expect(find.byKey(const ValueKey('community-borrow-profile')),findsNothing);
  expect(find.byKey(const ValueKey('community-nearby-map')),findsNothing);
  expect(find.text('Legacy separate feed'),findsNothing);
  expect(find.byType(LocalFeed),findsNothing);
  expect(find.descendant(of:grid,matching:rentalCard),findsOneWidget);
  expect(find.descendant(of:grid,matching:saleCard),findsOneWidget);
  expect(find.descendant(of:grid,matching:find.byType(PremiumProductTile)),findsOneWidget);
  expect(find.byKey(const ValueKey('local-community-product-'+invalidId)),findsNothing);
  expect(find.byKey(const ValueKey('local-community-product-'+farId)),findsNothing);
  final rent=find.byKey(const ValueKey('local-item-kind-lend'));
  await t.ensureVisible(rent);await t.tap(rent);await t.pumpAndSettle();
  expect(rentalCard,findsOneWidget);expect(saleCard,findsNothing);
  expect(find.byType(PremiumProductTile),findsNothing);
  final action=find.byKey(const ValueKey('community-product-open-'+rentalId));
  await t.ensureVisible(action);await t.pumpAndSettle();await t.tap(action);
  expect(opened,[rentalId]);expect(basket.count,0);
  await t.ensureVisible(find.text('Services'));await t.tap(find.text('Services'));await t.pumpAndSettle();
  expect(find.byType(CommunityProductTile),findsNothing);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
  basket.dispose();session.dispose();store.dispose();
 });
}
