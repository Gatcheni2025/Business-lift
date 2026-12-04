import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/seller_push.dart';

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
}
