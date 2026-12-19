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

}
