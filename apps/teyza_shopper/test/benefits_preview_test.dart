import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/benefits_hub.dart';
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
  if (render)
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
      child: MaterialApp(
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

void main() {
  testWidgets(
    'Dismiss once, discover both roles without login and open chosen tools',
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
      String? shopper, seller;
      int logins = 0, shares = 0;
      await phone(
        t,
        TeyzaDirectoryScreen(
          nativeMap: false,
          showPreviewBanner: false,
          showLaunchIntro: true,
          requestSpacing: Duration.zero,
          refreshLocation: () async => home,
          onBenefits: (p, km, area, tab) {
            shopper = tab;
          },
          onSellerBenefit: (tab) => seller = tab,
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
                'sample-3','Parkside Books','Westville','Westville, Durban','',
                'teyza_verified','',-29.838,30.925,shopCategory:'variety',
                categorizationVerified:true,verifiedListing:true,businessType:'Bookshop',
              ),
            ];
          },
        ),
      );
      await t.pump(const Duration(seconds: 3));
      await t.pumpAndSettle();
      expect(key('earn-popup'), findsOneWidget);
      await capture(t, 'Share-and-Earn');
      await t.tap(key('close-teyza-reward-offer'));
      await t.pumpAndSettle();
      expect(key('earn-popup'), findsNothing);
      expect(key('teyza-reward-referral'), findsNothing);
      expect(find.text('Search another area').hitTestable(), findsOneWidget);
      expect(find.text('Benefits').hitTestable(), findsOneWidget);
      await capture(t, 'Home');
      final search=key('nearby-business-search');
      await t.enterText(search,'Parkside');
      await t.pumpAndSettle();
      expect(find.text('Parkside Books'),findsNothing);
      await t.tap(key('directory-header-location'));
      await t.pumpAndSettle();
      await capture(t, 'Explore');
      await t.tap(key('area-radius-50'));
      await t.pumpAndSettle();
      expect(radius, 50);
      FocusManager.instance.primaryFocus?.unfocus();
      await t.pumpAndSettle();
      expect(find.text('Parkside Books'),findsWidgets);
      await capture(t,'Wider-search');
      await t.enterText(search,'');
      await t.pumpAndSettle();
      expect((await restoreDirectoryLocation())?.point, home.point);
      expect(key('earn-popup'), findsNothing);
      await t.tap(key('open-local'));
      await t.pumpAndSettle();
      await capture(t, 'Shopper-benefits');
      await t.tap(key('benefit-Prices'));
      expect(shopper, 'Prices');
      await t.tap(key('benefits-sellers'));
      await t.pumpAndSettle();
      await capture(t, 'Seller-benefits');
      await t.tap(key('benefit-Publish'));
      expect(seller, 'Publish');
      expect(logins, 0);
      await t.tap(key('benefits-shoppers'));
      await t.pumpAndSettle();
      final invite = key('benefit-invite');
      await t.scrollUntilVisible(
        invite,
        200,
        scrollable: find
            .descendant(
              of: find.byType(BenefitsHub),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await t.ensureVisible(invite);
      await t.pumpAndSettle();
      await t.tap(invite);
      await t.pumpAndSettle();
      await t.tap(find.text('Continue shopping'));
      await t.pumpAndSettle();
      expect(logins, 0);
      await t.tap(invite);
      await t.pumpAndSettle();
      await t.tap(key('open-referral-dashboard'));
      await t.pumpAndSettle();
      expect(logins, 1);
      expect(shares, 1);
      await t.pageBack();
      await t.pumpAndSettle();
      expect(key('earn-popup'), findsNothing);
      await t.pumpWidget(const SizedBox.shrink());
    },
  );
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
    await capture(t, 'Seller-dashboard');
    expect(key('seller-local-tools').hitTestable(), findsOneWidget);
    expect(
      t.getTopLeft(key('seller-local-tools')).dy,
      lessThan(t.getTopLeft(find.text('Confirm business address')).dy),
    );
    await t.tap(key('seller-local-tools'));
    await t.pumpAndSettle();
    expect(key('benefit-Publish'), findsOneWidget);
    expect(key('benefits-shoppers'), findsNothing);
    await t.pumpWidget(const SizedBox.shrink());
    session.dispose();
  });
}
