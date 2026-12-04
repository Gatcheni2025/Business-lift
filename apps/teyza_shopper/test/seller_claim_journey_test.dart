import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/seller_firestore.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/shopper_discovery.dart';
import 'package:teyza_shopper/shopper_home.dart';
import 'package:teyza_shopper/teyza_mobile_api.dart';
import 'shopper_ui_helpers.dart';

class _Session extends ShopperSession {
  _Session({bool signedIn = true}) {
    isReady = true;
    if (signedIn) {
      userId = 'owner';
      idToken = 'token';
      emailVerified = true;
    }
  }
  @override
  Future<String> freshIdToken() async => 'token';
  void signInAsOwner() {
    userId = 'owner';
    idToken = 'token';
    emailVerified = true;
    notifyListeners();
  }
}

class _ShopRepo extends SellerFirestore {
  const _ShopRepo({required super.uid, required super.token});
  @override
  Future<SellerShop?> shop() async => null;
  @override
  Future<List<SellerDraft>> drafts() async => [];
}

class _Api extends TeyzaMobileApi {
  _Api(super.session);
  final actions = <String>[];
  final claims = <Map<String, dynamic>>[];
  @override
  Future<Map<String, dynamic>> call(String action,
      [Map<String, dynamic> data = const {}]) async {
    actions.add(action);
    if (action == 'shopper_profile_read')
      return {
        'profile': {'ownerUid': session.userId}
      };
    if (action == 'seller_directory_claim_by_id') {
      claims.add(Map<String, dynamic>.from(data));
      return {
        'claim': {
          'name': 'Corner Shop',
          'displayAddress': '12 Main Road, Durban',
          'provider': 'overture_maps', 'placeId': data['placeId'],
          'claimSelection': 'signed-claim',
          'addressSelection': {
            'address': '12 Main Road, Durban',
            'area': 'Durban',
            'city': 'Durban',
            'addressSelection': 'signed-address',
            'placeId': 'ovt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            'latitude': -29.85,
            'longitude': 31.02
          }
        }
      };
    }
    return {};
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  // Claim routes use the real resumable registration page. Its device draft
  // storage needs an in-memory platform implementation in widget tests.
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));
  testWidgets(
      'Claiming an unlinked directory shop opens native registration with that listing',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final session = _Session(), api = _Api(session);
    final place = OnlineShop.fromJson({
      'id': 'google-1',
      'name': 'Corner Shop',
      'placeId': 'ovt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'origin': 'overture_maps',
      'shopCategory': 'spaza',
      'categorizationVerified': true,
      'latitude': -29.8587,
      'longitude': 31.0218
    });
    await tester.pumpWidget(MaterialApp(
        home: ShopperHome(
            session: session,
            initialArea: areas.first,
            enableBackgroundServices: false,
            sellerMobileApi: api,
            sellerApiFactory: (uid, token) => _ShopRepo(uid: uid, token: token),
            catalogueLoader: () async => [],
            directoryLoader: (_, type, __) async =>
                type == 'spaza' ? [place] : [])));
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    final card = find.byKey(const ValueKey('nearby-google-1'));
    await revealShopperHome(tester, card);
    await tester.tap(card);
    await tester.pumpAndSettle();
    final claim = find.text('Own this shop? Claim it on Teyza');
    for (var i = 0; i < 12 && claim.evaluate().isEmpty; i++) {
      await tester.drag(find.byType(ListView).first, const Offset(0, -220));
      await tester.pumpAndSettle();
    }
    expect(claim, findsOneWidget);
    await Scrollable.ensureVisible(tester.element(claim), alignment: 0.3);
    await tester.pumpAndSettle();
    expect(claim.hitTestable(), findsOneWidget);
    await tester.tap(claim.hitTestable());
    await tester.pumpAndSettle();
    expect(api.actions, contains('seller_directory_claim_by_id'));
    expect(api.claims.single['placeId'], 'ovt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(find.text('Step 1 of 3 · Business details'), findsOneWidget);
    expect(find.text('Teyza directory: Corner Shop'), findsOneWidget);
    expect(find.text('Public listing · ownership not yet verified'), findsOneWidget);
    final phone = find.widgetWithText(TextFormField, 'Contact number');
    await tester.ensureVisible(phone);
    await tester.enterText(phone, '0712345678');
    tester.testTextInput.hide();
    await tester.pumpAndSettle();
    final next = find.byKey(const ValueKey('teyza-registration-next'));
    await tester.ensureVisible(next);
    await tester.pumpAndSettle();
    await tester.tap(next);
    await tester.pumpAndSettle();
    expect(find.text('Step 2 of 3 · Shop address'), findsOneWidget);
    expect(
        find.text('Teyza will review your claim. Confirm the details below.'),
        findsOneWidget);
    final ownershipChecks = tester
        .widgetList<CheckboxListTile>(find.byType(CheckboxListTile))
        .toList();
    expect(ownershipChecks, hasLength(4));
    expect(ownershipChecks.every((check) => check.value == false), isTrue);
    await tester.ensureVisible(next);
    await tester.pumpAndSettle();
    await tester.tap(next);
    await tester.pumpAndSettle();
    expect(
        find.text(
            'Confirm your complete shop address and capture its GPS location.'),
        findsOneWidget);
    expect(find.text('Step 2 of 3 · Shop address'), findsOneWidget);
    expect(api.actions, isNot(contains('seller_register')));
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
    session.dispose();
  });
  testWidgets(
      'A guest retains the chosen directory listing when signing in as an owner',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final session = _Session(signedIn: false), api = _Api(session);
    final place = OnlineShop.fromJson({
      'id': 'google-1',
      'name': 'Corner Shop',
      'placeId': 'ovt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'origin': 'overture_maps',
      'shopCategory': 'spaza',
      'categorizationVerified': true,
      'latitude': -29.8587,
      'longitude': 31.0218
    });
    await tester.pumpWidget(MaterialApp(
        home: ShopperHome(
            session: session,
            initialArea: areas.first,
            enableBackgroundServices: false,
            sellerMobileApi: api,
            sellerApiFactory: (uid, token) => _ShopRepo(uid: uid, token: token),
            catalogueLoader: () async => [],
            directoryLoader: (_, type, __) async =>
                type == 'spaza' ? [place] : [])));
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    final card = find.byKey(const ValueKey('nearby-google-1'));
    await revealShopperHome(tester, card);
    await tester.tap(card);
    await tester.pumpAndSettle();
    final claim = find.text('Own this shop? Claim it on Teyza');
    for (var i = 0; i < 12 && claim.evaluate().isEmpty; i++) {
      await tester.drag(find.byType(ListView).first, const Offset(0, -220));
      await tester.pumpAndSettle();
    }
    await Scrollable.ensureVisible(tester.element(claim), alignment: 0.3);
    await tester.pumpAndSettle();
    expect(claim.hitTestable(), findsOneWidget);
    await tester.tap(claim.hitTestable());
    await tester.pumpAndSettle();
    expect(find.text('Sign in to Teyza'), findsOneWidget);
    session.signInAsOwner();
    await tester.pumpAndSettle();
    expect(api.actions, contains('seller_directory_claim_by_id'));
    expect(find.text('Teyza directory: Corner Shop'), findsOneWidget);
    expect(api.claims.single['placeId'], 'ovt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(find.text('Step 1 of 3 · Business details'), findsOneWidget);
    expect(api.actions, isNot(contains('seller_register')));
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
    session.dispose();
  });
}
