import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/community_items.dart';
import 'package:teyza_shopper/community_trust.dart';
import 'package:teyza_shopper/lender_bookings.dart';
import 'package:teyza_shopper/nearby_marketplace.dart';
import 'package:teyza_shopper/seller_registration.dart';
import 'package:teyza_shopper/shop_orders.dart';
import 'package:teyza_shopper/shopper_account.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/shopper_design.dart';
import 'package:teyza_shopper/approved_promotions.dart';
import 'package:teyza_shopper/supplier_storefront.dart';
import 'package:teyza_shopper/teyza_mobile_api.dart';

import 'seller_experience_test.dart' as fixtures;
import 'session_test.dart' show MemoryStore;
import 'shopper_online_checkout_test.dart' show PaymentApi, PaymentSession;

const _center = LatLng(-29.812, 31.012);

NearbyMapBusiness _biz(String id, String name, String category, double dLat, double dLng) =>
    NearbyMapBusiness(
      id: id,
      name: name,
      category: category,
      description: category,
      point: LatLng(_center.latitude + dLat, _center.longitude + dLng),
      onProfile: () {},
      onDirections: () {},
      verified: true,
      address: 'Avoca Hills, Durban',
    );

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

SupplierOffer _offer(String id, String title, String image, int cents, [String category = 'Pantry']) => SupplierOffer(
      id: id,
      title: title,
      category: category,
      imageUrl: 'asset:$image',
      postalCode: '4051',
      estimatedDays: '1',
      priceCents: cents,
      deliveryCents: 0,
      validUntil: DateTime.now().toUtc().add(const Duration(days: 3)),
      domestic: true,
      merchandiseOnly: true,
    ).applyPromotion(ApprovedPromotion(cents, cents, DateTime.now().toUtc().add(const Duration(days: 2)), cents));

class _CaptureApi extends TeyzaMobileApi {
  _CaptureApi(super.session);
  @override
  Future<Map<String, dynamic>> call(String action, [Map<String, dynamic> data = const {}]) async {
    if (action == 'lender_availability') {
      return {
        'blockedDates': ['2027-01-08', '2027-01-09'],
        'booked': [
          {'startDate': '2027-01-14', 'endDate': '2027-01-16'},
        ],
      };
    }
    if (action == 'lender_booking_list') {
      final asLender = data['asLender'] == true;
      return {
        'bookings': [
          {
            'id': 'booking-drill',
            'listingTitle': 'Cordless drill',
            'startDate': '2027-01-18',
            'endDate': '2027-01-22',
            'status': 'active',
            'paymentStatus': 'paid',
            'dailyRateCents': 4500,
            'days': 5,
            'invoices': [
              {
                'number': 'TZ-1042',
                'kind': 'booking',
                'rentalCents': 22500,
                'transactionFeeCents': 2700,
                'serviceFeeCents': 1500,
                'depositCents': 20000,
              }
            ],
            'extensions': asLender
                ? [
                    {
                      'id': 'ext-1',
                      'newEndDate': '2027-01-24',
                      'status': 'pending',
                      'extraCents': 10080,
                    }
                  ]
                : [],
          }
        ],
      };
    }
    if (action == 'lender_extension_quote') {
      return {
        'extraDays': 2,
        'dailyRateCents': 4500,
        'extraRentalCents': 9000,
        'transactionFeeCents': 1080,
        'extraCents': 10080,
      };
    }
    return {'ok': true};
  }
}

