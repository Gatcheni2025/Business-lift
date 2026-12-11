import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:teyza_shopper/shopper_home.dart' as app;
import 'package:teyza_shopper/shopper_auth.dart';
import 'session_test.dart' show MemoryStore;
import 'package:teyza_shopper/nearby_marketplace.dart';
import 'package:teyza_shopper/teyza_native_map.dart';
import 'package:teyza_shopper/nearby_offer_sheet.dart';
import 'package:teyza_shopper/shopper_discovery.dart';
import 'package:teyza_shopper/teyza_mobile_api.dart' show TradingDay;

const center = LatLng(-29.8587, 31.0218);
void noop() {}
NearbyMapBusiness entry(String id, double lat, {String category = 'spaza',
    String phone = '', bool verified = false, VoidCallback? chat,
    VoidCallback? shop, VoidCallback? offers, VoidCallback? directions,
    Future<String> Function()? resolvePhone}) => NearbyMapBusiness(
  id: id, name: 'Business $id', category: category,
  description: category == 'beauty' ? 'Hair salon' : 'Local groceries',
  point: LatLng(lat, center.longitude), onProfile: noop, onDirections: directions ?? noop,
  phone: phone, verified: verified, onChat: chat, onShop: shop,
  resolvePhone: resolvePhone, onOffers: offers,
  offerLabel: nearbyOfferLabel(category, canShop: shop != null));

