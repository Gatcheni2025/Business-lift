import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/teyza_merchant_grid.dart';
import 'package:teyza_shopper/shopper_home.dart';
import 'package:teyza_shopper/business_registration_link.dart';

void main() {
  test('Shop button fails closed when selling readiness is absent', () {
    final row = <String,dynamic>{'id':'fixture','name':'Shop','shopCategory':'spaza',
      'identityVerified':true,'pickupEnabled':true};
    expect(Shop.fromJson(row).canShop, isFalse);
    expect(teyzaListingAction('spaza'), 'View business');
    row['commerce'] = {'onlineOrdersEnabled':true,'onlineOrdersReady':false};
    expect(Shop.fromJson(row).canShop, isFalse);
    row['commerce'] = {'onlineOrdersEnabled':true,'onlineOrdersReady':true};
    expect(Shop.fromJson(row).canShop, isTrue);
    row['identityVerified'] = false;
    expect(Shop.fromJson(row).canShop, isFalse);
    row['identityVerified'] = true;
    row['shopCategory'] = 'wholesale';
    expect(Shop.fromJson(row).canShop, isFalse);
  });
  testWidgets('Public and verified cards show the actual selling permission', (tester) async {
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: TeyzaMerchantGrid(
      categoryKey: 'spaza', emptyLabel: 'Empty', onViewAll: () {}, merchants: [
        TeyzaMerchantGridItem(id:'public', name:'Public business', image:const Icon(Icons.storefront), onTap:() {}),
        TeyzaMerchantGridItem(id:'verified', name:'Verified seller', image:const Icon(Icons.storefront), verified:true, canShop:true, onTap:() {}),
      ]))));
    expect(find.text('View business'), findsOneWidget);
    expect(find.text('Shop'), findsOneWidget);
    expect(find.text('Teyza verified'), findsOneWidget);
  });
  testWidgets('Website handoff does not open an unfinished business registration flow', (tester) async {
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: Builder(builder: (ctx) => TextButton(
      onPressed: () => openTeyzaBusinessRegistration(ctx), child: const Text('Register online'))))));
    await tester.tap(find.text('Register online'));
    await tester.pumpAndSettle();
    expect(find.text('Register your business online'), findsOneWidget);
    expect(find.text('Close'), findsOneWidget);
  });
  test('Website registration targets the separate account centre', () {
    expect(teyzaBusinessRegistrationReady, isFalse);
    expect(teyzaBusinessRegistrationUrl, 'https://teyza.co.za/business-registration-public.html');
  });
}
