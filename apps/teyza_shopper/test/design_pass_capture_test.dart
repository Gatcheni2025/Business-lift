import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/cash_actions.dart';
import 'package:teyza_shopper/lender_nearby.dart';
import 'package:teyza_shopper/nearby_marketplace.dart';
import 'package:teyza_shopper/premium_discovery_ui.dart';
import 'package:teyza_shopper/seller_registration.dart';
import 'package:teyza_shopper/shop_orders.dart';
import 'package:teyza_shopper/shopper_account.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/shopper_design.dart';
import 'package:teyza_shopper/supplier_storefront.dart';

import 'seller_experience_test.dart' as fixtures;
import 'session_test.dart' show MemoryStore;
import 'shopper_online_checkout_test.dart' show PaymentApi, PaymentSession;

const _center = LatLng(-29.812, 31.012);

NearbyMapBusiness _biz(String id, String name, String category, double dLat, double dLng) =>
    NearbyMapBusiness(
      id: id,
      name: name,
      category: category,
      description: teyzaLabel(category),
      point: LatLng(_center.latitude + dLat, _center.longitude + dLng),
      onProfile: () {},
      onDirections: () {},
      verified: true,
      address: 'Avoca Hills, Durban',
    );

String teyzaLabel(String category) => switch (category) {
      'home' => 'Home & repair services',
      'wholesale' => 'Wholesalers & distributors',
      'services' => 'Health & wellness',
      'logistics' => 'Transport & logistics',
      'retail' => 'Product sellers',
      _ => category,
    };

