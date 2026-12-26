import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/vps_supplier_checkout.dart';
import 'package:teyza_shopper/za_delivery_address.dart';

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

void main() {
  test(
    'Private official supplier payment initialization is rejected before authentication or HTTP',
    () async {
      final session = _Identity();
      int calls = 0;
      final client = MockClient((_) async {
        calls++;
        throw StateError('No payment request');
      });
      final api = VpsSupplierCheckout(session, client: client);
      expect(supplierQuoteOnly, isTrue);
      await expectLater(
        api.call('checkout', {
          'quoteId': 'valid-example',
          'requestId': 'example',
        }),
        throwsStateError,
      );
      expect(calls, 0);
      client.close();
      session.dispose();
    },
  );

  if (supplierCheckout160Enabled)
    testWidgets(
      'Official VPS quote uses exact authenticated basket and entered address, flags price difference and provides no payment',
      (t) async {
        t.view.physicalSize = const Size(390, 2100);
        t.view.devicePixelRatio = 1;
        addTearDown(t.view.resetPhysicalSize);
        addTearDown(t.view.resetDevicePixelRatio);
        final session = _Identity();
        final id = 'a' * 64;
        int health = 0, quotes = 0;
        final client = MockClient((r) async {
          expect(r.url.toString(), supplierCheckoutEndpoint);
          if (r.method == 'GET') {
            health++;
            return http.Response(
              jsonEncode({
                'ok': true,
                'schema': 1,
                'supplier': 'gadgetgyz',
                'fulfilmentMode': 'manual',
                'automaticSupplierDebits': false,
                'checkoutEnabled': true,
              }),
              200,
            );
          }
          expect(r.headers['Authorization'], 'Bearer fixture-only');
          final body = jsonDecode(r.body);
          expect(body['action'], 'quote');
          expect(body['data']['items'], [
            {'productId': id, 'quantity': 2},
          ]);
          expect(body['data']['supplierDataConsent'], isTrue);
          expect(body['data']['address']['postalCode'], '4001');
          quotes++;
          return http.Response(
            jsonEncode({
              'ok': true,
              'quote': {
                'quoteId': 'abcabcab-abca-4abc-8abc-abcabcabcabc',
                'currency': 'ZAR',
                'postalCode': '4001',
                'subtotalCents': 47030,
                'shippingCents': 11200,
                'importCents': 0,
                'totalCents': 58230,
                'estimatedArrivalFrom': '2027-01-04',
                'estimatedArrivalTo': '2027-01-08',
                'expiresAt': DateTime.now()
                    .toUtc()
                    .add(const Duration(minutes: 5))
                    .toIso8601String(),
              },
            }),
            200,
          );
        });
        final api = VpsSupplierCheckout(session, client: client);
        final cart = SupplierCart(session);
        expect(
          cart.add(
            id,
            'Exact bag',
            approvedUnitCents: 23516,
            approvalUntil: DateTime.now().add(const Duration(minutes: 5)),
          ),
          isTrue,
        );
        cart.setQuantity(id, 2);
        expect(cart.approvedSubtotal, 47032);
        const address = ZaAddress(
          street: '15 Test Street',
          suburb: 'Berea',
          city: 'Durban',
          province: 'KwaZulu-Natal',
          postcode: '4001',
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
        await t.pump(const Duration(milliseconds: 600));
        await t.pumpAndSettle();
        await t.tap(find.text(address.area));
        await t.pumpAndSettle();
        expect(quotes, 0);
        FocusManager.instance.primaryFocus?.unfocus();
        await t.pump();
        await t.tap(find.byType(Checkbox));
        for (
          var i = 0;
          i < 100 && find.text('R112.00').evaluate().isEmpty;
          i++
        ) {
          await t.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 10)),
          );
          await t.pump(const Duration(milliseconds: 100));
        }
        expect(health, 1);
        expect(
          quotes,
          1,
          reason: t
              .widgetList<Text>(find.byType(Text))
              .map((t) => t.data)
              .whereType<String>()
              .join(' | '),
        );
        expect(find.text('R112.00'), findsOneWidget);
        expect(find.text('R582.30'), findsOneWidget);
        expect(
          find.text('Current approved Shop subtotal: R470.32'),
          findsOneWidget,
        );
        expect(find.textContaining('different product price'), findsOneWidget);
        expect(find.textContaining('Payment is unavailable'), findsOneWidget);
        expect(find.textContaining('Paystack'), findsNothing);
        await t.enterText(
          find.byKey(const ValueKey('delivery-city')),
          'Other city',
        );
        await t.pumpAndSettle();
        expect(find.text('R582.30'), findsNothing);
        expect(quotes, 1);
        await t.pumpWidget(const SizedBox.shrink());
        cart.dispose();
        session.dispose();
        client.close();
      },
    );
}
