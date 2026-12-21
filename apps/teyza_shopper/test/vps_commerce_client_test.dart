import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:latlong2/latlong.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/vps_commerce_api.dart';
import 'package:teyza_shopper/local_commerce.dart';
import 'package:teyza_shopper/local_sponsored_discovery.dart';

class Session extends ShopperSession{
 Session(){isReady=true;userId='fixture';idToken='fixture-token';}
 @override Future<String> freshIdToken()async=>'fixture-token';
}
void main(){
 const id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',pid='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
 test('dedicated endpoint has authenticated operations with no cloud fallback',()async{
  final session=Session();addTearDown(session.dispose);
  final client=MockClient((request)async{
   expect(request.method,'POST');
   expect(request.headers['authorization'],'Bearer fixture-token');
   final body=jsonDecode(request.body) as Map;
   if(body['action']=='order_list'){
    expect(request.url.toString(),vpsCommerceEndpoint);
    expect(body['data'],{'asOwner':true});
    return http.Response('{"ok":true,"orders":[]}',200);
   }
   expect(body['action'],'order_paystack_checkout');
   expect(request.url.toString(),'$vpsCommerceEndpoint/payment');
   expect(body['data'],{'orderId':id});
   return http.Response('{"ok":true,"reference":"fixture"}',200);
  });addTearDown(client.close);
  final api=VpsCommerceApi(session,client:client);
  expect((await api.call('order_list',{'asOwner':true}))['orders'],isEmpty);
  expect((await api.call('order_paystack_checkout',{'orderId':id}))['reference'],'fixture');
  await expectLater(api.call('unknown_action',{}),throwsStateError);
 });
 test('approved VPS retail merchants can sell verified stock, never fake products',()async{
  final row={'id':id,'name':'Local store','source':'vps_commerce_v1','identityVerified':true,'shopCategory':'variety','latitude':-29.74,'longitude':30.99,'deliveryFeeCents':3700,'pickupEnabled':true,
   'commerce':{'onlineOrdersEnabled':true,'onlineOrdersReady':true,'onlinePaymentsReady':false},'products':[{'id':pid,'name':'USB cable','category':'Electronics','priceCents':2000,'stock':3,'inStock':true}]};
  final client=MockClient((r)async{
   expect(r.url.host,'teyza.co.za');expect(r.url.path,'/api/commerce/v1/catalogue');expect(r.url.queryParameters['radius'],'3000');expect(r.url.queryParameters['version'],'2');
   return http.Response(jsonEncode({'ok':true,'schema':2,'entries':[row]}),200);
  });addTearDown(client.close);
  final rows=await fetchVpsCommerceFeed('catalogue',const LatLng(-29.74,30.99),3,client:client);
  expect(parseVpsCatalogue(rows).single.canShop,isTrue);
  expect(parseVpsCatalogue([{...row,'shopCategory':'spaza'}]),isEmpty);
  expect(parseVpsCatalogue([{...row,'isTest':true}]),isEmpty);
  expect(parseVpsCatalogue([{...row,'products':[{'id':pid,'name':'Bread','category':'Bakery','priceCents':2000,'stock':3,'inStock':true}]}]),isEmpty);
  expect(parseVpsCatalogue([{...row,'identityVerified':false}]),isEmpty);
  expect(parseVpsCatalogue([{...row,'products':[]}]),isEmpty);
  expect(parseVpsCatalogue([{...row,'deliveryFeeCents':1500}]),isEmpty);
  final cardOnly={...row,'cashAccepted':false,'commerce':{'onlineOrdersEnabled':true,'onlineOrdersReady':true,'onlinePaymentsReady':true,'onlinePaymentsEnabled':true}};
  final shop=parseVpsCatalogue([cardOnly]).single;
  expect(shop.cashAccepted,isFalse);expect(shop.onlinePaymentsReady,isTrue);expect(shop.acceptsCard,isFalse);expect(shop.canShop,isTrue);
  expect(parseVpsCatalogue([{...row,'cashAccepted':false}]),isEmpty);
 });
 test('VPS ad needs a verified source, valid identifiers and an unexpired date',(){
  final now=DateTime(2026,12,8);
  final ad={'id':id,'shopId':pid,'source':'vps_verified','sponsored':true,'title':'Local offer','endsAt':now.add(const Duration(days:1)).millisecondsSinceEpoch};
  expect(eligibleDiscoveryAds([ad],now),hasLength(1));
  expect(eligibleDiscoveryAds([{...ad,'endsAt':0}],now),isEmpty);
  expect(eligibleDiscoveryAds([{...ad,'source':'draft'}],now),isEmpty);
 });
}
