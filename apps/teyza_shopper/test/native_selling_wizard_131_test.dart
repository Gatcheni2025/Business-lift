import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../lib/native_agent_owner.dart';
import '../lib/native_agent_selling_page.dart';
import '../lib/shopper_design.dart';

const ref='TZG-11111111111111111111111111111111';
class SellingFixture extends NativeOwnerClient{
  bool billing=true,active=false,hasPayment=false,failStart=false;
  int starts=0,verifies=0,emails=0;
  @override Future<NativeSellingStatus> sellingStatus()async=>NativeSellingStatus.parse({
    'schema':1,'businessApproved':true,'freeListingActive':true,'sellingActive':active,
    'sellingAvailable':!billing&&!active&&!hasPayment,'billingEmailVerificationRequired':billing,
    'sellingReference':hasPayment?ref:null,'listingMonthlyCents':0,'sellingMonthlyCents':9900,
    'currency':'ZAR','termsVersion':nativeSellingTerms,
  });
  @override Future<void> beginBillingEmail(String email)async{expect(email,'fixture@example.com');emails++;}
  @override Future<void> confirmBillingEmail(String token)async{expect(token,'fixture-token');billing=false;}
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
    if(verify){verifies++;active=true;}
    return record();
  }
}
void main(){
  testWidgets('wizard unlocks each step, requires consent and verifies on return',(tester)async{
    tester.view.physicalSize=const Size(430,1000);tester.view.devicePixelRatio=1;
    addTearDown(tester.view.resetPhysicalSize);addTearDown(tester.view.resetDevicePixelRatio);
    final client=SellingFixture();addTearDown(client.dispose);
    var opens=0;
    await tester.pumpWidget(MaterialApp(theme:TeyzaDesign.theme(),home:NativeAgentSellingPage(client:client,openCheckout:(_)async{opens++;return true;})));
    await tester.pumpAndSettle();
    expect(find.text('Step 1 of 5 · Billing email'),findsOneWidget);
    expect(find.byKey(const ValueKey('selling-start-checkout')),findsNothing);
    await tester.enterText(find.byType(TextField),'fixture@example.com');
    await tester.tap(find.byKey(const ValueKey('send-billing-verification')));await tester.pumpAndSettle();
    expect(find.text('Step 2 of 5 · Verify email'),findsOneWidget);
    await tester.enterText(find.byType(TextField),'fixture-token');
    await tester.tap(find.byKey(const ValueKey('confirm-billing-verification')));await tester.pumpAndSettle();
    expect(find.text('Step 3 of 5 · Review plan'),findsOneWidget);
    final checkout=find.byKey(const ValueKey('selling-start-checkout'));
    expect(tester.widget<FilledButton>(checkout).onPressed,isNull);
    await tester.ensureVisible(find.byKey(const ValueKey('selling-recurring-consent')));
    await tester.tap(find.byKey(const ValueKey('selling-recurring-consent')));await tester.pumpAndSettle();
    await tester.ensureVisible(checkout);await tester.tap(checkout);await tester.pumpAndSettle();
    expect(client.starts,1);expect(opens,1);
    expect(find.text('Step 4 of 5 · Payment'),findsOneWidget);
    expect(find.text('You’re ready to sell!'),findsNothing);
    expect(find.byKey(const ValueKey('selling-start-checkout')),findsNothing);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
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
