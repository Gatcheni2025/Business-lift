import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_accounts.dart';
import 'package:teyza_shopper/approved_promotions.dart';
import 'package:teyza_shopper/shop_deep_link.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/shopper_welcome.dart';
import 'package:teyza_shopper/supplier_storefront.dart';
import 'package:teyza_shopper/vps_supplier_checkout.dart';

import 'gadgetgyz_163_test.dart' as domestic;
import 'premium_marketplace_151_test.dart' as cj;

const productId =
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const otherId =
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const missingId =
    'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';

Future<ShopperSession> openApp(
  WidgetTester t, {
  String? initialRoute,
  SupplierFeedLoader? supplierLoader,
  bool existingLocation = true,
  bool showLaunchIntro = false,
}) async {
  SharedPreferences.setMockInitialValues({});
  t.view.physicalSize = const Size(390, 844);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
  final session = ShopperSession()..isReady = true;
  addTearDown(session.dispose);
  await t.pumpWidget(
    TeyzaAccountsApp(
      session: session,
      nativeMap: false,
      premiumShop: true,
      initialRoute: initialRoute,
      showLaunchIntro: showLaunchIntro,
      initialPoint: existingLocation ? const LatLng(-29.74, 30.99) : null,
      requestSpacing: Duration.zero,
      loader: (_, __, ___) async => [],
      nativeSessionLookup: () async => false,
      supplierLoader: supplierLoader ?? () async => [],
    ),
  );
  await t.pumpAndSettle();
  return session;
}

List<SupplierOffer> currentOffers() {
  final now = DateTime.now().toUtc();
  return parseGadgetGyzFeed(
    domestic.envelope(now, [
      domestic.row(now, idValue: otherId)..['title'] = 'Other bag',
      domestic.row(now, idValue: productId)
        ..['title'] = 'Exact laptop bag'
        ..['priceCents'] = 23515,
    ]),
    now: now,
  );
}

void expectNationwide(WidgetTester t) {
  expect(find.byKey(const ValueKey('shop-nationwide')), findsOneWidget);
  expect(find.byKey(const ValueKey('supplier-search')), findsOneWidget);
  expect(find.byType(SupplierShopPage), findsOneWidget);
  expect(find.byType(SupplierDetailPage), findsNothing);
  expect(find.byType(SupplierCheckoutPage), findsNothing);
  expect(t.takeException(), isNull);
}

void expectProduct(WidgetTester t) {
  final detail = t.widget<SupplierDetailPage>(find.byType(SupplierDetailPage));
  expect(detail.item.id, productId);
  expect(detail.item.title, 'Exact laptop bag');
  expect(detail.item.priceCents, 23515);
  expect(detail.item.domestic, isTrue);
  expect(detail.store.supplierCart?.count ?? 0, 0);
  expect(find.byType(SupplierCheckoutPage), findsNothing);
  expect(t.takeException(), isNull);
}

