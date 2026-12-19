import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:teyza_shopper/shopper_auth.dart';

class MemoryStore implements SessionStore {
  final values=<String,String>{};
  @override Future<String?> read(String key) async=>values[key];
  @override Future<void> write(String key,String value) async{values[key]=value;}
  @override Future<void> delete(String key) async{values.remove(key);}
}
void main(){
  test('Phone login hidden unless server explicitly enables both gates',()async{
    final client=MockClient((_)async=>http.Response(jsonEncode({'schema':1,'enabled':true}),200));
    final s=ShopperSession(client:client,store:MemoryStore());
    addTearDown(s.dispose);addTearDown(client.close);
    expect(await s.businessPhoneReady(),false);
    await expectLater(s.requestBusinessPhoneOtp('0712345678'),throwsStateError);
  });
  test('Legacy Firebase phone transport is disabled unless explicitly compiled in',()async{
    if(ShopperSession.businessPhoneBuildReady)return;
    var requests=0;
    final client=MockClient((_) async {requests++;throw StateError('Disabled legacy transport must not make any HTTP request');});
    final s=ShopperSession(client:client,store:MemoryStore());
    addTearDown(s.dispose);addTearDown(client.close);
    expect(await s.businessPhoneReady(),false);
    await expectLater(s.requestBusinessPhoneOtp('0712345678'),throwsStateError);
    await expectLater(s.signInBusinessPhoneOtp(List.filled(43,'a').join(),'123456'),throwsStateError);
    expect(s.userId,isNull);
    expect(requests,0);
  });
  test('Explicitly enabled legacy Twilio OTP signs into existing canonical Firebase account',()async{
    final challenge=List.filled(43,'a').join();
    final client=MockClient((request) async {
      final path=request.url.path,body=request.body.isEmpty?{}:jsonDecode(request.body);
      Map<String,dynamic> r;
      if(path.endsWith('/readiness')){r={'schema':1,'enabled':true,'ownerLoginEnabled':true};}
      else if(path.endsWith('/owner_login_otp_start')){expect(body,{'mobile':'+27712345678'});r={'schema':1,'challenge':challenge};}
      else if(path.endsWith('/owner_login_otp_confirm')){expect(body,{'challenge':challenge,'code':'123456'});r={'schema':1,'customToken':'fixture.owner.token-not-real'};}
      else if(path.endsWith(':signInWithCustomToken')){expect(request.url.host,'identitytoolkit.googleapis.com');expect(body['token'],'fixture.owner.token-not-real');r={'localId':'owner-fixture','idToken':'id-token','refreshToken':'refresh-token','isNewUser':false};}
      else if(path.endsWith(':lookup')){r={'users':[{'localId':'owner-fixture','phoneNumber':'+27712345678','providerUserInfo':[{'providerId':'phone','phoneNumber':'+27712345678'}]}]};}
      else {throw StateError('Unexpected request path');}
      return http.Response(jsonEncode(r),200);
    });
    final s=ShopperSession(client:client,store:MemoryStore());addTearDown(s.dispose);addTearDown(client.close);
    final c=await s.requestBusinessPhoneOtp('071 234 5678');
    await s.signInBusinessPhoneOtp(c,'123456');
    expect(s.userId,'owner-fixture');expect(s.sellerWorkspace,true);
  },skip: ShopperSession.businessPhoneBuildReady ? false : 'Native build intentionally disables legacy Firebase phone transport');
}
