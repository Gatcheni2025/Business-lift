import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:teyza_shopper/local_commerce.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/shopper_design.dart';
import 'package:teyza_shopper/shopper_home.dart' show Shop, Product;
import 'package:teyza_shopper/supplier_storefront.dart';
import 'premium_marketplace_151_test.dart' show envelope, id;

void main() {
  test('Shop categorizes the actual supplier taxonomy, not incidental title words', () {
    final now=DateTime.now().toUtc();
    String group(String category,String title) => shopGroup(parseSupplierFeed(
      envelope(now,overrides:{'category':category,'title':title}),now:now).single);
    expect(group('Pet Supplies / Pet Bedding / Pet Nests','Pet sleeping bag'), 'Pets');
    expect(group('Home Improvement / Tools / Machine Tools & Accessories','Hand tools'), 'Hardware');
    expect(group('Bags & Shoes / Women’s Luggage & Bags','Crossbody wallet'), 'Bags');
    expect(group('Women’s Clothing / Tops & Sets / Blouses','White blouse'), 'Fashion');
    expect(group('Sports & Outdoors / Fishing','Fishing line'), 'Sports');
    expect(group('Jewelry & Watches / Fashion Jewelry','Charm bracelet'), 'Jewellery');
    expect(group('Phone accessories','Phone holder'), 'Tech');
    expect(shopAisles.map((a)=>a.label), isNot(contains('Groceries')));
  });

  testWidgets('Shop switches between independent Nationwide and real Near You catalogue in place', (t) async {
    t.view.physicalSize=const Size(390,844);
    t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final session=ShopperSession();
    final basket=LocalCommerceBasket(session);
    final offer=parseSupplierFeed(envelope(DateTime.now().toUtc())).single;
    final store=SupplierStore(loader:() async=>[offer]);
    const merchant=Shop('merchant','Verified local shop','Durban','','',true,false,
      [Product('headphones','Local headphones','Electronics','',1500,4)],
      latitude:-29.74,longitude:30.99,shopCategory:'variety',vpsCommerce:true,identityVerified:true);
    var fallback=false;
    await t.pumpWidget(MaterialApp(theme:TeyzaDesign.theme(),home:Scaffold(body:SupplierShopPage(
      store:store,location:'Durban',onLocation:(){},onBag:(){},onNearby:()=>fallback=true,
      nearbyBuilder:()=>LocalCommercePage(
        point:const LatLng(-29.74,30.99),radiusKm:3,area:'Durban',session:session,basket:basket,
        onSignIn:() async=>false,loader:()async=>[merchant],embedded:true),
    ))));
    await t.pumpAndSettle();
    expect(find.text('Nationwide'), findsOneWidget);
    expect(find.text('Near You'), findsOneWidget);
    expect(find.byKey(const ValueKey('supplier-search')), findsOneWidget);
    await t.drag(find.byType(CustomScrollView),const Offset(0,-700));
    await t.pumpAndSettle();
    expect(find.byKey(ValueKey('supplier-product-$id')),findsOneWidget);
    await t.tap(find.byKey(const ValueKey('shop-nearby')));
    await t.pumpAndSettle();
    expect(fallback,isFalse);
    expect(find.byKey(const ValueKey('shop-nationwide')),findsOneWidget);
    expect(find.text('Shop closer to home'),findsOneWidget);
    expect(find.byKey(ValueKey('supplier-product-$id')),findsNothing);
    expect(find.byKey(const ValueKey('market-category-Electronics & appliances')),findsOneWidget);
    final electronics=find.byKey(const ValueKey('market-category-Electronics & appliances'));
    await t.ensureVisible(electronics);
    await t.pumpAndSettle();
    expect(electronics.hitTestable(),findsOneWidget);
    await t.tap(electronics.hitTestable());
    await t.pumpAndSettle();
    expect(find.text('Products near you'),findsNothing);
    expect(find.byKey(const ValueKey('local-product-merchant-headphones')),findsOneWidget);
    await t.tap(find.byKey(const ValueKey('shop-nationwide')));
    await t.pumpAndSettle();
    await t.drag(find.byType(CustomScrollView),const Offset(0,-700));
    await t.pumpAndSettle();
    expect(find.byKey(ValueKey('supplier-product-$id')),findsOneWidget);
    expect(find.byKey(const ValueKey('local-product-merchant-headphones')),findsNothing);
    expect(basket.count,0);
    expect(t.takeException(),isNull);
    await t.pumpWidget(const SizedBox.shrink());
    store.dispose();basket.dispose();session.dispose();
  });
}
