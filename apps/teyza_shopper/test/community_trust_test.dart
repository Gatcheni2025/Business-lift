import 'package:flutter/material.dart';
import 'package:teyza_shopper/shopper_auth.dart';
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
  await t.pumpWidget(MaterialApp(home:TrustPage('seller',currentAddress:()async=>[label],profileStatus:()async=>{'verified':false})));
  await t.pumpAndSettle();
  expect(t.widget<TextField>(find.byType(TextField)).controller!.text,label);
  expect(find.text('Use my current location'),findsNothing);
  expect(find.text('Check GPS and continue'),findsNothing);
  final next=find.byKey(const ValueKey('community-profile-next'));
  await t.scrollUntilVisible(next,120,scrollable:find.byType(Scrollable).first);
  expect(t.widget<FilledButton>(next).onPressed,isNull);
  await t.ensureVisible(find.byType(CheckboxListTile));await t.tap(find.byType(CheckboxListTile));await t.pumpAndSettle();
  expect(t.widget<FilledButton>(next).onPressed,isNotNull);
 });
 testWidgets('Verified neighbourhood prefilled for both kinds, server controls publishing', (t) async {
  final session=ShopperSession()..userId='fixture'..idToken='fixture-token';
  communitySession=session;
  addTearDown((){communitySession=null;session.dispose();});
  for(final kind in CommunityListingKind.values){
   await t.pumpWidget(MaterialApp(home:CommunityListingPage(key:ValueKey(kind),kind:kind,initialArea:'Wrong map origin',profileStatus:()async=>{'verified':true,'area':'Durban North','publishing':false})));
   await t.pumpAndSettle();
   final area=find.byKey(const ValueKey('community-listing-area'));
   await t.scrollUntilVisible(area,150,scrollable:find.byType(Scrollable).first);
   final input=t.widget<TextFormField>(area);expect(input.controller!.text,'Durban North');
   expect(find.text('Wrong map origin'),findsNothing);
  }
 });
 test('No session cannot start verification or publish',()async{
  for(final a in ['begin','publish','status']){
   await expectLater(marketCall(a,{}),throwsA(isA<MarketProblem>()));
  }
 });
}
