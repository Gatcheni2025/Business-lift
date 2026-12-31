import 'package:teyza_shopper/local_feed.dart';
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:teyza_shopper/directory_owner_status.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_accounts.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/community_items.dart';
import 'package:teyza_shopper/community_trust.dart';

class CashSession extends ShopperSession {
 CashSession():super(googleRequest:()async=>null){isReady=true;}
 @override Future<void> signInWithGoogle() async {userId='cash-fixture';idToken='fixture-token';anonymousShopper=false;notifyListeners();}
 @override Future<String> freshIdToken() async=>'fixture-token';
 @override void useShopperWorkspace(){} // No persistent storage in widget tests.
}
void main(){
 testWidgets('Community QA Home routes and original business seller gate',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  SharedPreferences.setMockInitialValues({});
  debugDefaultTargetPlatformOverride=TargetPlatform.android;
  addTearDown(()=>debugDefaultTargetPlatformOverride=null);
  var ownerState=DirectoryOwnerStatus.notRegistered;
  var nativeSaved=false;
  final session=CashSession();
  addTearDown(session.dispose);
  await t.pumpWidget(TeyzaAccountsApp(session:session,nativeMap:false,premiumShop:true,
    nativeSessionLookup:()async=>nativeSaved,initialPoint:const LatLng(-29.8587,31.0218),
    supplierLoader:()async=>[],requestSpacing:Duration.zero,loader:(_,__,___)async=>[],ownerLookup:(_)async=>DirectoryOwnerSnapshot(ownerState)));
  await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('nearby-radius-3')),findsOneWidget);
  expect(find.text('Buy & Borrow'),findsOneWidget);
  expect(find.text('Discover'),findsNothing);
  expect(find.byKey(const ValueKey('home-teyza-work')),findsNothing);
  expect(find.text('Borrow'),findsNothing);
  Future<void> tap(String key)async{
    await t.tap(find.byKey(ValueKey(key)));await t.pumpAndSettle();
  }
  await tap('nav-shop');
  expect(find.text('Borrow'),findsNothing);
  await tap('shop-nearby');
  expect(find.byType(LocalFeed),findsOneWidget);
  expect(find.byKey(const ValueKey('community-borrow-profile')),findsOneWidget);
  await tap('community-borrow-profile');
  expect(find.byType(DirectoryAccountPage),findsOneWidget);
  expect(find.byType(TrustPage),findsNothing);
  await t.binding.handlePopRoute();await t.pumpAndSettle();
  expect(session.userId,isNull);
  await tap('shop-nationwide');expect(find.byType(LocalFeed),findsNothing);
  expect(find.text('Borrow'),findsNothing);
  await tap('nav-home');
  for(final label in ['Lend items','Sell Item']){
   await tap('nav-cash');await t.tap(find.text(label));await t.pumpAndSettle();
   expect(find.byType(CommunityListingPage),findsNothing);
   expect(find.byType(DirectoryAccountPage),findsOneWidget);
   await t.binding.handlePopRoute();await t.pumpAndSettle();
   expect(session.userId,isNull);
  }
  await tap('nav-cash');await t.tap(find.text('Sell as a business'));await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('cash-register-business')),findsOneWidget);
  expect(find.byKey(const ValueKey('cash-login-business')),findsOneWidget);
  await tap('cash-login-business');
  expect(t.widget<DirectoryAccountPage>(find.byType(DirectoryAccountPage)).seller,true);
  expect(find.byKey(const ValueKey('directory-login-google')),findsOneWidget);
  expect(find.byKey(const ValueKey('directory-login-apple')),findsNothing);
  expect(find.byKey(const ValueKey('directory-login-facebook')),findsNothing);
  await t.binding.handlePopRoute();await t.pumpAndSettle();
  await tap('nav-cash');await t.tap(find.text('Lend items'));await t.pumpAndSettle();
  await tap('directory-login-google');
  expect(t.widget<CommunityListingPage>(find.byType(CommunityListingPage)).kind,CommunityListingKind.lend);
  await t.binding.handlePopRoute();await t.pumpAndSettle();
  await tap('nav-cash');await t.tap(find.text('Sell Item'));await t.pumpAndSettle();
  expect(find.text('You are already signed in. You can continue or choose a different account.'),findsOneWidget);
  expect(find.byType(CommunityListingPage),findsNothing);
  await tap('cash-confirm-account');
  expect(t.widget<CommunityListingPage>(find.byType(CommunityListingPage)).kind,CommunityListingKind.sell);
  await t.binding.handlePopRoute();await t.pumpAndSettle();
  await tap('nav-shop');await tap('shop-nearby');
  await tap('community-borrow-profile');await tap('cash-confirm-account');
  expect(t.widget<TrustPage>(find.byType(TrustPage)).role,'borrower');
  await t.binding.handlePopRoute();await t.pumpAndSettle();
  await tap('nav-home');
  ownerState=DirectoryOwnerStatus.unavailable;
  nativeSaved=true;
  await tap('nav-cash');await t.tap(find.text('Sell as a business'));await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('cash-register-business')),findsOneWidget);
  expect(find.byKey(const ValueKey('cash-login-business')),findsOneWidget);
  await tap('cash-register-business');
  await tap('cash-confirm-account');
  expect(find.text('Business registration check unavailable'),findsOneWidget);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
  debugDefaultTargetPlatformOverride=null;
 },skip:!communityItemsQa);
}

