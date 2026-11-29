import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/seller_push.dart';

void main(){
 test('Phone notification routing uses the recipient role and rejects unknown destinations',(){
  expect(phoneNotificationTarget({'target':'orders','workspace':'seller'}),'seller_orders');
  expect(phoneNotificationTarget({'target':'orders','workspace':'shopper'}),'shopper_orders');
  expect(phoneNotificationTarget({'target':'chat','workspace':'seller'}),'seller_chat');
  expect(phoneNotificationTarget({'target':'chat','workspace':'shopper'}),'shopper_chat');
  expect(phoneNotificationTarget({'target':'notifications'}),'notifications');
  expect(phoneNotificationTarget({'target':'https://untrusted.test'}),'notifications');
  expect(phoneNotificationTarget({'target':'orders'}),'orders');
 });
}
