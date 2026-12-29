import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/native_agent_owner.dart';

void main() {
  test('Agent commerce is rejected before session or network access', () async {
    final client = NativeOwnerClient(allowControlledPilot: true);
    addTearDown(client.dispose);
    final denied = throwsA(isA<NativeOwnerUnavailable>().having((e) => e.status, 'status', 403));
    await expectLater(client.sellingStatus(), denied);
    await expectLater(client.shopCatalogue(), denied);
  }, skip: !agentCommerceHeld);
}
