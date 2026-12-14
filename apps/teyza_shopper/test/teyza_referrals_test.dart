import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show MethodChannel;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/teyza_referrals.dart';

class ReferralSession extends ShopperSession{
 void login(String id) {userId = id; idToken = 'fixture-token'; anonymousShopper = false; notifyListeners();}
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
  expect(referralCodeFromRoute('https://teyza.co.za/referral.html?code=$code'),code);
  expect(referralCodeFromRoute('/referral.html?code=$code'),code);
  expect(referralCodeFromRoute('https://teyza.co.za/referrals.html?code=$code'),code);
  final link=referralShareUri(code);
  expect(link.toString(),'https://teyza.co.za/i/$code');
  expect(referralCodeFromRoute(link.toString()),code);
  expect(referralCodeFromRoute('/i/$code'),code);
  expect(referralCodeFromInput(link.toString()),code);
  expect(referralCodeFromRoute('https://evil.example/i/$code'),isNull);
  expect(referralCodeFromRoute('https://teyza.co.za/i/$code?other=1'),isNull);
  expect(referralCodeFromRoute('https://teyza.co.za/i/$code/extra'),isNull);
  expect(referralCodeFromRoute('https://teyza.co.za/i/'),isNull);
  final play=teyzaPlayStoreUri(invitationCode:code);
  expect(play.queryParameters,{'id':'com.asiyedriver.asiye','referrer':'teyza_invite='+code});
  expect(referralCodeFromInput(play.toString()),code);
  expect(referralCodeFromInput(code),code);
  expect(referralCodeFromInput('https://teyza.co.za/referral.html?code=$code'),code);
  expect(referralCodeFromInput('https://evil.example/store/apps/details?id=com.asiyedriver.asiye&referrer=teyza_invite%3D$code'),isNull);
  expect(referralCodeFromInput('https://play.google.com/store/apps/details?id=other.app&referrer=teyza_invite%3D$code'),isNull);
  expect(referralCodeFromInput('https://play.google.com/store/apps/details?id=com.asiyedriver.asiye&referrer=teyza_invite%3D$code&referrer=teyza_invite%3D$code'),isNull);
  final message=referralShareMessage(code);
  expect(message, 'Need some cash during the festive season?\n\n'
    'Share Teyza and earn R50 when 10 new friends sign in through your link.\n\n'
    'Download the Teyza App and discover shops, products and services near you.\n\n'
    'To get started, download Teyza using this link\n'
    '$link\n\nInstalling the Teyza App? Reopen my invitation after installation and sign in.');
  expect(RegExp(r'https://').allMatches(message).length,1);
  expect(message,isNot(contains('APK')));
  expect(generalTeyzaInvitation(),contains('https://teyza.co.za/i/'));
  expect(RegExp(r'https://').allMatches(generalTeyzaInvitation()).length,1);
  for(final bad in ['https://example.org/referral?code=$code','teyza://other/referral?code=$code','/referral?code=$code&uid=other','/referral?code=$code&code=$code','/referral?code=bad','/referral?code=$code#fragment']){
   expect(referralCodeFromRoute(bad),isNull);
  }
  expect(()=>referralShareUri('bad'),throwsFormatException);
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
 test('Share-ten progress is separate from historic launch count and reward ledger',(){
  ReferralSnapshot parse(int count,String state)=>ReferralSnapshot.fromJson({...fixture(),
    'challenge':{'progressBasis':'verified_signins','confirmedShares':count,'joined':count,'linked':false,'status':state,'earnedDate':count>=10?'2026-12-12':null,'rewardChoice':null}});
  expect(parse(9,'locked').challenge!.joined,9);
  expect(parse(10,'earned').challenge!.status,'earned');
  expect(()=>parse(9,'earned'),throwsFormatException);
 });
 testWidgets('Copy and WhatsApp do not count. Only a server-verified sign-in advances progress',(t)async{
  SharedPreferences.setMockInitialValues({'teyza.referral.pending.v2.signed-in-fixture':'$code:confirmed'});
  t.view.physicalSize=const Size(440,1100);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final s=ReferralSession();addTearDown(s.dispose);
  int count=9,copies=0,launches=0;
  final events=<String>[];
  await t.pumpWidget(MaterialApp(home:ReferralChallengePage(session:s,
   copy:(message)async{expect(message,referralShareMessage(code));copies++;},
   launch:(uri)async{launches++;return true;},
   request:(action,data)async{
    events.add(action);
    return ReferralSnapshot.fromJson({...fixture(),
      'challenge':{'progressBasis':'verified_signins','confirmedShares':count,'joined':count,'linked':false,'status':count>=10?'earned':'locked',
        'earnedDate':count>=10?'2026-12-12':null,'rewardChoice':null,'rewardCents':5000},
      'continuing':{'unlocked':count>=10,'completed':0,'earnedCents':0,'availableCents':0,
        'pendingCents':0,'fulfilledCents':0,'request':null}});
   })));
  await t.pumpAndSettle();
  expect(find.text('Invite.Earn.Shop'), findsOneWidget);
  expect(find.text('9 / 10 verified sign-ins'), findsOneWidget);
  for (final action in ['challenge-copy','challenge-share']) {
    final button = find.byKey(ValueKey(action));
    await t.ensureVisible(button);
    await t.pumpAndSettle();
    await t.tap(button);
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('challenge-confirm')),findsNothing);
    expect(find.text('I sent this to a friend'),findsNothing);
  }
  expect(copies,1);expect(launches,1);expect(events,['challenge_dashboard']);
  count=10;
  await t.tap(find.byTooltip('Refresh referral dashboard'));await t.pumpAndSettle();
  expect(events,['challenge_dashboard','challenge_dashboard']);
  final scrollable=find.byType(Scrollable).first;
  t.state<ScrollableState>(scrollable).position.jumpTo(0);
  await t.pumpAndSettle();
  expect(find.text('10 / 10 verified sign-ins'),findsOneWidget);
  expect(find.text('Reward earned'),findsOneWidget);
  expect(find.text('R50 earned'),findsOneWidget);
  final balance=find.byKey(const ValueKey('continuing-available'));
  await t.scrollUntilVisible(balance,180,scrollable:scrollable);
  expect(t.widget<Text>(balance).data,'R0.00');
  final submit=find.byKey(const ValueKey('referral-submit-proof'));
  await t.scrollUntilVisible(submit,180,scrollable:find.byType(Scrollable).first);
  expect(t.widget<FilledButton>(submit).onPressed,isNull);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
 });
 testWidgets('Offline generic download link never manufactures referral credit',(t)async{
  SharedPreferences.setMockInitialValues({});
  final s=ReferralSession();addTearDown(s.dispose);
  var launch=0;
  await t.pumpWidget(MaterialApp(home:ReferralChallengePage(session:s,request:(_,__)async{throw StateError('Unavailable');},
   launch:(uri)async{expect(uri.host,'wa.me');expect(uri.queryParameters['text'],generalTeyzaInvitation());launch++;return true;})));
  await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('challenge-personal-link')),findsNothing);
  final share=find.byKey(const ValueKey('challenge-general-share'));
  await t.ensureVisible(share);await t.tap(share);await t.pumpAndSettle();
  expect(launch,1);expect(find.byKey(const ValueKey('challenge-progress')),findsNothing);
  expect(t.takeException(),isNull);await t.pumpWidget(const SizedBox.shrink());
 });

 test('Continuing reward is locked before R50 and balances must reconcile',(){
  Map<String,dynamic> state(int count,int joined,bool unlocked,int cents)=>{...fixture(),
   'challenge':{'progressBasis':'verified_signins','confirmedShares':count,'joined':joined,'linked':false,
    'status':count>=10?'earned':'locked','earnedDate':count>=10?'2026-12-12':null,'rewardChoice':null,'rewardCents':5000},
   'continuing':{'unlocked':unlocked,'completed':cents~/100,'earnedCents':cents,'availableCents':cents,'pendingCents':0,'fulfilledCents':0,'request':null}};
  expect(ReferralSnapshot.fromJson(state(9,9,false,0)).continuing!.unlocked,isFalse);
  expect(ReferralSnapshot.fromJson(state(11,11,true,100)).continuing!.availableCents,100);
  expect(()=>ReferralSnapshot.fromJson(state(9,9,false,100)),throwsFormatException);
  expect(()=>ReferralSnapshot.fromJson(state(10,0,true,100)),throwsFormatException);
  expect(referralMoney(5000),'R50.00');
 });

 testWidgets('View vouchers opens claim form only after R50 earned and never shares automatically',(t)async{
  SharedPreferences.setMockInitialValues({});
  t.view.physicalSize=const Size(440,1200);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final s=ReferralSession();addTearDown(s.dispose);
  var calls=0;
  await t.pumpWidget(MaterialApp(home:ReferralChallengePage(session:s,vouchersOnly:true,
   request:(action,data)async{expect(action,'challenge_dashboard');calls++;
    return ReferralSnapshot.fromJson({...fixture(),'challenge':{'progressBasis':'verified_signins','confirmedShares':10,'joined':10,'linked':false,'status':'earned',
    'earnedDate':'2026-12-12','rewardCents':5000,'rewardChoice':null}});})));
  await t.pumpAndSettle();
  expect(find.text('My vouchers'),findsOneWidget);
  expect(find.byKey(const ValueKey('challenge-share')),findsNothing);
  expect(find.byKey(const ValueKey('voucher-shop-name')),findsNothing);
  final claim=find.byKey(const ValueKey('voucher-claim'));
  await t.scrollUntilVisible(claim,150,scrollable:find.byType(Scrollable).first);
  await t.ensureVisible(claim);await t.pumpAndSettle();await t.tap(claim.hitTestable());await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('voucher-shop-name')),findsOneWidget);
  expect(find.byKey(const ValueKey('voucher-shop-address')),findsOneWidget);
  expect(calls,1);expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
 });

 testWidgets('Earn now launches the personal invitation only once and does not confirm it',(t)async{
  SharedPreferences.setMockInitialValues({});
  t.view.physicalSize=const Size(440,1100);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final s=ReferralSession();addTearDown(s.dispose);
  var launched=0,requests=0;
  final snapshot=ReferralSnapshot.fromJson({...fixture(),'challenge':{'progressBasis':'verified_signins','confirmedShares':0,'joined':0,'linked':false,'status':'locked','earnedDate':null,'rewardChoice':null}});
  await t.pumpWidget(MaterialApp(home:ReferralChallengePage(session:s,startSharing:true,
   request:(action,data)async{expect(action,'challenge_dashboard');requests++;return snapshot;},
   launch:(uri)async{expect(uri.host,'wa.me');expect(uri.queryParameters['text'],referralShareMessage(code));launched++;return true;})));
  await t.pumpAndSettle();
  expect(launched,1);expect(requests,1);
  expect(find.text('0 / 10 verified sign-ins'),findsOneWidget);
  await t.tap(find.byTooltip('Refresh referral dashboard'));await t.pumpAndSettle();
  expect(launched,1);expect(requests,2);
  expect(find.text('0 / 10 verified sign-ins'),findsOneWidget);
  await t.pumpWidget(const SizedBox.shrink());
 });

  for (final mode in ['accept', 'share', 'failed join']) {
    testWidgets('Welcome $mode keeps the incoming code separate from the new personal link', (t) async {
      SharedPreferences.setMockInitialValues({});
      final s = ReferralSession();
      addTearDown(s.dispose);
      final incoming = List.filled(32, 'b').join();
      final play = Completer<String?>();
      const channel = MethodChannel('za.co.teyza/referral-install');
      final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final acknowledged = <Object?>[];
      messenger.setMockMethodCallHandler(channel, (call) async {
        expect(call.method, 'acknowledge');
        acknowledged.add(call.arguments);
        return null;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final actions = <String>[];
      final sent = <Uri>[];
      final share = mode != 'accept';
      final fail = mode == 'failed join';
      final nav = GlobalKey<NavigatorState>();
      if (!share) s.idToken = null;
      await t.pumpWidget(MaterialApp(navigatorKey: nav, home: ReferralEntryPage(
        session: s,
        installInvitation: play.future,
        signIn: () async {
          final ok = await nav.currentState!.push<bool>(MaterialPageRoute(
            builder: (_) => const Scaffold(body: Text('Test sign-in')),
          ));
          if (ok == true) s.idToken = 'test-token';
          return ok == true;
        },
        request: (action, data) async {
          actions.add(action);
          if (action == 'challenge_join') {
            expect(data, {'code': incoming});
            if (fail) throw StateError('Invitation could not be linked.');
          }
          return ReferralSnapshot.fromJson({
            ...fixture(),
            'challenge': {
              'progressBasis': 'verified_signins', 'confirmedShares': 0, 'joined': 0, 'linked': action == 'challenge_join',
              'status': 'locked', 'earnedDate': null, 'rewardChoice': null,
            },
          });
        },
        launch: (uri) async { sent.add(uri); return true; },
      )));
      await t.pumpAndSettle();
      expect(actions, isEmpty);
      expect(sent, isEmpty);
      if (!share) {
        play.complete(incoming);
        await t.pumpAndSettle();
      }
      final button = find.byKey(ValueKey(share ? 'welcome-share' : 'welcome-accept'));
      await t.ensureVisible(button);
      await t.pumpAndSettle();
      await t.tap(button);
      if (share) {
        await t.pump();
        expect(actions, isEmpty);
        play.complete(incoming);
      } else {
        await t.pumpAndSettle();
        expect(find.text('Test sign-in'), findsOneWidget);
        expect(actions, isEmpty);
        nav.currentState!.pop(true);
      }
      await t.pumpAndSettle();
      expect(actions, ['challenge_dashboard', 'challenge_join']);
      expect(acknowledged, fail ? isEmpty : equals([incoming]));
      if (fail) expect(find.text('Invitation could not be linked.'), findsOneWidget);
      if (share && !fail) {
        expect(sent.single.queryParameters['text'], referralShareMessage(code));
        expect(sent.single.toString(), isNot(contains(incoming)));
      } else {
        expect(sent, isEmpty);
      }
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox.shrink());
    });
  }
  test('Legacy sender confirmations cannot unlock a reward on the updated app', () {
    final parsed = ReferralSnapshot.fromJson({...fixture(),
      'challenge':{'confirmedShares':10,'joined':1,'linked':false,
        'status':'earned','earnedDate':'2026-12-12','rewardChoice':null},
      'continuing':{'unlocked':true,'completed':0,'earnedCents':0,'availableCents':0,
        'pendingCents':0,'fulfilledCents':0,'request':null},
    });
    expect(parsed.challenge!.joined, 1);
    expect(parsed.challenge!.status, 'locked');
    expect(parsed.challenge!.verifiedProgress, isFalse);
    expect(parsed.continuing, isNull);
  });

  testWidgets('Guest link survives restart and signs in automatically, once, without opening the reward page', (t) async {
    SharedPreferences.setMockInitialValues({});
    final session = ReferralSession()..idToken = null..userId = null;
    addTearDown(session.dispose);
    final actions = <String>[];
    final accepted = <String>[];
    final payloads = <Map<String,dynamic>>[];
    IncomingInvitation tracker() => IncomingInvitation(session, request: (action,data) async {
      actions.add(action);
      payloads.add(data);
      return ReferralSnapshot.fromJson({...fixture(), 'challenge':{
        'progressBasis':'verified_signins','confirmedShares':0,'joined':0,'linked':true,
        'status':'locked','earnedDate':null,'rewardChoice':null}});
    }, acknowledge:(value) async { accepted.add(value); });
    final initial = tracker();
    await initial.capture(code);
    expect(actions,isEmpty);
    initial.dispose();
    final restored = tracker();
    await restored.restore();
    expect(actions,isEmpty);
    session.login('new-friend');
    await t.pumpAndSettle();
    final done = await restored.settled(code);
    expect(actions,['challenge_join']);
    expect(payloads,[{'code':code}]);
    expect(done, isTrue);
    expect(accepted,[code]);
    session.login('new-friend');
    await t.pumpAndSettle();
    restored.dispose();
    final again = tracker();
    await again.restore();
    expect(actions,['challenge_join']);
    again.dispose();
  });

  testWidgets('An interrupted verification retries on the original account only', (t) async {
    SharedPreferences.setMockInitialValues({});
    final session = ReferralSession();
    addTearDown(session.dispose);
    final users = <String?>[];
    final tracker = IncomingInvitation(session,request:(action,data) async {
      users.add(session.userId);
      if (users.length == 1) throw StateError('offline');
      return ReferralSnapshot.fromJson({...fixture(),'challenge':{
        'progressBasis':'verified_signins','confirmedShares':0,'joined':0,'linked':true,
        'status':'locked','earnedDate':null,'rewardChoice':null}});
    },acknowledge: (_) async {});
    addTearDown(tracker.dispose);
    await tracker.capture(code);
    session.login('different-user');
    await t.pumpAndSettle();
    expect(await tracker.settled(code),isFalse);
    session.login('signed-in-fixture');
    await t.pumpAndSettle();
    expect(await tracker.settled(code),isTrue);
    expect(users,['signed-in-fixture','signed-in-fixture']);
  });
}
