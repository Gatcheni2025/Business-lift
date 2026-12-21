import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_preview.dart' show TeyzaDirectoryScreen;
import 'package:latlong2/latlong.dart';
import 'package:teyza_shopper/directory_location.dart';
import 'package:teyza_shopper/local_benefits.dart';
import 'package:teyza_shopper/local_benefits_api.dart';
import 'package:teyza_shopper/local_benefits_area.dart';
import 'package:teyza_shopper/nearby_marketplace.dart';
import 'package:teyza_shopper/shopper_auth.dart';

class LocalSession extends ShopperSession {
  LocalSession() {
    isReady = true;
    userId = 'shopper';
    idToken = 'fixture';
    anonymousShopper = false;
  }
  void swap() {
    userId = 'different';
    notifyListeners();
  }
}

const point = LatLng(-29.85, 31.02);
const store = {
  'id': 's',
  'name': 'Neighbourhood tools',
  'lat': -29.85,
  'lon': 31.02,
  'km': 3,
  'opens': 480,
  'closes': 1320,
  'days': [1, 2],
  'selling': true,
  'pickup': true,
};
void main() {
  test(
    'Whole cents, overnight trading in SAST, and extended discovery rings',
    () {
      expect(localCents('12,45'), 1245);
      expect(localCents('12.456'), isNull);
      expect(localCents('-1'), isNull);
      expect(localCents('50000.99'), isNull);
      expect(tradingNow({}, DateTime.utc(2026, 12, 14)), isNull);
      const shop = {
        'opens': 1200,
        'closes': 120,
        'days': [1],
      };
      expect(tradingNow(shop, DateTime.utc(2026, 12, 14, 22, 30)), isTrue);
      expect(tradingNow(shop, DateTime.utc(2026, 12, 15, 0)), isFalse);
      expect(nextNearbyRadius(20), 30);
      expect(nextNearbyRadius(30), 50);
      expect(nextNearbyRadius(50), isNull);
    },
  );
  testWidgets('area suggestions return a township without setting GPS', (
    t,
  ) async {
    Object? result;
    await t.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (ctx) => Scaffold(
            body: TextButton(
              onPressed: () async {
                result = await Navigator.push<Object>(
                  ctx,
                  MaterialPageRoute(
                    builder: (_) => LocalAreaPicker(
                      presets: const {'Durban': point},
                      resolve: (q) async => [
                        const DirectoryLocation(
                          LatLng(-26.2678, 27.8585),
                          'Soweto, Gauteng',
                        ),
                      ],
                    ),
                  ),
                );
              },
              child: const Text('Change area'),
            ),
          ),
        ),
      ),
    );
    await t.tap(find.text('Change area'));
    await t.pumpAndSettle();
    await t.enterText(find.byKey(const ValueKey('area-name')), 'Soweto');
    await t.tap(find.byTooltip('Find area'));
    await t.pumpAndSettle();
    expect(find.text('Durban'), findsNothing);
    await t.tap(find.text('Soweto, Gauteng'));
    await t.pumpAndSettle();
    expect((result as DirectoryLocation).point.latitude, -26.2678);
  });
  testWidgets(
    'Browse Soweto from Durban, preserve the original and return in one tap',
    (t) async {
      const home = DirectoryLocation(point, 'Durban');
      SharedPreferences.setMockInitialValues({
        directoryLocationKey: home.encode(),
      });
      t.view.physicalSize = const Size(390, 844);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      await t.pumpWidget(
        MaterialApp(
          home: TeyzaDirectoryScreen(
            nativeMap: false,
            showPreviewBanner: false,
            requestSpacing: Duration.zero,
            loader: (_, __, ___) async => [],
            refreshLocation: () async => home,
          ),
        ),
      );
      await t.pumpAndSettle();
      final change = find.byKey(const ValueKey('directory-header-location'));
      await t.tap(change);
      await t.pumpAndSettle();
      await t.enterText(find.byKey(const ValueKey('area-name')), 'Soweto');
      await t.pumpAndSettle();
      await t.tap(find.widgetWithText(ListTile,'Soweto'));
      await t.pumpAndSettle();
      final view = t.widget<TeyzaNearbyMarketplace>(
        find.byType(TeyzaNearbyMarketplace),
      );
      expect(view.browsingArea, isTrue);
      expect(view.originIsGps, isFalse);
      expect(view.origin.latitude, -26.2678);
      expect((await restoreDirectoryLocation())!.point, point);
      await t.tap(change);
      await t.pumpAndSettle();
      await t.tap(find.text('Back to my area'));
      await t.pumpAndSettle();
      expect(
        t
            .widget<TeyzaNearbyMarketplace>(find.byType(TeyzaNearbyMarketplace))
            .origin,
        point,
      );
      await t.pumpWidget(const SizedBox.shrink());
    },
  );
  for (final owner in [false, true]) {
    testWidgets('Open the selected benefit with its tab in view, seller = $owner', (t) async {
      final session = LocalSession();
      final tab = owner ? 'Reviews' : 'Receipts';
      t.view.physicalSize = const Size(360, 740);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      await t.pumpWidget(MaterialApp(home: LocalBenefits(
        session: session, initialTab: tab,
        owner: owner ? 's' : null, centre: point, area: 'Durban',
        request: (_, __) async => {},
      )));
      await t.pumpAndSettle();
      final chip = find.byKey(ValueKey('local-$tab'));
      expect(t.widget<ChoiceChip>(chip).selected, isTrue);
      expect(chip.hitTestable(), findsOneWidget);
      await t.pumpWidget(const SizedBox.shrink());
      session.dispose();
    });
    testWidgets('Narrow layout and sign out, business account = $owner', (
      t,
    ) async {
      t.view.physicalSize = const Size(360, 760);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final session = LocalSession();
      final calls = <LocalRow>[];
      await t.pumpWidget(
        MaterialApp(
          home: LocalBenefits(
            session: session,
            owner: owner ? 's' : null,
            centre: point,
            area: 'Durban',
            request: (action, d) async {
              calls.add(d);
              if (action == 'near')
                return {
                  'shops': [store],
                  'products': [
                    {
                      'id': 'p',
                      'name': 'Hammer 2kg',
                      'price': 1499,
                      'shop': 's',
                      'available': true,
                      'category': 'Hardware',
                    },
                  ],
                };
              if (action == 'seller')
                return {
                  'info': {...store, 'online': true},
                  'stats': {'sales': '7100'},
                  'stock': [
                    {'name': 'Tea', 'price': 400, 'stock': 1},
                  ],
                };
              return {
                'receipts': [
                  {
                    'id': 'private-id',
                    'shop': 's',
                    'items': [],
                    'total': 500,
                    'subtotal': 500,
                    'status': 'completed',
                    'eligible': true,
                  },
                ],
              };
            },
          ),
        ),
      );
      await t.pumpAndSettle();
      final tabs = owner
          ? [
              'Overview',
              'Requests',
              'Publish',
              'Appointments',
              'Loyalty',
              'Customers',
              'Wholesale',
              'Reviews',
              'Business page',
            ]
          : [
              'Today',
              'Find it for me',
              'Prices',
              'Businesses',
              'Bookings',
              'Alerts',
              'Rewards',
              'Receipts',
            ];
      if (!owner) {
        final wide = find.widgetWithText(ChoiceChip, '50 km');
        await t.ensureVisible(wide);
        await t.pumpAndSettle();
        await t.tap(wide);
        await t.pumpAndSettle();
        expect(calls.last['km'], 50);
      }
      for (final name in tabs) {
        final chip = find.byKey(ValueKey('local-$name'));
        await t.ensureVisible(chip);
        await t.pumpAndSettle();
        await t.tap(chip);
        await t.pumpAndSettle();
        expect(t.takeException(), isNull, reason: name);
        if (name == 'Prices') expect(find.text('Hammer 2kg'), findsOneWidget);
      }
      if (!owner) expect(find.text('Order private-id'), findsOneWidget);
      session.swap();
      await t.pumpAndSettle();
      expect(find.text('Order private-id'), findsNothing);
      expect(find.text('Sign in again to open Local.'), findsOneWidget);
      await t.pumpWidget(const SizedBox.shrink());
    });
  }
}
