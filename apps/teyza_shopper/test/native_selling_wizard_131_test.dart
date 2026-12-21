import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../lib/native_agent_owner.dart';
import '../lib/native_agent_selling_page.dart';
import '../lib/shopper_design.dart';

const ref='TZG-11111111111111111111111111111111';
class SellingFixture extends NativeOwnerClient{
  bool billing=true,active=false,hasPayment=false,failStart=false;
  int starts=0,verifies=0,emails=0;
  bool social=false,completeOnVerify=true;
  final providers=<String>[];
  @override Future<NativeSellingStatus> sellingStatus()async=>NativeSellingStatus.parse({
    'schema':1,'businessApproved':true,'freeListingActive':true,'sellingActive':active,
    'sellingAvailable':!billing&&!active&&!hasPayment,'billingEmailVerificationRequired':billing,
    'sellingReference':hasPayment?ref:null,'billingSocialProviders':social?['google','apple']:[],'listingMonthlyCents':0,'sellingMonthlyCents':9900,
    'currency':'ZAR','termsVersion':nativeSellingTerms,
  });
  @override Future<void> beginBillingEmail(String email)async{expect(email,'fixture@example.com');emails++;}
  @override Future<void> confirmBillingEmail(String token)async{expect(token,'fixture-token');billing=false;}
  @override Future<String> beginBillingSocial(String provider)async{providers.add(provider);return 'fixture-nonce';}
  @override Future<void> confirmBillingSocial(String provider,String nonce,String idToken)async{
    expect(nonce,'fixture-nonce');expect(idToken,'fixture-id-token');expect(providers.last,provider);billing=false;
  }
  NativeSellingPayment record()=>NativeSellingPayment.parse({
    'schema':1,'service':'sell','reference':ref,'state':active?'paid':'pending','renewalState':active?'scheduled':'awaiting_payment',
    'amountCents':9900,'currency':'ZAR','termsVersion':nativeSellingTerms,
    'authorizationUrl':active?null:'https://checkout.paystack.com/fixture','manageAvailable':active,
  });
  @override Future<NativeSellingPayment> startSelling({required bool recurringConsent})async{
    expect(recurringConsent,true);starts++;
    if(failStart)throw const NativeOwnerUnavailable(503);
    hasPayment=true;return record();
  }
  @override Future<NativeSellingPayment> readSelling(String reference,{bool verify=false})async{
    expect(reference,ref);
    if(verify){verifies++;if(completeOnVerify)active=true;}
    return record();
  }
}
void main(){
  test('payment return URL is scoped, navigation only and strips checkout references',(){
    for(final link in ['https://teyza.co.za/agent-native-owner.html?selling=return&reference=ignored','teyza://open/agent-native-owner.html?selling=cancel','/agent-native-owner.html?selling=return']){
      expect(NativeOwnerClient.sellingReturnFromLink(link),isNotNull);
    }
    for(final link in ['https://evil.invalid/agent-native-owner.html?selling=return','teyza://evil/agent-native-owner.html?selling=return','/agent-native-owner.html?selling=return&selling=cancel','/agent-native-owner.html?selling=return#token','/agent-native-owner.html?selling=return&token=secret']){
      expect(NativeOwnerClient.sellingReturnFromLink(link),isNull);
    }
  });
  for(final complete in [false,true]){
    testWidgets('return verifies saved checkout without new charge (completed: $complete)',(tester)async{
      tester.view.physicalSize=const Size(430,1000);tester.view.devicePixelRatio=1;
      addTearDown(tester.view.resetPhysicalSize);addTearDown(tester.view.resetDevicePixelRatio);
      final client=SellingFixture()..billing=false..hasPayment=true..completeOnVerify=complete;
      addTearDown(client.dispose);
      await tester.pumpWidget(MaterialApp(theme:TeyzaDesign.theme(),home:NativeAgentSellingPage(client:client,verifyOnOpen:true)));
      await tester.pumpAndSettle();
      expect(client.verifies,1);expect(client.starts,0);
      expect(find.text('You’re ready to sell!'),complete?findsOneWidget:findsNothing);
      expect(find.byKey(const ValueKey('selling-resume-checkout')),complete?findsNothing:findsOneWidget);
    });
  }

  testWidgets('foreground checks an existing pending checkout even without a launch hint',(tester)async{
    tester.view.physicalSize=const Size(430,1000);tester.view.devicePixelRatio=1;
    addTearDown(tester.view.resetPhysicalSize);addTearDown(tester.view.resetDevicePixelRatio);
    final client=SellingFixture()..billing=false..hasPayment=true;
    addTearDown(client.dispose);
    await tester.pumpWidget(MaterialApp(theme:TeyzaDesign.theme(),home:NativeAgentSellingPage(client:client)));
    await tester.pumpAndSettle();
    expect(client.verifies,0);
    final observer=tester.state(find.byType(NativeAgentSellingPage)) as WidgetsBindingObserver;
    observer.didChangeAppLifecycleState(AppLifecycleState.inactive);
    observer.didChangeAppLifecycleState(AppLifecycleState.resumed);
    await tester.pump();
    await tester.pumpAndSettle();
    expect(client.verifies,1);expect(client.starts,0);
    expect(find.text('You’re ready to sell!'),findsOneWidget);
  });

  for(final provider in ['google','apple']){
    testWidgets('$provider billing skips manual verification without starting payment',(tester)async{
      tester.view.physicalSize=const Size(430,1000);tester.view.devicePixelRatio=1;
      addTearDown(tester.view.resetPhysicalSize);addTearDown(tester.view.resetDevicePixelRatio);
      final client=SellingFixture()..social=true;addTearDown(client.dispose);
      await tester.pumpWidget(MaterialApp(theme:TeyzaDesign.theme(),home:NativeAgentSellingPage(client:client,
        billingIdentity:(selected,nonce)async{expect(selected,provider);expect(nonce,'fixture-nonce');return 'fixture-id-token';})));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(ValueKey('billing-$provider')));await tester.pumpAndSettle();
      expect(find.text('Step 2 of 4 · Review plan'),findsOneWidget);
      expect(client.emails,0);expect(client.starts,0);
      expect(tester.takeException(),isNull);
    });
  }
  testWidgets('wizard unlocks each step, requires consent and verifies on return',(tester)async{
    tester.view.physicalSize=const Size(430,1000);tester.view.devicePixelRatio=1;
    addTearDown(tester.view.resetPhysicalSize);addTearDown(tester.view.resetDevicePixelRatio);
    final client=SellingFixture();addTearDown(client.dispose);
    var opens=0;
    await tester.pumpWidget(MaterialApp(theme:TeyzaDesign.theme(),home:NativeAgentSellingPage(client:client,openCheckout:(_)async{opens++;return true;})));
    await tester.pumpAndSettle();
    expect(find.text('Step 1 of 4 · Billing email'),findsOneWidget);
    expect(find.byKey(const ValueKey('selling-start-checkout')),findsNothing);
    await tester.enterText(find.byType(TextField),'fixture@example.com');
    await tester.tap(find.byKey(const ValueKey('send-billing-verification')));await tester.pumpAndSettle();
    expect(find.text('Verify your email'),findsOneWidget);
    await tester.enterText(find.byType(TextField),'fixture-token');
    await tester.tap(find.byKey(const ValueKey('confirm-billing-verification')));await tester.pumpAndSettle();
    expect(find.text('Step 2 of 4 · Review plan'),findsOneWidget);
    final checkout=find.byKey(const ValueKey('selling-start-checkout'));
    expect(tester.widget<FilledButton>(checkout).onPressed,isNull);
    await tester.ensureVisible(find.byKey(const ValueKey('selling-recurring-consent')));
    await tester.tap(find.byKey(const ValueKey('selling-recurring-consent')));await tester.pumpAndSettle();
    await tester.ensureVisible(checkout);await tester.tap(checkout);await tester.pumpAndSettle();
    expect(client.starts,1);expect(opens,1);
    expect(find.text('Step 3 of 4 · Payment'),findsOneWidget);
    expect(find.text('You’re ready to sell!'),findsNothing);
    expect(find.byKey(const ValueKey('selling-start-checkout')),findsNothing);
    final observer=tester.state(find.byType(NativeAgentSellingPage)) as WidgetsBindingObserver;
    observer.didChangeAppLifecycleState(AppLifecycleState.inactive);
    observer.didChangeAppLifecycleState(AppLifecycleState.resumed);
    await tester.pump();
    await tester.pumpAndSettle();
    expect(client.verifies,1);expect(client.starts,1);
    expect(find.text('You’re ready to sell!'),findsOneWidget);
    expect(tester.takeException(),isNull);
  });
  testWidgets('uncertain start does not offer duplicate checkout',(tester)async{
    tester.view.physicalSize=const Size(430,1000);tester.view.devicePixelRatio=1;
    addTearDown(tester.view.resetPhysicalSize);addTearDown(tester.view.resetDevicePixelRatio);
    final client=SellingFixture()..billing=false..failStart=true;addTearDown(client.dispose);
    await tester.pumpWidget(MaterialApp(theme:TeyzaDesign.theme(),home:NativeAgentSellingPage(client:client)));
    await tester.pumpAndSettle();
    final consent=find.byKey(const ValueKey('selling-recurring-consent'));
    await tester.ensureVisible(consent);await tester.tap(consent);await tester.pumpAndSettle();
    final checkout=find.byKey(const ValueKey('selling-start-checkout'));
    await tester.ensureVisible(checkout);await tester.tap(checkout);await tester.pumpAndSettle();
    expect(client.starts,1);expect(find.byKey(const ValueKey('selling-start-checkout')),findsNothing);
    final check=find.byKey(const ValueKey('selling-check-payment'));
    await tester.ensureVisible(check);await tester.tap(check);await tester.pumpAndSettle();
    expect(client.starts,1);expect(find.byKey(const ValueKey('selling-start-checkout')),findsNothing);
  });
}