void main() {
  test('Mapbox GeoJSON retains actual coordinates, selection and category identity', () {
    final points = [
      const TeyzaMapPoint('one', center, 'spaza', true),
      TeyzaMapPoint('two', LatLng(center.latitude + .01, center.longitude), 'food', false),
    ];
    final all = jsonDecode(teyzaMapPointsJson(points)) as Map;
    final features = all['features'] as List;
    expect(features, hasLength(2));
    expect(features.first['geometry']['coordinates'], [center.longitude, center.latitude]);
    expect(features.first['properties']['businessId'], 'one');
    expect(features.first['properties']['verified'], isTrue);
    final remaining = jsonDecode(teyzaMapPointsJson(points, selected: 'one')) as Map;
    expect((remaining['features'] as List).single['properties']['businessId'], 'two');
    final selected = jsonDecode(teyzaMapPointsJson(points, selected: 'one', selectionOnly: true)) as Map;
    expect((selected['features'] as List).single['properties']['businessId'], 'one');
  });

  test('Mapbox search circle represents a closed geographic radius', () {
    final decoded = jsonDecode(teyzaRadiusJson(center, 5, confirmed: true)) as Map;
    final ring = (decoded['features'] as List).single['geometry']['coordinates'][0] as List;
    expect(ring, hasLength(97));
    expect(ring.first, ring.last);
    for (final point in ring) {
      expect(nearbyDistanceKm(center, LatLng(
        (point[1] as num).toDouble(), (point[0] as num).toDouble())),
        closeTo(5, .02));
    }
    final unknown = jsonDecode(teyzaRadiusJson(center, 5, confirmed: false)) as Map;
    expect(unknown['features'], isEmpty);
  });

  testWidgets('Same map home stays mounted across location confirmation', (tester) async {
    tester.view.physicalSize = const Size(440, 1250);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    var requests = 0;
    Widget screen(bool confirmed) => MaterialApp(home: Scaffold(
      body: TeyzaNearbyMarketplace(key: const ValueKey('single-home'),
        origin: center, locationLabel: 'Durban', locationConfirmed: confirmed,
        requestSpacing: Duration.zero, onChooseLocation: noop,
        loadDirectory: (_, __, ___) async { requests++; return <OnlineShop>[]; },
        compose: (_) => [entry('one', center.latitude + .004)]),
    ));
    await tester.pumpWidget(screen(false));
    await tester.pumpAndSettle();
    final home = find.byKey(const ValueKey('teyza-nearby-marketplace'));
    final state = tester.state(find.byType(TeyzaNearbyMarketplace));
    expect(home, findsOneWidget);
    expect(requests, 0);
    expect(find.byKey(const ValueKey('nearby-marker-one')), findsNothing);
    await tester.pumpWidget(screen(true));
    await tester.pumpAndSettle();
    expect(tester.state(find.byType(TeyzaNearbyMarketplace)), same(state));
    expect(requests, 3);
    expect(find.byKey(const ValueKey('nearby-marker-one')), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  test('Default discovery radius, category palette and published opening hours', () {
    expect(nearbyDefaultRadius, 3);
    expect(teyzaMapCategoryColors.values.toSet().length, teyzaMapCategoryColors.length);
    expect(teyzaMapCategoryColor('spaza'), isNot(teyzaMapCategoryColor('beauty')));
    expect(teyzaMapCategoryColor('food'), isNot(teyzaMapCategoryColor('wholesale')));
    final schedule = List<TradingDay>.filled(7, const TradingDay(open: '08:00', close: '18:00'));
    expect(app.nearbyTradingHoursLabel(schedule, now: DateTime.utc(2026, 12, 6)), 'Today 08:00–18:00');
    expect(app.nearbyTradingHoursLabel([]), '');
  });

  testWidgets('Unapproved directory shop opens a location preview but cannot buy or chat', (tester) async {
    tester.view.physicalSize = const Size(400, 1120);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    final session = ShopperSession(store: MemoryStore());
    final chosen = app.areas.first;
    final listing = OnlineShop('unapproved', 'Directory corner shop', chosen.label,
      'Public address', '', 'overture_maps', '', chosen.lat + .003, chosen.lng,
      shopCategory: 'spaza', types: const ['convenience_store']);
    await tester.pumpWidget(MaterialApp(home: app.ShopperHome(
      enableBackgroundServices: false, nearbyMarketplaceEnabled: true,
      initialArea: chosen, session: session, catalogueLoader: () async => [],
      directoryLoader: (_, category, __) async => category == 'spaza' ? [listing] : [],
    )));
    await tester.pumpAndSettle();
    final card = find.byKey(const ValueKey('nearby-card-directory-unapproved'));
    await tester.ensureVisible(card);
    // Unknown ratings are intentionally omitted in the premium redesign.
    expect(find.text('Discover nearby'), findsWidgets);
    expect(find.byIcon(Icons.star_border_rounded), findsNothing);
    expect(find.byTooltip('No ratings yet'), findsNothing);
    await tester.tap(card);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('nearby-offer-sheet')), findsOneWidget);
    expect(find.textContaining('The shop is not available right now.'), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-offer-map')), findsOneWidget);
    expect(tester.widget<FilledButton>(find.byKey(const ValueKey('nearby-primary-action'))).onPressed, isNull);
    expect(tester.widget<OutlinedButton>(find.byKey(const ValueKey('nearby-talk-to-us'))).onPressed, isNull);
    expect(find.byKey(const ValueKey('nearby-view-basket')), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
    session.dispose();
  });

  testWidgets('Location label fits at enlarged text scale without shifting the map dot', (tester) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(MaterialApp(home: MediaQuery(
      data: const MediaQueryData(textScaler: TextScaler.linear(1.4)),
      child: Scaffold(body: TeyzaNearbyMarketplace(origin: center,
        locationLabel: 'Durban', originIsGps: true,
        requestSpacing: Duration.zero, onChooseLocation: noop,
        loadDirectory: (_, __, ___) async => <OnlineShop>[],
        compose: (_) => [])),
    )));
    await tester.pumpAndSettle();
    final marker = find.byKey(const ValueKey('nearby-origin-marker'));
    expect(marker, findsOneWidget);
    expect(find.descendant(of: marker, matching: find.text('You')), findsOneWidget);
    final dot = find.descendant(of: marker, matching: find.byIcon(Icons.my_location));
    expect(tester.getCenter(dot), tester.getCenter(marker));
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Disposing nearby cancels a pending directory pacing timer', (tester) async {
    tester.view.physicalSize = const Size(440, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    var requests = 0;
    await tester.pumpWidget(MaterialApp(home: Scaffold(
      body: TeyzaNearbyMarketplace(origin: center, locationLabel: 'Durban',
        onChooseLocation: noop,
        loadDirectory: (_, __, ___) async { requests++; return <OnlineShop>[]; },
        compose: (_) => []),
    )));
    await tester.pump(const Duration(milliseconds: 100));
    expect(requests, 0);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
    expect(requests, 0);
    expect(tester.takeException(), isNull);
    // Flutter's teardown additionally verifies that no timer survives.
  });

  testWidgets('Disposing nearby cancels the active request timeout and ignores its late response', (tester) async {
    tester.view.physicalSize = const Size(440, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    var requests = 0;
    final response = Completer<List<OnlineShop>>();
    await tester.pumpWidget(MaterialApp(home: Scaffold(
      body: TeyzaNearbyMarketplace(origin: center, locationLabel: 'Durban',
        requestSpacing: Duration.zero, onChooseLocation: noop,
        loadDirectory: (_, __, ___) { requests++; return response.future; },
        compose: (_) => []),
    )));
    await tester.pump();
    expect(requests, 1);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
    response.completeError(StateError('Retired request failed'));
    await tester.pump();
    expect(requests, 1);
    expect(tester.takeException(), isNull);
  });

  test('Radius is coordinate based, sorted, deduplicated and category filtered', () {
    final near = entry('near', center.latitude + .004);
    final middle = entry('middle', center.latitude + .025, category: 'beauty');
    final far = entry('far', center.latitude + .09);
    final bad = entry('bad', double.nan);
    final items = [far, middle, near, bad, near];
    expect(filterNearbyMapBusinesses(items, center, 5).map((e) => e.id), ['near', 'middle']);
    expect(filterNearbyMapBusinesses(items, center, 1).map((e) => e.id), ['near']);
    expect(filterNearbyMapBusinesses(items, center, 5, category: 'beauty').map((e) => e.id), ['middle']);
    expect(filterNearbyMapBusinesses(items, center, 5, query: 'hair salon').map((e) => e.id), ['middle']);
    expect(filterNearbyMapBusinesses(items, center, 20).map((e) => e.id), ['near', 'middle', 'far']);
    expect(validNearbyPoint(0, 0), isFalse);
  });
  test('Only an attributed first-party HTTPS tile endpoint is accepted', () {
    expect(nearbyTilesAllowed('', ''), isFalse);
    expect(nearbyTilesAllowed('https://tile.openstreetmap.org/{z}/{x}/{y}.png', 'OSM'), isFalse);
    expect(nearbyTilesAllowed('https://api.teyza.co.za/maps/{z}/{x}/{y}.png', ''), isFalse);
    expect(nearbyTilesAllowed('https://api.teyza.co.za/maps/{z}/{x}/{y}.png', 'Licensed data'), isTrue);
    expect(nearbyTilesAllowed('http://api.teyza.co.za/maps/{z}/{x}/{y}.png', 'Licensed data'), isFalse);
    expect(nearbyPhone('+27 (31) 123-4567'), '+27311234567');
    expect(nearbyPhone('123;456'), isEmpty);
  });
  testWidgets('Business cards expose offers and selection reveals directions', (tester) async {
    tester.view.physicalSize = const Size(440, 1250);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    var chatted = false, shopped = false, directed = false;
    var phoneLookups = 0;
    final queries = <String>[];
    final a = entry('one', center.latitude + .004, verified: true,
      phone: '+27311234567', chat: () => chatted = true,
      shop: () => shopped = true, directions: () => directed = true,
      resolvePhone: () async { phoneLookups++; return '+27311234567'; });
    final b = entry('two', center.latitude + .02, category: 'beauty');
    final outside = entry('outside', center.latitude + .12);
    await tester.pumpWidget(MaterialApp(home: Scaffold(
      body: TeyzaNearbyMarketplace(origin: center, locationLabel: 'Durban',
        requestSpacing: Duration.zero, onChooseLocation: noop,
        loadDirectory: (_, category, radius) async {
          queries.add('$category:$radius'); return <OnlineShop>[];
        }, compose: (_) => [b, outside, a]),
    )));
    await tester.pumpAndSettle();
    expect(queries, ['spaza:3','variety:3','wholesale:3']);
    expect(find.byKey(const ValueKey('nearby-marker-outside')), findsNothing);
    expect(find.byKey(const ValueKey('nearby-marker-one')), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-directions')), findsNothing);
    expect(find.text('Call'), findsNothing);
    final card = find.byKey(const ValueKey('nearby-card-one'));
    await tester.ensureVisible(card);
    await tester.tap(card);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('nearby-details-one')), findsOneWidget);
    final directions = find.byKey(const ValueKey('nearby-directions'));
    await tester.ensureVisible(directions);
    await tester.tap(directions);
    expect(directed, isTrue);
    expect(phoneLookups, 0);
    await tester.ensureVisible(find.byTooltip('Close business details'));
    await tester.tap(find.byTooltip('Close business details'));
    await tester.pumpAndSettle();
    final action = find.byKey(const ValueKey('nearby-offers-one'));
    await tester.ensureVisible(action);
    await tester.tap(action);
    expect(shopped, isTrue);
    final chat = find.byKey(const ValueKey('nearby-card-chat-one'));
    await tester.ensureVisible(chat);
    await tester.tap(chat);
    expect(chatted, isTrue);
    expect(find.text('Call'), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Directory-only service has no phone lookup or false commerce', (tester) async {
    tester.view.physicalSize = const Size(440, 1250);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    var resolved = 0, offered = 0;
    final listing = entry('public', center.latitude + .003, category: 'beauty',
        offers: () => offered++,
        resolvePhone: () async { resolved++; return '+27311234567'; });
    await tester.pumpWidget(MaterialApp(home: Scaffold(
      body: TeyzaNearbyMarketplace(origin: center, locationLabel: 'Durban',
        requestSpacing: Duration.zero, onChooseLocation: noop,
        compose: (_) => [listing], loadDirectory: (_, __, ___) async => <OnlineShop>[]),
    )));
    await tester.pumpAndSettle();
    expect(resolved, 0);
    expect(find.widgetWithText(FilledButton, 'Book us'), findsOneWidget);
    final marker = find.byKey(const ValueKey('nearby-marker-public'));
    await tester.tap(marker);
    await tester.pumpAndSettle();
    expect(resolved, 0);
    expect(find.byKey(const ValueKey('nearby-details-public')), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-directions')), findsOneWidget);
    expect(find.text('Call'), findsNothing);
    await tester.ensureVisible(find.byTooltip('Close business details'));
    await tester.tap(find.byTooltip('Close business details'));
    await tester.pumpAndSettle();
    final services = find.byKey(const ValueKey('nearby-offers-public'));
    await tester.ensureVisible(services);
    await tester.tap(services);
    expect(offered, 1);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  test('Product versus service actions retain the selling gate', () {
    expect(nearbyOfferLabel('spaza', canShop: true), 'Buy here');
    expect(nearbyOfferLabel('spaza', canShop: false), 'Buy here');
    expect(nearbyOfferLabel('beauty', canShop: false), 'Book us');
    expect(nearbyOfferLabel('wholesale', canShop: false), 'Wholesale');
  });

  testWidgets('Shop popup adds only real published products and opens the existing basket', (tester) async {
    tester.view.physicalSize = const Size(440, 1250);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    final session = ShopperSession(store: MemoryStore());
    final chosen = app.areas.first;
    final merchant = app.Shop.fromJson({
      'id':'verified-shop','name':'Verified corner shop','shopCategory':'spaza',
      'identityVerified':true,'latitude':chosen.lat+.002,'longitude':chosen.lng,
      'pickupEnabled':true,'deliveryEnabled':true,
      'commerce':{'onlineOrdersEnabled':true,'onlineOrdersReady':true},
      'products':[{'id':'bread','name':'Fresh bread','category':'Bakery',
        'priceCents':1800,'stock':3,'inStock':true}],
      'services':{'onlineOrdersEnabled':true,'liveChat':false},
    });
    await tester.pumpWidget(MaterialApp(home: app.ShopperHome(
      enableBackgroundServices:false, nearbyMarketplaceEnabled:true,
      initialArea:chosen, session:session, catalogueLoader:() async => [merchant],
      directoryLoader:(_, __, ___) async => [],
    )));
    await tester.pumpAndSettle();
    final action = find.byKey(const ValueKey('nearby-offers-teyza-verified-shop'));
    expect(action, findsOneWidget);
    await tester.ensureVisible(action);
    await tester.tap(action);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('nearby-offer-sheet')), findsOneWidget);
    expect(find.text('Fresh bread'), findsOneWidget);
    expect(find.text('R18.00'), findsOneWidget);
    expect(find.text('Online shopping available'), findsOneWidget);
    expect(find.textContaining('Delivery available'), findsOneWidget);
    expect(find.text('Collection available'), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-offer-map')), findsOneWidget);
    final add = find.byKey(const ValueKey('nearby-add-bread'));
    await tester.ensureVisible(add);
    await tester.tap(add);
    await tester.pumpAndSettle();
    expect(find.text('Add more (1)'), findsOneWidget);
    final basket = find.byKey(const ValueKey('nearby-view-basket'));
    expect(find.descendant(of: basket, matching: find.text('1 item · R18.00')), findsOneWidget);
    expect(find.byKey(const ValueKey('floating-cart')), findsNothing);
    // The item remains visible and usable; the cart is a reserved footer.
    expect(tester.getBottomLeft(add).dy, lessThanOrEqualTo(tester.getTopLeft(basket).dy));
    await tester.ensureVisible(basket);
    await tester.tap(basket);
    await tester.pumpAndSettle();
    expect(find.text('Your basket'), findsOneWidget);
    expect(find.text('Fresh bread'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
    session.dispose();
  });

  testWidgets('Service popup offers an enquiry rather than checkout', (tester) async {
    tester.view.physicalSize = const Size(440, 1250);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: NearbyOfferSheet(
      name: 'Salon', load: () async => const NearbyOfferData(
        description:'Hair and beauty', heading:'Services & offerings', service:true,
        unavailable:'Booking requests require confirmation.', booking:noop,
        online:'Online checkout not enabled', delivery:'Delivery not confirmed',
        collection:'Collection not confirmed', payment:'Online card payment not confirmed',
        empty:'No published services', offers:[
          NearbyOffer(id:'braids',name:'Braids',price:'Request a quote',
            detail:'Service · Braiding', enquire:noop),
        ]),
    ))));
    await tester.pumpAndSettle();
    expect(find.text('Braids'), findsOneWidget);
    expect(find.text('Book us'), findsOneWidget);
    expect(find.text('Talk to us'), findsOneWidget);
    expect(find.text('Online checkout not enabled'), findsNothing);
    expect(find.byKey(const ValueKey('nearby-add-braids')), findsNothing);
    expect(find.byKey(const ValueKey('nearby-enquire-braids')), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-view-basket')), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  test('Published service highlights survive public variety category normalization', () {
    final shop = app.Shop.fromJson({
      'id':'salon','name':'Salon','identityVerified':true,'shopCategory':'variety',
      'serviceHighlights':[{'id':'braids','name':'Braids','kind':'service'}],
    });
    expect(shop.serviceHighlights.single['name'], 'Braids');
    expect(shop.canShop, isFalse);
  });

  testWidgets('Home mounts the new marketplace only for an explicitly enabled preview', (tester) async {
    tester.view.physicalSize = const Size(440, 1250);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    final session = ShopperSession(store: MemoryStore());
    final chosen = app.areas.first;
    final shop = OnlineShop('local', 'Local mini market', chosen.label, 'Public address', '',
        'overture_maps', '', chosen.lat + .003, chosen.lng,
        shopCategory: 'spaza', types: const ['convenience_store']);
    await tester.pumpWidget(MaterialApp(home: app.ShopperHome(
      enableBackgroundServices: false, nearbyMarketplaceEnabled: true,
      initialArea: chosen, session: session, catalogueLoader: () async => [],
      directoryLoader: (_, category, __) async => category == 'spaza' ? [shop] : [],
    )));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('teyza-nearby-marketplace')), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-marker-directory-local')), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
    session.dispose();
  });

}
