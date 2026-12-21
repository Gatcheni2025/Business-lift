import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../lib/native_agent_owner.dart';
import '../lib/native_agent_owner_page.dart';
import '../lib/shopper_design.dart';

class DashboardClient extends NativeOwnerClient {
  final NativeOwnerStatus fixture;
  int locationReads=0;
  DashboardClient({required bool? locationReady}):fixture=NativeOwnerStatus.parse({
    'schema':1,'state':'approved','revision':2,'businessApproved':true,'membershipActive':true,
    if(locationReady!=null)'profile':{
      'name':'Fixture business','category':'retail','address':'1 Fixture Street','area':'Fixture suburb',
      'city':'Fixture town','province':'Eastern Cape','locationReady':locationReady,
    },
  });
  @override Future<bool> onboardingReady()async=>false;
  @override Future<NativeOwnerStatus?> status()async=>fixture;
  @override Future<NativeSellingStatus> sellingStatus()async=>NativeSellingStatus.parse({
    'schema':1,'businessApproved':true,'freeListingActive':true,'sellingActive':false,
    'sellingAvailable':true,'billingEmailVerificationRequired':false,'sellingReference':null,
    'listingMonthlyCents':0,'sellingMonthlyCents':9900,'currency':'ZAR','termsVersion':nativeSellingTerms,
  });
  @override Future<String> locationStatus({Map<String,dynamic>? capture,Map<String,dynamic>? address})async{
    expect(capture,isNull);expect(address,isNull);locationReads++;
    return fixture.profile?.locationReady==true?'not_required':'capture_required';
  }
}

void main(){
  for(final ready in [false,true,null]){
    testWidgets('address confirmation is hidden only after verified location: $ready',(tester)async{
      tester.view.physicalSize=const Size(360,640);
      tester.view.devicePixelRatio=1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final client=DashboardClient(locationReady:ready);
      addTearDown(client.dispose);
      await tester.pumpWidget(MaterialApp(theme:TeyzaDesign.theme(),home:NativeAgentOwnerPage(client:client)));
      await tester.pumpAndSettle();
      final button=find.byKey(const ValueKey('confirm-business-address'));
      expect(find.text('Edit business profile'),findsOneWidget);
      if(ready==true){expect(button,findsNothing);expect(find.text('Business address confirmed'),findsOneWidget);expect(client.locationReads,0);return;}
      expect(button,findsOneWidget);
      expect(tester.widget<FilledButton>(button).onPressed,isNotNull);
      expect(button.hitTestable(),findsOneWidget);
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(find.text('Business address'),findsOneWidget);
      if(ready==null){
        expect(find.text('Your approved business details could not be loaded. Refresh to try again.'),findsOneWidget);
        expect(client.locationReads,0);
      }else{
        expect(client.locationReads,1);
        expect(find.text(ready?'Location confirmed':'Confirm your business address'),findsOneWidget);
      }
      expect(tester.takeException(),isNull);
    });
  }
}
