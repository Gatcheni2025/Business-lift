import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/public_discovery_card.dart';
import 'package:teyza_shopper/sample_storefront.dart';
import 'package:teyza_shopper/business_registration_link.dart';
void main(){
 test('Sample products have no live merchant or order identifiers',(){
  expect(sampleStorefront.isDemoShowcase,isTrue);
  expect(sampleStorefront.products.length,8);
  expect(sampleLaundry.isDemoShowcase,isTrue);expect(sampleLaundry.products.length,6);
  expect(sampleStorefront.products.every((p)=>p.cents>0),isTrue);
 });
 test('Only exact directory IDs are forwarded as untrusted claim hints',(){
  final id='ovt_'+List.filled(64,'a').join();
  expect(teyzaRegistrationUri(placeId:id).queryParameters['claim'],id);
  expect(teyzaRegistrationUri(placeId:'sample').hasQuery,isFalse);
  expect(teyzaRegistrationUri(placeId:'https://example.org').host,'teyza.co.za');
 });
 testWidgets('Real unclaimed business opens its public profile without a claim shortcut',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  var registered=0,opened=0;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:PublicDiscoveryCard(name:'Fixture laundry',description:'Laundry',location:'Alexandra',onOpen:(){opened++;},onClaim:(){registered++;})))); 
  for(final label in ['No ratings yet','Payment methods not listed','Independent listing','See example verified shop','See a sample storefront']){
   expect(find.text(label),findsNothing);
  }
  expect(find.text('Claim my business'),findsNothing);
  await t.tap(find.text('View business').hitTestable());await t.pumpAndSettle();
  expect(registered,0);expect(opened,1);expect(t.takeException(),isNull);
 });
 testWidgets('Illustrative storefront opens as an unverified view-only business',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  var registered=0;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:SampleBusinessCard(store:sampleStorefront,onRegister:(){registered++;}))));
  expect(find.text('Unverified'),findsOneWidget);
  expect(find.text('Illustrative catalogue · View only'),findsOneWidget);
  for(final key in ['sample-card-chat','sample-card-call']){
   expect(t.widget<IconButton>(find.byKey(ValueKey(key))).onPressed,isNull);
  }
  expect(find.text('Teyza Verified'),findsNothing);
  expect(find.text('See a sample storefront'),findsNothing);
  await t.tap(find.text('View business').hitTestable());await t.pumpAndSettle();
  expect(find.byType(SampleStorefrontPage),findsOneWidget);
  expect(find.text('Unverified'),findsOneWidget);
  expect(find.byKey(const ValueKey('demo-read-only-notice')),findsOneWidget);
  for(final key in ['sample-profile-chat','sample-profile-call']){
   expect(t.widget<OutlinedButton>(find.byKey(ValueKey(key))).onPressed,isNull);
  }
  final scroll=find.descendant(of:find.byType(SampleStorefrontPage),matching:find.byType(Scrollable)).first;
  await t.scrollUntilVisible(find.byKey(const ValueKey('sample-product-0')),150,scrollable:scroll);
  await t.pumpAndSettle();
  final firstPrice=find.byKey(const ValueKey('sample-product-0'));
  expect(t.widget<Text>(firstPrice).data,'R15.99');
  expect(t.widget<IconButton>(find.byKey(const ValueKey('sample-buy-0'))).onPressed,isNull);
  await t.tap(find.byKey(const ValueKey('sample-product-0')).hitTestable());await t.pumpAndSettle();
  expect(find.byType(AlertDialog),findsNothing);
  for(final label in ['Sample Storefront','Shop preview','Preview checkout','Shop here','Book preview','Proceed to checkout','Teyza Verified']){
   expect(find.text(label),findsNothing);
  }
  expect(find.byIcon(Icons.add_circle),findsNothing);
  expect(registered,0);
  await t.tap(find.byKey(const ValueKey('sample-register')).hitTestable());await t.pumpAndSettle();expect(registered,1);
  expect(t.takeException(),isNull);
 });
}
