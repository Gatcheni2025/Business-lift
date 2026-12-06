import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_accounts.dart';
import 'package:teyza_shopper/shopper_auth.dart';

void main(){
 testWidgets('Signed account discovery has signup and native sign-in, not internal banner',(t)async{
  debugDefaultTargetPlatformOverride=TargetPlatform.iOS;
  addTearDown(()=>debugDefaultTargetPlatformOverride=null);
  t.view.physicalSize=const Size(440,1050);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  SharedPreferences.setMockInitialValues({});
  final session=ShopperSession(googleRequest:()async=>null,
    facebookRequest:(_)async=>null,appleRequest:(_)async=>null)..isReady=true;
  addTearDown(session.dispose);
  final opened=<Uri>[];
  await t.pumpWidget(TeyzaAccountsApp(session:session,nativeMap:false,
    initialPoint:const LatLng(-29.8587,31.0218),requestSpacing:Duration.zero,
    loader:(_,__,___)async=>[],openWebsite:(uri)async{opened.add(uri);return true;}));
  await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('internal-preview-banner')),findsNothing);
  await t.tap(find.text('Register business'));await t.pumpAndSettle();
  expect(opened.single.toString(),'https://teyza.co.za/business-register.html');
  await t.tap(find.byTooltip('Account'));await t.pumpAndSettle();
  for(final provider in ['google','apple','facebook']){
   final b=t.widget<OutlinedButton>(find.byKey(ValueKey('directory-login-'+provider)));
   expect(b.onPressed,isNotNull);
  }
  await t.tap(find.byKey(const ValueKey('business-signup-website')));await t.pumpAndSettle();
  expect(opened.length,2);
  expect(find.text('Waiting for approval'),findsNothing);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
 });
 testWidgets('A provider return hint does not grant business approval',(t)async{
  debugDefaultTargetPlatformOverride=TargetPlatform.iOS;
  addTearDown(()=>debugDefaultTargetPlatformOverride=null);
  final session=ShopperSession(googleRequest:()async=>null,
    facebookRequest:(_)async=>null,appleRequest:(_)async=>null)..isReady=true;
  addTearDown(session.dispose);
  await t.pumpWidget(MaterialApp(home:DirectoryAccountPage(session:session,
    provider:'apple',onSignup:()async{})));
  expect(t.widget<OutlinedButton>(find.byKey(const ValueKey('directory-login-apple'))).onPressed,isNotNull);
  expect(t.widget<OutlinedButton>(find.byKey(const ValueKey('directory-login-google'))).onPressed,isNull);
  expect(find.text('Waiting for approval'),findsNothing);
  await t.pumpWidget(const SizedBox.shrink());
 });
}
