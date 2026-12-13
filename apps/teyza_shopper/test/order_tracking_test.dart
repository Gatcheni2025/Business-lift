import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/order_tracking.dart';
void main(){
 test('fixed local fees reject wrong server quote',(){
  expect(localFulfilmentFee('delivery'),3700);
  expect(localFulfilmentFee('collection'),0);
  expect(validLocalOrderQuote({'deliveryFeeCents':3700},'delivery'),isTrue);
  expect(validLocalOrderQuote({'deliveryFeeCents':0},'collection'),isTrue);
  expect(validLocalOrderQuote({'deliveryFeeCents':1500},'delivery'),isFalse);
  expect(validLocalOrderQuote({'deliveryFeeCents':1},'collection'),isFalse);
  expect(validLocalOrderQuote({},'collection'),isFalse);
 });
 testWidgets('tracking distinguishes delivery, collection and cancellation',(tester)async{
  Future<void> show(Map<String,dynamic> row,{bool stale=false})=>tester.pumpWidget(MaterialApp(home:Scaffold(body:OrderTrackingCard(order:row,stale:stale))));
  await show({'mode':'delivery','status':'out_for_delivery'});
  expect(find.text('Out for delivery'),findsOneWidget);
  expect(find.text('Ready for collection'),findsNothing);
  await show({'mode':'collection','status':'ready'},stale:true);
  expect(find.text('Ready for collection'),findsOneWidget);
  expect(find.text('Collected'),findsOneWidget);
  expect(find.byKey(const ValueKey('tracking-stale')),findsOneWidget);
  await show({'mode':'delivery','status':'cancelled'});
  expect(find.text('Order cancelled'),findsOneWidget);
  expect(find.text('Delivered'),findsNothing);
 });
 testWidgets('national tracking never infers delivery from payment or seller status',(tester) async {
  Future<void> show(Map<String,dynamic> row)=>tester.pumpWidget(MaterialApp(home:Scaffold(body:OrderTrackingCard(order:row))));
  await show({'mode':'courier','status':'completed','paymentStatus':'paid'});
  expect(find.text('Awaiting shipment booking'),findsOneWidget);
  expect(find.text('Delivered'),findsNothing);
  await show({'mode':'courier','status':'confirmed','courier':{
    'provider':'courier_guy','trackingReference':'EXAMPLE','shipmentStatus':'in_transit',
    'events':[{'status':'at-hub','occurredAt':1797134400000}]
  }});
  expect(find.text('In transit'),findsOneWidget);
  expect(find.text('Tracking reference: EXAMPLE'),findsOneWidget);
  expect(find.text('Ready for collection'),findsNothing);
 });
}
