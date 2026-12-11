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
 testWidgets('Unclaimed card hides negative labels and opens safe sample preview',(t)async{
  t.view.physicalSize=const Size(390,844);
  t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  var registered=0;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:PublicDiscoveryCard(name:'Fixture laundry',description:'Laundry',location:'Alexandra',onOpen:(){},onClaim:(){registered++;}))));
  expect(find.text('No ratings yet'),findsNothing);
  expect(find.text('Payment methods not listed'),findsNothing);
  expect(find.text('Independent listing'),findsNothing);
  expect(find.text('Claim 12 months free →'),findsOneWidget);
  await t.tap(find.byKey(const ValueKey('open-sample-storefront')).hitTestable());await t.pumpAndSettle();
  expect(find.byType(SampleStorefrontPage),findsOneWidget);
  expect(find.text('Sample Storefront'),findsWidgets);
  final scroll=find.descendant(of:find.byType(SampleStorefrontPage),matching:find.byType(Scrollable)).first;
  await t.scrollUntilVisible(find.text('Example products'),150,scrollable:scroll);
  await t.pumpAndSettle();expect(find.text('Example products'),findsOneWidget);
  await t.scrollUntilVisible(find.byKey(const ValueKey('sample-product-0')),150,scrollable:scroll);
  await t.ensureVisible(find.byKey(const ValueKey('sample-product-0')));
  await t.tap(find.byKey(const ValueKey('sample-product-0')));await t.pumpAndSettle();
  expect(find.text('Make this your storefront'),findsOneWidget);
  expect(registered,0);
  await t.tap(find.text('Register / claim'));await t.pumpAndSettle();expect(registered,1);
  await t.scrollUntilVisible(find.byKey(const ValueKey('sample-checkout')),150,scrollable:scroll,maxScrolls:30);
  await t.pumpAndSettle();await t.tap(find.byKey(const ValueKey('sample-checkout')).hitTestable());await t.pumpAndSettle();
  expect(find.text('Make this your storefront'),findsOneWidget);
  await t.tap(find.text('Keep exploring'));await t.pumpAndSettle();
  expect(registered,1);
  expect(t.takeException(),isNull);
 });
}
