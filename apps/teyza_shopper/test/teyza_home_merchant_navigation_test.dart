import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/teyza_merchant_grid.dart';
import 'package:teyza_shopper/shopper_home.dart';

Shop _shop(String id, String name, String type) => Shop.fromJson({
      'id': id,
      'name': name,
      'shopCategory': type,
      'latitude': -29.8587,
      'longitude': 31.0218,
      'identityVerified': true,
      'pickupEnabled': true,
    });

Future<void> _start(WidgetTester tester) async {
  await tester.pumpWidget(MaterialApp(
      home: ShopperHome(
          initialArea: areas.first,
          enableBackgroundServices: false,
          catalogueLoader: () async => [
                _shop('spaza-home', 'Spaza Corner', 'spaza'),
                _shop('salon-home', 'Neighbourhood Salon', 'variety'),
                _shop('bulk-home', 'Wholesaler Test', 'wholesale')
              ],
          directoryLoader: (area, type, radius) async => [])));
  await tester.pump();
  await tester.pump(const Duration(seconds: 1));
  await tester.pumpAndSettle();
}

Future<void> revealHome(WidgetTester tester, Finder target) async {
  await tester.scrollUntilVisible(target, 170,
      scrollable: find
          .descendant(
              of: find.byKey(const PageStorageKey<String>('shopper-home')),
              matching: find.byType(Scrollable))
          .first);
  await tester.pumpAndSettle();
  await Scrollable.ensureVisible(tester.element(target), alignment: .25);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
      'Public home is usable while the first merchant catalogue is unresolved',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final pending = Completer<List<Shop>>();
    await tester.pumpWidget(MaterialApp(
        home: ShopperHome(
      initialArea: areas.first,
      enableBackgroundServices: false,
      catalogueLoader: () => pending.future,
      directoryLoader: (area, type, radius) async => [],
    )));
    await tester.pump(const Duration(milliseconds: 250));
    expect(find.byKey(const ValueKey('nav-home')), findsOneWidget);
    expect(find.byKey(const PageStorageKey<String>('shopper-home')),
        findsOneWidget);
    pending.complete([_shop('preloaded', 'Loaded Community Shop', 'spaza')]);
    await tester.pumpAndSettle();
    await revealHome(tester, find.byKey(const ValueKey('teyza-spaza-grid')));
    expect(find.byKey(const ValueKey('teyza-spaza-grid')), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Published stock belongs to one immersive storefront with a swipeable rail',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final shop = Shop.fromJson({
      'id': 'stocked-shop',
      'name': 'Stocked Community Spaza',
      'shopCategory': 'spaza',
      'latitude': -29.8587,
      'longitude': 31.0218,
      'identityVerified': true,
      'pickupEnabled': true,
      'products': [
        for (var i = 0; i < 7; i++)
          {
            'id': 'prod$i',
            'name': 'Local product $i',
            'category': 'Grocery',
            'priceCents': 1000 + i * 100,
            'stock': 15
          }
      ],
    });
    await tester.pumpWidget(MaterialApp(
        home: ShopperHome(
      initialArea: areas.first,
      enableBackgroundServices: false,
      catalogueLoader: () async => [shop],
      directoryLoader: (area, type, radius) async => [],
    )));
    await tester.pumpAndSettle();
    await revealHome(tester, find.byKey(const ValueKey('nearby-stocked-shop')));
    await tester.tap(find.byKey(const ValueKey('nearby-stocked-shop')));
    await tester.pumpAndSettle();
    final featured =
        find.byKey(const ValueKey('shop-stocked-shop-featured-rail'));
    final scroller = find
        .descendant(
            of: find.byKey(
                const PageStorageKey<String>('shop-profile-stocked-shop')),
            matching: find.byType(Scrollable))
        .first;
    await tester.scrollUntilVisible(featured, 160, scrollable: scroller);
    await tester.pumpAndSettle();
    expect(featured, findsOneWidget);
    expect(find.byKey(const ValueKey('nav-account')), findsNothing);
    expect(find.text('Stocked Community Spaza'), findsWidgets);
    await tester.tap(find.byKey(const ValueKey('teyza-back')));
    await tester.pumpAndSettle();
    expect(find.byKey(const PageStorageKey<String>('shopper-home')),
        findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Spaza tiles and local business tiles occupy separate category grids',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await _start(tester);
    final spaza = find.byKey(const ValueKey('teyza-spaza-grid'));
    final business = find.byKey(const ValueKey('teyza-businesses-grid'));
    await revealHome(tester, spaza);
    expect(spaza, findsOneWidget);
    expect(find.descendant(of: spaza, matching: find.text('Spaza Corner')),
        findsOneWidget);
    expect(
        find.descendant(of: spaza, matching: find.text('Neighbourhood Salon')),
        findsNothing);
    expect(find.descendant(of: spaza, matching: find.text('Wholesaler Test')),
        findsNothing);
    // The home feed builds lower sections lazily. Scroll to the second
    // independent grid, not to an assumed immediately-mounted element.
    final home = find.byKey(const PageStorageKey<String>('shopper-home'));
    for (var attempt = 0;
        attempt < 12 && business.evaluate().isEmpty;
        attempt++) {
      await tester.drag(home, const Offset(0, -160));
      await tester.pumpAndSettle();
    }
    expect(business, findsOneWidget);
    expect(
        find.descendant(
            of: business, matching: find.text('Neighbourhood Salon')),
        findsOneWidget);
    expect(find.descendant(of: business, matching: find.text('Spaza Corner')),
        findsNothing);
    expect(
        find.descendant(of: business, matching: find.text('Wholesaler Test')),
        findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Merchant detail back arrow restores home instead of leaving application',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await _start(tester);
    final tile = find.byKey(const ValueKey('nearby-spaza-home'));
    await revealHome(tester, tile);
    await tester.tap(tile);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('teyza-back')), findsOneWidget);
    expect(find.byKey(const ValueKey('seller-profile-spaza-home')),
        findsOneWidget);
    expect(find.byKey(const ValueKey('change-shop')), findsNothing);
    expect(find.byKey(const ValueKey('nav-account')), findsNothing);
    expect(
        find.byKey(const PageStorageKey<String>('shopper-home')), findsNothing);
    await tester.tap(find.byKey(const ValueKey('teyza-back')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('teyza-spaza-grid')), findsOneWidget);
    expect(find.byKey(const ValueKey('teyza-back')), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Registration choice consumes Back before leaving Account',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await _start(tester);
    await tester.tap(find.byKey(const ValueKey('nav-account')));
    await tester.pumpAndSettle();
    final signup = find.text('Create an account');
    await tester.ensureVisible(signup);
    await tester.pumpAndSettle();
    await tester.tap(signup);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('registration-seller')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('teyza-back')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('registration-seller')), findsNothing);
    expect(find.text('Create an account'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Sign in to Teyza', skipOffstage: false), -180);
    await tester.pumpAndSettle();
    expect(find.text('Sign in to Teyza'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('teyza-back')));
    await tester.pumpAndSettle();
    expect(find.byKey(const PageStorageKey<String>('shopper-home')),
        findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'Community shop shelf swipes left and right without View all redirect',
      (tester) async {
    var opened = 0, all = 0;
    final items = List.generate(
        10,
        (i) => TeyzaMerchantGridItem(
            id: 'shop$i',
            name: 'Neighbourhood merchant $i',
            subtitle: 'Verified local shop',
            image: const Icon(Icons.storefront_rounded),
            onTap: () => opened++));
    await tester.binding.setSurfaceSize(const Size(340, 740));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: SingleChildScrollView(
                child: TeyzaMerchantGrid(
                    categoryKey: 'spaza',
                    merchants: items,
                    onViewAll: () => all++,
                    emptyLabel: 'No shops')))));
    expect(find.byKey(const ValueKey('teyza-spaza-grid')), findsOneWidget);
    expect(find.byKey(const ValueKey('teyza-spaza-horizontal-shelf')),
        findsOneWidget);
    expect(find.byKey(const ValueKey('teyza-spaza-view-all')), findsNothing);
    final rail = find.byKey(const ValueKey('teyza-spaza-horizontal-shelf'));
    await tester.drag(rail, const Offset(-700, 0));
    await tester.pumpAndSettle();
    await tester.drag(rail, const Offset(-700, 0));
    await tester.pumpAndSettle();
    await tester.drag(rail, const Offset(-700, 0));
    await tester.pumpAndSettle();
    final last = find.byKey(const ValueKey('nearby-shop9'));
    expect(last, findsOneWidget);
    await tester.tap(last);
    await tester.pumpAndSettle();
    expect(opened, 1);
    expect(all, 0);
    expect(tester.takeException(), isNull);
  });
}
