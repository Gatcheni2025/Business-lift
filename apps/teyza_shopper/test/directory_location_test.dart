import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_location.dart';
import 'package:teyza_shopper/directory_preview.dart';
import 'package:teyza_shopper/teyza_native_map.dart';

void main() {
  const location = DirectoryLocation(LatLng(-29.7402, 30.9920), '12 Example Road, Durban');
  test('Confirmed location persists as a single valid coordinate and address record', () async {
    SharedPreferences.setMockInitialValues({});
    expect(await restoreDirectoryLocation(), isNull);
    expect(await saveDirectoryLocation(location), isTrue);
    final restored = await restoreDirectoryLocation();
    expect(restored?.point, location.point);
    expect(restored?.address, location.address);
    expect(restored?.verifiedAreas,isEmpty);
    const withArea=DirectoryLocation(LatLng(-29.74,30.99),'Private street address',locality:'Durban',subLocality:'Avoca Hills');
    expect(DirectoryLocation.decode(withArea.encode())?.verifiedAreas,['Avoca Hills','Durban']);
    expect(DirectoryLocation.decode('{"lat":0,"lon":0,"address":"bad"}'), isNull);
    expect(DirectoryLocation.decode('invalid'), isNull);
  });
  test('Named Mapbox features retain coordinates and category', () {
    final data = jsonDecode(teyzaMapPointsJson([const TeyzaMapPoint('shop', LatLng(-29.74, 30.99), 'spaza', false, name: 'Example Spaza')]));
    final properties = (data['features'] as List).single['properties'];
    expect(properties['name'], 'Example Spaza');
    expect(properties['category'], 'spaza');
    expect(properties['businessId'], 'shop');
  });
  testWidgets('First launch confirms real address once and restores it on reopen', (t) async {
    SharedPreferences.setMockInitialValues({});
    t.view.physicalSize = const Size(390, 844);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    var captures = 0;
    Widget app() => MaterialApp(home: TeyzaDirectoryScreen(
      nativeMap: false, requestSpacing: Duration.zero, showPreviewBanner: false,
      loader: (_, __, ___) async => [],
      locationCapture: () async { captures++; return location; }));
    await t.pumpWidget(app());
    await t.pumpAndSettle();
    expect(find.text('Confirm your location'), findsOneWidget);
    expect(find.text('Durban'), findsNothing);
    expect(find.text(location.address), findsOneWidget);
    expect(t.widget<CheckboxListTile>(find.byKey(const ValueKey('directory-use-my-location'))).value, isTrue);
    await t.tap(find.byKey(const ValueKey('directory-confirm-location')));
    await t.pumpAndSettle();
    expect(find.text('Confirm your location'), findsNothing);
    expect(find.byKey(const ValueKey('nav-home')), findsOneWidget);
    expect(captures, 1);
    await t.pumpWidget(const SizedBox.shrink());
    await t.pumpWidget(app());
    await t.pumpAndSettle();
    expect(find.text('Confirm your location'), findsNothing);
    expect(find.text(location.address), findsOneWidget);
    expect(captures, 1);
    expect(t.takeException(), isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });
}
