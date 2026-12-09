import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/public_discovery_card.dart';

void main() {
  testWidgets('Calling a published business hands its number to the external dialer', (tester) async {
    const channel = MethodChannel('plugins.flutter.io/url_launcher');
    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return true;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: PublicDiscoveryCard(
      name: 'Test shop', description: 'Retail', location: 'Durban', verified: true,
      details: PublicCardDetails.parse({'publicPhone': '+27123456789'}),
      onOpen: () {}, onChat: () {},
    ))));
    await tester.tap(find.byTooltip('Call'));
    await tester.pump();
    expect(calls.single.method, 'launch');
    expect(calls.single.arguments['url'], 'tel:+27123456789');
    expect(calls.single.arguments['useWebView'], false);
  });
}
