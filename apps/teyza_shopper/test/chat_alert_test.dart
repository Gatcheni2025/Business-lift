import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/shopper_home.dart';
import 'package:teyza_shopper/teyza_mobile_api.dart';
import 'chat_safety_test.dart' show ChatTestSession;
import 'package:teyza_shopper/seller_push.dart';

class _ConversationApi extends TeyzaMobileApi {
  _ConversationApi(super.session);
  final calls = <Map<String, dynamic>>[];
  @override
  Future<Map<String, dynamic>> call(String action, [Map<String, dynamic> data = const {}]) async {
    calls.add({'action':action,...data});
    if (action == 'seller_support_open') return {'ticketId':'seller_shopper1'};
    if (action == 'seller_support_thread' || action == 'chat_read' || action == 'chat_send') {
      return {'messages':[{'id':'message','senderUid':'sender2','text':'Fixture incoming message'}]};
    }
    return {};
  }
}

void main() {
  test('Chat alerts use the signed-in recipient and the original thread', () {
    final thread = List.filled(64, 'a').join();
    final push = {'ownerUid':'seller', 'notificationId':'n1', 'target':'chat', 'threadId':thread, 'asOwner':'true'};
    expect(ChatAlert.from(push, null), isNull);
    expect(ChatAlert.from(push, 'other'), isNull);
    final alert = ChatAlert.from(push, 'seller')!;
    expect(alert.thread, thread);
    expect(alert.asOwner, isTrue);
    final inbox = {'ownerUid':'seller', 'id':'n2', 'target':'support', 'reference':'seller_seller'};
    expect(ChatAlert.from(inbox, 'seller')!.support, isTrue);
    expect(ChatAlert.from({...push,'target':'orders'}, 'seller'), isNull);
  });
  for (final support in [false, true]) {
    testWidgets('Foreground ${support ? "support" : "shopper"} alert opens a conversation and sends a reply', (tester) async {
      await tester.binding.setSurfaceSize(const Size(390, 844));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final session = ChatTestSession(), api = _ConversationApi(session);
      await tester.pumpWidget(MaterialApp(home: ShopperHome(
        session: session, sellerMobileApi: api, enableBackgroundServices: false,
        catalogueLoader: () async => [], directoryLoader: (_, type, radius) async => [],
      )));
      await tester.pump();
      await tester.pump(const Duration(seconds:2));
      await tester.pumpAndSettle();
      final thread = List.filled(64, 'a').join();
      // Deliver the same input the FCM and foreground-inbox callbacks deliver.
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      expect(tester.binding.lifecycleState, AppLifecycleState.resumed);
      expect(session.userId, 'shopper1');
      final dynamic home = tester.state(find.byType(ShopperHome));
      home.handleChatAlert(ChatAlert('notice1','shopper1',support,true,thread), opened:false);
      await tester.pump();
      await tester.pump(const Duration(milliseconds:300));
      expect(find.text(support?'Teyza Support replied':'New message from a shopper'), findsOneWidget);
      await tester.tap(find.text('Open chat'));
      await tester.pumpAndSettle();
      expect(find.text('Fixture incoming message'), findsOneWidget);
      await tester.enterText(find.byType(TextField).last, 'Fixture reply');
      await tester.tap(find.byTooltip(support?'Send support message':'Send message'));
      await tester.pumpAndSettle();
      final sent = api.calls.singleWhere((c) => c['action']==(support?'seller_support_message':'chat_send'));
      expect(sent['message'], 'Fixture reply');
      if (!support) expect(sent['threadId'], thread);
      await tester.pumpWidget(const SizedBox.shrink());
      session.dispose();
    });
  }
}