void main() {
  testWidgets(
    'Linked product retains only verified matching profitable promotion, not an unapproved discount',
    (t) async {
      final now = DateTime.now().toUtc();
      final base = currentOffers().singleWhere((p) => p.id == productId);
      final row = {
        'id': productId,
        'regular': 23515,
        'approvedRegular': 23515,
        'sale': 21000,
        'marginVerified': true,
        'minimumBps': 700,
      };
      final response = {
        'schema': 170,
        'currency': 'ZAR',
        'generatedAt': now.toIso8601String(),
        'validUntil': now.add(const Duration(minutes: 5)).toIso8601String(),
        'entries': [row],
      };
      final approved = readPromotions(response, now)[productId];
      await openApp(
        t,
        initialRoute: 'teyza://open/shop?product=$productId',
        supplierLoader: () async => [base.applyPromotion(approved)],
      );
      var detail = t.widget<SupplierDetailPage>(
        find.byType(SupplierDetailPage),
      );
      expect(detail.item.id, productId);
      expect(detail.item.priceCents, 21000);
      expect(detail.item.regular, 23515);
      expect(detail.item.checkoutCandidate, isTrue);
      expect(detail.store.supplierCart?.count ?? 0, 0);
      expect(find.byType(SupplierCheckoutPage), findsNothing);
      await t.pumpWidget(const SizedBox.shrink());

      row['marginVerified'] = false;
      await openApp(
        t,
        initialRoute: 'teyza://open/shop?product=$productId',
        supplierLoader: () async => [
          base.applyPromotion(readPromotions(response, now)[productId]),
        ],
      );
      detail = t.widget<SupplierDetailPage>(find.byType(SupplierDetailPage));
      expect(detail.item.id, productId);
      expect(detail.item.priceCents, 23515);
      expect(detail.item.checkoutCandidate, isFalse);
      expect(detail.store.supplierCart?.count ?? 0, 0);
      expect(find.byType(SupplierCheckoutPage), findsNothing);
      await t.pumpWidget(const SizedBox.shrink());
    },
  );

  test('QA-only Shop URI cannot open a production app', () {
    final link = ShopDeepLink.parse(
      'teyza-test://open/shop?product=$productId',
    );
    if (const bool.fromEnvironment('TEYZA_FULL_SANDBOX')) {
      expect(link?.productId, productId);
    } else {
      expect(link, isNull);
    }
    expect(ShopDeepLink.parse('teyza-test://wrong/shop'), isNull);
    expect(
      ShopDeepLink.parse('teyza-test://open/business-registration/login'),
      isNull,
    );
  });

  if (const bool.fromEnvironment('TEYZA_FULL_SANDBOX')) {
    testWidgets(
      'QA Android platform URI opens exact product on cold and warm entry',
      (t) async {
        t.platformDispatcher.defaultRouteNameTestValue =
            'teyza-test://open/shop?product=$productId';
        addTearDown(t.platformDispatcher.clearDefaultRouteNameTestValue);
        await openApp(
          t,
          existingLocation: false,
          supplierLoader: () async => currentOffers(),
        );
        expectProduct(t);
        await t.binding.handlePopRoute();
        await t.pumpAndSettle();
        expectNationwide(t);
        await t.binding.handlePushRoute(
          'teyza-test://open/shop?product=$productId',
        );
        await t.pumpAndSettle();
        expectProduct(t);
        await t.pumpWidget(const SizedBox.shrink());
      },
    );
  }

  test(
    'Shop link is token-free and scopes only the explicit public product',
    () {
      expect(ShopDeepLink.parse('teyza://open/shop'), isNotNull);
      expect(ShopDeepLink.parse('teyza://open/shop')?.productId, isNull);
      expect(
        ShopDeepLink.parse('teyza://open/shop?product=$productId')?.productId,
        productId,
      );
      expect(
        ShopDeepLink.parse('/shop?product=$productId')?.productId,
        productId,
      );
      for (final route in [
        'teyza://open/shop?product=bad',
        'teyza://open/shop?product=${productId.toUpperCase()}',
        '/shop?product=$productId&product=$otherId',
      ]) {
        expect(ShopDeepLink.parse(route), isNotNull);
        expect(ShopDeepLink.parse(route)?.productId, isNull);
      }
      for (final route in [
        'https://evil.invalid/shop?product=$productId',
        'teyza://wrong/shop?product=$productId',
        'teyza://user@open/shop',
        'teyza://open:9/shop',
        'teyza://open/shop?product=$productId&price=1',
        'teyza://open/shop#buy',
        '//open/shop',
        '/shop/extra',
        'teyza://open/business-registration/login?provider=apple',
        '/i/${List.filled(32, 'a').join()}',
      ]) {
        expect(ShopDeepLink.parse(route), isNull, reason: route);
      }
    },
  );

  testWidgets(
    'Cold platform URL opens the exact fresh item; back returns to Nationwide without replay',
    (t) async {
      t.platformDispatcher.defaultRouteNameTestValue =
          'teyza://open/shop?product=$productId';
      addTearDown(t.platformDispatcher.clearDefaultRouteNameTestValue);
      final session = await openApp(
        t,
        existingLocation: false,
        showLaunchIntro: true,
        supplierLoader: () async => currentOffers(),
      );
      expectProduct(t);
      expect(session.userId, isNull);
      expect(find.byType(ShopperWelcome), findsNothing);
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expectNationwide(t);
      expect(find.byKey(const ValueKey('nav-shop')), findsOneWidget);
      expect(find.text('Confirm your location'), findsNothing);
      await t.tap(find.byKey(const ValueKey('nav-home')));
      await t.pumpAndSettle();
      await t.tap(find.byKey(const ValueKey('nav-shop')));
      await t.pumpAndSettle();
      expectNationwide(t);
      await t.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets(
    'General link and malformed ID navigate to Shop, not account or checkout',
    (t) async {
      for (final route in ['teyza://open/shop', '/shop?product=bad']) {
        await openApp(
          t,
          initialRoute: route,
          supplierLoader: () async => currentOffers(),
        );
        expectNationwide(t);
        await t.pumpWidget(const SizedBox.shrink());
      }
    },
  );

  testWidgets(
    'Missing ID and an expired offer stay in Shop; no other product substituted',
    (t) async {
      await openApp(
        t,
        initialRoute: 'teyza://open/shop?product=$missingId',
        supplierLoader: () async => currentOffers(),
      );
      expectNationwide(t);
      expect(
        find.text(
          'This product is no longer available. Explore Nationwide Shop.',
        ),
        findsOneWidget,
      );
      await t.pumpWidget(const SizedBox.shrink());
      final old = DateTime.now().toUtc().subtract(const Duration(minutes: 31));
      final expired = parseGadgetGyzFeed(
        domestic.envelope(old, [domestic.row(old)]),
        now: old,
      );
      var expiredLoads = 0;
      await openApp(
        t,
        initialRoute: '/shop?product=$productId',
        supplierLoader: () async {
          expiredLoads++;
          return expired;
        },
      );
      expectNationwide(t);
      await t.pump(const Duration(seconds: 2));
      expect(expiredLoads, lessThanOrEqualTo(2));
      expect(
        find.text(
          'This product is no longer available. Explore Nationwide Shop.',
        ),
        findsOneWidget,
      );
      await t.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets('Matching CJ ID does not replace unavailable domestic item', (
    t,
  ) async {
    final now = DateTime.now().toUtc();
    final otherSupplier = parseSupplierFeed(cj.envelope(now), now: now);
    await openApp(
      t,
      initialRoute: '/shop?product=$productId',
      supplierLoader: () async => otherSupplier,
    );
    expectNationwide(t);
    expect(
      find.text(
        'This product is no longer available. Explore Nationwide Shop.',
      ),
      findsOneWidget,
    );
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
    'A failed supplier refresh leaves the linked shopper in Nationwide',
    (t) async {
      await openApp(
        t,
        initialRoute: '/shop?product=$productId',
        supplierLoader: () async => throw StateError('fixture unavailable'),
      );
      expectNationwide(t);
      expect(
        find.text(
          'Catalogue temporarily unavailable. Refresh Shop to try again.',
        ),
        findsOneWidget,
      );
      await t.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets(
    'Warm native URL preserves account route and rejects foreign authority before normalization',
    (t) async {
      final session = await openApp(
        t,
        initialRoute: '/',
        supplierLoader: () async => currentOffers(),
      );
      await t.tap(find.byKey(const ValueKey('nav-account')));
      await t.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('directory-login-google')),
        findsOneWidget,
      );
      await t.binding.handlePushRoute('teyza://wrong/shop?product=$productId');
      await t.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('directory-login-google')),
        findsOneWidget,
      );
      expect(find.byType(SupplierDetailPage), findsNothing);
      await t.binding.handlePushRoute('teyza://open/shop?product=$productId');
      await t.pumpAndSettle();
      expectProduct(t);
      expect(session.userId, isNull);
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expectNationwide(t);
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('directory-login-google')),
        findsOneWidget,
      );
      await t.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets(
    'Warm relative Shop link can fail or finish after leaving without opening a detail',
    (t) async {
      var loads = 0;
      final pending = Completer<List<SupplierOffer>>();
      await openApp(
        t,
        initialRoute: '/',
        supplierLoader: () {
          if (++loads > 1) return pending.future;
          return Future.value(currentOffers());
        },
      );
      await t.binding.handlePushRoute('/shop?product=$productId');
      await t.pump(const Duration(milliseconds: 350));
      await t.pump(const Duration(milliseconds: 350));
      expect(find.byType(SupplierShopPage), findsOneWidget);
      await t.binding.handlePopRoute();
      pending.complete(currentOffers());
      await t.pumpAndSettle();
      expect(find.byType(SupplierDetailPage), findsNothing);
      expect(find.byKey(const ValueKey('nav-home')), findsOneWidget);
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox.shrink());
    },
  );
}
