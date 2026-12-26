import 'package:flutter_test/flutter_test.dart';
import 'supplier_quote_173_fixture.dart';
import 'package:teyza_shopper/vps_supplier_checkout.dart';
import 'package:teyza_shopper/shopper_auth.dart';

void main() {
  test('strict trusted Paystack redirect', () {
    expect(
      supplierHostedCheckout('https://checkout.paystack.com/abc-123')?.host,
      'checkout.paystack.com',
    );
    for (final url in [
      'http://checkout.paystack.com/abc',
      'https://checkout.paystack.com.bad.example/abc',
      'https://checkout.paystack.com/abc?bad=1',
      'https://checkout.paystack.com@evil.example/abc',
      'https://checkout.paystack.com:444/abc',
    ]) {
      expect(supplierHostedCheckout(url), isNull);
    }
  });
  test('server quote requires exact ZAR cents and current expiry', () {
    final now = DateTime.now().toUtc();
    final id = 'a' * 64;
    final expected = [SupplierCartLine(id, 'Fixture product', 1)];
    final q = quote173(
      [
        {'productId': id, 'quantity': 1},
      ],
      unit: 1000,
      shipping: 500,
    );
    expect(SupplierCartQuote.parse(q, expectedItems: expected).total, 1500);
    for (final mutation in [
      {'totalCents': 1},
      {'currency': 'USD'},
      {'quoteSchema': 172},
      {'importCents': 200},
      {'expiresAt': now.subtract(const Duration(seconds: 1)).toIso8601String()},
      {
        'items': [
          {
            'productId': 'b' * 64,
            'title': 'Wrong product',
            'quantity': 1,
            'regularUnitCents': 1000,
            'approvedUnitCents': 1000,
            'lineTotalCents': 1000,
          },
        ],
      },
    ]) {
      expect(
        () => SupplierCartQuote.parse({
          ...q,
          ...mutation,
        }, expectedItems: expected),
        throwsFormatException,
      );
    }
  });
  test('supplier cart is isolated and feature gated', () {
    final session = ShopperSession()..userId = 'verified-fixture';
    final cart = SupplierCart(session);
    final id = List.filled(64, 'a').join();
    expect(cart.add(id, 'Fixture product'), supplierCheckout160Enabled);
    expect(cart.count, supplierCheckout160Enabled ? 1 : 0);
    cart.dispose();
    session.dispose();
  });
}
