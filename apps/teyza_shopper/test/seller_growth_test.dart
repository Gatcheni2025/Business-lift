import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/seller_selling.dart';

void main() {
  testWidgets('Approved dashboard keeps existing welcome and exposes separate growth support cards',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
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
    final ad = find.byKey(const ValueKey('seller-advertising-welcome'));
    final upgrade = find.byKey(const ValueKey('seller-membership-reminder'));
    Future<void> reveal(Finder target) async {
      await tester.scrollUntilVisible(target, 180,
          scrollable: find.byType(Scrollable).first);
      await tester.ensureVisible(target);
      await tester.pumpAndSettle();
    }
    Future<void> fresh({required bool approved, required bool premium}) async {
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpAndSettle();
      await tester.pumpWidget(dashboard(approved: approved, premium: premium));
      await tester.pumpAndSettle();
    }
    await fresh(approved: true, premium: false);
    expect(find.byKey(const ValueKey('seller-next-step')), findsOneWidget);
    final adsButton = find.descendant(of:ad,matching:find.text('Talk to us'));
    await reveal(adsButton);
    expect(adsButton.hitTestable(), findsOneWidget);
    await tester.tap(adsButton.hitTestable());
    await tester.pumpAndSettle();
    expect(ads,1);
    final upgradeButton = find.descendant(of:upgrade,matching:find.text('Talk to us'));
    await reveal(upgradeButton);
    expect(upgradeButton.hitTestable(), findsOneWidget);
    await tester.tap(upgradeButton.hitTestable());
    await tester.pumpAndSettle();
    expect(membership,1);
    await fresh(approved: true, premium: true);
    await reveal(adsButton);
    expect(upgrade,findsNothing);
    await fresh(approved: false, premium: false);
    // Scroll through the entire dashboard rather than relying on lazy children.
    for (var i = 0; i < 25; i++) {
      expect(ad,findsNothing);
      expect(upgrade,findsNothing);
      await tester.drag(find.byType(ListView).first, const Offset(0,-300));
      await tester.pumpAndSettle();
    }
  });
}
