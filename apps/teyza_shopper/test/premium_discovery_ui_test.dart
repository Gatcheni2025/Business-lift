import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:teyza_shopper/teyza_native_map.dart';
import 'package:teyza_shopper/public_discovery_card.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_preview.dart';
import 'package:teyza_shopper/nearby_offer_sheet.dart';
import 'package:teyza_shopper/nearby_marketplace.dart';
import 'package:teyza_shopper/shopper_discovery.dart';

void main() {
  test('Radius expansion follows the exact supported sequence', () {
    expect(nearbyMapRadii, [1, 3, 5, 10, 20, 30, 50]);
    expect(nearbyMapRadii.map(nextNearbyRadius).toList(), [3, 5, 10, 20, 30, 50, null]);
  });
  test('Native geographic fallback fits each radius with strictly decreasing zoom',(){
    const point=LatLng(-29.8587,31.0218);
    final zooms=nearbyMapRadii.map((r)=>teyzaRadiusFitZoom(point,r,340,360)).toList();
    for(var i=1;i<zooms.length;i++)expect(zooms[i],lessThan(zooms[i-1]));
    expect(teyzaRadiusFitZoom(point,5,340,180),lessThan(teyzaRadiusFitZoom(point,5,340,360)));
  });

  test('Tight groups prioritise verified shops and spread on zoom without moving pins', () {
    const centre = LatLng(-29.8587, 31.0218);
    const rows = [
      TeyzaMapPoint('nearby', LatLng(-29.8587, 31.0228), 'retail', false),
      TeyzaMapPoint('same', centre, 'food', false),
      TeyzaMapPoint('approved', centre, 'beauty', true),
      TeyzaMapPoint('farther', LatLng(-29.8587, 31.23), 'retail', false),
      TeyzaMapPoint('price', centre, 'retail', true, price: 'R12'),
    ];
    for (final fallback in [true, false]) {
      expect(teyzaCompactPins(rows, 13, flutterMap: fallback), {'nearby', 'same'});
      expect(teyzaCompactPins(rows, 18, flutterMap: fallback), {'same'});
    }
    final points = jsonDecode(teyzaMapPointsJson(rows, zoom: 13))['features'] as List;
    expect(points, hasLength(rows.length));
    expect(points.first['properties']['compact'], isTrue);
    expect(points.last['properties']['compact'], isNull);
  });

  test('Mapbox separates the selected shop from its neighbours at the same address', () {
    const here = LatLng(-29.8587, 31.0218);
    const shops = [
      TeyzaMapPoint('a', here, 'retail', true, name: 'First'),
      TeyzaMapPoint('b', here, 'food', false, name: 'Second'),
    ];
    List features(String? id, {bool active = false, List<TeyzaMapPoint> rows = shops}) =>
        jsonDecode(teyzaMapPointsJson(rows, selected: id, selectionOnly: active,
            focusSelection: true))['features'] as List;
    for (final id in ['a', 'b']) {
      final other = features(id).single;
      final active = features(id, active: true).single;
      expect(active['properties']['businessId'], id);
      expect(active['properties']['muted'], isNull);
      expect(other['properties']['businessId'], isNot(id));
      expect(other['properties']['muted'], isTrue);
      expect(other['geometry'], active['geometry']);
    }
    for (final id in [null, 'no-longer-in-results']) {
      expect(features(id).every((f) => f['properties']['muted'] == null), isTrue);
    }
    expect(features('p', rows: [
      ...shops, const TeyzaMapPoint('p', here, 'retail', true, price: 'R10'),
    ]).every((f) => f['properties']['muted'] == null), isTrue);
  });

  testWidgets('Swiping across overlapping pins keeps one name visible and restores the area', (t) async {
    SharedPreferences.setMockInitialValues({});
    t.view.physicalSize = const Size(390, 844);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    const origin = LatLng(-29.8587, 31.0218);
    final rows = [for (final id in ['a','b','c']) NearbyMapBusiness(
      id: id, name: 'Shop ' + id, category: 'spaza', description: 'Local shop',
      point: id == 'c' ? const LatLng(-29.8587, 31.0234) : origin,
      onProfile: () {}, onDirections: () {})];
    await t.pumpWidget(MaterialApp(home: Scaffold(body: TeyzaNearbyMarketplace(
      origin: origin, locationLabel: 'Durban', premiumDiscovery: true, nativeMap: false,
      requestSpacing: Duration.zero, onChooseLocation: () {},
      loadDirectory: (_, _, _) async => <OnlineShop>[], compose: (_) => rows))));
    await t.pumpAndSettle();
    Finder pin(String id) => find.byKey(ValueKey('nearby-marker-' + id));
    Finder dim(String id) => find.byKey(ValueKey('nearby-dimmed-' + id));
    Finder label(String id) => find.descendant(of: pin(id), matching: find.byType(Text));
    final carousel = find.byKey(const ValueKey('explore-business-carousel'));
    expect(dim('a'), findsNothing);
    expect(label('a'), findsOneWidget);
    expect(label('b'), findsNothing);
    expect(find.byKey(const ValueKey('nearby-compact-b')), findsOneWidget);
    final drag = await t.startGesture(t.getCenter(carousel));
    await drag.moveBy(const Offset(-40, 0)); await t.pump();
    await drag.moveBy(const Offset(-210, 0)); await t.pump();
    await t.pump();
    expect(dim('a'), findsOneWidget);
    expect(label('a'), findsNothing);
    expect(dim('b'), findsNothing);
    expect(label('b'), findsOneWidget);
    expect(t.getCenter(pin('a')), t.getCenter(pin('b')));
    await drag.moveBy(const Offset(-90, 0)); await t.pump(const Duration(milliseconds: 450));
    await drag.up(); await t.pumpAndSettle();
    expect(label('b'), findsOneWidget);
    expect(dim('c'), findsOneWidget);
    await t.tap(dim('c')); await t.pumpAndSettle();
    expect(label('c'), findsOneWidget);
    expect(dim('b'), findsOneWidget);
    await t.tap(find.byTooltip('Fit search radius')); await t.pumpAndSettle();
    expect(dim('a'), findsNothing);
    expect(dim('b'), findsNothing);
    expect(dim('c'), findsNothing);
    expect(label('a'), findsOneWidget);
    expect(pin('c'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('Radius controls refit camera and carousel gestures center real businesses',(t)async{
    SharedPreferences.setMockInitialValues({});
    t.view.physicalSize=const Size(390,844);
    t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    const origin=LatLng(-29.8587,31.0218);
    final points=[LatLng(origin.latitude+.001,origin.longitude),
      LatLng(origin.latitude+.003,origin.longitude+.001),
      LatLng(origin.latitude+.005,origin.longitude-.001)];
    final entries=[for(var i=0;i<points.length;i++)NearbyMapBusiness(
      id:'fixture-$i',name:'Fixture $i',category:'spaza',description:'Local shop',
      point:points[i],onProfile:(){},onDirections:(){})];
    final radii=<int>[];
    await t.pumpWidget(MaterialApp(home:Scaffold(body:TeyzaNearbyMarketplace(
      origin:origin,locationLabel:'Durban',premiumDiscovery:true,nativeMap:false,
      requestSpacing:Duration.zero,onChooseLocation:(){},
      loadDirectory:(_,__,radius)async{radii.add(radius);return <OnlineShop>[];},
      compose:(_)=>entries))));
    await t.pumpAndSettle();
    final map=t.widget<FlutterMap>(find.byType(FlutterMap)).mapController!;
    final radius=find.byKey(const ValueKey('nearby-radius'));
    Future<void> choose(int km)async{
      await t.tap(radius);await t.pumpAndSettle();
      await t.tap(find.text('$km km').last);await t.pumpAndSettle();
    }
    final startupZoom=map.camera.zoom;
    expect(startupZoom,closeTo(teyzaShopperStreetZoom,.01));
    await choose(1);
    var previous=map.camera.zoom;
    expect(previous,lessThan(startupZoom));
    for(final km in [3,5,10,20]){
      await choose(km);
      expect(map.camera.zoom,lessThan(previous));
      expect(radii,contains(km));
      previous=map.camera.zoom;
    }
    await choose(1);
    expect(map.camera.zoom,greaterThan(previous));
    final radiusZoom=map.camera.zoom;
    final carousel=find.byKey(const ValueKey('explore-business-carousel'));
    expect(t.getSize(carousel).height,292);
    // A real horizontal drag selects the closest card and changes the camera,
    // unlike a programmatic reset from the radius control.
    final scroll=find.descendant(of:carousel,matching:find.byType(Scrollable)).first;
    final scrollPosition=t.state<ScrollableState>(scroll).position;
    final width=340.0;
    final gesture=await t.startGesture(t.getCenter(carousel));
    await gesture.moveBy(const Offset(-40,0));await t.pump();
    await gesture.moveBy(const Offset(-210,0));await t.pump();
    await t.pump();
    final second=find.byKey(const ValueKey('explore-carousel-fixture-1'));
    expect(t.widget<PublicDiscoveryCard>(second).selected,isTrue,
      reason:'Camera selection updates while the shopper is still dragging.');
    final duringDrag=t.getCenter(find.byKey(const ValueKey('nearby-marker-fixture-1')));
    final mapBounds=t.getRect(find.byType(FlutterMap));
    expect(duringDrag.dx,closeTo(mapBounds.center.dx,12));
    await gesture.moveBy(const Offset(-90,0));await t.pump(const Duration(milliseconds:450));
    await gesture.up();await t.pumpAndSettle();
    expect(t.widget<PublicDiscoveryCard>(second).selected,isTrue);
    expect(map.camera.zoom,greaterThan(radiusZoom));
    final mapRect=t.getRect(find.byType(FlutterMap));
    // Measure the real rendered pin, not a projection method from another SDK.
    final screen=t.getCenter(find.byKey(const ValueKey('nearby-marker-fixture-1')))-mapRect.topLeft;
    final sheet=t.getRect(find.byKey(const ValueKey('nearby-results-sheet')));
    expect(screen.dx,closeTo(mapRect.width/2,12));
    expect(screen.dy,closeTo((124+sheet.top-mapRect.top-12)/2,18));
    await t.timedDrag(carousel,Offset(-width-60,0),const Duration(milliseconds:800));
    await t.pumpAndSettle();
    final last=find.byKey(const ValueKey('explore-carousel-fixture-2'));
    expect(t.widget<PublicDiscoveryCard>(last).selected,isTrue);
    expect(scrollPosition.pixels,closeTo(scrollPosition.maxScrollExtent,20));
    final lastScreen=t.getCenter(find.byKey(const ValueKey('nearby-marker-fixture-2')))-mapRect.topLeft;
    expect(lastScreen.dx,closeTo(mapRect.width/2,12));
    expect(lastScreen.dy,closeTo((124+sheet.top-mapRect.top-12)/2,18));
    await choose(10);
    expect(map.camera.zoom,lessThan(radiusZoom));
    expect(scrollPosition.pixels,0);
    expect(t.widget<PublicDiscoveryCard>(find.byKey(const ValueKey('explore-carousel-fixture-0'))).selected,isFalse);
    expect(t.takeException(),isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });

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
    expect(find.byKey(const ValueKey('nav-cart')), findsNothing);
    expect(find.byKey(const ValueKey('home-floating-basket')), findsNothing);
    expect(find.text('Proceed to checkout'), findsNothing);
    await t.tap(find.byKey(const ValueKey('nav-orders')));
    await t.pumpAndSettle();
    expect(find.text('No orders to display'), findsOneWidget);
    expect(t.takeException(), isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Empty results can expand the geographic search radius', (t) async {
    SharedPreferences.setMockInitialValues({});
    t.view.physicalSize = const Size(440, 1050);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final requests = <int>[];
    await t.pumpWidget(MaterialApp(home: TeyzaDirectoryScreen(
      initialPoint: const LatLng(-29.7402, 30.9920), nativeMap: false,
      requestSpacing: Duration.zero, showPreviewBanner: false,
      loader: (_, __, radius) async { requests.add(radius); return <OnlineShop>[]; })));
    await t.pumpAndSettle();
    final increase = find.byKey(const ValueKey('nearby-increase-radius'));
    expect(requests, contains(3));
    for (final radius in [5, 10, 20, 30, 50]) {
      await t.ensureVisible(increase);
      await t.tap(increase);
      await t.pumpAndSettle();
      expect(requests, contains(radius));
      expect(find.text('Within $radius km · straight-line distance'), findsOneWidget);
    }
    expect(increase, findsNothing);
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
  testWidgets('First directory load is atomic, then premium business cards only swipe sideways',(t)async{
    SharedPreferences.setMockInitialValues({});
    t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
    const point=LatLng(-29.74,30.99);
    final gate=Completer<List<OnlineShop>>();
    final first=OnlineShop('first','Approved shop','Durban','Street address','fixture','teyza_verified','',
      point.latitude,point.longitude,shopCategory:'spaza',verifiedListing:true,categorizationVerified:true,
      publicDetails:const PublicCardDetails(cashAccepted:true));
    final second=OnlineShop('second','Independent shop','Durban','Street address','fixture','overture_maps','',
      point.latitude+.001,point.longitude,shopCategory:'variety');
    final calls=<String>[];
    await t.pumpWidget(MaterialApp(home:Scaffold(body:TeyzaNearbyMarketplace(
      origin:point,locationLabel:'Durban',premiumDiscovery:true,nativeMap:false,requestSpacing:Duration.zero,
      onChooseLocation:(){},
      loadDirectory:(_,kind,__)async{calls.add(kind);if(kind=='spaza')return [first];if(kind=='variety')return gate.future;return [];},
      compose:(rows)=>[for(final row in rows)NearbyMapBusiness(id:row.id,name:row.name,category:row.shopCategory,
       description:'Local shop',point:LatLng(row.lat!,row.lng!),verified:row.verifiedListing,publicDetails:row.publicDetails,onProfile:(){},onDirections:(){})],
    ))));
    await t.pump();await t.pump(const Duration(milliseconds:1200));
    expect(calls,contains('variety'));
    expect(find.byKey(const ValueKey('nearby-initial-preloader')),findsOneWidget);
    expect(find.byKey(const ValueKey('explore-business-carousel')),findsNothing);
    expect(find.byKey(const ValueKey('nearby-marker-first')),findsNothing);
    gate.complete([second]);await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('nearby-initial-preloader')),findsNothing);
    final carousel=find.byKey(const ValueKey('explore-business-carousel'));
    final dock=find.byKey(const ValueKey('nearby-results-sheet'));
    final before=t.getRect(dock);
    final firstCard=find.byKey(const ValueKey('explore-carousel-first'));
    expect(t.getSize(firstCard).height,292);
    final offset=t.state<ScrollableState>(find.descendant(of:carousel,matching:find.byType(Scrollable)).first).position.pixels;
    await t.drag(carousel,const Offset(0,-140));await t.pumpAndSettle();
    expect(t.getRect(dock),before);
    expect(t.state<ScrollableState>(find.descendant(of:carousel,matching:find.byType(Scrollable)).first).position.pixels,offset);
    await t.drag(carousel,const Offset(-350,0));await t.pumpAndSettle();
    final secondCard=find.byKey(const ValueKey('explore-carousel-second'));
    expect(t.getSize(secondCard).height,292);
    expect(t.getRect(dock),before);
    expect(find.byType(DraggableScrollableSheet),findsNothing);
    expect(t.takeException(),isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });

}
