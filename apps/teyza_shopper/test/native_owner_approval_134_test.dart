import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../lib/native_agent_owner.dart';
import '../lib/native_agent_owner_page.dart';
import '../lib/native_owner_registration_page.dart';

class ApprovalClient extends NativeOwnerClient {
  String state='not_submitted';
  int submissions=0;
  @override Future<bool> onboardingReady()async=>true;
  @override Future<NativeOwnerStatus?> status()async=>NativeOwnerStatus.parse({
    'schema':1,'state':state,'revision':2,'businessApproved':state=='approved','membershipActive':state=='approved',
  });
  @override Future<Map<String,dynamic>> reviewContext()async=>{'state':'evidence_accepted','revision':2};
  @override Future<void> submitFreeListing(int revision,{required bool confirm})async{
    expect(revision,2);expect(confirm,true);submissions++;state='pending_review';
  }
  @override Future<NativeSellingStatus> sellingStatus()async=>NativeSellingStatus.parse({
    'schema':1,'businessApproved':true,'freeListingActive':true,'sellingActive':false,
    'sellingAvailable':true,'billingEmailVerificationRequired':false,'sellingReference':null,
    'listingMonthlyCents':0,'sellingMonthlyCents':9900,'currency':'ZAR','termsVersion':nativeSellingTerms,
  });
}
void main(){
  test('dashboard handoff is an exact navigation hint only',(){
    for(final v in ['teyza://open/agent-native-owner.html?business=dashboard','https://teyza.co.za/agent-native-owner.html?business=dashboard','/agent-native-owner.html?business=dashboard']){
      expect(NativeOwnerClient.dashboardFromLink(v),true);
    }
    for(final v in ['https://evil.invalid/agent-native-owner.html?business=dashboard','teyza://open/agent-native-owner.html?business=dashboard&token=secret','/agent-native-owner.html?business=dashboard&business=dashboard','/agent-native-owner.html?business=dashboard#secret']){
      expect(NativeOwnerClient.dashboardFromLink(v),false);
    }
  });
  testWidgets('accepted business needs just one submit and approval returns to dashboard',(tester)async{
    final client=ApprovalClient();
    addTearDown(client.dispose);
    await tester.pumpWidget(MaterialApp(home:NativeAgentOwnerPage(client:client)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Continue registration in the App'));
    await tester.pumpAndSettle();
    expect(find.byType(NativeOwnerRegistrationPage),findsOneWidget);
    expect(find.text('Your business is accepted'),findsOneWidget);
    expect(find.byType(CheckboxListTile),findsNothing);
    expect(client.submissions,0);
    await tester.tap(find.text('Submit for final approval'));
    await tester.pumpAndSettle();
    expect(client.submissions,1);
    expect(find.text('Awaiting Admin approval'),findsOneWidget);
    client.state='approved';
    await tester.pump(const Duration(seconds:31));
    await tester.pumpAndSettle();
    expect(find.byType(NativeOwnerRegistrationPage),findsNothing);
    expect(find.text('My business'),findsOneWidget);
    expect(client.submissions,1);
    await tester.pumpWidget(const SizedBox());
  });
}
