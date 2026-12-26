import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/za_delivery_address.dart';
import 'package:teyza_shopper/vps_supplier_checkout.dart';
import 'package:teyza_shopper/shopper_auth.dart';

// Replay only this run's isolated HTTP results. Never launch a payment URL.
class Replay167 extends VpsSupplierCheckout {
  Replay167(super.session, this.data);
  final Map<String,dynamic> data;
  final actions=<String>[];
  @override Future<bool> available() async=>true;
  @override Future<Map<String,dynamic>> call(String action,Map<String,dynamic> input) async{
    actions.add(action);
    if(action=='quote'){
      expect(input,data['request']);
      return {'quote':data['quote']};
    }
    if(action=='checkout'){
      expect(input['quoteId'],data['quote']['quoteId']);
      expect(input['address'],data['request']['address']);
      expect(data['payment']['checkoutUrl'],isNull);
      return {'payment':data['payment']};
    }
    expect(action,'verify');
    expect(input['reference'],data['payment']['reference']);
    return {'payment':data['verified']};
  }
}

void main(){
  if(Platform.environment['TEYZA_SCREEN_167']!='yes')return;
  final data=jsonDecode(File('${Platform.environment['RUNNER_TEMP']}/qa167-screen.json').readAsStringSync());
  testWidgets('Build 167 uses the returned door rate, then waits for explicit Pay and verification',(t)async{
    t.view.physicalSize=const Size(390,2200);
    t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final address=data['request']['address'];
    final session=ShopperSession()..userId='fixture'..idToken='fixture'..name=address['recipient']..phoneNumber=address['phone'];
    final item=data['request']['items'][0];
    final api=Replay167(session,data);
    final cart=SupplierCart(session)..add(item['productId'],'Key 0')..setQuantity(item['productId'],2);
    final match=ZaAddress(street:address['line1'],suburb:address['suburb'],city:address['city'],province:address['province'],postcode:address['postalCode']);
    await t.pumpWidget(MaterialApp(home:SupplierCheckoutPage(cart:cart,api:api,lookup:(q)async=>[match])));
    await t.enterText(find.byKey(const ValueKey('delivery-street')),'83 Rivonia');
    await t.pump(const Duration(milliseconds:600));
    await t.pumpAndSettle();
    await t.tap(find.text(match.area));await t.pumpAndSettle();
    await t.tap(find.text('Residential'));await t.pumpAndSettle();
    await t.tap(find.text('Business').last);await t.pumpAndSettle();
    expect(api.actions,isEmpty);
    await t.tap(find.byType(Checkbox));await t.pumpAndSettle();
    expect(api.actions,['quote']);
    expect(find.textContaining('Delivery quote requested'),findsNothing);
    final total=(data['quote']['totalCents']/100).toStringAsFixed(2);
    final fee=(data['quote']['shippingCents']/100).toStringAsFixed(2);
    expect(find.text('R$fee'),findsOneWidget);
    final pay=find.text('Pay R$total securely with Paystack');
    expect(pay,findsOneWidget);
    await t.tap(pay);await t.pumpAndSettle();
    expect(api.actions,['quote','checkout']);
    await t.tap(find.text('Check payment status'));await t.pumpAndSettle();
    expect(api.actions,['quote','checkout','verify']);
    expect(cart.count,0);
    expect(find.textContaining('Payment verified.'),findsOneWidget);
    debugPrint('Verified automatic R$fee delivery and explicit R$total payment in the Build 167 widget');
    await t.pumpWidget(const SizedBox.shrink());
    cart.dispose();session.dispose();
  });
}
