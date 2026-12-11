import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/teyza_referrals.dart';

class ReferralSession extends ShopperSession{
 ReferralSession(){isReady=true;userId='signed-in-fixture';idToken='test-token';}
 @override Future<String> freshIdToken()async=>'test-token';
}
final code=List.filled(32,'a').join();
const rewardId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
Map<String,dynamic> fixture({bool referred=false,String? proof,String? choice,bool approved=false})=>{
 'ok':true,'code':code,'shareActions':3,'joined':2,'pending':1,'approved':approved?1:0,'fulfilled':0,'fulfilledCents':0,
 'referred':referred,'myProofStatus':proof,
 'availableRewards':approved?[{'id':rewardId,'choice':choice}]:[],
};
void main(){
 test('Only the exact invitation route is accepted and share URL contains no account identity',(){
  expect(referralCodeFromRoute('teyza://open/referral?code=$code'),code);
  expect(referralCodeFromRoute('/referral?code=$code'),code);
  for(final bad in ['https://example.org/referral?code=$code','teyza://other/referral?code=$code','/referral?code=$code&uid=other','/referral?code=$code&code=$code','/referral?code=bad','/referral?code=$code#fragment']){
   expect(referralCodeFromRoute(bad),isNull);
  }
  expect(referralShareUri(code).toString(),'https://teyza.co.za/referral.html?code=$code');
 });
 test('Server totals must be consistent; fake reward amounts cannot render',(){
  expect(ReferralSnapshot.fromJson(fixture()).joined,2);
  expect(()=>ReferralSnapshot.fromJson({...fixture(),'fulfilledCents':5000}),throwsFormatException);
  expect(()=>ReferralSnapshot.fromJson({...fixture(),'availableRewards':[{'id':rewardId,'choice':'cash'}]}),throwsFormatException);
 });
 test('Referral client requires authenticated account and uses only its isolated endpoint',()async{
  final s=ReferralSession();addTearDown(s.dispose);var requests=0;
  final client=MockClient((r)async{
   requests++;expect(r.url.toString(),referralEndpoint);expect(r.headers['authorization'],'Bearer test-token');
   expect(jsonDecode(r.body),{'action':'dashboard','data':{}});
   return http.Response(jsonEncode(fixture()),200);
  });addTearDown(client.close);
  final api=ReferralApi(s,client:client);
  expect((await api.call('dashboard',{})).code,code);
  s.anonymousShopper=true;
  await expectLater(api.call('dashboard',{}),throwsStateError);
  expect(requests,1);
 });
 testWidgets('Dashboard shows personal link, separate share counts and inviter-only approved reward choice',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final s=ReferralSession();addTearDown(s.dispose);
  var requests=0;
  await t.pumpWidget(MaterialApp(home:ReferralDashboardPage(session:s,request:(action,data)async{
   if(action=='dashboard')return ReferralSnapshot.fromJson(fixture(approved:true));
   expect(action,'reward_request');expect(data,{'id':rewardId,'choice':'voucher'});requests++;
   return ReferralSnapshot.fromJson(fixture(approved:true,choice:'voucher'));
  })));
  await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('referral-personal-link')),findsOneWidget);
  expect(find.text('Share actions'),findsOneWidget);expect(find.text('People joined'),findsOneWidget);
  final scroll=find.byType(Scrollable).first;
  final voucher=find.byKey(const ValueKey('reward-voucher-'+rewardId));
  await t.scrollUntilVisible(voucher,180,scrollable:scroll);await t.pumpAndSettle();
  await Scrollable.ensureVisible(t.element(voucher),alignment:.5);await t.pumpAndSettle();
  expect(voucher.hitTestable(),findsOneWidget);
  await t.tap(voucher.hitTestable());await t.pumpAndSettle();
  expect(requests,1);
  final pending=find.text('Meal voucher requested — awaiting Teyza fulfilment');
  await t.scrollUntilVisible(pending,100,scrollable:scroll);await t.pumpAndSettle();
  expect(pending,findsOneWidget);
  expect(voucher,findsNothing);
  final total=find.byKey(const ValueKey('referral-fulfilled-total'));
  await t.scrollUntilVisible(total,-120,scrollable:scroll);await t.pumpAndSettle();
  expect(t.widget<Text>(total).data,'Total rewards fulfilled: R0.00');
  expect(t.takeException(),isNull);
 });
 testWidgets('Invited shopper has receipt and photo submission but no own referral credit',(t)async{
  final s=ReferralSession();addTearDown(s.dispose);
  await t.pumpWidget(MaterialApp(home:ReferralDashboardPage(session:s,request:(_,__)async=>ReferralSnapshot.fromJson({...fixture(referred:true),'pending':0,'joined':0}))));
  await t.pumpAndSettle();
  final camera=find.byKey(const ValueKey('referral-camera'));
  await t.scrollUntilVisible(camera,250,scrollable:find.byType(Scrollable).first);
  expect(camera,findsOneWidget);
  expect(find.text('Receipt'),findsOneWidget);expect(find.text('Purchase photo'),findsOneWidget);
  expect(find.byKey(const ValueKey('reward-voucher-'+rewardId)),findsNothing);
  final submit=find.byKey(const ValueKey('referral-submit-proof'));
  await t.scrollUntilVisible(submit,200,scrollable:find.byType(Scrollable).first);
  expect(t.widget<FilledButton>(submit).onPressed,isNull);
  expect(t.takeException(),isNull);
 });
 testWidgets('Unavailable referral service creates no imaginary link or reward',(t)async{
  final s=ReferralSession();addTearDown(s.dispose);
  await t.pumpWidget(MaterialApp(home:ReferralDashboardPage(session:s,initialCode:code,request:(_,__)async{throw StateError('Share & Earn is not available yet.');})));
  await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('referral-error')),findsOneWidget);
  expect(find.byKey(const ValueKey('referral-personal-link')),findsNothing);
  expect(find.byKey(const ValueKey('referral-submit-proof')),findsNothing);
  expect(t.takeException(),isNull);
 });
}
