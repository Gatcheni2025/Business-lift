import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:teyza_shopper/local_commerce.dart';
import 'package:teyza_shopper/premium_product_tile.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/shopper_discovery.dart' show OnlineShop;
import 'package:teyza_shopper/shopper_design.dart';
import 'package:teyza_shopper/shopper_home.dart' show Shop, Product;

void main() {
  const point = LatLng(-29.85, 31.02);
  const headphones = Product('headphones', 'Wireless headphones', 'Electronics', '', 34900, 3);
  const bread = Product('bread', 'Bread', 'Bakery', '', 1200, 3);
  Shop seller(String id, String name, {String category = 'variety', bool verified = true,
    bool pickup = true, bool delivery = false}) => Shop(
      id, name, 'Durban', '', '', pickup, delivery, const [headphones, bread],
      latitude: point.latitude, longitude: point.longitude, identityVerified: verified,
      shopCategory: category, vpsCommerce: true);

  void phone(WidgetTester t, {double width = 390, double height = 844}) {
    t.view.physicalSize = Size(width, height);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
  }

  testWidgets('Nearby product row uses current eligible stock and the shared basket', (t) async {
    phone(t);
    final session = ShopperSession();
    final basket = LocalCommerceBasket(session);
    addTearDown(session.dispose);
    addTearDown(basket.dispose);
    var stock = [
      seller('audio', 'Audio studio', pickup: false, delivery: true),
      seller('unverified', 'Unverified retailer', verified: false),
      seller('test', 'TeyzaTest4'),
      seller('grocery', 'Corner shop', category: 'spaza'),
    ];
    await t.pumpWidget(MaterialApp(theme: TeyzaDesign.theme(), home: LocalCommercePage(
      point: point, radiusKm: 3, area: 'Durban', session: session, basket: basket,
      loader: () async => stock, onSignIn: () async => false,
    )));
    await t.pumpAndSettle();
    final row = find.byKey(const ValueKey('local-available-row'));
    expect(row, findsOneWidget);
    final tile = find.descendant(of: row, matching: find.byType(PremiumProductTile));
    expect(tile, findsOneWidget);
    expect(t.widget<PremiumProductTile>(tile).fulfilmentLabel, 'Nearby · Delivery');
    expect(t.widget<PremiumProductTile>(tile).verifiedSeller, isTrue);
    expect(find.descendant(of: tile, matching: find.byTooltip('Teyza Verified seller')), findsOneWidget);
    expect(find.text('Trending near you'), findsNothing);
    expect(find.textContaining('Ships in'), findsNothing);
    expect(find.text('Bread'), findsNothing);
    final buy = find.byKey(const ValueKey('local-featured-buy-audio-headphones'));
    await t.ensureVisible(buy);
    await t.pumpAndSettle();
    expect(buy.hitTestable(), findsOneWidget);
    await t.tap(buy);
    await t.pumpAndSettle();
    expect(basket.count, 1);
    expect(basket.total, 34900);
    stock = [];
    await t.tap(find.byTooltip('Refresh products'));
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('local-available-row')), findsNothing);
    expect(basket.count, 0);
    expect(find.text('No products on sale near you'), findsOneWidget);
    expect(t.takeException(), isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Nationwide and service actions retain the expanded search radius', (t) async {
    phone(t);
    final session = ShopperSession();
    final basket = LocalCommerceBasket(session);
    addTearDown(session.dispose);
    addTearDown(basket.dispose);
    final opened = <String>[];
    await t.pumpWidget(MaterialApp(theme: TeyzaDesign.theme(), home: LocalCommercePage(
      point: point, radiusKm: 3, area: 'Durban', session: session, basket: basket,
      loader: () async => [], onSignIn: () async => false,
      openServices: (tab, km) => opened.add('$tab $km'),
    )));
    await t.pumpAndSettle();
    final expand = find.byKey(const ValueKey('local-expand-10km'));
    await t.ensureVisible(expand);
    await t.pumpAndSettle();
    expect(expand.hitTestable(), findsOneWidget);
    await t.tap(expand);
    await t.pumpAndSettle();
    expect(find.text('No live products within 10 km.'), findsOneWidget);
    final nationwide = find.byKey(const ValueKey('local-shop-nationwide'));
    await t.ensureVisible(nationwide);
    await t.pumpAndSettle();
    expect(nationwide.hitTestable(), findsOneWidget);
    await t.tap(nationwide);
    await t.ensureVisible(find.text('Services'));
    await t.pumpAndSettle();
    expect(find.text('Services').hitTestable(), findsOneWidget);
    await t.tap(find.text('Services'));
    await t.pumpAndSettle();
    final quote = find.byKey(const ValueKey('local-request-quote'));
    await t.ensureVisible(quote);
    await t.pumpAndSettle();
    expect(quote.hitTestable(), findsOneWidget);
    await t.tap(quote);
    await t.ensureVisible(find.text('Bookings'));
    await t.pumpAndSettle();
    expect(find.text('Bookings').hitTestable(), findsOneWidget);
    await t.tap(find.text('Bookings'));
    expect(opened, ['Businesses 10', 'Find it for me 10', 'Bookings 10']);
    expect(find.byKey(const ValueKey('local-shop-nationwide')), findsNothing);
    expect(t.takeException(), isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Verified service providers come before independent listings without invented prices', (t) async {
    phone(t, width: 440, height: 1400);
    final session = ShopperSession();
    final basket = LocalCommerceBasket(session);
    addTearDown(session.dispose);
    addTearDown(basket.dispose);
    const ordinary = OnlineShop('ordinary','Independent plumber','Durban','Local street','','overture_maps','',-29.85,31.02,
      shopCategory:'variety',types:['plumber']);
    const verified = OnlineShop('verified','Approved plumbing company','Durban','Other street','','teyza_verified','',-29.851,31.02,
      shopCategory:'variety',verifiedListing:true,businessType:'plumber');
    await t.pumpWidget(MaterialApp(theme:TeyzaDesign.theme(),home:LocalCommercePage(
      point:point,radiusKm:3,area:'Durban',session:session,basket:basket,loader:() async=>[],
      onSignIn:() async=>false,directoryLoader:(_,kind,__,___) async=>kind=='variety'?[ordinary,verified]:[],
    )));
    await t.pumpAndSettle();
    await t.tap(find.text('Services'));
    await t.pumpAndSettle();
    final approved=find.byKey(const ValueKey('local-directory-verified'));
    final independent=find.byKey(const ValueKey('local-directory-ordinary'));
    expect(approved,findsOneWidget);
    expect(independent,findsOneWidget);
    expect(t.getTopLeft(approved).dy,lessThan(t.getTopLeft(independent).dy));
    expect(find.descendant(of:approved,matching:find.textContaining('Price not published')),findsOneWidget);
    expect(find.descendant(of:independent,matching:find.text('Price not published')),findsOneWidget);
    expect(t.takeException(),isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Large text keeps category actions reachable and clears the search field', (t) async {
    phone(t, width: 320, height: 740);
    final session = ShopperSession();
    final basket = LocalCommerceBasket(session);
    addTearDown(session.dispose);
    addTearDown(basket.dispose);
    await t.pumpWidget(MaterialApp(theme: TeyzaDesign.theme(),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(2), disableAnimations: true),
        child: child!),
      home: LocalCommercePage(
        point: point, radiusKm: 3, area: 'Durban', session: session, basket: basket,
        loader: () async => [], onSignIn: () async => false,
        openServices: (_, __) {},
      )));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField), 'unknown item');
    await t.pumpAndSettle();
    expect(find.text('No matching products'), findsOneWidget);
    final clear = find.text('Browse all categories');
    await t.ensureVisible(clear);
    await t.pumpAndSettle();
    expect(clear.hitTestable(), findsOneWidget);
    await t.tap(clear);
    await t.pumpAndSettle();
    expect(t.widget<TextField>(find.byType(TextField)).controller!.text, isEmpty);
    expect(find.byKey(const ValueKey('market-tile-Electronics & appliances')), findsOneWidget);
    expect(t.takeException(), isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });
}
