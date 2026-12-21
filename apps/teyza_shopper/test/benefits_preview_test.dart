import 'dart:io';
import 'package:teyza_shopper/public_discovery_card.dart';
import 'package:teyza_shopper/verified_business_directory.dart';
import 'package:teyza_shopper/business_registration_link.dart';
import 'package:teyza_shopper/directory_preview.dart' show composeDirectoryPreview, verifiedOverview;
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_accounts.dart' show TeyzaAccountsApp;
import 'package:teyza_shopper/map_shopping.dart';
import 'package:teyza_shopper/shopper_home.dart' show Product, Shop;
import 'package:teyza_shopper/shop_orders.dart' show ShopperCheckoutPage;
import 'package:teyza_shopper/business_owner_workspace.dart';
import 'package:teyza_shopper/directory_location.dart';
import 'package:teyza_shopper/directory_owner_status.dart';
import 'package:teyza_shopper/directory_preview.dart' show TeyzaDirectoryScreen;
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/shopper_design.dart';
import 'package:teyza_shopper/shopper_discovery.dart';

const render = bool.fromEnvironment('TEYZA_RENDER');
const canvas = ValueKey('preview');
Finder key(String name) => find.byKey(ValueKey(name));

Future<void> phone(WidgetTester t, Widget home) async {
  t.view.physicalSize = const Size(390, 844);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
  // Use the app fonts for layout in both the screenshot and regular suites.
  await t.runAsync(() async {
    await (FontLoader('PT Sans')
          ..addFont(rootBundle.load('assets/fonts/PTSans-Regular.ttf'))
          ..addFont(rootBundle.load('assets/fonts/PTSans-Bold.ttf')))
        .load();
    await (FontLoader(
      'MaterialIcons',
    )..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf'))).load();
  });
  await t.pumpWidget(
    RepaintBoundary(
      key: canvas,
      child: home is TeyzaAccountsApp
          ? home
          : MaterialApp(
              debugShowCheckedModeBanner: false,
              theme: TeyzaDesign.theme(),
              home: home,
            ),
    ),
  );
  await t.pumpAndSettle();
}

Future<void> capture(WidgetTester t, String screen) async {
  if (!render) return;
  await t.pumpAndSettle();
  final boundary = t.renderObject<RenderRepaintBoundary>(find.byKey(canvas));
  await t.runAsync(() async {
    final image = await boundary.toImage(pixelRatio: 2);
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    final file = File('build/teyza-previews/Teyza-$screen.png');
    await file.parent.create(recursive: true);
    await file.writeAsBytes(
      bytes!.buffer.asUint8List(bytes.offsetInBytes, bytes.lengthInBytes),
    );
    image.dispose();
  });
}

const centre = LatLng(-29.8587, 31.0218);
const merchants = [
  Shop(
    'west',
    'Market Corner',
    'Durban',
    '',
    '',
    true,
    true,
    [
      Product('paint-a', 'Interior paint 2 L', 'Hardware', '', 3299, 3),
      Product('paint-c', 'Interior paint 1 L', 'Hardware', '', 1750, 1),
      Product('out', 'Interior paint 2 L', 'Hardware', '', 100, 0),
    ],
    latitude: -29.8586,
    longitude: 31.0120,
    shopCategory: 'variety',
    vpsCommerce: true,
    identityVerified: true,
    deliveryFeeCents: 3700,
  ),
  Shop(
    'east',
    'Garden Tools',
    'Durban',
    '',
    '',
    true,
    false,
    [Product('paint-b', 'Interior paint 2 L', 'Hardware', '', 3699, 2)],
    latitude: -29.8589,
    longitude: 31.0273,
    shopCategory: 'variety',
    vpsCommerce: true,
    identityVerified: true,
  ),
];
void main() {
  test('Size matching distinguishes 2 L from 12 L and decimal sizes', () {
    MapOffer paint(String size) => MapOffer(
      shopId: 'shop',
      shopName: 'Corner',
      productId: size,
      productName: 'Paint ' + size,
      category: 'Hardware',
      point: centre,
      cents: 500,
    );
    final results = findMapOffers(
      ['1 L', '12 L', '0.2 L', '2 L', '2.5L'].map(paint),
      centre,
      'paint 2L',
    );
    expect(results.single.productId, '2 L');
  });

  test(
    'Wider price search ignores unavailable and out-of-area offers',
    () async {
      final session = ShopperSession()..isReady = true;
      addTearDown(session.dispose);
      final api = MapShopping(
        session: session,
        catalogue: (_, __) async => merchants,
        buy: (_, __, ___) async => null,
        signIn: () async => false,
        openShop: (_, __, ___) {},
        chat: (_, __) async {},
        share: () {},
        seller: () {},
        request: (action, body) async {
          expect(action, 'near');
          expect(body['km'], 50);
          return {
            'shops': [
              for (final id in ['west', 'far'])
                {
                  'id': id,
                  'name': id,
                  'lat': -29.8586,
                  'lon': id == 'far' ? 28.0 : 30.7,
                  'selling': true,
                },
            ],
            'products': [
              for (final id in ['west', 'far', 'unknown', 'sold'])
                {
                  'id': id,
                  'name': 'Hammer',
                  'shop': id == 'sold' ? 'west' : id,
                  'available': id != 'sold',
                  'price': 1499,
                },
            ],
          };
        },
      );
      expect((await api.prices(centre, 20)).length, 3);
      await expectLater(api.prices(centre, 50), throwsStateError);
      session
        ..userId = 'shopper'
        ..idToken = 'fixture'
        ..anonymousShopper = false;
      final offer = (await api.prices(centre, 50)).single;
      expect(offer.productId, 'west');
      expect(offer.confirmed, isFalse);
      expect(offer.deliveryCents, isNull);
    },
  );

  testWidgets('A withdrawn offer cannot enter the basket', (t) async {
    SharedPreferences.setMockInitialValues({});
    final session = ShopperSession()..isReady = true;
    var reads = 0;
    await phone(
      t,
      TeyzaAccountsApp(
        session: session,
        initialPoint: centre,
        nativeMap: false,
        loader: (_, __, ___) async => [],
        requestSpacing: Duration.zero,
        localCatalogueLoader: () async => ++reads == 1 ? merchants : <Shop>[],
      ),
    );
    await t.tap(key('price-check'));
    await t.pumpAndSettle();
    await t.enterText(key('price-product-search'), 'paint 2L');
    await t.testTextInput.receiveAction(TextInputAction.search);
    await t.pumpAndSettle();
    await t.tap(key('map-buy-west/paint-a'));
    await t.pumpAndSettle();
    expect(find.textContaining('no longer available to order'), findsOneWidget);
    expect(key('local-basket-checkout'), findsNothing);
    expect(find.textContaining('No matching in-stock'), findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
    session.dispose();
  });
  testWidgets(
    'Compare identical sizes, focus the shop, buy that SKU and choose delivery',
    (t) async {
      SharedPreferences.setMockInitialValues({
        directoryLocationKey: const DirectoryLocation(
          centre,
          'Durban',
          locality: 'Durban',
        ).encode(),
      });
      final session = ShopperSession()
        ..isReady = true
        ..userId = 'shopper'
        ..idToken = 'fixture'
        ..anonymousShopper = false;
      await phone(
        t,
        TeyzaAccountsApp(
          session: session,
          initialPoint: centre,
          nativeMap: false,
          loader: (_, __, ___) async => [],
          requestSpacing: Duration.zero,
          localCatalogueLoader: () async => merchants,
        ),
      );
      await t.tap(key('price-check'));
      await t.pumpAndSettle();
      await t.enterText(key('price-product-search'), 'paint 2L');
      await t.testTextInput.receiveAction(TextInputAction.search);
      await t.pumpAndSettle();
      await capture(t, 'Price-check');
      expect(key('map-offer-west/paint-a'), findsOneWidget);
      expect(key('map-offer-east/paint-b'), findsOneWidget);
      expect(key('map-offer-west/paint-c'), findsNothing);
      expect(key('map-offer-west/out'), findsNothing);
      expect(find.text('Best price'), findsOneWidget);
      await t.tap(key('nearby-marker-east'));
      await t.pumpAndSettle();
      expect(
        find.descendant(
          of: key('map-offer-east/paint-b'),
          matching: find.text('On map'),
        ),
        findsOneWidget,
      );
      await t.ensureVisible(key('map-locate-west/paint-a'));
      await t.tap(key('map-locate-west/paint-a'));
      await t.pumpAndSettle();
      expect(find.text('On map'), findsOneWidget);
      await capture(t, 'Shop-on-map');
      await t.tap(key('price-filter-Delivery'));
      await t.pumpAndSettle();
      expect(key('map-offer-east/paint-b'), findsNothing);
      await t.tap(key('map-buy-west/paint-a'));
      await t.pumpAndSettle();
      expect(find.text('Interior paint 2 L'), findsOneWidget);
      expect(find.text('Estimated total R69.99'), findsOneWidget);
      await t.tap(key('basket-collection'));
      await t.pumpAndSettle();
      expect(key('delivery-estimate'), findsNothing);
      await t.tap(key('basket-delivery'));
      await t.pumpAndSettle();
      await capture(t, 'Basket');
      await t.ensureVisible(key('local-basket-checkout'));
      await t.tap(key('local-basket-checkout'));
      await t.pumpAndSettle();
      final page = t.widget<ShopperCheckoutPage>(
        find.byType(ShopperCheckoutPage),
      );
      expect(page.shopId, 'west');
      expect(page.items.single['id'], 'paint-a');
      expect(page.preferDelivery, isTrue);
      expect(page.deliveryFeeCents, 3700);
      await capture(t, 'Delivery');
      await t.pumpWidget(const SizedBox.shrink());
      session.dispose();
    },
  );
  testWidgets('Deal pins and the selected shop stay on the shopping map', (
    t,
  ) async {
    SharedPreferences.setMockInitialValues({});
    final session = ShopperSession()
      ..isReady = true
      ..userId = 'shopper'
      ..idToken = 'fixture'
      ..anonymousShopper = false;
    await phone(
      t,
      TeyzaAccountsApp(
        session: session,
        initialPoint: centre,
        nativeMap: false,
        loader: (_, __, ___) async => [],
        requestSpacing: Duration.zero,
        localRequest: (action, data) async => action == 'near'
            ? {
                'shops': [
                  {
                    'id': 'west',
                    'name': 'Market Corner',
                    'selling': true,
                    'pickup': true,
                    'lat': -29.8586,
                    'lon': 31.0120,
                  },
                ],
                'feed': [
                  {
                    'shop': 'west',
                    'title': 'Fresh bread',
                    'kind': 'deal',
                    'price': 1599,
                    'expires': DateTime.now()
                        .toUtc()
                        .add(const Duration(days: 1))
                        .toIso8601String(),
                  },
                ],
              }
            : {},
      ),
    );
    await t.tap(key('map-action-Today'));
    await t.pumpAndSettle();
    expect(find.text('Fresh bread'), findsOneWidget);
    await t.tap(find.text('Show on map'));
    await t.pumpAndSettle();
    expect(find.text('Show all'), findsOneWidget);
    expect(key('nearby-marker-west'), findsOneWidget);
    await capture(t, 'Deals');
    await t.pumpWidget(const SizedBox.shrink());
    session.dispose();
  });

  testWidgets(
    'No automatic referral popup, widen the map and open price check without a benefits menu',
    (t) async {
      const home = DirectoryLocation(
        LatLng(-29.8587, 31.0218),
        'Durban',
        locality: 'Durban',
      );
      SharedPreferences.setMockInitialValues({
        directoryLocationKey: home.encode(),
      });
      int? radius;
      final guest = ShopperSession()..isReady = true;
      int logins = 0, shares = 0;
      await phone(
        t,
        TeyzaDirectoryScreen(
          nativeMap: false,
          showPreviewBanner: false,
          showLaunchIntro: true,
          requestSpacing: Duration.zero,
          refreshLocation: () async => home,
          shopping: MapShopping(
            session: guest,
            catalogue: (_, __) async => [],
            buy: (_, __, ___) async => null,
            signIn: () async => false,
            openShop: (_, __, ___) {},
            chat: (_, __) async {},
            share: () {},
            seller: () {},
          ),
          onUpdateBusiness: () {},
          onRewardSignIn: () async {
            logins++;
            return true;
          },
          onOpenReferrals: () => shares++,
          accountAction: TextButton.icon(
            onPressed: () {},
            style: TextButton.styleFrom(
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(horizontal: 6),
            ),
            icon: const Icon(Icons.person_outline_rounded, size: 19),
            label: const Text('Sign in'),
          ),
          loader: (p, c, km) async {
            radius = km;
            return const [
              OnlineShop(
                'sample-1',
                'Market Corner',
                'Durban',
                'West Street, Durban',
                '',
                'teyza_verified',
                '',
                -29.8592,
                31.0228,
                shopCategory: 'spaza',
                categorizationVerified: true,
                verifiedListing: true,
                rating: 4.8,
                ratingCount: 26,
              ),
              OnlineShop(
                'sample-2',
                'City Laundry',
                'Durban',
                'Durban Central',
                '',
                'overture_maps',
                '',
                -29.8583,
                31.0208,
                shopCategory: 'variety',
                categorizationVerified: true,
                types: ['laundry'],
              ),
              OnlineShop(
                'sample-3',
                'Parkside Books',
                'Westville',
                'Westville, Durban',
                '',
                'teyza_verified',
                '',
                -29.838,
                30.925,
                shopCategory: 'variety',
                categorizationVerified: true,
                verifiedListing: true,
                businessType: 'Bookshop',
              ),
            ];
          },
        ),
      );
      await t.pump(const Duration(seconds: 3));
      await t.pumpAndSettle();
      expect(key('earn-popup'), findsNothing);
      expect(key('teyza-reward-referral'), findsNothing);
      expect(find.text('Search another area').hitTestable(), findsOneWidget);
      expect(find.text('Benefits'), findsNothing);
      expect(key('price-check').hitTestable(), findsOneWidget);
      await capture(t, 'Home');
      final search = key('nearby-business-search');
      await t.enterText(search, 'Parkside');
      await t.pumpAndSettle();
      expect(find.text('Parkside Books'), findsNothing);
      await t.tap(key('directory-header-location'));
      await t.pumpAndSettle();
      await capture(t, 'Explore');
      await t.tap(key('area-radius-50'));
      await t.pumpAndSettle();
      expect(radius, 50);
      FocusManager.instance.primaryFocus?.unfocus();
      await t.pumpAndSettle();
      expect(find.text('Parkside Books'), findsWidgets);
      await capture(t, 'Wider-search');
      await t.enterText(search, '');
      await t.pumpAndSettle();
      expect((await restoreDirectoryLocation())?.point, home.point);
      expect(key('earn-popup'), findsNothing);
      await t.tap(key('price-check'));
      await t.pumpAndSettle();
      expect(find.text('Search within 20 km'), findsOneWidget);
      await t.tap(find.text('Search within 20 km'));
      await t.pumpAndSettle();
      expect(find.textContaining('No matching in-stock'), findsOneWidget);
      await t.tap(key('close-map-panel'));
      await t.pumpAndSettle();
      expect(key('earn-popup'), findsNothing);
      expect(logins + shares, 0);
      await t.pumpWidget(const SizedBox.shrink());
    },
  );
  testWidgets('Public cards never claim ownership, while signup retains validated claim hints', (t) async {
    final id='ovt_'+'a'*64;
    final independent=OnlineShop(id,'Kiosk','Durban','Durban','','overture_maps','',-29.85,31.02);
    final approved=OnlineShop('approved','Kiosk','Durban','Durban','','teyza_verified','',-29.85,31.02,
      placeId:id,verifiedListing:true,publicDetails:const PublicCardDetails(aboutBusiness:'Fresh local fruit'));
    Uri? opened;
    final rows=composeDirectoryPreview([independent],show:(_,__,___,____){},directions:(_,__){},claim:(row)=>opened=teyzaRegistrationUri(placeId:row.id));
    await phone(t, Scaffold(body:PublicDiscoveryCard(name:'Kiosk',description:'Retail',location:'Durban',verified:false,
      details:const PublicCardDetails(),compact:true,businessCard:true,onClaim:rows.single.onClaim,onOpen:(){})));
    expect(key('business-card-claim'),findsNothing);
    await t.tap(key('business-card-chat'));await t.pumpAndSettle();
    expect(find.text('Not online'),findsOneWidget);
    expect(opened,isNull);
    await t.tap(find.text('OK'));await t.pumpAndSettle();
    expect(teyzaRegistrationUri(placeId:id).queryParameters['claim'],id);
    expect(verifiedOverview(approved),'Fresh local fruit');
    final merged=composeDirectoryPreview([independent,approved],show:(_,__,___,____){},directions:(_,__){},claim:(_)=>fail('Approved business must not be claimable'));
    expect(merged.single.verified,isTrue);
    expect(merged.single.onClaim,isNull);
  });
  testWidgets('Seller shortcuts are above the address and management cards', (
    t,
  ) async {
    SharedPreferences.setMockInitialValues({});
    final session = ShopperSession()
      ..isReady = true
      ..userId = 'fixture'
      ..idToken = 'fixture'
      ..anonymousShopper = false;
    await phone(
      t,
      BusinessOwnerWorkspace(
        session: session,
        onRegistration: () async {},
        publishedSearch: (_) async => const [
          VerifiedBusinessListing(id:'another',name:'Market Corner',address:'Other',area:'',city:'',province:'',type:'',mapPending:false,details:PublicCardDetails(aboutBusiness:'Wrong shop')),
          VerifiedBusinessListing(id:'sample-1',name:'Market Corner',address:'West Street, Durban',area:'Durban Central',city:'Durban',province:'KwaZulu-Natal',type:'Grocer',mapPending:true,details:PublicCardDetails(aboutBusiness:'Groceries and fresh fruit')),
        ],
        initial: const DirectoryOwnerSnapshot(
          DirectoryOwnerStatus.approved,
          registrationId: 'sample-1',
          membershipActive: true,
          profile: ApprovedBusinessProfile(
            name: 'Market Corner',
            category: 'retail',
            businessType: 'Grocer',
            address: 'West Street, Durban',
            area: 'Durban Central',
            city: 'Durban',
            province: 'KwaZulu-Natal',
            freeListingActive: false,
          ),
        ),
      ),
    );
    expect(find.text('Groceries and fresh fruit'), findsOneWidget);
    expect(find.text('Wrong shop'), findsNothing);
    expect(key('owner-public-preview'),findsOneWidget);
    expect(key('owner-map-status'),findsOneWidget);
    await capture(t, 'Seller-dashboard');
    expect(key('seller-local-tools').hitTestable(), findsOneWidget);
    await t.tap(find.text('Profile'));await t.pumpAndSettle();
    expect(key('seller-edit-cover'),findsOneWidget);
    expect(key('seller-edit-about'),findsOneWidget);
    await t.tap(find.text('Home'));await t.pumpAndSettle();
    expect(key('seller-local-tools').hitTestable(),findsOneWidget);
    expect(
      t.getTopLeft(key('seller-local-tools')).dy,
      lessThan(t.getTopLeft(find.text('Manage business')).dy),
    );
    expect(find.text('Confirm business address'),findsNothing);
    await t.tap(key('seller-local-tools'));
    await t.pumpAndSettle();
    expect(key('seller-shortcut-Publish'), findsOneWidget);
    expect(key('seller-shortcut-Wholesale'), findsOneWidget);
    expect(find.text('Seller benefits'), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
    session.dispose();
  });
}
