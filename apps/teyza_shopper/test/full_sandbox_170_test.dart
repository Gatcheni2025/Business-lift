import 'package:teyza_shopper/approved_promotions.dart';
import 'package:crypto/crypto.dart';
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
 test('Public discount is ignored unless active, verified and matched in cents',(){
  final now=DateTime.utc(2026,12,26);
  final id='a'*64;
  final row={'id':id,'regular':55000,'approvedRegular':55000,'minimumBps':700,'sale':35000,'marginVerified':true};
  final data={'schema':170,'currency':'ZAR','generatedAt':now.toIso8601String(),'validUntil':now.add(const Duration(minutes:5)).toIso8601String(),'entries':[row]};
  final active=readPromotions(data,now)[id];
  expect(()=>verifiedUnitPrice(55000,35000,null,now),throwsStateError);
  final fixed=ApprovedPromotion(55000,55001,now.add(const Duration(minutes:1)),55001);
  expect(verifiedUnitPrice(55000,35000,fixed,now),55001);
  expect(verifiedUnitPrice(55000,35000,active,now),35000);
  expect(active!.percent,36);
  expect(verifiedUnitPrice(55000,34900,active,now),55000);
  expect(()=>verifiedUnitPrice(55000,35000,active,active.until),throwsStateError);
  expect(verifiedUnitPrice(55000,55000,active,now),55000);
  row['marginVerified']=false;
  expect(readPromotions(data,now),isEmpty);
  expect(()=>verifiedUnitPrice(55000,56000,null,now),throwsStateError);
 });

 testWidgets('Full app guest basket uses actual prices and entered destination, then only simulates payment',(t)async{
  expect(const TeyzaAccountsApp(),isA<Widget>());
  t.view.physicalSize=const Size(390,3000);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  int calls=0;
  const zar={'currency_code':'ZAR','currency_minor_unit':2};
  final client=MockClient((r)async{
    calls++;
    if(r.url.host=='teyza.co.za'){
      expect(r.headers['Cart-Token'],isNull);
      expect(r.url.path,'/api/teyza-prices-170.json');
      final now=DateTime.now().toUtc();
      return http.Response(jsonEncode({'schema':170,'currency':'ZAR','generatedAt':now.toIso8601String(),
       'validUntil':now.add(const Duration(minutes:5)).toIso8601String(),
       'entries':[for(final v in ['a','b']){'id':sha256.convert(utf8.encode('gadgetgyz-public\u0000'+v)).toString(),
       'regular':v=='a'?42900:38900,'approvedRegular':v=='a'?42901:38900,'sale':v=='a'?42901:38900,
       'marginVerified':true,'minimumBps':700}]}),200);
    }
    expect(r.url.host,'gadgetgyz.com');
    expect(r.headers['Authorization'],isNull);
    expect(r.body,isNot(contains('0821234567')));
    expect(r.body,isNot(contains('Test Shopper')));
    final action=r.url.path.split('/v1/').last;
    http.Response ok(dynamic data)=>http.Response(jsonEncode(data),200,headers:{'cart-token':'guest'});
    if(action=='products'){
      final sku=r.url.queryParameters['search'];
      return ok([{'id':sku=='a'?10:11,'sku':sku,'is_in_stock':true,'type':'simple'}]);
    }
    if(action=='cart')return ok({'items':[]});
    expect(r.headers['Cart-Token'],'guest');
    final data=jsonDecode(r.body);
    if(action=='cart/add-item'){
      expect(data['quantity'],data['id']==10?2:1);
      return ok({});
    }
    expect(action,'cart/update-customer');
    expect(data['shipping_address']['address_1'],'15 Test Street');
    expect(data['shipping_address']['state'],'KZN');
    return ok({'shipping_address':data['shipping_address'],'items':[
      for(final id in [10,11]){'id':id,'quantity':id==10?2:1,'totals':{...zar,'line_total':id==10?'70000':'38900','line_total_tax':'0'}}],
      'totals':{...zar,'total_shipping':'9212','total_shipping_tax':'0','total_price':'118112'},
      'shipping_rates':[{'shipping_rates':[{...zar,'selected':true,'method_id':'bobgo_shipping','name':'Courier Door to Door Delivery &#8211; Economy','price':'9212','taxes':'0','meta_data':[
       {'key':'min_delivery_date','value':'2026-12-28'},{'key':'max_delivery_date','value':'2026-12-30'}]}]}]});
  });
  final session=ShopperSession();
  final api=VpsSupplierCheckout(session,client:client);
  final cart=SupplierCart(session);
  for(final v in ['a','b']){
    final id=sha256.convert(utf8.encode('gadgetgyz-public\u0000'+v)).toString();
    api.register(id,v=='a'?35000:38900,v,DateTime.now().add(const Duration(minutes:15)),regular:v=='a'?42900:38900);
    expect(cart.add(id,v),isTrue);
    if(v=='a')cart.setQuantity(id,2);
  }
  const match=ZaAddress(street:'15 Test Street',suburb:'Berea',city:'Durban',province:'KwaZulu-Natal',postcode:'4001');
  await t.pumpWidget(MaterialApp(home:SupplierCheckoutPage(cart:cart,api:api,lookup:(q)async=>[match])));
  await t.pumpAndSettle();
  expect(find.text('Pair phone with VPS'),findsNothing);
  await t.enterText(find.byKey(const ValueKey('delivery-street')),'15 Test');
  await t.pump(const Duration(milliseconds:600));await t.pumpAndSettle();
  await t.tap(find.text(match.area));await t.pumpAndSettle();
  expect(calls,0);
  FocusManager.instance.primaryFocus?.unfocus();
  await t.pump();
  await t.tap(find.byType(Checkbox));
  for(var i=0;i<100 && find.text('R92.12').evaluate().isEmpty;i++){await t.pump(const Duration(milliseconds:100));}
  expect(calls,7);
  expect(api.last?['totalCents'],133914);
  await t.pump(const Duration(milliseconds:500));
  expect(find.textContaining('28 Dec 2026 – 30 Dec 2026'),findsOneWidget);
  expect(find.textContaining('Economy'),findsOneWidget);
  expect(find.textContaining('Prices changed'),findsOneWidget);
  expect(find.text('R92.12'),findsOneWidget);
  await t.tap(find.text('Simulate payment • R1339.14'));
  for(var i=0;i<100 && find.text('Test payment successful').evaluate().isEmpty;i++){await t.pump(const Duration(milliseconds:100));}
  expect(find.text('Test payment successful'),findsOneWidget);
  expect(calls,8);expect(cart.count,0);
  await t.pumpWidget(const SizedBox.shrink());cart.dispose();session.dispose();client.close();
 });
}