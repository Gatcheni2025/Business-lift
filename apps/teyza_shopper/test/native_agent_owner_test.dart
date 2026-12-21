import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import '../lib/native_agent_owner.dart';

class TestStore implements NativeOwnerTokenStore {
  String? value;
  @override Future<String?> read() async=>value;
  @override Future<void> write(String v)async{value=v;}
  @override Future<void> clear()async{value=null;}
}
http.Response reply(Map<String,dynamic> data,{int code=200})=>http.Response(jsonEncode({'schema':1,...data}),code,headers:{'content-type':'application/json'});
final token='vps1.${List.filled(43,'a').join()}';
final challenge=List.filled(43,'b').join();
const ready={'native':true,'enabled':true,'ownerLoginEnabled':true};
void main(){
  test('approved owner reads and submits location with native bearer only',()async{
    final store=TestStore()..value=token;
    final calls=<Map<String,dynamic>>[];
    final client=NativeOwnerClient(store:store,client:MockClient((r)async{
      expect(r.url.path.endsWith('/owner_location'),true);
      expect(r.headers['Authorization'],'Bearer $token');
      calls.add(jsonDecode(r.body) as Map<String,dynamic>);
      return reply({'state':calls.length==1?'capture_required':'pending_review'});
    }));
    expect(await client.locationStatus(),'capture_required');
    final address={'address':'Fixture street','area':'Fixture suburb','city':'Fixture city','province':'Eastern Cape'};
    final capture={'latitude':-32.0,'longitude':27.0,'accuracyM':12,'capturedAt':123456789,'onSite':true,'publicationConsent':true};
    expect(await client.locationStatus(address:address,capture:capture),'pending_review');
    expect(calls,[{}, {'capture':capture,'address':address}]);
    await expectLater(client.locationStatus(address:address),throwsA(isA<NativeOwnerUnavailable>()));
    expect(calls.length,2);
    client.dispose();
  });
  test('pilot is not public readiness and does not submit credentials',()async{
    final paths=<String>[];
    final client=NativeOwnerClient(client:MockClient((r)async{
      paths.add(r.url.path);
      return reply({'native':true,'enabled':false,'ownerLoginEnabled':false,'pilotEnabled':true});
    }),store:TestStore());
    expect(await client.ready(),false);
    await expectLater(client.password('0710000001','fixture-password'),throwsA(isA<NativeOwnerUnavailable>()));
    expect(paths.every((x)=>x.endsWith('/readiness')),true);
    client.dispose();
  });
  test('private invitation setup and verified upload never submit email or payment',()async{
    final store=TestStore();final paths=<String>[];
    final client=NativeOwnerClient(store:store,allowControlledPilot:true,client:MockClient((r)async{
      final path=r.url.path.split('/').last;paths.add(path);
      switch(path){
        case 'readiness':return reply({'native':true,'agentLoginEnabled':true,'enabled':false,'ownerLoginEnabled':false,'pilotEnabled':true});
        case 'owner_otp':
          expect(jsonDecode(r.body),{'token':challenge,'code':'123456','consent':true});
          return reply({'state':'draft','passwordRequired':true,'sessionToken':token});
        case 'owner_password_setup':
          expect(r.headers['authorization'],'Bearer $token');
          expect(jsonDecode(r.body),{'password':'fixture-password'});
          return reply({'state':'password_created'});
        case 'owner_password_login':return reply({'sessionToken':token});
        case 'owner_evidence_upload':
          expect(r.headers['origin'],'https://teyza.co.za');
          expect(r.headers['authorization'],'Bearer $token');
          expect(r.headers['x-teyza-evidence-consent'],'true');
          expect(r.headers['x-teyza-evidence-slot'],'legal');
          return reply({'saved':true,'assets':[{'slot':'legal','kind':'id'}],'complete':false,'approvalEnabled':false,'paymentEnabled':false});
        default:throw StateError('Unexpected path');
      }
    }));
    expect(NativeOwnerClient.invitationFromLink('https://teyza.co.za/agent-native-owner.html#$challenge'),challenge);
    expect(NativeOwnerClient.invitationFromLink('https://teyza.co.za.evil.invalid/agent-native-owner.html#$challenge'),isNull);
    final proof=await client.verifyInvitation(challenge,'123456',consent:true);
    expect(store.value,isNull);
    await client.createPassword('fixture-password',verificationSession:proof);
    expect(store.value,isNull);
    await client.password('0710000001','fixture-password');
    await expectLater(client.uploadEvidence('legal','id',[255,216,255,1],consent:false),throwsA(isA<NativeOwnerUnavailable>()));
    expect((await client.uploadEvidence('legal','id',[255,216,255,1],consent:true))['saved'],true);
    expect(paths.where((x)=>x=='owner_evidence_upload').length,1);
    client.dispose();
  });
  test('mobile password, native status, expiry and logout never exchange Firebase tokens',()async{
    final store=TestStore();var statusCode=200;
    final client=NativeOwnerClient(store:store,client:MockClient((r)async{
      expect(r.url.host,'teyza.co.za');expect(r.followRedirects,false);
      switch(r.url.path.split('/').last){
        case 'readiness':return reply(ready);
        case 'owner_password_login':
          expect(jsonDecode(r.body),{'mobile':'+27710000001','password':'fixture-password'});
          expect(r.headers['authorization'],isNull);return reply({'sessionToken':token});
        case 'owner_status':
          expect(r.headers['authorization'],'Bearer $token');
          return reply({'state':'pending_review','businessApproved':false,'membershipActive':false},code:statusCode);
        case 'owner_logout':
          expect(r.headers['authorization'],'Bearer $token');
          return reply({'state':'signed_out'});
        default:throw StateError('Unexpected endpoint');
      }
    }));
    await client.password('0710000001','fixture-password');
    expect(store.value,token);
    expect((await client.status())?.state,'pending_review');
    statusCode=503;
    await expectLater(client.status(),throwsA(isA<NativeOwnerUnavailable>()));
    expect(store.value,token);
    statusCode=403;
    await expectLater(client.status(),throwsA(isA<NativeOwnerUnavailable>()));
    expect(await client.hasStoredSession(),true);
    expect(store.value,token);
    statusCode=401;
    expect(await client.status(),isNull);expect(store.value,isNull);
    await client.password('0710000001','fixture-password');
    expect(await client.logout(),true);expect(store.value,isNull);
    client.dispose();
  });
  test('OTP completion accepts opaque native bearer only',()async{
    final store=TestStore();
    final client=NativeOwnerClient(store:store,client:MockClient((r)async{
      switch(r.url.path.split('/').last){
        case 'readiness':return reply(ready);
        case 'owner_login_otp_start':return reply({'challenge':challenge});
        case 'owner_login_otp_confirm':
          expect(jsonDecode(r.body),{'challenge':challenge,'code':'123456'});
          return reply({'sessionToken':token});
        default:throw StateError('Unexpected endpoint');
      }
    }));
    expect(await client.startOtp('0710000001'),challenge);
    await client.confirmOtp(challenge,'123456');
    expect(store.value,token);
    client.dispose();
  });
  test('reject false approval and legacy custom tokens',()async{
    expect(()=>NativeOwnerStatus.parse({'schema':1,'state':'pending_review','revision':1,'businessApproved':false,'membershipActive':true}),throwsA(isA<NativeOwnerUnavailable>()));
    final store=TestStore(),client=NativeOwnerClient(store:store,client:MockClient((r)async=>r.url.path.endsWith('readiness')?reply(ready):reply({'sessionToken':token,'customToken':'legacy'})));
    await expectLater(client.password('0710000001','fixture-password'),throwsA(isA<NativeOwnerUnavailable>()));
    expect(store.value,isNull);client.dispose();
  });
  test('native selling requires explicit recurring consent and uses only the native session',()async{
    final store=TestStore()..value=token;
    var calls=0;
    final reference='TZG-${List.filled(32,'a').join()}';
    final client=NativeOwnerClient(store:store,client:MockClient((r)async{
      calls++;
      expect(r.url.toString(),'https://teyza.co.za/api/commerce/v1/payment');
      expect(r.headers['authorization'],'Bearer $token');
      expect(r.followRedirects,false);
      final input=jsonDecode(r.body);
      if(input['action']=='native_business_status')return reply({'ok':true,'businessApproved':true,'freeListingActive':true,'sellingActive':false,'sellingAvailable':true,'billingEmailVerificationRequired':false,'sellingReference':null,'currency':'ZAR','listingMonthlyCents':0,'sellingMonthlyCents':9900,'termsVersion':nativeSellingTerms});
      expect(input,{'action':'native_selling_start','data':{'confirm':true,'recurringConsent':true,'termsVersion':nativeSellingTerms}});
      return reply({'ok':true,'reference':reference,'service':'sell','currency':'ZAR','amountCents':9900,'termsVersion':nativeSellingTerms,'state':'pending','renewalState':'awaiting_payment','authorizationUrl':'https://checkout.paystack.com/fixture','manageAvailable':false});
    }));
    await expectLater(client.startSelling(recurringConsent:false),throwsA(isA<NativeOwnerUnavailable>()));
    expect(calls,0);
    expect((await client.sellingStatus()).freeListing,true);
    final p=await client.startSelling(recurringConsent:true);
    expect(p.checkout?.host,'checkout.paystack.com');expect(p.reference,reference);
    client.dispose();
  });
  test('reject payment amount substitution and external checkout addresses',(){
    final fixture={'schema':1,'reference':'TZG-${List.filled(32,'a').join()}','service':'sell','currency':'ZAR','amountCents':9900,'termsVersion':nativeSellingTerms,'state':'pending','renewalState':'awaiting_payment','authorizationUrl':'https://checkout.paystack.com/fixture','manageAvailable':false};
    expect(()=>NativeSellingPayment.parse({...fixture,'amountCents':5900}),throwsA(isA<NativeOwnerUnavailable>()));
    expect(()=>NativeSellingPayment.parse({...fixture,'authorizationUrl':'https://checkout.paystack.com.evil.invalid/fixture'}),throwsA(isA<NativeOwnerUnavailable>()));
  });

  test('native shop uses separate merchant endpoint, native bearer and server-derived business',()async{
    final store=TestStore()..value=token;
    const id='00000000-0000-4000-8000-000000000001';
    final product={'id':id,'name':'Bread','category':'Food','priceCents':1000,'stock':10,'revision':1,'published':true};
    final order={'id':id,'status':'requested','mode':'collection','totalCents':1000};
    final calls=<String>[];
    final client=NativeOwnerClient(store:store,client:MockClient((r)async{
      expect(r.url.toString(),'https://teyza.co.za/api/commerce/v1');
      expect(r.headers['authorization'],'Bearer $token');
      expect(r.followRedirects,false);
      final input=jsonDecode(r.body);
      final action=input['action'] as String;calls.add(action);
      switch(action){
        case 'merchant_products':
          expect(input['data'],isEmpty);
          return reply({'ok':true,'registrationId':id,'sellingActive':true,'products':[product]});
        case 'merchant_product_save':
          expect(input['data'],{'id':id,'revision':1,'product':{'name':'Bread','category':'Food','priceCents':1200,'stock':9,'published':true}});
          return reply({'ok':true,'registrationId':id,'sellingActive':true,'products':[{...product,'priceCents':1200,'revision':2}]});
        case 'order_list':
          expect(input['data'],{'asOwner':true});
          return reply({'ok':true,'orders':[order]});
        case 'order_update':
          expect(input['data'],{'orderId':id,'status':'confirmed'});
          return reply({'ok':true,...order,'status':'confirmed'});
        default:throw StateError('Unexpected endpoint');
      }
    }));
    final catalogue=await client.shopCatalogue();
    expect(catalogue.products.single.priceCents,1000);
    expect((await client.saveShopProduct(existing:catalogue.products.single,name:'Bread',category:'Food',priceCents:1200,stock:9,published:true)).products.single.revision,2);
    final o=(await client.shopOrders()).single;
    await expectLater(client.updateShopOrder(o,'completed'),throwsA(isA<NativeOwnerUnavailable>()));
    await client.updateShopOrder(o,'confirmed');
    expect(calls,['merchant_products','merchant_product_save','order_list','order_update']);
    client.dispose();
  });
  test('native catalogue rejects invalid product or substituted order identifier',(){
    const id='00000000-0000-4000-8000-000000000001';
    expect(()=>NativeShopCatalogue.parse({'registrationId':id,'sellingActive':true,'products':[{'id':id,'priceCents':-1}]}),throwsA(isA<NativeOwnerUnavailable>()));
    expect(()=>NativeShopOrder.parse({'id':id,'orderId':'00000000-0000-4000-8000-000000000002','status':'requested','mode':'collection'}),throwsA(isA<NativeOwnerUnavailable>()));
  });

}

