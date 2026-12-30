import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_accounts.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/community_items.dart';

void main(){
 testWidgets('Community QA Home routes and original business seller gate',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  SharedPreferences.setMockInitialValues({});
  final session=ShopperSession(googleRequest:()async=>null)..isReady=true;
  addTearDown(session.dispose);
  await t.pumpWidget(TeyzaAccountsApp(session:session,nativeMap:false,premiumShop:true,
    nativeSessionLookup:()async=>false,initialPoint:const LatLng(-29.8587,31.0218),
    supplierLoader:()async=>[],requestSpacing:Duration.zero,loader:(_,__,___)async=>[]));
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
  expect(find.text('Borrow'),findsOneWidget);
  await tap('nearby-borrow');
  expect(find.byType(CommunityBorrowPage),findsOneWidget);
  await t.binding.handlePopRoute();await t.pumpAndSettle();
  await tap('shop-nationwide');
  expect(find.text('Borrow'),findsNothing);
  await tap('nav-home');
  await t.tap(find.byKey(const ValueKey('nav-cash')));await t.pumpAndSettle();
  await t.tap(find.text('Lend items'));await t.pumpAndSettle();
  expect(t.widget<CommunityListingPage>(find.byType(CommunityListingPage)).kind,CommunityListingKind.lend);
  await t.binding.handlePopRoute();await t.pumpAndSettle();
  await t.tap(find.byKey(const ValueKey('nav-cash')));await t.pumpAndSettle();
  await t.tap(find.text('Sell Item'));await t.pumpAndSettle();
  expect(t.widget<CommunityListingPage>(find.byType(CommunityListingPage)).kind,CommunityListingKind.sell);
  await t.binding.handlePopRoute();await t.pumpAndSettle();
  await t.tap(find.byKey(const ValueKey('nav-cash')));await t.pumpAndSettle();
  await t.tap(find.text('Sell as a business'));await t.pumpAndSettle();
  final account=t.widget<DirectoryAccountPage>(find.byType(DirectoryAccountPage));
  expect(account.seller,true);expect(session.userId,isNull);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
 },skip:!communityItemsQa);
}