void main() {
  testWidgets('Capture design v3 screens', (tester) async {
    if (Platform.environment['TEYZA_CAPTURE_UI'] != '1') return;
    tester.view.physicalSize = const Size(780, 1688);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    await _fonts();

    final businesses = [
      _biz('siyaz', 'Siyaz Electrical', 'home', 0.012, -0.010),
      _biz('ohlanga', 'Ohlanga Wholesalers', 'wholesale', -0.014, 0.011),
      _biz('clinic', 'Avoca Pharmacy', 'services', 0.009, 0.013),
      _biz('courier', 'North Coast Courier', 'logistics', -0.011, -0.012),
      _biz('shop-a', 'KwaMashu Mini Market', 'retail', 0.004, 0.003),
      _biz('shop-b', 'Durban North Traders', 'retail', -0.006, 0.008),
      _biz('spaza', 'Mama Zanele Spaza', 'spaza', 0.015, 0.004),
    ];
    final lenders = [
      {'id': '00000000-0000-4000-8000-000000000011', 'title': 'Cordless drill', 'description': 'Bosch drill', 'category': 'Tools', 'area': 'Avoca Hills', 'kind': 'lend', 'condition': 'used', 'cents': 4500, 'lat': -29.802, 'lng': 31.020, 'approximate': true, 'bookable': false, 'orderable': false, 'lenderName': 'Amina', 'lenderId': 'amina', 'rating': 4.8, 'reviewCount': 26},
      {'id': '00000000-0000-4000-8000-000000000012', 'title': 'Leather handbag', 'description': 'Weekend bag', 'category': 'Fashion', 'area': 'Durban North', 'kind': 'lend', 'condition': 'used', 'cents': 8000, 'lat': -29.822, 'lng': 31.002, 'approximate': true, 'bookable': false, 'orderable': false, 'lenderName': 'Lebo', 'lenderId': 'lebo', 'rating': 4.6, 'reviewCount': 11},
      {'id': '00000000-0000-4000-8000-000000000013', 'title': 'Lounge chair', 'description': 'Accent chair', 'category': 'Home', 'area': 'Umgeni', 'kind': 'lend', 'condition': 'used', 'cents': 12000, 'lat': -29.798, 'lng': 31.004, 'approximate': true, 'bookable': false, 'orderable': false, 'lenderName': 'Thabo', 'lenderId': 'thabo', 'rating': 4.9, 'reviewCount': 18},
    ];

    final store = SupplierStore(loader: () async => [
          _offer('bread', 'Brown bread', 'assets/images/preview/bread.jpg', 1899, 'Home / Kitchen'),
          _offer('milk', 'Full cream milk', 'assets/images/preview/milk.jpg', 2899, 'Home / Kitchen'),
          _offer('bananas', 'Bananas · 1 kg', 'assets/images/preview/bananas.jpg', 2499, 'Home / Kitchen'),
          _offer('apples', 'Red apples · 1.5 kg', 'assets/images/preview/apples.jpg', 3299, 'Home / Kitchen'),
          _offer('bag', 'Leather handbag', 'assets/images/preview/bag.jpg', 64900, 'Handbags'),
          _offer('chair', 'Lounge chair', 'assets/images/preview/chair.jpg', 129900, 'Furniture'),
          _offer('drill', 'Cordless drill', 'assets/images/preview/drill.jpg', 89900, 'Tools'),
          _offer('headphones', 'Wireless headphones', 'assets/images/preview/headphones.jpg', 79900, 'Audio'),
        ]);
    final homeKey = GlobalKey();
    await tester.pumpWidget(RepaintBoundary(
      key: homeKey,
      child: MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: TeyzaDesign.theme(),
      home: Scaffold(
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
            basketCount: 4,
            basketLabel: 'R115.96',
            onLocalCart: (_, __, ___) {},
            shopBuilder: () => SupplierShopPage(
              store: store,
              location: 'Avoca Hills, Newlands East',
              onLocation: () {},
              onBag: () {},
              onNearby: () {},
              basketCount: 4,
              basketLabel: 'R115.96',
              onBorrow: () {},
              onServices: () {},
            ),
            headerBuilder: (_, __) => MarketplaceHeader(
              location: 'Avoca Hills, Durban',
              onLocation: () {},
              onBag: () {},
              footer: const Padding(
                padding: EdgeInsets.only(top: 8),
                child: Text('Shops, lenders and services near you',
                    style: TextStyle(fontFamily: 'PT Sans', color: Color(0xFF526760), fontWeight: FontWeight.w700)),
              ),
            ),
            lenderLoader: (_, __) async => lenders,
            onCommunityLend: (_, __, ___) {},
            onCommunitySell: () {},
            onGrow: () {},
          ),
        ),
      ),
    ));
    await tester.runAsync(() async {
      final context = tester.element(find.byType(MaterialApp));
      for (final asset in const [
        'assets/images/avoca-neighbourhood-map.jpg',
        'assets/images/durban-radius-map.jpg',
        'assets/images/preview/drill.jpg',
        'assets/images/preview/bag.jpg',
        'assets/images/preview/chair.jpg',
        'assets/images/preview/bread.jpg',
        'assets/images/preview/milk.jpg',
        'assets/images/preview/bananas.jpg',
        'assets/images/preview/apples.jpg',
        'assets/images/preview/headphones.jpg',
      ]) {
        await precacheImage(AssetImage(asset), context);
      }
      await store.refresh();
    });
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 600));
    await tester.pump(const Duration(milliseconds: 600));
    await _shot(tester, homeKey, 'home-nationwide');
    final homeScroll = find.descendant(of: find.byType(SupplierShopPage), matching: find.byType(CustomScrollView));
    await tester.drag(homeScroll, const Offset(0, -460));
    await tester.pumpAndSettle();
    await _shot(tester, homeKey, 'home-best-sellers');
    await tester.drag(homeScroll, const Offset(0, 520));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('nav-cash')));
    await tester.pumpAndSettle();
    await _shot(tester, homeKey, 'cash-sheet');
    await tester.tap(find.byTooltip('Close'));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('shop-nearby')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 600));
    await tester.pump(const Duration(milliseconds: 600));
    await _shot(tester, homeKey, 'near-you-map');

    final oneKm = find.byKey(const ValueKey('nearby-radius-1'), skipOffstage: false);
    await tester.ensureVisible(oneKm);
    await tester.tap(oneKm);
    await tester.pumpAndSettle();
    await _shot(tester, homeKey, 'near-you-1km');
    final twentyKm = find.byKey(const ValueKey('nearby-radius-20'), skipOffstage: false);
    await tester.ensureVisible(twentyKm);
    await tester.tap(twentyKm);
    await tester.pumpAndSettle();
    await _shot(tester, homeKey, 'near-you-20km');
    final threeKm = find.byKey(const ValueKey('nearby-radius-3'), skipOffstage: false);
    await tester.ensureVisible(threeKm);
    await tester.tap(threeKm);
    await tester.pumpAndSettle();

    final lenderPin = find.byKey(const ValueKey('nearby-marker-lender-amina'));
    for (var i = 0; i < 8 && lenderPin.evaluate().isEmpty; i++) {
      await tester.pump(const Duration(milliseconds: 200));
    }
    expect(lenderPin, findsOneWidget);
    await tester.tap(lenderPin);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await _shot(tester, homeKey, 'lender-sheet');

    await tester.tap(find.byKey(const ValueKey('shop-nationwide')));
    await tester.pumpAndSettle();
    final shopScroll = find.descendant(of: find.byType(SupplierShopPage), matching: find.byType(CustomScrollView));
    await tester.drag(shopScroll, const Offset(0, -280));
    await tester.pumpAndSettle();
    final aisle = find.byKey(const ValueKey('supplier-category-Home'));
    await tester.ensureVisible(aisle);
    await tester.pumpAndSettle();
    await tester.tap(aisle);
    await tester.pumpAndSettle();
    await tester.drag(shopScroll, const Offset(0, 900));
    await tester.pumpAndSettle();
    await _shot(tester, homeKey, 'aisles-category');

    final product = find.byKey(const ValueKey('supplier-product-chair'));
    await tester.ensureVisible(product);
    await tester.pumpAndSettle();
    await tester.tap(product);
    await tester.pumpAndSettle();
    await tester.runAsync(() async {
      final context = tester.element(find.byType(MaterialApp));
      await precacheImage(const AssetImage('assets/images/preview/chair.jpg'), context);
    });
    await tester.pump();
    await _shot(tester, homeKey, 'product-detail');
    await tester.pageBack();
    await tester.pumpAndSettle();

    await tester.pumpWidget(const SizedBox.shrink());
    store.dispose();

    final session = ShopperSession(store: MemoryStore())..isReady = true;
    final signupKey = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: TeyzaDesign.theme(),
      home: RepaintBoundary(
        key: signupKey,
        child: Scaffold(body: ShopperAccountPanel(session: session)),
      ),
    ));
    await tester.pumpAndSettle();
    final start = find.text('Create an account');
    if (start.evaluate().isNotEmpty) {
      await tester.ensureVisible(start);
      await tester.tap(start);
      await tester.pumpAndSettle();
    }
    await _shot(tester, signupKey, 'signup');

    final owner = fixtures.Session();
    final regKey = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: TeyzaDesign.theme(),
      home: RepaintBoundary(
        key: regKey,
        child: SellerRegistrationPage(
          session: owner,
          api: fixtures.ExperienceApi(owner),
          draftStore: fixtures.registrationDraftStore(),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    await _shot(tester, regKey, 'business-registration');

    final buyer = PaymentSession();
    final checkoutKey = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: TeyzaDesign.theme(),
      home: RepaintBoundary(
        key: checkoutKey,
        child: ShopperCheckoutPage(
          session: buyer,
          api: PaymentApi(buyer),
          shopId: 'seller1',
          shopName: 'KwaMashu Fresh Market',
          delivery: true,
          collection: true,
          deliveryFeeCents: 3700,
          savedPhone: '0712345678',
          savedDeliveryAddress: '12 Inanda Road, Durban',
          items: const [
            {'id': 'bread', 'name': 'Fresh brown bread', 'quantity': 2, 'priceCents': 1800},
            {'id': 'milk', 'name': 'Full cream milk · 2 L', 'quantity': 1, 'priceCents': 2900},
          ],
        ),
      ),
    ));
    await tester.pumpAndSettle();
    await _shot(tester, checkoutKey, 'checkout');

    final bookingSession = PaymentSession();
    communitySession = bookingSession;
    final api = _CaptureApi(bookingSession);
    final borrowKey = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: TeyzaDesign.theme(),
      home: RepaintBoundary(
        key: borrowKey,
        child: CommunityBorrowPage(
          point: _center,
          area: 'Avoca Hills',
          radius: 20,
          availabilityApi: api,
          initialItemId: 'drill-1',
          approvedOffers: const [
            CommunityRentalOffer(
              id: 'drill-1',
              title: 'Cordless drill',
              area: 'Avoca Hills',
              category: 'Tools and garden equipment',
              dailyCents: 4500,
              approximatePoint: _center,
              publicBrowse: true,
            ),
          ],
        ),
      ),
    ));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const ValueKey('community-borrow-start')));
    await tester.tap(find.byKey(const ValueKey('community-borrow-start')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('community-borrow-end')));
    await tester.pumpAndSettle();
    // Move the end date forward so the quote covers several days.
    final later = find.text('6');
    if (later.evaluate().isNotEmpty) {
      await tester.tap(later.last);
      await tester.pump();
    }
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    final calendar = find.text('January 2027');
    if (calendar.evaluate().isNotEmpty) {
      await tester.ensureVisible(calendar);
      await tester.pump();
    }
    await _shot(tester, borrowKey, 'booking-calendar-fees');

    final bookingsKey = GlobalKey();
    await tester.pumpWidget(RepaintBoundary(
      key: bookingsKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: TeyzaDesign.theme(),
        home: LenderBookingsPage(session: bookingSession, api: api),
      ),
    ));
    await tester.pumpAndSettle();
    await tester.runAsync(() async {
      final context = tester.element(find.byType(MaterialApp));
      await precacheImage(const AssetImage('assets/images/preview/drill.jpg'), context);
    });
    await tester.pump();
    await tester.tap(find.text('Extend booking'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await _shot(tester, bookingsKey, 'extend-booking');
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();

    await tester.pumpWidget(RepaintBoundary(
      key: bookingsKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: TeyzaDesign.theme(),
        home: LenderBookingsPage(session: bookingSession, api: api, asLender: true),
      ),
    ));
    await tester.pumpAndSettle();
    await tester.runAsync(() async {
      final context = tester.element(find.byType(MaterialApp));
      await precacheImage(const AssetImage('assets/images/preview/drill.jpg'), context);
    });
    await tester.pump();
    await _shot(tester, bookingsKey, 'lender-booking-details');
    expect(tester.takeException(), isNull);
  });
}