Future<void> _fonts() async {
  await (FontLoader('PT Sans')
        ..addFont(rootBundle.load('assets/fonts/PTSans-Regular.ttf'))
        ..addFont(rootBundle.load('assets/fonts/PTSans-Bold.ttf')))
      .load();
  await (FontLoader('MaterialIcons')
        ..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf')))
      .load();
}

Future<void> _shot(WidgetTester tester, GlobalKey key, String name) async {
  final dir = Platform.environment['TEYZA_CAPTURE_DIR'];
  if (dir == null || dir.isEmpty) return;
  await tester.runAsync(() async {
    final render = key.currentContext!.findRenderObject() as RenderRepaintBoundary;
    final image = await render.toImage(pixelRatio: 2);
    final data = await image.toByteData(format: ui.ImageByteFormat.png);
    final file = File('$dir/$name.png');
    await file.parent.create(recursive: true);
    await file.writeAsBytes(data!.buffer.asUint8List());
    image.dispose();
  });
}

void main() {
  testWidgets('Capture design-pass screens', (tester) async {
    if (Platform.environment['TEYZA_CAPTURE_UI'] != '1') return;
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    await tester.runAsync(_fonts);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    final businesses = [
      _biz('siyaz', 'Siyaz electrical solutions', 'home', 0.0012, 0.0004),
      _biz('ohlanga', 'Ohlanga Wholesalers', 'wholesale', 0.0024, -0.0011),
      _biz('clinic', 'Avoca Pharmacy', 'services', -0.0016, 0.0018),
      _biz('courier', 'North Coast Courier', 'logistics', 0.0006, -0.0022),
      _biz('shop-a', 'KwaMashu Mini Market', 'retail', 0.0003, 0.0002),
      _biz('shop-b', 'Durban North Traders', 'retail', 0.0005, 0.0003),
      _biz('shop-c', 'Hillcrest Hardware', 'home', 0.0004, 0.0001),
    ];

    final store = SupplierStore(loader: () async => []);
    final homeKey = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      theme: TeyzaDesign.theme(),
      home: RepaintBoundary(
        key: homeKey,
        child: Scaffold(
          body: TeyzaNearbyMarketplace(
            origin: _center,
            locationLabel: 'Avoca Hills, Durban',
            locationConfirmed: true,
            loadDirectory: (_, __, ___) async => [],
            compose: (_) => businesses,
            onChooseLocation: () {},
            requestSpacing: Duration.zero,
            premiumDiscovery: true,
            supplierStore: store,
            shopBuilder: () => SupplierShopPage(
              store: store,
              location: 'Avoca Hills, Newlands East',
              onLocation: () {},
              onBag: () {},
              onNearby: () {},
            ),
            headerBuilder: (_, __) => MarketplaceHeader(
              location: 'Avoca Hills, Durban',
              onLocation: () {},
              onBag: () {},
              footer: const Padding(
                padding: EdgeInsets.only(top: 2),
                child: Text('Services near you · Request a quote',
                    style: TextStyle(color: TeyzaDesign.leaf, fontWeight: FontWeight.w700)),
              ),
            ),
            lenderLoader: (_, __) async => [
              {'id': '00000000-0000-4000-8000-000000000011', 'title': 'Cordless drill', 'description': 'Used drill', 'category': 'Tools', 'area': 'Avoca Hills', 'kind': 'lend', 'condition': 'used', 'cents': 4500, 'lat': -29.8112, 'lng': 31.0131, 'approximate': true, 'bookable': false, 'orderable': false, 'lenderName': 'Amina', 'lenderId': 'amina'},
              {'id': '00000000-0000-4000-8000-000000000012', 'title': 'Extension ladder', 'description': 'Aluminium ladder', 'category': 'Tools', 'area': 'Avoca Hills', 'kind': 'lend', 'condition': 'used', 'cents': 6000, 'lat': -29.8134, 'lng': 31.0102, 'approximate': true, 'bookable': false, 'orderable': false, 'lenderName': 'Lebo', 'lenderId': 'lebo'},
            ],
            onCommunityLend: (_, __, ___) {},
            onCommunitySell: () {},
            onGrow: () {},
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(milliseconds: 50));
    await _shot(tester, homeKey, 'home-after');
    await _shot(tester, homeKey, 'map-lenders-after');
    final legend = find.byKey(const ValueKey('nearby-legend-toggle'));
    if (legend.evaluate().isNotEmpty) {
      await tester.tap(legend);
      await tester.pumpAndSettle();
      await _shot(tester, homeKey, 'map-legend-after');
    }

    await tester.tap(find.byKey(const ValueKey('nav-cash')));
    await tester.pumpAndSettle();
    await _shot(tester, homeKey, 'cash-sheet-after');
    expect(find.text('Cash for Goods'), findsWidgets);
    await tester.tap(find.byTooltip('Close'));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('nav-shop')));
    await tester.pumpAndSettle();
    await _shot(tester, homeKey, 'buy-borrow-after');

    await tester.pumpWidget(const SizedBox.shrink());
    store.dispose();

    final session = ShopperSession(store: MemoryStore())..isReady = true;
    final signupKey = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      theme: TeyzaDesign.theme(),
      home: RepaintBoundary(
        key: signupKey,
        child: Scaffold(body: ShopperAccountPanel(session: session)),
      ),
    ));
    await tester.pumpAndSettle();
    final start = find.text('New to Teyza? Get started for free');
    if (start.evaluate().isNotEmpty) {
      await tester.ensureVisible(start);
      await tester.tap(start);
      await tester.pumpAndSettle();
    }
    await _shot(tester, signupKey, 'signup-after');

    final owner = fixtures.Session();
    final api = fixtures.ExperienceApi(owner);
    final regKey = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      theme: TeyzaDesign.theme(),
      home: RepaintBoundary(
        key: regKey,
        child: SellerRegistrationPage(
          session: owner,
          api: api,
          draftStore: fixtures.registrationDraftStore(),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    await _shot(tester, regKey, 'business-registration-after');

    final buyer = PaymentSession();
    final pay = PaymentApi(buyer);
    final checkoutKey = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      theme: TeyzaDesign.theme(),
      home: RepaintBoundary(
        key: checkoutKey,
        child: ShopperCheckoutPage(
          session: buyer,
          api: pay,
          shopId: 'seller1',
          shopName: 'KwaMashu Fresh Market',
          delivery: true,
          collection: true,
          savedPhone: '0712345678',
          savedDeliveryAddress: '12 Main Road, KwaMashu, Durban',
          items: List<Map<String, dynamic>>.from(pay.order['items'] as List),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    await _shot(tester, checkoutKey, 'checkout-after');

    final lender = lenderMapItems([
      {'id': '00000000-0000-4000-8000-000000000011', 'title': 'Cordless drill', 'description': 'Used drill', 'category': 'Tools', 'area': 'Avoca Hills', 'kind': 'lend', 'condition': 'used', 'cents': 4500, 'lat': -29.8112, 'lng': 31.0131, 'approximate': true, 'bookable': false, 'orderable': false, 'lenderName': 'Amina'},
    ], _center, 20, onOpen: (_) {}).single;
    final lenderKey = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      theme: TeyzaDesign.theme(),
      home: RepaintBoundary(
        key: lenderKey,
        child: Scaffold(
          backgroundColor: TeyzaDesign.ivory,
          body: Padding(
            padding: const EdgeInsets.all(16),
            child: LenderNearbyCard(
              lender: lender,
              center: _center,
              items: const [
                {'id': '00000000-0000-4000-8000-000000000011', 'title': 'Cordless drill', 'cents': 4500},
              ],
            ),
          ),
        ),
      ),
    ));
    await tester.pump();
    await _shot(tester, lenderKey, 'lender-card-after');

    final cashKey = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      theme: TeyzaDesign.theme(),
      home: RepaintBoundary(
        key: cashKey,
        child: Scaffold(
          body: const Center(child: Text('Home')),
          bottomNavigationBar: TeyzaExploreNavigation(
            selectedIndex: 0,
            marketplace: true,
            onSelect: (_) {},
            onCash: () {},
            onGrow: () {},
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    await _shot(tester, cashKey, 'cash-nav');
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
    final sheetKey = GlobalKey();
    await tester.pumpWidget(RepaintBoundary(
      key: sheetKey,
      child: MaterialApp(
        theme: TeyzaDesign.theme(),
        home: Builder(builder: (context) => Scaffold(
          body: Center(child: FilledButton(
            onPressed: () => showCashActions(context, lend: () {}, sell: () {}, business: () {}),
            child: const Text('Open cash'),
          )),
        )),
      ),
    ));
    await tester.tap(find.text('Open cash'));
    await tester.pumpAndSettle();
    await _shot(tester, sheetKey, 'cash-sheet-after');
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(tester.takeException(), isNull);
  });
}
