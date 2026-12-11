import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/public_discovery_card.dart';
import 'package:teyza_shopper/sample_storefront.dart';
import 'package:teyza_shopper/business_registration_link.dart';
void main(){
 test('Sample products have no live merchant or order identifiers',(){
  expect(sampleStorefront.isDemoShowcase,isTrue);
  expect(sampleStorefront.products.length,8);
  expect(sampleStorefront.products.every((p)=>p.cents>0),isTrue);
 });
 test('Only exact directory IDs are forwarded as untrusted claim hints',(){
  final id='ovt_'+List.filled(64,'a').join();
  expect(teyzaRegistrationUri(placeId:id).queryParameters['claim'],id);
  expect(teyzaRegistrationUri(placeId:'sample').hasQuery,isFalse);
  expect(teyzaRegistrationUri(placeId:'https://example.org').host,'teyza.co.za');
 });
 testWidgets('Unclaimed card hides negative labels and opens safe sample preview',(t)async{
  var registered=0;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:PublicDiscoveryCard(name:'Fixture laundry',description:'Laundry',location:'Alexandra',onOpen:(){},onClaim:(){registered++;}))));
  expect(find.text('No ratings yet'),findsNothing);
  expect(find.text('Payment methods not listed'),findsNothing);
  expect(find.text('Independent listing'),findsNothing);
  expect(find.text('Claim 12 months free →'),findsOneWidget);
  await t.tap(find.byKey(const ValueKey('open-sample-storefront')));await t.pumpAndSettle();
  expect(find.text('Example products'),findsOneWidget);
  expect(find.text('Sample Storefront'),findsWidgets);
  await t.ensureVisible(find.byKey(const ValueKey('sample-product-0')));
  await t.tap(find.byKey(const ValueKey('sample-product-0')));await t.pumpAndSettle();
  expect(find.text('Make this your storefront'),findsOneWidget);
  expect(registered,0);
  await t.tap(find.text('Register / claim'));await t.pumpAndSettle();expect(registered,1);
  expect(t.takeException(),isNull);
 });
}
