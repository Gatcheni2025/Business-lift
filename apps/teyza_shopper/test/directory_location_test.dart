import 'dart:convert';
import 'dart:async';
import 'package:flutter_map/flutter_map.dart';
import 'package:teyza_shopper/shopper_splash.dart';
import 'package:teyza_shopper/nearby_marketplace.dart';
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
  testWidgets('Launch intro opens street view on fresh GPS even when saved fix is within 50m',(t)async{
    SharedPreferences.setMockInitialValues({directoryLocationKey:location.encode()});
    t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
    final current=DirectoryLocation(LatLng(location.point.latitude+.0001,location.point.longitude),'');
    final pending=Completer<DirectoryLocation>();
    var refreshes=0;
    await t.pumpWidget(MaterialApp(home:TeyzaDirectoryScreen(nativeMap:false,
      requestSpacing:Duration.zero,showPreviewBanner:false,showLaunchIntro:true,
      loader:(_,__,___)async=>[],refreshLocation:(){refreshes++;return pending.future;})));
    await t.pump();
    expect(find.byType(ShopperLaunchScreen),findsOneWidget);
    expect(find.text('Discover local businesses'),findsOneWidget);
    expect(find.byType(FlutterMap),findsNothing);
    await t.pump(const Duration(seconds:1));
    await t.pump(const Duration(milliseconds:300));
    expect(find.text('Shop close to home'),findsOneWidget);
    pending.complete(current);await t.pump();
    await t.pump(const Duration(milliseconds:700));
    await t.pump(const Duration(milliseconds:300));
    expect(find.text('Connect with local businesses'),findsOneWidget);
    await t.pump(const Duration(milliseconds:700));
    await t.pumpAndSettle();
    expect(find.byType(ShopperLaunchScreen),findsNothing);
    expect(find.text('Confirm your location'),findsNothing);
    expect(refreshes,1);
    final home=t.widget<TeyzaNearbyMarketplace>(find.byType(TeyzaNearbyMarketplace));
    expect(home.origin,current.point);
    expect(home.originIsGps,isTrue);
    expect(home.locationLabel,location.address);
    final origin=find.byKey(const ValueKey('nearby-origin-marker'));
    expect(find.descendant(of:origin,matching:find.text('You')),findsOneWidget);
    final map=t.widget<FlutterMap>(find.byType(FlutterMap)).mapController!;
    expect(map.camera.zoom,closeTo(teyzaShopperStreetZoom,.01));
    expect(t.takeException(),isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('Unavailable GPS falls back to confirmed area without labelling it live',(t)async{
    SharedPreferences.setMockInitialValues({directoryLocationKey:location.encode()});
    t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(MaterialApp(home:TeyzaDirectoryScreen(nativeMap:false,
      requestSpacing:Duration.zero,showPreviewBanner:false,
      loader:(_,__,___)async=>[],refreshLocation:()async{throw StateError('GPS unavailable');})));
    await t.pumpAndSettle();
    final home=t.widget<TeyzaNearbyMarketplace>(find.byType(TeyzaNearbyMarketplace));
    expect(home.origin,location.point);expect(home.originIsGps,isFalse);
    final marker=find.byKey(const ValueKey('nearby-origin-marker'));
    expect(find.descendant(of:marker,matching:find.text('Your area')),findsOneWidget);
    expect(find.descendant(of:marker,matching:find.text('You')),findsNothing);
    expect(find.text('Confirm your location'),findsNothing);
    expect(t.takeException(),isNull);
    await t.pumpWidget(const SizedBox.shrink());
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
