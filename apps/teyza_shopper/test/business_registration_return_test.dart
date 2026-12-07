import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/business_registration_link.dart';
void main(){
 test('Registration deep link accepts only a provider hint',(){
  for(final p in ['google','apple','facebook']){
   expect(registrationReturnProvider('teyza://open/business-registration/login?provider=$p'),p);
   expect(registrationReturnProvider('/business-registration/login?provider=$p'),p);
  }
  for(final u in ['teyza://other/business-registration/login?provider=google',
    'https://teyza.co.za/business-registration/login?provider=google',
    'teyza://open/business-registration/login?provider=google&approved=true',
    'teyza://open/business-registration/login?provider=google&provider=apple',
    'teyza://open/business-registration/login?provider=google#token',
    'teyza://open/business-registration/login?provider=unknown','/']){
   expect(registrationReturnProvider(u),isNull,reason:u);
  }
 });
 testWidgets('Unconnected account service cannot claim registration or approval',(t)async{
  var calls=0;
  await t.pumpWidget(MaterialApp(home:BusinessRegistrationReturnPage(
    provider:'google',loginReady:false,onContinue:()=>calls++)));
  expect(find.text('Sign in with Google'),findsOneWidget);
  expect(find.text('Waiting for Approval'),findsNothing);
  final button=t.widget<FilledButton>(find.widgetWithText(FilledButton,'Continue to login'));
  expect(button.onPressed,isNull);expect(calls,0);
 });
}
