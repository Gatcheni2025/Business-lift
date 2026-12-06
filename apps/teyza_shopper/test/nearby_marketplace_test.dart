import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:teyza_shopper/shopper_home.dart' as app;
import 'package:teyza_shopper/shopper_auth.dart';
import 'session_test.dart' show MemoryStore;
import 'package:teyza_shopper/nearby_marketplace.dart';
import 'package:teyza_shopper/shopper_discovery.dart';

const center = LatLng(-29.8587, 31.0218);
void noop() {}
NearbyMapBusiness entry(String id, double lat, {String category = 'spaza',
    String phone = '', bool verified = false, VoidCallback? chat,
    VoidCallback? shop, Future<String> Function()? resolvePhone}) => NearbyMapBusiness(
  id: id, name: 'Business $id', category: category,
  description: category == 'beauty' ? 'Hair salon' : 'Local groceries',
  point: LatLng(lat, center.longitude), onProfile: noop, onDirections: noop,
  phone: phone, verified: verified, onChat: chat, onShop: shop,
  resolvePhone: resolvePhone);

void main() {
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
  testWidgets('Card, marker, contact permissions and swipe stay linked', (tester) async {
    tester.view.physicalSize = const Size(440, 1250);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var chatted = false;
    Uri? launched;
    final queries = <String>[];
    final a = entry('one', center.latitude + .004, verified: true,
        phone: '+27311234567', chat: () => chatted = true);
    final b = entry('two', center.latitude + .02, category: 'beauty');
    final outside = entry('outside', center.latitude + .12);
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: SingleChildScrollView(
      child: TeyzaNearbyMarketplace(origin: center, locationLabel: 'Durban',
        requestSpacing: Duration.zero, onChooseLocation: noop,
        loadDirectory: (_, category, radius) async {
          queries.add('$category:$radius'); return <OnlineShop>[];
        }, compose: (_) => [b, outside, a],
        externalLauncher: (uri) async { launched = uri; return true; }),
    ))));
    await tester.pumpAndSettle();
    expect(queries, ['spaza:5','variety:5','wholesale:5']);
    expect(find.byKey(const ValueKey('nearby-marker-outside')), findsNothing);
    expect(find.byKey(const ValueKey('nearby-marker-one')), findsOneWidget);
    await tester.ensureVisible(find.byKey(const ValueKey('nearby-card-one')));
    await tester.tap(find.byKey(const ValueKey('nearby-card-one')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('nearby-details-one')), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-chat')), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-shop')), findsNothing);
    await tester.ensureVisible(find.byKey(const ValueKey('nearby-chat')));
    await tester.tap(find.byKey(const ValueKey('nearby-chat')));
    expect(chatted, isTrue);
    await tester.tap(find.byKey(const ValueKey('nearby-call')));
    await tester.pumpAndSettle();
    expect(launched, Uri(scheme: 'tel', path: '+27311234567'));
    final pages = find.byKey(const ValueKey('nearby-swipe-cards'));
    await tester.ensureVisible(pages);
    await tester.drag(pages, const Offset(-340, 0));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('nearby-details-two')), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-chat')), findsNothing);
    expect(find.byKey(const ValueKey('nearby-call')), findsNothing);
    expect(find.byKey(const ValueKey('nearby-shop')), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('Directory contact is resolved only after selecting a listing', (tester) async {
    tester.view.physicalSize = const Size(440, 1250);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var resolved = 0;
    final listing = entry('public', center.latitude + .003,
        resolvePhone: () async { resolved++; return '+27311234567'; });
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: SingleChildScrollView(
        child: TeyzaNearbyMarketplace(origin: center, locationLabel: 'Durban',
          requestSpacing: Duration.zero, onChooseLocation: noop,
          compose: (_) => [listing], loadDirectory: (_, __, ___) async => <OnlineShop>[],
        )))));
    await tester.pumpAndSettle();
    expect(resolved, 0);
    final marker = find.byKey(const ValueKey('nearby-marker-public'));
    await tester.ensureVisible(marker);
    await tester.tap(marker);
    await tester.pumpAndSettle();
    expect(resolved, 1);
    expect(find.byKey(const ValueKey('nearby-details-public')), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-call')), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-chat')), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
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
