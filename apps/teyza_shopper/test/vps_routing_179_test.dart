import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/teyza_mobile_api.dart';
import 'package:teyza_shopper/vps_commerce_api.dart';

class _Fixture extends ShopperSession {
  @override
  Future<String> freshIdToken() async => 'fixture';
}

void main() {
  test('VPS storefront cannot fall back to a legacy business service', () async {
    expect(teyzaMobileEndpoint, isEmpty);
    final s = _Fixture()..userId = 'fixture'..idToken = 'fixture';
    addTearDown(s.dispose);
    final requests = <String>[];
    final client = MockClient((r) async {
      expect(r.headers['Authorization'], 'Bearer fixture');
      requests.add(r.url.toString());
      return http.Response('{"ok":true}', 200);
    });
    final api = TeyzaMobileApi(s, client: client);
    await api.call('chat_list');
    await api.call('merchant_products');
    await api.call('order_list');
    await api.call('seller_bank_status');
    await api.call('order_paystack_verify');
    await expectLater(api.call('notification_device_save'), throwsStateError);
    s.anonymousShopper = true;
    await expectLater(api.call('order_list'), throwsStateError);
    expect(requests, [
      'https://teyza.co.za/api/commerce/v1',
      'https://teyza.co.za/api/commerce/v1',
      'https://teyza.co.za/api/commerce/v1',
      'https://teyza.co.za/api/commerce/v1/banking',
      'https://teyza.co.za/api/commerce/v1/payment',
    ]);
  }, skip: !teyzaVpsCommerceEnabled);
}
