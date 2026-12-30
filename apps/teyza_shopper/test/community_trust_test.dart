import 'package:flutter/material.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/shopper_delivery_profile.dart';
import 'package:teyza_shopper/community_items.dart';
import 'package:geocoding/geocoding.dart' as geo;
import 'package:teyza_shopper/address188.dart' show matchesInput,streetLabel;
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/community_trust.dart';
void main(){
 test('ZA suggestion keeps unit number and suburb',(){
  final label=streetLabel(geo.Placemark(isoCountryCode:'ZA',subThoroughfare:'12',thoroughfare:'Sample Crescent',locality:'Durban',subLocality:'Avoca Hills'));
  expect(label,'12 Sample Crescent, Avoca Hills, Durban');
  expect(matchesInput('12 Sample Cres, Durban',label!),isTrue);
  expect(matchesInput('1 Sample Cres',label),isFalse);
  expect(matchesInput('12 Sample Cres, Pretoria',label),isFalse);
 });
 test('Reject foreign results and town-only matches',(){
   expect(streetLabel(geo.Placemark(isoCountryCode:'US',street:'12 Sample',locality:'Durban')),isNull);
   expect(streetLabel(geo.Placemark(isoCountryCode:'ZA',locality:'Durban')),isNull);
 });

 test('Require fresh accurate non-mocked fixes',(){
  expect(acceptableFix(20,false,20),isTrue);
  expect(acceptableFix(10,true,10),isFalse);
  expect(acceptableFix(10,false,121),isFalse);
  expect(acceptableFix(51,false,10),isFalse);
  expect(acceptableFix(double.nan,false,10),isFalse);
 });
 testWidgets('Signed in profile fills current address automatically and offers Next', (t) async {
  final session=ShopperSession()..userId='fixture'..idToken='fixture-token';
  communitySession=session;
  addTearDown((){communitySession=null;session.dispose();});
  const label='12 Sample Crescent, Durban';
  await t.pumpWidget(MaterialApp(home:TrustPage('seller',currentAddress:()async=>[label],savedAddress:(_)async=>null,profileStatus:()async=>{'verified':false})));
  await t.pumpAndSettle();
  expect(t.widget<TextField>(find.byType(TextField)).controller!.text,label);
  expect(find.text('Use my current location'),findsNothing);
  expect(find.text('Check GPS and continue'),findsNothing);
  final next=find.byKey(const ValueKey('community-profile-next'));
  await t.scrollUntilVisible(next,120,scrollable:find.byType(Scrollable).first);
  expect(t.widget<FilledButton>(next).onPressed,isNotNull);
  await t.tap(next);await t.pumpAndSettle();
  expect(find.text('Review your address'),findsOneWidget);
  final start=find.byKey(const ValueKey('community-start-verification'));
  await t.scrollUntilVisible(start,100,scrollable:find.byType(Scrollable).first);
  expect(t.widget<FilledButton>(start).onPressed,isNull);
  await t.ensureVisible(find.byType(CheckboxListTile));await t.tap(find.byType(CheckboxListTile));await t.pumpAndSettle();
  expect(t.widget<FilledButton>(start).onPressed,isNotNull);
 });
 testWidgets('Verified neighbourhood prefilled for both kinds, server controls publishing', (t) async {
  final session=ShopperSession()..userId='fixture'..idToken='fixture-token';
  communitySession=session;
  addTearDown((){communitySession=null;session.dispose();});
  for(final kind in CommunityListingKind.values){
   await t.pumpWidget(MaterialApp(home:CommunityListingPage(key:ValueKey(kind),kind:kind,initialArea:'Wrong map origin',savedAddress:(_)async=>null,profileStatus:()async=>{'verified':true,'area':'Durban North','publishing':false})));
   await t.pumpAndSettle();
   final area=find.byKey(const ValueKey('community-listing-area'));
   await t.scrollUntilVisible(area,150,scrollable:find.byType(Scrollable).first);
   final input=t.widget<TextFormField>(area);expect(input.controller!.text,'Durban North');
   expect(find.text('Wrong map origin'),findsNothing);
  }
 });
 testWidgets('Saved account address is used and a provider-held Next shows review without claiming verified', (t) async {
  final session=ShopperSession()..userId='fixture'..idToken='fixture-token';
  communitySession=session;
  addTearDown((){communitySession=null;session.dispose();});
  const saved=ShopperDeliveryProfile(address:'12 Sample Street, Durban',area:'Durban North',city:'Durban',displayName:'Test',email:'',phone:'',latitude:-29.8,longitude:31.0);
  await t.pumpWidget(MaterialApp(home:TrustPage('lender',savedAddress:(uid)async{expect(uid,'fixture');return saved;},
    currentAddress:()async=>throw StateError('Do not replace saved account address'),
    profileStatus:()async=>{'verified':false,'publishing':false,'identityReady':false,'addressReady':true})));
  await t.pumpAndSettle();
  expect(t.widget<TextField>(find.byType(TextField)).controller!.text,saved.address);
  final next=find.byKey(const ValueKey('community-profile-next'));
  await t.scrollUntilVisible(next,120,scrollable:find.byType(Scrollable).first);
  await t.tap(next);await t.pumpAndSettle();
  expect(find.text('Review your address'),findsOneWidget);
  expect(find.text('Not verified yet'),findsOneWidget);
  expect(find.textContaining('Verification is currently unavailable.'),findsOneWidget);
  expect(find.text('Profile verified'),findsNothing);
 });
 testWidgets('Offline listing uses saved account area only as unverified suggestion', (t) async {
  final session=ShopperSession()..userId='fixture'..idToken='fixture-token';
  communitySession=session;
  addTearDown((){communitySession=null;session.dispose();});
  const saved=ShopperDeliveryProfile(address:'12 Sample Street, Durban',area:'Durban North',city:'Durban',displayName:'Test',email:'',phone:'',latitude:-29.8,longitude:31.0);
  await t.pumpWidget(MaterialApp(home:CommunityListingPage(kind:CommunityListingKind.lend,
    initialArea:'Wrong map origin',savedAddress:(uid)async{expect(uid,'fixture');return saved;},
    profileStatus:()async=>throw const MarketProblem('This service is unavailable.'))));
  await t.pumpAndSettle();
  final area=find.byKey(const ValueKey('community-listing-area'));
  await t.scrollUntilVisible(area,150,scrollable:find.byType(Scrollable).first);
  expect(t.widget<TextFormField>(area).controller!.text,saved.area);
  expect(find.text('Saved account area, if available. Verification required.'),findsOneWidget);
  expect(find.text('Wrong map origin'),findsNothing);
 });
 testWidgets('Sandbox consent starts fictional face check without GPS or address payload and never marks verified', (t) async {
  final session=ShopperSession()..userId='fixture'..idToken='fixture-token';
  communitySession=session;
  addTearDown((){communitySession=null;session.dispose();});
  var launched=false,passed=false;
  await t.pumpWidget(MaterialApp(home:TrustPage('lender',
    currentAddress:()async=>['12 Sample Street, Durban'],savedAddress:(_)async=>null,
    profileStatus:()async=>{'verified':false,'identityReady':false,'sandboxReady':true,'sandboxPassed':passed,'sandboxState':passed?'passed':'not_started'},
    sandboxStart:(payload)async{
      expect(payload,{'sandbox':true,'consent':true});
      return {'sandboxReady':true,'sandboxPassed':false,'sandboxState':'pending','verified':false,'identityReady':false,'publishing':false,'launch':'https://www.verifynow.co.za/biometrics/liveness#lv_abcdefghijklmnopqrstuvwxyz'};
    }, captureLauncher:(uri)async{launched=true;return true;})));
  await t.pumpAndSettle();
  final next=find.byKey(const ValueKey('community-profile-next'));
  await t.scrollUntilVisible(next,120,scrollable:find.byType(Scrollable).first);
  await t.tap(next);await t.pumpAndSettle();
  final start=find.byKey(const ValueKey('community-start-verification'));
  await t.scrollUntilVisible(start,100,scrollable:find.byType(Scrollable).first);
  expect(find.text('Start sandbox verification'),findsOneWidget);
  expect(t.widget<FilledButton>(start).onPressed,isNull);
  await t.ensureVisible(find.byType(CheckboxListTile));await t.tap(find.byType(CheckboxListTile));await t.pumpAndSettle();
  await t.ensureVisible(start);await t.tap(start);await t.pumpAndSettle();
  expect(launched,isTrue);
  passed=true;
  final refresh=find.text('Refresh status');
  await t.scrollUntilVisible(refresh,100,scrollable:find.byType(Scrollable).first);
  await t.tap(refresh);await t.pumpAndSettle();
  expect(find.textContaining('Sandbox face check passed'),findsOneWidget);
  expect(find.text('Profile verified'),findsNothing);
 });
 test('No session cannot start verification or publish',()async{
  for(final a in ['begin','publish','status']){
   await expectLater(marketCall(a,{}),throwsA(isA<MarketProblem>()));
  }
 });
}
