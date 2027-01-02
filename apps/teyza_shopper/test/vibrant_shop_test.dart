import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/shopper_design.dart';
import 'package:teyza_shopper/supplier_storefront.dart';
import 'premium_marketplace_151_test.dart' show envelope, id;

void main() {
  test('decorative category palettes remain distinct without product claims', () {
    expect(TeyzaDesign.shopAisleTint('Tech'), TeyzaDesign.shopSky);
    expect(TeyzaDesign.shopAisleTint('Fashion'), TeyzaDesign.shopLilac);
    expect(TeyzaDesign.shopAisleTint('Beauty'), TeyzaDesign.shopRose);
  });
  testWidgets('sort uses displayed merchandise prices and exact item identity',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final now = DateTime.now().toUtc();
    final cheapId = List.filled(64, 'b').join();
    final expensive = parseSupplierFeed(envelope(now), now: now).single;
    final cheap = parseSupplierFeed(envelope(now, overrides: {
      'id': cheapId,
      'title': 'Compact phone holder',
      'priceCents': 9900,
      'totalCents': 15800,
    }), now: now).single;
    final store = SupplierStore(loader: () async => [expensive, cheap]);
    await tester.pumpWidget(MaterialApp(
      theme: TeyzaDesign.theme(),
      home: Scaffold(body: SupplierShopPage(
        store: store,
        location: 'Durban',
        onLocation: () {},
        onBag: () {},
        onNearby: () {},
      )),
    ));
    await tester.pumpAndSettle();
    final sort = find.byKey(const ValueKey('supplier-sort'));
    await tester.ensureVisible(sort);
    await tester.tap(sort);
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('supplier-sort-Price: low to high')));
    await tester.pumpAndSettle();
    await tester.drag(find.byType(CustomScrollView), const Offset(0, -980));
    await tester.pumpAndSettle();
    final first = find.byKey(ValueKey('supplier-product-$cheapId'));
    final second = find.byKey(ValueKey('supplier-product-$id'));
    await tester.ensureVisible(first);
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(first).dx, lessThan(tester.getTopLeft(second).dx));
    await tester.tap(first.hitTestable());
    await tester.pumpAndSettle();
    expect(find.byType(SupplierDetailPage), findsOneWidget);
    expect(tester.widget<SupplierDetailPage>(find.byType(SupplierDetailPage)).item.id, cheapId);
    expect(expensive.priceCents, 12900);
    expect(cheap.priceCents, 9900);
    expect(store.supplierCart, isNull);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
    store.dispose();
  });
}
