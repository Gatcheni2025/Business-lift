import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/vps_business_services.dart';
class TestSession extends ShopperSession{
 TestSession(){isReady=true;userId='fixture-user';idToken='fixture-token';}
 @override Future<String> freshIdToken()async=>'fixture-token';
}
void main(){
 test('Service marketplace posts solely to the VPS and accepts only checkout-disabled responses',()async{
  final session=TestSession();addTearDown(session.dispose);
  var checkout=false;
  final client=MockClient((request)async{
   expect(request.url.toString(),'https://teyza.co.za/api/commerce/v1/services');
   expect(request.headers['authorization'],'Bearer fixture-token');
   expect(request.followRedirects,false);
   expect(jsonDecode(request.body),{'action':'service_my_requests','data':{}});
   return http.Response(jsonEncode({'ok':true,'checkoutEnabled':checkout,'requests':[]}),200);
  });addTearDown(client.close);
  final api=VpsBusinessServicesApi(session,client:client);
  expect((await api.call('service_my_requests'))['requests'],isEmpty);
  checkout=true;
  await expectLater(api.call('service_my_requests'),throwsFormatException);
 });
 test('Service client will not send a request without a signed-in account',()async{
  final session=TestSession()..idToken=null;addTearDown(session.dispose);
  final client=MockClient((_)async=>throw StateError('Must not send'));
  addTearDown(client.close);
  await expectLater(VpsBusinessServicesApi(session,client:client).call('service_my_requests'),throwsStateError);
 });
}
