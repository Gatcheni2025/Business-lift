import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:teyza_shopper/directory_accounts.dart' show TeyzaAccountsApp;
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/vps_supplier_checkout.dart';
import 'package:teyza_shopper/za_delivery_address.dart';
void main(){
 testWidgets('Full app guest basket uses actual prices and entered destination, then only simulates payment',(t)async{
  expect(const TeyzaAccountsApp(),isA<Widget>());
  t.view.physicalSize=const Size(390,3000);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  int calls=0;
  final client=MockClient((r)async{
    calls++;
    expect(r.url.toString(),'https://api.sandbox.bobgo.co.za/v2/rates-at-checkout');
    expect(r.headers['Authorization'],'Bearer fixture');
    final data=jsonDecode(r.body);
    expect(data['order_total_price'],1247);
    expect(data['delivery_address']['street_address'],'15 Test Street');
    expect(data['delivery_address']['code'],'4001');
    expect(data['items'].length,2);
    expect(r.body, isNot(contains('0821234567')));
    expect(r.body, isNot(contains('Test Shopper')));
    return http.Response(jsonEncode({'rates':[
     {'id':1,'service_code':'bobgo_1','currency':'ZAR','total_price':92.12,'type':'door'},
     {'id':2,'service_code':'bobgo_2','currency':'ZAR','total_price':68,'type':'pickup-point'}]}),200);
  });
  final session=ShopperSession();
  final api=VpsSupplierCheckout(session,client:client);
  final cart=SupplierCart(session);
  for(final v in ['a','b']){
    final id=List.filled(64,v).join();
    api.register(id,v=='a'?42900:38900,v,DateTime.now().add(const Duration(minutes:15)));
    expect(cart.add(id,v),isTrue);
    if(v=='a')cart.setQuantity(id,2);
  }
  const match=ZaAddress(street:'15 Test Street',suburb:'Berea',city:'Durban',province:'KwaZulu-Natal',postcode:'4001');
  await t.pumpWidget(MaterialApp(home:SupplierCheckoutPage(cart:cart,api:api,lookup:(q)async=>[match])));
  await t.enterText(find.byKey(const ValueKey('test-key')),'fixture');
  await t.tap(find.text('Use sandbox key'));await t.pumpAndSettle();
  await t.enterText(find.byKey(const ValueKey('delivery-street')),'15 Test');
  await t.pump(const Duration(milliseconds:600));await t.pumpAndSettle();
  await t.tap(find.text(match.area));await t.pumpAndSettle();
  expect(calls,0);
  await t.tap(find.byType(Checkbox));await t.pumpAndSettle();
  expect(find.text('R92.12'),findsOneWidget);
  await t.tap(find.text('Simulate payment • R1339.12'));await t.pumpAndSettle();
  expect(find.text('Test payment successful'),findsOneWidget);
  expect(calls,1);expect(cart.count,0);
  await t.pumpWidget(const SizedBox.shrink());cart.dispose();session.dispose();client.close();
 });
}