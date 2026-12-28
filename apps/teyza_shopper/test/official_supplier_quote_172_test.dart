import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/vps_supplier_checkout.dart';
import 'package:teyza_shopper/za_delivery_address.dart';
import 'supplier_quote_173_fixture.dart';

class _Identity extends ShopperSession {
  _Identity() {
    userId = 'private-fixture';
    idToken = 'fixture-only';
    name = 'Fixture Shopper';
    phoneNumber = '0821234567';
  }
  @override
  Future<String> freshIdToken() async => 'fixture-only';
}

const product =
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const address = ZaAddress(
  street: '15 Test Street',
  suburb: 'Berea',
  city: 'Durban',
  province: 'KwaZulu-Natal',
  postcode: '4001',
);
void testScreen(WidgetTester t) {
  t.view.physicalSize = const Size(390, 3000);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
}

Future<void> flush(WidgetTester t, Finder finder) async {
  for (var i = 0; i < 100 && finder.evaluate().isEmpty; i++) {
    await t.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 10)),
    );
    await t.pump(const Duration(milliseconds: 100));
  }
}

void main() {
  test(
    'Legacy supplier payment and disabled schema173 payment never initialize',
    () async {
      final session = _Identity();
      var gets = 0, posts = 0;
      final client = MockClient((r) async {
        if (r.method == 'GET') {
          gets++;
          return http.Response.bytes(utf8.encode(jsonEncode(health173())), 200);
        }
        posts++;
        throw StateError('No payment request');
      });
      final api = VpsSupplierCheckout(session, client: client);
      await expectLater(
        api.call('checkout', {'quoteId': 'old', 'requestId': 'old'}),
        throwsStateError,
      );
      expect(gets, 0);
      expect(posts, 0);
      await expectLater(
        api.call('checkout173', {'quoteId': 'new', 'requestId': 'new'}),
        throwsStateError,
      );
      expect(posts, 0);
      client.close();
      session.dispose();
    },
  );
  test(
    'Exact item-level price changes are detected even when the subtotal did not change',
    () {
      final b = 'b' * 64;
      final expiry = DateTime.now().add(const Duration(minutes: 4));
      final cart = [
        SupplierCartLine(
          product,
          'A',
          1,
          approvedUnitCents: 1000,
          approvalUntil: expiry,
        ),
        SupplierCartLine(
          b,
          'B',
          1,
          approvedUnitCents: 1000,
          approvalUntil: expiry,
        ),
      ];
      final data = quote173(
        cart.map((x) => x.request).toList(),
        unit: 1000,
        shipping: 500,
      );
      final lines = data['items'] as List;
      lines[0]['approvedUnitCents'] = 900;
      lines[0]['lineTotalCents'] = 900;
      lines[1]['approvedUnitCents'] = 1100;
      lines[1]['lineTotalCents'] = 1100;
      final q = SupplierCartQuote.parse(data, expectedItems: cart);
      expect(q.subtotal, 2000);
      expect(q.pricingChanged(cart), isTrue);
      lines[1]['productId'] = product;
      expect(
        () => SupplierCartQuote.parse(data, expectedItems: cart),
        throwsFormatException,
      );
    },
  );
  if (supplierCheckout160Enabled) {
    testWidgets(
      'Consent before address completion causes one automatic authenticated exact pricing and delivery quote, no payment when blocked',
      (t) async {
        testScreen(t);
        final session = _Identity();
        int health = 0, quotes = 0, posts = 0;
        final client = MockClient((r) async {
          expect(r.url.toString(), supplierCheckoutEndpoint);
          if (r.method == 'GET') {
            health++;
            return http.Response.bytes(
              utf8.encode(jsonEncode(health173())),
              200,
            );
          }
          posts++;
          expect(r.headers['Authorization'], 'Bearer fixture-only');
          final body = jsonDecode(r.body);
          expect(body['action'], 'quote');
          expect(body['data']['items'], [
            {'productId': product, 'quantity': 2},
          ]);
          expect(body['data']['supplierDataConsent'], isTrue);
          expect(body['data']['address']['postalCode'], '4001');
          quotes++;
          return http.Response.bytes(
            utf8.encode(
              jsonEncode({
                'ok': true,
                'quote': quote173(
                  body['data']['items'],
                  unit: 23515,
                  shipping: 11200,
                ),
              }),
            ),
            200,
          );
        });
        final api = VpsSupplierCheckout(session, client: client);
        final cart = SupplierCart(session);
        expect(
          cart.add(
            product,
            'Exact bag',
            approvedUnitCents: 23516,
            approvalUntil: DateTime.now().add(const Duration(minutes: 5)),
          ),
          isTrue,
        );
        cart.setQuantity(product, 2);
        expect(cart.approvedSubtotal, 47032);
        await t.pumpWidget(
          MaterialApp(
            home: SupplierCheckoutPage(
              cart: cart,
              api: api,
              lookup: (q) async => [address],
            ),
          ),
        );
        await t.tap(find.byType(Checkbox));
        await t.pump();
        expect(health, 0);
        expect(quotes, 0);
        await t.enterText(
          find.byKey(const ValueKey('delivery-street')),
          '15 Test',
        );
        await t.pump(const Duration(milliseconds: 650));
        await t.pumpAndSettle();
        expect(quotes, 0);
        await t.tap(find.text(address.area));
        await t.pump();
        FocusManager.instance.primaryFocus?.unfocus();
        await t.pump(const Duration(milliseconds: 650));
        await flush(t, find.text('R112.00'));
        expect(health, 1);
        expect(quotes, 1);
        expect(posts, 1);
        expect(
          find.text('R112.00'),
          findsOneWidget,
          reason: t
              .widgetList<Text>(find.byType(Text))
              .map((w) => w.data)
              .whereType<String>()
              .join(' | '),
        );
        expect(find.text('R582.30'), findsOneWidget);
        expect(find.text('2 × R235.15'), findsOneWidget);
        expect(find.text('Courier Door to Door – Economy'), findsOneWidget);
        expect(find.textContaining('Product prices updated'), findsOneWidget);
        expect(
          find.textContaining('Payment is not currently available'),
          findsOneWidget,
        );
        expect(find.textContaining('Paystack'), findsNothing);
        await t.enterText(
          find.byKey(const ValueKey('delivery-city')),
          'Other city',
        );
        await t.pump();
        expect(find.text('R582.30'), findsNothing);
        await t.pumpWidget(const SizedBox.shrink());
        cart.dispose();
        session.dispose();
        client.close();
      },
    );
    testWidgets(
      'Server payable flag and current health authorize one checkout173 and existing verify, never guest or legacy action',
      (t) async {
        testScreen(t);
        final session = _Identity();
        var checks = 0, quotes = 0, init = 0, verifies = 0;
        String? requestId;
        final client = MockClient((r) async {
          if (r.method == 'GET') {
            checks++;
            return http.Response.bytes(
              utf8.encode(jsonEncode(health173(payments: true))),
              200,
            );
          }
          expect(r.url.toString(), supplierCheckoutEndpoint);
          expect(r.headers['Authorization'], 'Bearer fixture-only');
          final body = jsonDecode(r.body), data = body['data'] as Map;
          if (body['action'] == 'quote') {
            quotes++;
            return http.Response.bytes(
              utf8.encode(
                jsonEncode({
                  'ok': true,
                  'quote': quote173(
                    data['items'],
                    unit: 23516,
                    shipping: 11200,
                    payable: true,
                  ),
                }),
              ),
              200,
            );
          }
          if (body['action'] == 'checkout173') {
            init++;
            expect(data['quoteId'], 'abcabcab-abca-4abc-8abc-abcabcabcabc');
            expect(data['address']['postalCode'], '4001');
            requestId ??= data['requestId'];
            expect(data['requestId'], requestId);
            // Deliberately no hosted URL: a real provider is never called here.
            return http.Response.bytes(
              utf8.encode(
                jsonEncode({
                  'ok': true,
                  'payment': {
                    'reference': 'fixture-payment',
                    'amountCents': 34716,
                    'currency': 'ZAR',
                    'state': 'payment_unknown',
                  },
                }),
              ),
              200,
            );
          }
          expect(body['action'], 'verify');
          expect(data['reference'], 'fixture-payment');
          verifies++;
          return http.Response.bytes(
            utf8.encode(
              jsonEncode({
                'ok': true,
                'payment': {
                  'reference': 'fixture-payment',
                  'amountCents': 34716,
                  'currency': 'ZAR',
                  'state': 'paid_review',
                },
              }),
            ),
            200,
          );
        });
        final api = VpsSupplierCheckout(session, client: client);
        final cart = SupplierCart(session)
          ..add(
            product,
            'Exact bag',
            approvedUnitCents: 23516,
            approvalUntil: DateTime.now().add(const Duration(minutes: 5)),
          );
        await t.pumpWidget(
          MaterialApp(
            home: SupplierCheckoutPage(
              cart: cart,
              api: api,
              lookup: (q) async => [address],
            ),
          ),
        );
        await t.enterText(
          find.byKey(const ValueKey('delivery-street')),
          '15 Test',
        );
        await t.pump(const Duration(milliseconds: 650));
        await t.pumpAndSettle();
        await t.tap(find.text(address.area));
        await t.pumpAndSettle();
        expect(quotes, 0);
        expect(init, 0);
        FocusManager.instance.primaryFocus?.unfocus();
        await t.pump();
        await t.tap(find.byType(Checkbox));
        final pay = find.text('Pay R347.16 securely with Paystack');
        await flush(t, pay);
        expect(
          pay,
          findsOneWidget,
          reason: t
              .widgetList<Text>(find.byType(Text))
              .map((w) => w.data)
              .whereType<String>()
              .join(' | '),
        );
        expect(checks, 2);
        expect(init, 0);
        expect(quotes, 1);
        expect(find.text('Review your order'), findsOneWidget);
        expect(find.textContaining('GadgetGyz, Bob Go'), findsNothing);
        await t.ensureVisible(pay);
        await t.tap(pay);
        final verify = find.text('Check payment status');
        await flush(t, verify);
        expect(init, 1);
        expect(verify, findsOneWidget);
        expect(pay, findsNothing);
        await t.tap(verify);
        await flush(t, find.textContaining('order requires review'));
        expect(verifies, 1);
        expect(init, 1);
        expect(quotes, 1);
        expect(cart.count, 0);
        await t.pumpWidget(const SizedBox.shrink());
        cart.dispose();
        session.dispose();
        client.close();
      },
    );
    testWidgets(
      'Abandoned payment rechecks before retry and never auto-charges',
      (t) async {
        testScreen(t);
        final session = _Identity();
        var checks = 0, quotes = 0, init = 0, verifies = 0;
        String? requestId;
        final client = MockClient((r) async {
          if (r.method == 'GET') {
            checks++;
            return http.Response.bytes(
              utf8.encode(jsonEncode(health173(payments: true))),
              200,
            );
          }
          expect(r.url.toString(), supplierCheckoutEndpoint);
          expect(r.headers['Authorization'], 'Bearer fixture-only');
          final body = jsonDecode(r.body), data = body['data'] as Map;
          if (body['action'] == 'quote') {
            quotes++;
            return http.Response.bytes(
              utf8.encode(
                jsonEncode({
                  'ok': true,
                  'quote': quote173(
                    data['items'],
                    unit: 23516,
                    shipping: 11200,
                    payable: true,
                  ),
                }),
              ),
              200,
            );
          }
          if (body['action'] == 'checkout173') {
            init++;
            expect(data['quoteId'], 'abcabcab-abca-4abc-8abc-abcabcabcabc');
            expect(data['address']['postalCode'], '4001');
            requestId ??= data['requestId'];
            expect(data['requestId'], requestId);
            // Deliberately no hosted URL: a real provider is never called here.
            return http.Response.bytes(
              utf8.encode(
                jsonEncode({
                  'ok': true,
                  'payment': {
                    'reference': 'fixture-payment',
                    'amountCents': 34716,
                    'currency': 'ZAR',
                    'state': 'payment_unknown',
                  },
                }),
              ),
              200,
            );
          }
          expect(body['action'], 'verify');
          expect(data['reference'], 'fixture-payment');
          verifies++;
          return http.Response.bytes(
            utf8.encode(
              jsonEncode({
                'ok': true,
                'payment': {
                  'reference': 'fixture-payment',
                  'amountCents': 34716,
                  'currency': 'ZAR',
                  'state': 'abandoned',
                },
              }),
            ),
            200,
          );
        });
        final api = VpsSupplierCheckout(session, client: client);
        final cart = SupplierCart(session)
          ..add(
            product,
            'Exact bag',
            approvedUnitCents: 23516,
            approvalUntil: DateTime.now().add(const Duration(minutes: 5)),
          );
        await t.pumpWidget(
          MaterialApp(
            home: SupplierCheckoutPage(
              cart: cart,
              api: api,
              lookup: (q) async => [address],
            ),
          ),
        );
        await t.enterText(
          find.byKey(const ValueKey('delivery-street')),
          '15 Test',
        );
        await t.pump(const Duration(milliseconds: 650));
        await t.pumpAndSettle();
        await t.tap(find.text(address.area));
        await t.pumpAndSettle();
        expect(quotes, 0);
        expect(init, 0);
        FocusManager.instance.primaryFocus?.unfocus();
        await t.pump();
        await t.tap(find.byType(Checkbox));
        final pay = find.text('Pay R347.16 securely with Paystack');
        await flush(t, pay);
        expect(
          pay,
          findsOneWidget,
          reason: t
              .widgetList<Text>(find.byType(Text))
              .map((w) => w.data)
              .whereType<String>()
              .join(' | '),
        );
        expect(checks, 2);
        expect(init, 0);
        expect(quotes, 1);
        expect(find.text('Review your order'), findsOneWidget);
        expect(find.textContaining('GadgetGyz, Bob Go'), findsNothing);
        await t.ensureVisible(pay);
        await t.tap(pay);
        final verify = find.text('Check payment status');
        await flush(t, verify);
        expect(init, 1);
        expect(verify, findsOneWidget);
        expect(pay, findsNothing);
        await t.tap(verify);
        await flush(t, find.text('Retry checkout'));
        expect(verifies, 1);
        await t.tap(find.text('Retry checkout'));
        await flush(t, pay);
        expect(verifies, 2);
        expect(init, 1);
        expect(quotes, 2);
        expect(cart.count, greaterThan(0));
        await t.pumpWidget(const SizedBox.shrink());
        cart.dispose();
        session.dispose();
        client.close();
      },
    );
  }
}
