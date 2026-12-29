import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/native_agent_owner.dart';
import 'package:teyza_shopper/native_owner_registration_page.dart';

class _Pilot extends NativeOwnerClient {
  String stage='card_required';
  @override
  Future<NativeOwnerStatus?> status() async=>NativeOwnerStatus.parse({
    'schema':1,'state':'not_submitted','businessApproved':false,'membershipActive':false});
  @override
  Future<Map<String,dynamic>> reviewContext() async=> {
    'schema':1,'termsVersion':trialTerms181,'trialState':stage,'state':'draft',
    'details':{'legalType':'individual'},'trialEndsAt':1800000000000};
  @override
  Future<void> cancelTrial() async {stage='cancelled';}
}
void main(){
  testWidgets('owner consent required before R0 setup, then R99 only', (tester) async {
    final client=_Pilot();
    addTearDown(client.dispose);
    await tester.pumpWidget(MaterialApp(home:NativeOwnerRegistrationPage(client:client,signedIn:true)));
    await tester.pumpAndSettle();
    expect(find.textContaining('R99 monthly'),findsOneWidget);
    expect(find.textContaining('R59'),findsNothing);
    final button=find.widgetWithText(FilledButton,'Set up test card • R0');
    expect(tester.widget<FilledButton>(button).onPressed,isNull);
    await tester.tap(find.byType(Checkbox));
    await tester.pumpAndSettle();
    expect(tester.widget<FilledButton>(button).onPressed,isNotNull);
  });
  testWidgets('review waits and cancellation is confirmed', (tester) async {
    final client=_Pilot()..stage='review';
    addTearDown(client.dispose);
    await tester.pumpWidget(MaterialApp(home:NativeOwnerRegistrationPage(client:client,signedIn:true)));
    await tester.pumpAndSettle();
    expect(find.textContaining('has not started'),findsOneWidget);
    await tester.tap(find.text('Cancel registration and trial'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel trial'));
    await tester.pumpAndSettle();
    expect(find.text('Trial cancelled'),findsOneWidget);
  });
}
