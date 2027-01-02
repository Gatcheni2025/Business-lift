import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/nearby_marketplace.dart';
import 'package:teyza_shopper/supplier_storefront.dart';

const _origin = LatLng(-29.812, 31.012);

NearbyMapBusiness _biz(String id, String name, String category, double dLat, double dLng) =>
    NearbyMapBusiness(
      id: id,
      name: name,
      category: category,
      description: category,
      point: LatLng(_origin.latitude + dLat, _origin.longitude + dLng),
      onProfile: () {},
      onDirections: () {},
      verified: true,
    );

void _expectRadiusFit(WidgetTester tester, MapController controller, LatLng origin, int radiusKm) {
  final circle = tester.widget<CircleLayer>(find.byKey(ValueKey('nearby-radius-circle-$radiusKm'))).circles.single;
  expect(circle.radius, radiusKm * 1000);
  expect(circle.point.latitude, closeTo(origin.latitude, 0.0001));
  expect(circle.point.longitude, closeTo(origin.longitude, 0.0001));
  expect(controller.camera.center.latitude, closeTo(origin.latitude, 0.02));
  expect(controller.camera.center.longitude, closeTo(origin.longitude, 0.02));
  final visible = controller.camera.visibleBounds;
  final dLat = radiusKm / 111.195;
  final dLon = dLat / math.max(.2, math.cos(origin.latitude * math.pi / 180));
  expect(visible.north, greaterThanOrEqualTo(origin.latitude + dLat - 0.002));
  expect(visible.south, lessThanOrEqualTo(origin.latitude - dLat + 0.002));
  expect(visible.east, greaterThanOrEqualTo(origin.longitude + dLon - 0.002));
  expect(visible.west, lessThanOrEqualTo(origin.longitude - dLon + 0.002));
}

void main() {
  testWidgets('Radius chip fits the camera to the circle and redraws it', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});

    final store = SupplierStore(loader: () async => []);
    final businesses = [
      _biz('near', 'Near shop', 'retail', 0.004, 0.002),
      _biz('overlap-a', 'Overlap shop A', 'spaza', 0.0041, 0.0021),
      _biz('far', 'Far shop', 'wholesale', 0.08, 0.01),
    ];

    Widget app(LatLng origin) => MaterialApp(
          home: Scaffold(
            body: TeyzaNearbyMarketplace(
              origin: origin,
              locationLabel: 'Avoca Hills',
              locationConfirmed: true,
              loadDirectory: (_, __, ___) async => [],
              compose: (_) => businesses,
              onChooseLocation: () {},
              requestSpacing: Duration.zero,
              premiumDiscovery: true,
              supplierStore: store,
              shopBuilder: () => SupplierShopPage(
                store: store,
                location: 'Avoca Hills',
                onLocation: () {},
                onBag: () {},
                onNearby: () {},
              ),
            ),
          ),
        );

    await tester.pumpWidget(app(_origin));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('shop-nearby')));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('nearby-radius-30')), findsNothing);
    expect(find.byKey(const ValueKey('nearby-radius-50')), findsNothing);
    expect(find.text('30 km'), findsNothing);
    expect(find.textContaining('nearby-cluster'), findsNothing);
    expect(find.byKey(const ValueKey('nearby-marker-near')), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-marker-overlap-a')), findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-marker-far')), findsNothing);

    final map = tester.widget<FlutterMap>(find.byType(FlutterMap));
    final controller = map.mapController!;
    final zoomAt3 = controller.camera.zoom;
    _expectRadiusFit(tester, controller, _origin, 3);

    await tester.tap(find.byKey(const ValueKey('nearby-radius-1')));
    await tester.pumpAndSettle();
    _expectRadiusFit(tester, controller, _origin, 1);
    expect(controller.camera.zoom, greaterThan(zoomAt3));
    expect(find.byKey(const ValueKey('nearby-marker-far')), findsNothing);

    final zoomAt1 = controller.camera.zoom;
    final twenty = find.byKey(const ValueKey('nearby-radius-20'), skipOffstage: false);
    await tester.ensureVisible(twenty);
    await tester.pumpAndSettle();
    await tester.tap(twenty);
    await tester.pumpAndSettle();
    _expectRadiusFit(tester, controller, _origin, 20);
    expect(controller.camera.zoom, lessThan(zoomAt1));
    expect(find.byKey(const ValueKey('nearby-marker-far')), findsOneWidget);

    const moved = LatLng(-29.830, 31.030);
    await tester.pumpWidget(app(moved));
    await tester.pumpAndSettle();
    _expectRadiusFit(tester, controller, moved, 20);

    await tester.pumpWidget(const SizedBox.shrink());
    store.dispose();
  });
}
