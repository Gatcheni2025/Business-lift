import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_accounts.dart';
import 'package:teyza_shopper/verified_business_directory.dart';
import 'package:teyza_shopper/directory_owner_status.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'dart:convert';

class PublicStatusSession extends ShopperSession {
 PublicStatusSession(){isReady=true;userId='fixture-uid';idToken='fixture-token';}
 @override Future<String> freshIdToken() async=>'fixture-token';
}

void main(){
 test('Native public final status is identity-bound and fail-closed',()async{
  final session=PublicStatusSession();addTearDown(session.dispose);
  final pending={'schema':1,'state':'pending_review','revision':1,'businessApproved':false,'membershipActive':false};
  final client=MockClient((request)async{
   expect(request.method,'GET');expect(request.url.toString(),publicFinalStatusUrl);
   expect(request.headers['authorization'],'Bearer fixture-token');expect(request.body,isEmpty);
   return http.Response(jsonEncode(pending),200);
  });addTearDown(client.close);
  expect(await fetchDirectoryOwnerStatus(session,httpClient:client),DirectoryOwnerStatus.pendingReview);
  expect(parsePublicFinalStatus({...pending,'businessApproved':true}),DirectoryOwnerStatus.unavailable);
  expect(parsePublicFinalStatus({...pending,'state':'approved'}),DirectoryOwnerStatus.unavailable);
  expect(parsePublicFinalStatus({...pending,'state':'approved','businessApproved':true}),DirectoryOwnerStatus.approved);
  final offline=MockClient((_)async=>http.Response('{}',503));addTearDown(offline.close);
  expect(await fetchDirectoryOwnerStatus(session,httpClient:offline),DirectoryOwnerStatus.unavailable);
 });
 test('Owner snapshot exposes safe status references and the approved membership',()async{
  final session=PublicStatusSession();addTearDown(session.dispose);
  final denied=MockClient((_)async=>http.Response('private error body',503));addTearDown(denied.close);
  final failed=await fetchDirectoryOwnerSnapshot(session,httpClient:denied);
  expect(failed.status,DirectoryOwnerStatus.unavailable);
  expect(failed.diagnostic,'REG-HTTP-503');
  final approved=MockClient((_)async=>http.Response(jsonEncode({'schema':1,'state':'approved','revision':3,'businessApproved':true,'membershipActive':true}),200));addTearDown(approved.close);
  final result=await fetchDirectoryOwnerSnapshot(session,httpClient:approved);
  expect(result.status,DirectoryOwnerStatus.approved);expect(result.membershipActive,true);expect(result.diagnostic,isNull);
  final malformed=MockClient((_)async=>http.Response('not JSON',200));addTearDown(malformed.close);
  expect((await fetchDirectoryOwnerSnapshot(session,httpClient:malformed)).diagnostic,'REG-RESPONSE');
 });
 testWidgets('Unavailable business is not asked to register again; foreground refresh shows approval',(t)async{
  t.view.physicalSize=const Size(440,1050);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final session=PublicStatusSession();addTearDown(session.dispose);
  var status=DirectoryOwnerStatus.unavailable;
  await t.pumpWidget(MaterialApp(home:DirectoryAccountPage(session:session,onSignup:()async{},statusLookup:(_)async=>status)));
  await t.pumpAndSettle();
  expect(find.text('Business registration status unavailable'),findsOneWidget);
  expect(find.byKey(const ValueKey('business-signup-website')),findsNothing);
  expect(find.byKey(const ValueKey('directory-check-registration-website')),findsOneWidget);
  status=DirectoryOwnerStatus.approved;
  t.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
  t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
  await t.pumpAndSettle();
  expect(find.text('Business approved'),findsOneWidget);
  expect(find.byKey(const ValueKey('business-signup-website')),findsNothing);
  await t.pumpWidget(const SizedBox.shrink());
 });
 testWidgets('A submitted business sees Waiting for Approval and can refresh without re-registering',(t)async{
  t.view.physicalSize=const Size(440,1050);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final session=PublicStatusSession();addTearDown(session.dispose);
  var status=DirectoryOwnerStatus.pendingReview;
  await t.pumpWidget(MaterialApp(home:DirectoryAccountPage(session:session,provider:'google',onSignup:()async{},statusLookup:(_)async=>status)));
  await t.pumpAndSettle();
  expect(find.text('Waiting for Approval'),findsOneWidget);
  expect(find.byKey(const ValueKey('directory-manage-business')),findsNothing);
  expect(find.byKey(const ValueKey('business-signup-website')),findsNothing);
  expect(find.byKey(const ValueKey('directory-continue-shopper')),findsOneWidget);
  status=DirectoryOwnerStatus.approved;
  await t.tap(find.byKey(const ValueKey('directory-refresh-owner-status')));await t.pumpAndSettle();
  expect(find.text('Business approved'),findsOneWidget);expect(find.text('Waiting for Approval'),findsNothing);
  await t.pumpWidget(const SizedBox.shrink());
 });

 test('Missing or unverified registration lookup never becomes a new business',(){
  expect(parseDirectoryOwnerStatus({'schema':1,'status':'not_registered'}),DirectoryOwnerStatus.unavailable);
  expect(parseDirectoryOwnerStatus({'schema':1,'status':'not_registered','registrationHistoryChecked':true}),DirectoryOwnerStatus.notRegistered);
  expect(parseDirectoryOwnerStatus({'schema':1,'status':'pending_review'}),DirectoryOwnerStatus.pendingReview);
  expect(parseDirectoryOwnerStatus({'schema':1,'status':'approved'}),DirectoryOwnerStatus.approved);
 });
 testWidgets('Shopper can continue and an explicit no-registration status opens website',(t)async{
  t.view.physicalSize=const Size(440,1050);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final session=ShopperSession()..isReady=true..idToken='fixture-token'..userId='fixture-uid';
  addTearDown(session.dispose);
  var signups=0;
  await t.pumpWidget(MaterialApp(home:DirectoryAccountPage(session:session,onSignup:()async{signups++;},
    statusLookup:(_)async=>DirectoryOwnerStatus.notRegistered)));
  await t.pumpAndSettle();
  expect(find.text('Your business is not registered'),findsOneWidget);
  expect(find.byKey(const ValueKey('directory-continue-shopper')),findsOneWidget);
  final signup=find.byKey(const ValueKey('business-signup-website'));
  await t.ensureVisible(signup);await t.tap(signup);await t.pumpAndSettle();
  expect(signups,1);
  expect(find.text('Waiting for Approval'),findsNothing);
  await t.pumpWidget(const SizedBox.shrink());
 });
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
  expect(find.text('Register business'),findsNothing);
  expect(find.byKey(const ValueKey('nav-home')),findsOneWidget);
  expect(find.byKey(const ValueKey('nav-account')),findsOneWidget);
  await t.tap(find.byKey(const ValueKey('directory-header-login')));await t.pumpAndSettle();
  for(final provider in ['google','apple','facebook']){
   final b=t.widget<OutlinedButton>(find.byKey(ValueKey('directory-login-'+provider)));
   expect(b.onPressed,isNotNull);
  }
  await t.ensureVisible(find.byKey(const ValueKey('business-signup-website')));
  await t.tap(find.byKey(const ValueKey('business-signup-website')));await t.pumpAndSettle();
  expect(opened.single.toString(),'https://teyza.co.za/business-registration-public.html');
  expect(find.text('Waiting for Approval'),findsNothing);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
 });
 testWidgets('Cold and warm return links open the account screen without replacing the directory',(t)async{
  debugDefaultTargetPlatformOverride=TargetPlatform.iOS;
  addTearDown(()=>debugDefaultTargetPlatformOverride=null);
  t.view.physicalSize=const Size(440,1050);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  SharedPreferences.setMockInitialValues({});
  final session=ShopperSession(googleRequest:()async=>null,
    facebookRequest:(_)async=>null,appleRequest:(_)async=>null)..isReady=true;
  addTearDown(session.dispose);
  await t.pumpWidget(TeyzaAccountsApp(session:session,nativeMap:false,
    initialRoute:'teyza://open/business-registration/login?provider=apple',
    initialPoint:const LatLng(-29.8587,31.0218),requestSpacing:Duration.zero,
    loader:(_,__,___)async=>[],openWebsite:(_)async=>true));
  await t.pumpAndSettle();
  expect(find.text('Use the same Apple account you used on the registration website.'),findsOneWidget);
  expect(t.widget<OutlinedButton>(find.byKey(const ValueKey('directory-login-google'))).onPressed,isNull);
  final nav=t.state<NavigatorState>(find.byType(Navigator));
  nav.pop();await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('teyza-nearby-marketplace')),findsOneWidget);
  nav.pushNamed('/business-registration/login?provider=google');
  await t.pumpAndSettle();
  expect(find.text('Use the same Google account you used on the registration website.'),findsOneWidget);
  expect(t.widget<OutlinedButton>(find.byKey(const ValueKey('directory-login-google'))).onPressed,isNotNull);
  expect(find.text('Waiting for Approval'),findsNothing);
  nav.pop();await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('teyza-nearby-marketplace')),findsOneWidget);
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
  expect(find.text('Waiting for Approval'),findsNothing);
  await t.pumpWidget(const SizedBox.shrink());
 });

 testWidgets('Approved owner opens business workspace, growth carousel, and campaign estimates',(t)async{
 t.view.physicalSize=const Size(440,1050);t.view.devicePixelRatio=1;
 addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
 final session=PublicStatusSession();addTearDown(session.dispose);
 await t.pumpWidget(MaterialApp(home:DirectoryAccountPage(session:session,onSignup:()async{},statusLookup:(_)async=>DirectoryOwnerStatus.approved)));
 await t.pumpAndSettle();
 final manage=find.byKey(const ValueKey('directory-manage-business'));
 await t.ensureVisible(manage);await t.tap(manage);await t.pumpAndSettle();
 expect(find.text('My business'),findsOneWidget);
 await t.tap(find.text('Grow'));await t.pumpAndSettle();
 expect(find.text('Advertise on Teyza'),findsOneWidget);
 await t.tap(find.text('Sell'));await t.pumpAndSettle();
 expect(find.text('Sell on Teyza'),findsOneWidget);
 await t.tap(find.text('Explore selling'));await t.pumpAndSettle();
 expect(find.text('Activation not connected yet'),findsOneWidget);
 await t.tap(find.text('Ads'));await t.pumpAndSettle();
 expect(find.text('Estimated once-off total: R29'),findsOneWidget);
 await t.tap(find.text('Continuous'));await t.pumpAndSettle();
 expect(find.text('R29 per 7 days'),findsOneWidget);
 await t.tap(find.text('Profile'));await t.pumpAndSettle();
 expect(find.text('Business profile'),findsOneWidget);
 expect(find.text('Public map'),findsOneWidget);
 await t.pumpWidget(const SizedBox.shrink());
});
test('Approved business profile is parsed only for confirmed approval',()async{
 final session=PublicStatusSession();addTearDown(session.dispose);
 final data={'schema':1,'state':'approved','revision':3,'businessApproved':true,'membershipActive':true,'mapPublicationPending':true,
 'businessProfile':{'name':'Fixture shop','category':'spaza','businessType':'spaza_shop','address':'Verified address','area':'Area','city':'Durban','province':'KwaZulu-Natal','freeListingActive':true}};
 final client=MockClient((_)async=>http.Response(jsonEncode(data),200));addTearDown(client.close);
 final owner=await fetchDirectoryOwnerSnapshot(session,httpClient:client);
 expect(owner.profile?.name,'Fixture shop');expect(owner.mapPublicationPending,true);
 data['state']='pending_review';data['businessApproved']=false;data['membershipActive']=false;
 expect((await fetchDirectoryOwnerSnapshot(session,httpClient:client)).profile,isNull);
});


 testWidgets('Verified business search can open an address-only approved listing',(t)async{
  await t.pumpWidget(MaterialApp(home:VerifiedBusinessDirectoryPage(search:(q)async{
    expect(q,'Fixture shop');
    return const [VerifiedBusinessListing(name:'Fixture shop',address:'Verified address',city:'Durban',area:'Area',province:'KwaZulu-Natal',type:'spaza_shop',mapPending:true)];
  })));
  await t.enterText(find.byType(TextField),'Fixture shop');
  await t.tap(find.text('Search verified businesses'));await t.pumpAndSettle();
  await t.tap(find.widgetWithText(ListTile,'Fixture shop'));await t.pumpAndSettle();
  expect(find.text('Teyza Verified'),findsOneWidget);
  expect(find.text('Verified address'),findsOneWidget);
  expect(find.text('Business address verified. Map placement is awaiting verification.'),findsOneWidget);
 });
}
