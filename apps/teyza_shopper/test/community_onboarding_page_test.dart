import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/community_evidence_page.dart';
import 'package:teyza_shopper/community_onboarding_page.dart';
import 'package:teyza_shopper/shopper_auth.dart';

void main(){
 test('SA mobile format',(){
  expect(communityMobile('071 234 5678'),'+27712345678');
  expect(communityMobile('+27712345678'),'+27712345678');
  expect(communityMobile('123'),isNull);
  expect(communityMobile('+15551234567'),isNull);
 });
 testWidgets('Phone OTP resumes without another send; typed address survives async GPS and hands off to evidence',(t)async{
  final session=ShopperSession()..userId='fixture'..idToken='token';
  addTearDown(session.dispose);
  var sent=0,confirmed=false,received=false;
  String? saved;
  final location=Completer<List<String>>();
  const lock={'publishing':false,'booking':false,'payments':false};
  final end=DateTime.now().add(const Duration(minutes:5)).millisecondsSinceEpoch;
  Future<Data> request(String action,Data payload)async{
   switch(action){
    case 'contact-status':return {...lock,'phoneVerified':confirmed,'phone':confirmed?'••••5678':null,'addressSaved':saved!=null,'address':saved,if(sent>0&&!confirmed)...{'pendingChallengeId':'fictional-challenge','pendingPhone':'••••5678','pendingExpiresAt':end,'resendAfter':end-240000}};
    case 'phone-send':expect(payload,{'phone':'+27712345678','consent':true});sent++;return {...lock,'state':'sms_sent','challengeId':'fictional-challenge','phone':'••••5678'};
    case 'phone-confirm':expect(payload,{'challengeId':'fictional-challenge','code':'123456'});confirmed=true;return {...lock,'state':'phone_verified','phoneVerified':true};
    case 'address-save':expect(payload['role'],'seller');expect(payload['consent'],true);saved=payload['address'] as String;return {...lock,'phoneVerified':true,'addressSaved':true,'address':saved};
    case 'status':expect(payload,{'role':'seller'});return {...lock,'captureReady':true,'state':received?'evidence_received':'not_started','profileRole':received?'seller':null};
   }
   throw StateError(action);
  }
  Widget page()=>MaterialApp(home:CommunityOnboardingPage(session:session,role:'seller',request:request,savedAddress:(_)async=>null,locate:()=>location.future,deviceAddressSearch:(_)async=>[],evidenceBuilder:(role,address){
    expect(role,'seller');expect(address,'12 Fictional Street, Durban');
    return Scaffold(body:Builder(builder:(context)=>FilledButton(onPressed:(){received=true;Navigator.pop(context);},child:const Text('Fictional evidence received'))));
  }));
  Future<void> see(Finder f)async{if(f.evaluate().isEmpty){await t.scrollUntilVisible(f,100,scrollable:find.byType(Scrollable).first);}await t.ensureVisible(f);await t.pump();await t.tap(f);await t.pumpAndSettle();}
  await t.pumpWidget(page());await t.pumpAndSettle();
  await t.enterText(find.widgetWithText(TextField,'South African mobile number'),'0712345678');await t.pump();
  await see(find.byType(CheckboxListTile));
  await see(find.byKey(const ValueKey('community-phone-send')));expect(sent,1);
  await t.pumpWidget(const SizedBox.shrink());await t.pump();
  await t.pumpWidget(page());await t.pumpAndSettle();expect(sent,1);
  await t.enterText(find.widgetWithText(TextField,'Six-digit SMS code'),'123456');await t.pump();
  await see(find.byKey(const ValueKey('community-phone-confirm')));
  final field=find.byKey(const ValueKey('community-confirm-address'));expect(field,findsOneWidget);
  await t.enterText(field,'12 Fictional Street, Durban');await t.pump();
  location.complete(['99 Unwanted Auto Street, Durban']);await t.pumpAndSettle();
  expect(t.widget<TextField>(field).controller!.text,'12 Fictional Street, Durban');
  await see(find.byType(CheckboxListTile));
  await see(find.byKey(const ValueKey('community-address-next')));
  await see(find.text('Fictional evidence received'));
  expect(find.text('Step 3 · Private evidence received'),findsOneWidget);
  expect(sent,1);expect(saved,'12 Fictional Street, Durban');
  await t.pumpWidget(const SizedBox.shrink());await t.pump();
 });
 testWidgets('Address search uses device fallback, preserves typing, and never searches fictional test values',(t)async{
  final session=ShopperSession()..userId='fixture'..idToken='token';
  addTearDown(session.dispose);
  final requests=<String>[];var addressSaves=0;
  await t.pumpWidget(MaterialApp(home:CommunityOnboardingPage(
    session:session,role:'seller',savedAddress:(_)async=>null,locate:()async=>[],
    request:(a,p)async{
      if(a=='contact-status')return {'phoneVerified':true,'phone':'••••5678','addressSaved':false,'address':null,'syntheticOnly':true,'publishing':false,'booking':false,'payments':false};
      if(a=='address-save'){addressSaves++;expect(p['address'],'TEST 12 Fictional Street, Durban');return {'phoneVerified':true,'addressSaved':true,'address':p['address'],'publishing':false};}
      return {'captureReady':true,'state':'not_started'};
    },evidenceBuilder:(_,__)=>const Scaffold(body:Text('Test evidence screen')),
    addressSearch:(q)async{requests.add('server:$q');return [];},
    deviceAddressSearch:(q)async{requests.add('device:$q');return ['12 Sample Street, Durban'];},
  )));
  await t.pumpAndSettle();
  final f=find.byKey(const ValueKey('community-confirm-address'));
  await t.ensureVisible(f);await t.enterText(f,'12 Sam');await t.pump(const Duration(milliseconds:500));await t.pumpAndSettle();
  expect(requests,['server:12 Sam','device:12 Sam']);
  expect(find.text('12 Sample Street, Durban'),findsOneWidget);
  await t.ensureVisible(find.text('12 Sample Street, Durban'));await t.tap(find.text('12 Sample Street, Durban'));await t.pumpAndSettle();
  expect(t.widget<TextField>(f).controller!.text,'12 Sample Street, Durban');
  final confirm=find.byType(CheckboxListTile);final next=find.byKey(const ValueKey('community-address-next'));
  await t.ensureVisible(confirm);await t.tap(confirm);await t.pumpAndSettle();
  await t.ensureVisible(next);await t.tap(next);await t.pumpAndSettle();
  expect(addressSaves,0);expect(find.textContaining('This controlled test accepts a fictional TEST address only.'),findsOneWidget);

  final useTest=find.byKey(const ValueKey('community-test-address'));await t.ensureVisible(useTest);await t.tap(useTest);await t.pumpAndSettle();
  expect(requests.length,2);
  expect(find.text('Fictional test address. Enter it manually.'),findsOneWidget);
  expect(t.widget<TextField>(f).controller!.text,'TEST 12 Fictional Street, Durban');
  await t.ensureVisible(confirm);await t.tap(confirm);await t.pumpAndSettle();
  await t.ensureVisible(next);await t.tap(next);await t.pumpAndSettle();
  expect(addressSaves,1);expect(find.text('Test evidence screen'),findsOneWidget);

  await t.pumpWidget(const SizedBox.shrink());await t.pump();
 });
}
