import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geocoding/geocoding.dart';
import 'package:teyza_shopper/za_delivery_address.dart';
import 'package:teyza_shopper/vps_supplier_checkout.dart';
import 'package:teyza_shopper/shopper_auth.dart';

const match=ZaAddress(street:'1 Palm Boulevard',suburb:'Umhlanga Ridge',
    city:'Umhlanga',province:'KwaZulu-Natal',postcode:'4319');

class _Delivery extends VpsSupplierCheckout {
  _Delivery(super.session);
  Map<String,dynamic>? sent;
  @override Future<bool> available()async=>true;
  @override Future<Map<String,dynamic>> call(String action,Map<String,dynamic> data)async{
    expect(action,'quote');
    sent=data;
    return {'quote':{'quoteId':'abcabcab-abca-4abc-8abc-abcabcabcabc','currency':'ZAR',
      'postalCode':'4319','subtotalCents':20000,'shippingCents':8000,'importCents':0,
      'totalCents':28000,'estimatedArrivalFrom':'2027-01-01','estimatedArrivalTo':'2027-01-09',
      'expiresAt':DateTime.now().toUtc().add(const Duration(minutes:7)).toIso8601String()}};
  }
}

void main(){
  test('South African placemarks only, with no neighbour number substitution',(){
    final p=Placemark(isoCountryCode:'ZA',thoroughfare:'Palm Boulevard',subThoroughfare:'1',
      subLocality:'Umhlanga Ridge',locality:'Umhlanga',administrativeArea:'KwaZulu Natal',postalCode:'4319');
    expect(ZaAddress.fromPlace(p,'1 Palm')?.full,match.full);
    expect(ZaAddress.fromPlace(p,'2 Palm'),isNull);
    expect(ZaAddress.fromPlace(Placemark(isoCountryCode:'US',street:'High Road'),'High'),isNull);
    expect(zaProvince('WC'),'Western Cape');
    expect(zaProvince('unknown'),isNull);
    expect(zaProvince('Gauteng Province'),'Gauteng');
  });
  testWidgets('Out-of-order search results cannot replace the current query',(t)async{
    final first=Completer<List<ZaAddress>>();
    final c=TextEditingController();
    await t.pumpWidget(MaterialApp(home:Scaffold(body:DeliveryStreetField(
      controller:c,enabled:true,onSelected:(_){},lookup:(q)async{
        if(q.startsWith('Old'))return first.future;
        throw StateError('Unavailable');
      }))));
    await t.enterText(find.byType(TextField),'Old location');
    await t.pump(const Duration(milliseconds:600));
    await t.enterText(find.byType(TextField),'New location');
    await t.pump(const Duration(milliseconds:600));
    first.complete([match]);
    await t.pumpAndSettle();
    expect(find.text(match.street),findsNothing);
    expect(find.textContaining('manually'),findsOneWidget);
    expect(c.text,'New location');
    await t.pumpWidget(const SizedBox.shrink());
    c.dispose();
  });
  if(supplierCheckout160Enabled){
    testWidgets('Choose, edit, check full address and invalidate a priced quote',(t)async{
      t.view.physicalSize=const Size(390,1850);
      t.view.devicePixelRatio=1;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final session=ShopperSession()..userId='fixture'..idToken='fixture'..name='Test Shopper'..phoneNumber='082 123 4567';
      final api=_Delivery(session);
      final cart=SupplierCart(session)..add(List.filled(64,'b').join(),'Headphones');
      await t.pumpWidget(MaterialApp(home:SupplierCheckoutPage(cart:cart,api:api,lookup:(q)async=>[match])));
      await t.enterText(find.byKey(const ValueKey('delivery-street')),'1 Palm');
      await t.pump(const Duration(milliseconds:600));
      await t.pumpAndSettle();
      await t.tap(find.text(match.area));
      await t.pumpAndSettle();
      await t.enterText(find.byKey(const ValueKey('delivery-line2')),'Unit 3');
      await t.pumpAndSettle();
      expect(find.text('Unit 3, ${match.full}'),findsOneWidget);
      expect(api.sent,isNull);
      await t.tap(find.byType(Checkbox));
      await t.pumpAndSettle();
      expect(find.text('Check live price and delivery'),findsNothing);
      expect(api.sent?['address'],{'recipient':'Test Shopper','phone':'+27821234567','line1':match.street,
        'line2':'Unit 3','suburb':match.suburb,'city':match.city,'province':match.province,
        'postalCode':match.postcode,'country':'ZA','addressType':'residential'});
      expect(find.text('R280.00'),findsOneWidget);
      expect(find.textContaining('Payment is unavailable'),findsOneWidget);
      expect(find.textContaining('Paystack'),findsNothing);
      await t.enterText(find.byKey(const ValueKey('delivery-city')),'Durban');
      await t.pumpAndSettle();
      expect(find.textContaining('Paystack'),findsNothing);
      await t.pumpWidget(const SizedBox.shrink());
      cart.dispose();session.dispose();
    });
  }
}
