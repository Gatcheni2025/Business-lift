import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/seller_selling.dart';

void main() {
  testWidgets('Approved dashboard keeps existing welcome and exposes separate growth support cards',
      (tester) async {
    var ads = 0, membership = 0;
    Widget dashboard({required bool approved, required bool premium}) =>
      MaterialApp(home: Scaffold(body: SellerSellingDashboard(
        shopName: 'Test Shop', live: approved, verified: approved,
        premiumAccount: premium, hasProductAccess: premium,
        productCount: 0, onAdd: () {}, onProducts: () {},
        onOrders: () {}, onChat: () {}, onFinance: () {},
        onAreas: () {}, onBusiness: () {}, onVerify: () {},
        onAdvertisingHelp: () => ads++, onMembershipHelp: () => membership++,
      )));
    await tester.pumpWidget(dashboard(approved: true,premium: false));
    final ad = find.byKey(const ValueKey('seller-advertising-welcome'));
    final upgrade = find.byKey(const ValueKey('seller-membership-reminder'));
    await tester.scrollUntilVisible(ad, 150);
    await tester.ensureVisible(find.descendant(of:ad,matching:find.text('Talk to us')));
    await tester.tap(find.descendant(of:ad,matching:find.text('Talk to us')));
    expect(ads,1);
    await tester.scrollUntilVisible(upgrade,150);
    await tester.ensureVisible(find.descendant(of:upgrade,matching:find.text('Talk to us')));
    await tester.tap(find.descendant(of:upgrade,matching:find.text('Talk to us')));
    expect(membership,1);
    await tester.pumpWidget(dashboard(approved:true,premium:true));
    expect(upgrade,findsNothing);
    await tester.pumpWidget(dashboard(approved:false,premium:false));
    expect(ad,findsNothing);
    expect(upgrade,findsNothing);
  });
}
