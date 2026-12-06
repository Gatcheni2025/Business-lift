import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_preview.dart';
import 'package:teyza_shopper/nearby_offer_sheet.dart';
import 'package:teyza_shopper/shopper_discovery.dart';

void main() {
  testWidgets('Premium navigation explores real categories, cart and orders without enabling commerce', (t) async {
    SharedPreferences.setMockInitialValues({});
    t.view.physicalSize = const Size(390, 844);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home: TeyzaDirectoryScreen(
      initialPoint: const LatLng(-29.7402, 30.9920), nativeMap: false,
      requestSpacing: Duration.zero, showPreviewBanner: false,
      loader: (_, __, ___) async => <OnlineShop>[])));
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('nav-home')), findsOneWidget);
    await t.tap(find.byKey(const ValueKey('nav-explore')));
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('explore-category-page')), findsOneWidget);
    await t.tap(find.byKey(const ValueKey('explore-category-spaza')));
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('explore-category-page')), findsNothing);
    await t.tap(find.byKey(const ValueKey('nav-cart')));
    await t.pumpAndSettle();
    expect(find.text('Your cart is empty'), findsOneWidget);
    expect(find.text('Proceed to checkout'), findsNothing);
    await t.tap(find.byKey(const ValueKey('nav-orders')));
    await t.pumpAndSettle();
    expect(find.text('No orders to display'), findsOneWidget);
    expect(t.takeException(), isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Premium profile only enables real published verified commerce', (t) async {
    t.view.physicalSize = const Size(390, 844);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    var added = 0;
    NearbyOfferData data({required bool verified}) => NearbyOfferData(
      heading: 'Products', description: 'Local shop', online: 'Online shopping available',
      delivery: 'Collection only', collection: 'Collection available',
      payment: 'Cash', empty: 'No products', verified: verified, canBuy: verified,
      offers: [NearbyOffer(id: 'bread', name: 'Bread', price: 'R18.00', stock: 3,
        add: () async { added++; return added; })]);
    await t.pumpWidget(MaterialApp(home: Scaffold(body: NearbyOfferSheet(name: 'Test shop',
      premium: true, load: () async => data(verified: false)))));
    await t.pumpAndSettle();
    expect(find.text('Shop now'), findsNothing);
    expect(find.byKey(const ValueKey('nearby-add-bread')), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
    await t.pumpWidget(MaterialApp(home: Scaffold(body: NearbyOfferSheet(name: 'Approved shop',
      premium: true, load: () async => data(verified: true)))));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const ValueKey('nearby-primary-action')));
    await t.pumpAndSettle();
    final buy = find.byKey(const ValueKey('nearby-add-bread'));
    await t.ensureVisible(buy);
    await t.tap(buy);
    await t.pumpAndSettle();
    expect(added, 1);
    expect(t.takeException(), isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });
}
