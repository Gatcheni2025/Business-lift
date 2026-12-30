import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show MethodChannel;
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_accounts.dart';
import 'package:teyza_shopper/directory_location.dart';
import 'package:teyza_shopper/shopper_welcome.dart';
import 'package:teyza_shopper/teyza_referrals.dart';
import 'package:teyza_shopper/business_operations.dart';
import 'package:teyza_shopper/vps_commerce_api.dart';
import 'package:teyza_shopper/verified_business_directory.dart';
import 'package:teyza_shopper/public_discovery_card.dart';
import 'package:teyza_shopper/nearby_offer_sheet.dart';
import 'package:teyza_shopper/local_commerce.dart';
import 'package:teyza_shopper/local_market_categories.dart';
import 'package:teyza_shopper/shopper_discovery.dart' show OnlineShop;
import 'package:teyza_shopper/premium_product_tile.dart';
import 'package:teyza_shopper/local_sponsored_discovery.dart';
import 'package:teyza_shopper/nearby_marketplace.dart';
import 'package:teyza_shopper/shopper_home.dart' show Shop,Product;
import 'package:teyza_shopper/directory_owner_status.dart';
import 'package:teyza_shopper/owner_registration_documents.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'dart:convert';

class PublicStatusSession extends ShopperSession {
 PublicStatusSession(){isReady=true;userId='fixture-uid';idToken='fixture-token';}
 @override Future<String> freshIdToken() async=>'fixture-token';
}


class FixtureBusinessOperationsApi extends BusinessOperationsApi {
 FixtureBusinessOperationsApi(super.session,super.registrationId);
 int posts=0;
 Map<String,dynamic> preferences={'cashAccepted':false,'onlinePaymentRequested':false,'pickupEnabled':false,'deliveryEnabled':false,'deliveryFeeCents':0,'deliveryRadiusKm':0,'orderEmails':true,'orderAlerts':true,'chatAlerts':true,'popupAlerts':true};
 BusinessOperationsSnapshot snapshot()=>BusinessOperationsSnapshot(registrationId,posts,Map<String,dynamic>.unmodifiable(preferences));
 @override Future<BusinessOperationsSnapshot> read() async=>snapshot();
 @override Future<BusinessOperationsSnapshot> save(int revision,Map<String,dynamic> value)async{
  expect(revision,posts);expect(validBusinessPreferences(value),true);
  posts++;preferences=Map<String,dynamic>.from(value);return snapshot();
 }
}

void main(){
 test('Owner document retrieval rejects mismatched business and uses authenticated no-store request',()async{
  final session=PublicStatusSession();addTearDown(session.dispose);
  const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  var responseId=id;
  final client=MockClient((request)async{
    expect(request.url.toString(),publicFinalStatusUrl);
    expect(request.method,'GET');expect(request.headers['authorization'],'Bearer fixture-token');
    expect(request.headers['x-teyza-owner-document'],'list');
    expect(request.headers['cache-control'],'no-store');
    return http.Response(jsonEncode({'schema':1,'registrationId':responseId,'documents':[{'slot':'legal','kind':'company_registration','available':true}]}),200);
  });addTearDown(client.close);
  expect((await readOwnerRegistrationDocument(session,id,'list',client:client))['documents'],hasLength(1));
  responseId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await expectLater(readOwnerRegistrationDocument(session,id,'list',client:client),throwsStateError);
 });

 test('Owner GPS review uses the authenticated shop and validates the receipt',()async{
  final session=PublicStatusSession();addTearDown(session.dispose);
  const business='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const capture={'latitude':-29.8,'longitude':31.0,'accuracyM':15,'capturedAt':1790000000000,'onSite':true,'publicationConsent':true};
  var responseBusiness=business;
  final client=MockClient((request)async{
    expect(request.url.toString(),'https://teyza.co.za/api/commerce/v1/location');
    expect(request.headers['authorization'],'Bearer fixture-token');
    final body=jsonDecode(request.body);
    expect(body['business'],business);
    if(body['capture']!=null)expect(body['capture'],capture);
    return http.Response(jsonEncode({'ok':true,'registrationId':responseBusiness,'state':body['capture']==null?'capture_required':'pending_review'}),200);
  });
  addTearDown(client.close);
  expect(await ownerMapReview(session,business,client:client),'capture_required');
  expect(await ownerMapReview(session,business,client:client,capture:capture),'pending_review');
  responseBusiness='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await expectLater(ownerMapReview(session,business,client:client),throwsStateError);
 });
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
  await t.pumpWidget(MaterialApp(home:DirectoryAccountPage(session:session,seller:true,onSignup:()async{},statusLookup:(_)async=>status)));
  await t.pumpAndSettle();
  expect(find.text('Business registration status unavailable'),findsOneWidget);
  expect(find.byKey(const ValueKey('seller-account-profile')),findsOneWidget);
  expect(find.text('Shopper rewards'),findsNothing);
  expect(find.byKey(const ValueKey('account-share-earn')),findsNothing);
  expect(find.byKey(const ValueKey('account-view-vouchers')),findsNothing);
  expect(find.byKey(const ValueKey('business-signup-website')),findsNothing);
  // The new voucher menu makes the account list longer. Exercise the
  // registration fallback on a real phone-sized, lazily built viewport.
  final scroll=find.byType(Scrollable).first;
  final checkWebsite=find.byKey(const ValueKey('directory-check-registration-website'));
  await t.scrollUntilVisible(checkWebsite,140,scrollable:scroll);
  await Scrollable.ensureVisible(t.element(checkWebsite),alignment:.5);
  await t.pumpAndSettle();
  expect(checkWebsite.hitTestable(),findsOneWidget);
  expect(t.widget<OutlinedButton>(checkWebsite).onPressed,isNotNull);
  expect(find.byKey(const ValueKey('business-signup-website')),findsNothing);
  t.state<ScrollableState>(scroll).position.jumpTo(0);
  await t.pumpAndSettle();
  status=DirectoryOwnerStatus.approved;
  t.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
  t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
  await t.pumpAndSettle();
  expect(find.text('Business approved'),findsOneWidget);
  expect(find.byKey(const ValueKey('business-signup-website')),findsNothing);
  await t.pumpWidget(const SizedBox.shrink());
 });
 test('Only eligible applications get known missing steps without duplicates',(){
   final data={'schema':1,'revision':2,'businessApproved':false,'membershipActive':false,'state':'needs_correction','missingChecks':['gps','id','other','id']};
   expect(ownerCheckHints(data),['Check your ID photo','Check your location at the business']);
   expect(ownerCheckHints({...data,'state':'rejected'}),isEmpty);
   expect(ownerCheckHints({...data,'businessApproved':true}),isEmpty);
 });
 testWidgets('Denied status is rechecked once without unlocking or starting a new registration',(t)async{
  final session=PublicStatusSession();addTearDown(session.dispose);
  var reads=0;
  await t.pumpWidget(MaterialApp(home:DirectoryAccountPage(session:session,provider:'google',seller:true,onSignup:()async=>fail('Unexpected signup'),snapshotLookup:(_)async{
    reads++;
    return const DirectoryOwnerSnapshot(DirectoryOwnerStatus.unavailable,diagnostic:'REG-HTTP-403');
  })));
  await t.pumpAndSettle();
  expect(reads,2);
  expect(find.textContaining('REG-HTTP'),findsNothing);
  expect(find.text('Check your business sign-in'),findsOneWidget);
  expect(find.byKey(const ValueKey('directory-manage-business')),findsNothing);
  expect(find.byKey(const ValueKey('business-signup-website')),findsNothing);
 });
 testWidgets('A submitted business sees Verification in progress and can refresh without re-registering',(t)async{
  t.view.physicalSize=const Size(440,1050);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final session=PublicStatusSession();addTearDown(session.dispose);
  var status=DirectoryOwnerStatus.pendingReview;
  await t.pumpWidget(MaterialApp(home:DirectoryAccountPage(session:session,provider:'google',onSignup:()async{},statusLookup:(_)async=>status)));
  await t.pumpAndSettle();
  expect(find.text('Verification in progress'),findsOneWidget);
  expect(find.byKey(const ValueKey('directory-manage-business')),findsNothing);
  expect(find.byKey(const ValueKey('business-signup-website')),findsNothing);
  expect(find.byKey(const ValueKey('directory-continue-shopper')),findsOneWidget);
  status=DirectoryOwnerStatus.approved;
  await t.tap(find.byKey(const ValueKey('directory-refresh-owner-status')));await t.pumpAndSettle();
  expect(find.text('Business approved'),findsOneWidget);expect(find.text('Verification in progress'),findsNothing);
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
  expect(find.byKey(const ValueKey('shopper-account-profile')),findsOneWidget);
  expect(find.byKey(const ValueKey('directory-owner-status')),findsNothing);
  final switcher=find.byKey(const ValueKey('directory-switch-seller'));
  await t.ensureVisible(switcher);await t.tap(switcher);await t.pumpAndSettle();
  expect(find.text('Your business is not registered'),findsOneWidget);
  expect(find.byKey(const ValueKey('seller-account-profile')),findsOneWidget);
  expect(find.byKey(const ValueKey('shopper-account-profile')),findsNothing);
  expect(find.byKey(const ValueKey('directory-continue-shopper')),findsOneWidget);
  final signup=find.byKey(const ValueKey('business-signup-website'));
  await t.ensureVisible(signup);await t.tap(signup);await t.pumpAndSettle();
  expect(signups,1);
  expect(find.text('Verification in progress'),findsNothing);
  await t.pumpWidget(const SizedBox.shrink());
 });
 testWidgets('Explicit shopper selection never loads or displays a seller account even for an approved owner',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final session=PublicStatusSession()..name='Shopper name'..email='shopper@example.invalid';
  addTearDown(session.dispose);
  session.useShopperWorkspace();
  var calls=0;
  Future<DirectoryOwnerSnapshot> lookup(ShopperSession _)async{
    calls++;return const DirectoryOwnerSnapshot(DirectoryOwnerStatus.approved);
  }
  await t.pumpWidget(MaterialApp(home:DirectoryAccountPage(session:session,onSignup:()async{},snapshotLookup:lookup)));
  await t.pumpAndSettle();
  expect(calls,0);
  expect(find.byKey(const ValueKey('shopper-account-profile')),findsOneWidget);
  expect(find.byKey(const ValueKey('seller-account-profile')),findsNothing);
  expect(find.byKey(const ValueKey('directory-owner-status')),findsNothing);
  final switcher=find.byKey(const ValueKey('directory-switch-seller'));
  await t.ensureVisible(switcher);await t.tap(switcher);await t.pumpAndSettle();
  expect(calls,1);
  expect(session.sellerWorkspace,true);
  expect(find.byKey(const ValueKey('shopper-account-profile')),findsNothing);
  expect(find.byKey(const ValueKey('seller-account-profile')),findsOneWidget);
  expect(find.byKey(const ValueKey('account-share-earn')),findsNothing);
  final back=find.byKey(const ValueKey('directory-continue-shopper'));
  await t.ensureVisible(back);await t.tap(back);await t.pumpAndSettle();
  expect(session.sellerWorkspace,false);
  expect(find.byKey(const ValueKey('shopper-account-profile')),findsOneWidget);
  expect(find.byKey(const ValueKey('seller-account-profile')),findsNothing);
  expect(t.takeException(),isNull);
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
  final signup=find.byKey(const ValueKey('business-signup-website'));
  expect(signup,findsNothing);
  final owner=find.byKey(const ValueKey('directory-business-intent'));
  await t.ensureVisible(owner);await t.tap(owner);await t.pumpAndSettle();
  final style=t.widget<FilledButton>(signup).style!;
  expect(style.backgroundColor?.resolve({}),Colors.black);
  expect(style.foregroundColor?.resolve({}),Colors.white);
  await t.ensureVisible(signup);
  await t.tap(find.byKey(const ValueKey('business-signup-website')));await t.pumpAndSettle();
  expect(opened.single.toString(),'https://teyza.co.za/business-registration-public.html');
  expect(find.text('Verification in progress'),findsNothing);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
 });
 testWidgets('Signed marketplace Buy and Sell preserve the actual map and seller account gate',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  SharedPreferences.setMockInitialValues({});
  final session=ShopperSession(googleRequest:()async=>null)..isReady=true;
  addTearDown(session.dispose);
  await t.pumpWidget(TeyzaAccountsApp(session:session,nativeMap:false,premiumShop:true,
    nativeSessionLookup:()async=>false,initialPoint:const LatLng(-29.8587,31.0218),
    supplierLoader:()async=>[],requestSpacing:Duration.zero,loader:(_,__,___)async=>[]));
  await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('nearby-radius-3')),findsOneWidget);
  expect(find.text('Buy'),findsOneWidget);
  await t.tap(find.byKey(const ValueKey('nav-shop')));await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('shop-nearby')),findsOneWidget);
  await t.tap(find.byKey(const ValueKey('nav-home')));await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('nearby-radius-3')),findsOneWidget);
  await t.tap(find.byKey(const ValueKey('nav-sell')));await t.pumpAndSettle();
  final account=t.widget<DirectoryAccountPage>(find.byType(DirectoryAccountPage));
  expect(account.seller,true);
  expect(find.byKey(const ValueKey('business-signup-website')),findsOneWidget);
  expect(session.userId,isNull);
  expect(session.sellerWorkspace,false);
  await t.binding.handlePopRoute();await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('nearby-radius-3')),findsOneWidget);
  expect(find.byKey(const ValueKey('nav-account')),findsOneWidget);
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
  expect(find.text('Verification in progress'),findsNothing);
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
  expect(find.text('Verification in progress'),findsNothing);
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
 expect(find.byKey(const ValueKey('owner-registration-profile-card')),findsOneWidget);
 expect(find.byKey(const ValueKey('business-share-earn')),findsNothing);
 await t.tap(find.text('Grow'));await t.pumpAndSettle();
 expect(find.byKey(const ValueKey('growth-sell-option')),findsOneWidget);
 expect(find.byKey(const ValueKey('growth-advertise-option')),findsOneWidget);
 expect(t.getTopLeft(find.byKey(const ValueKey('growth-sell-option'))).dy,lessThan(t.getTopLeft(find.byKey(const ValueKey('growth-advertise-option'))).dy));
 await t.tap(find.byKey(const ValueKey('growth-sell-option')));await t.pumpAndSettle();
 expect(find.byKey(const ValueKey('sell-now')),findsOneWidget);
 await t.tap(find.text('Home'));await t.pumpAndSettle();
 await t.tap(find.text('Grow'));await t.pumpAndSettle();
 await t.tap(find.byKey(const ValueKey('growth-advertise-option')));await t.pumpAndSettle();
 expect(find.text('Estimated once-off total: R29'),findsOneWidget);
 expect(find.byKey(const ValueKey('advertise-your-shop')),findsOneWidget);
 await t.tap(find.text('Continuous'));await t.pumpAndSettle();
 expect(find.text('R29 per 7 days'),findsOneWidget);
 await t.tap(find.text('Profile'));await t.pumpAndSettle();
 expect(find.text('Business profile'),findsOneWidget);
 expect(find.text('Public map'),findsOneWidget);
 await t.tap(find.text('Chat'));await t.pumpAndSettle();
 expect(find.text('Open customer inbox'),findsOneWidget);
 await t.tap(find.text('Orders'));await t.pumpAndSettle();
 expect(find.text('Order inbox not connected'),findsOneWidget);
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
  expect(find.byType(NearbyOfferSheet),findsOneWidget);
  expect(find.text('Business listing'),findsNothing);
  // The search result underneath the modal can display the same verified address.
  final profile=find.byKey(const ValueKey('nearby-offer-sheet'));
  final address=find.descendant(of:profile,matching:find.text('Verified address'));
  final scroll=find.descendant(of:profile,matching:find.byType(Scrollable)).first;
  await t.scrollUntilVisible(address,180,scrollable:scroll);await t.pumpAndSettle();
  expect(address,findsOneWidget);
  final pending=find.text('Business address verified. Map placement is awaiting verification.');
  await t.scrollUntilVisible(pending,100,scrollable:scroll);await t.pumpAndSettle();
  expect(pending,findsOneWidget);
 });

 test('Business preferences are bound to the approved registration and do not activate services',()async{
  final session=PublicStatusSession();addTearDown(session.dispose);
  const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  var calls=0;
  final p=<String,dynamic>{'cashAccepted':false,'onlinePaymentRequested':false,'pickupEnabled':false,'deliveryEnabled':false,'deliveryFeeCents':0,'deliveryRadiusKm':0,'orderEmails':true,'orderAlerts':true,'chatAlerts':true,'popupAlerts':true};
  final ready={for(final k in operationReadinessKeys)k:false};
  final client=MockClient((request)async{
    calls++;expect(request.url.toString(),ownerOperationsUrl);
    expect(request.headers['authorization'],'Bearer fixture-token');
    final saving=request.method=='POST';
    if(saving){
      final data=jsonDecode(request.body) as Map;
      expect(data.keys.toSet(),{'revision','preferences'});expect(data['revision'],0);
      p.addAll(Map<String,dynamic>.from(data['preferences'] as Map));
    }
    return http.Response(jsonEncode({'schema':1,'registrationId':id,'revision':saving?1:0,'preferences':p,'readiness':ready}),200);
  });addTearDown(client.close);
  final api=BusinessOperationsApi(session,id,client:client);
  final read=await api.read();expect(read.revision,0);expect(read.preferences['orderEmails'],true);
  final saved=await api.save(0,{...read.preferences,'cashAccepted':true,'onlinePaymentRequested':true});
  expect(saved.revision,1);expect(saved.preferences['cashAccepted'],true);
  expect(saved.preferences['onlinePaymentRequested'],true);expect(calls,2);
  expect(()=>BusinessOperationsSnapshot.parse({'schema':1,'registrationId':id,'revision':1,'preferences':p,'readiness':{...ready,'onlinePayments':true}},id),throwsFormatException);
  await expectLater(BusinessOperationsApi(session,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',client:client).read(),throwsFormatException);
 });
 testWidgets('Cash defaults to active while card requests remain unchanged', (t)async{
  t.view.physicalSize=const Size(440,1000);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final session=PublicStatusSession();addTearDown(session.dispose);
  const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  // The HTTP contract is tested independently above. Inject a deterministic
  // service here so the widget clock does not wait on a mock stream timeout.
  final api=FixtureBusinessOperationsApi(session,id);
  await t.pumpWidget(MaterialApp(home:BusinessOperationsPage(session:session,registrationId:id,section:BusinessOperationsSection.payments,api:api)));
  await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('ops-cashAccepted')),findsOneWidget);
  expect(find.byType(SwitchListTile),findsNothing);
  expect(api.posts,1);expect(api.preferences['cashAccepted'],true);expect(api.preferences['onlinePaymentRequested'],false);
  expect(find.byKey(const ValueKey('ops-save')),findsNothing);
  expect(api.posts,1);expect(api.preferences['cashAccepted'],true);expect(api.preferences['onlinePaymentRequested'],false);
  await t.pumpWidget(const SizedBox.shrink());
 });

 testWidgets('Main search finds an address-only verified profile', (t)async{
  t.view.physicalSize=const Size(440,1050);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  SharedPreferences.setMockInitialValues({});
  final session=PublicStatusSession();addTearDown(session.dispose);
  final queries=<String>[];
  await t.pumpWidget(TeyzaAccountsApp(session:session,nativeMap:false,initialPoint:const LatLng(-29.8587,31.0218),requestSpacing:Duration.zero,
    loader:(_,__,___)async=>[],verifiedSearch:(q)async{
      queries.add(q);return const [VerifiedBusinessListing(id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',name:'Address-only salon',address:'Verified address',city:'Durban',area:'Avoca Hills',province:'KwaZulu-Natal',type:'salon',mapPending:true)];
    }));
  await t.pumpAndSettle();
  await t.enterText(find.byKey(const ValueKey('nearby-business-search')),'Address-only salon');
  await t.pump();await t.pump(const Duration(milliseconds:400));await t.pumpAndSettle();
  expect(queries,['Address-only salon']);expect(find.text('Verified business matches'),findsNothing);
  expect(find.byType(PublicDiscoveryCard),findsWidgets);
  final contact=t.widget<FilledButton>(find.byKey(const ValueKey('business-card-chat')).first);
  expect(contact.onPressed,isNotNull);
  // The card opens the full profile; telephone contact is retained there,
  // without exposing unpublished numbers or enabling unverified contact.
  expect(find.byTooltip('Phone'),findsNothing);
  final view=find.byKey(const ValueKey('business-card-view'));
  expect(view,findsOneWidget);
  await t.ensureVisible(view);await t.pumpAndSettle();
  await t.tap(view.hitTestable());await t.pumpAndSettle();
  expect(find.byType(NearbyOfferSheet),findsOneWidget);
  final call=find.byKey(const ValueKey('nearby-profile-call'));
  await t.ensureVisible(call);await t.pumpAndSettle();
  expect(call.hitTestable(),findsOneWidget);
  await t.tap(call.hitTestable());await t.pumpAndSettle();
  expect(find.text('This business has not published a verified contact number yet.'),findsOneWidget);
  await t.tap(find.text('OK'));await t.pumpAndSettle();
  await t.showKeyboard(find.byKey(const ValueKey('nearby-business-search')));
  await t.testTextInput.receiveAction(TextInputAction.search);await t.pumpAndSettle();
  expect(find.text('Verified businesses'),findsOneWidget);
  await t.tap(find.widgetWithText(ListTile,'Address-only salon').last);await t.pumpAndSettle();
  expect(find.byType(NearbyOfferSheet),findsOneWidget);expect(find.text('Business listing'),findsNothing);
  final profile=find.byKey(const ValueKey('nearby-offer-sheet'));
  final address=find.descendant(of:profile,matching:find.text('Verified address'));
  expect(address,findsOneWidget);
  await t.pumpWidget(const SizedBox.shrink());
 });
 testWidgets('Locality-based profiles are shown without fake map coordinates',(t)async{
  final queries=<String>[];
  await t.pumpWidget(MaterialApp(home:Scaffold(body:VerifiedBusinessResultsPanel(query:'',areas:const ['Avoca Hills','Durban'],search:(q)async{
    queries.add(q);return const [VerifiedBusinessListing(id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',name:'Address-only salon',address:'Verified address',city:'Durban',area:'Avoca Hills',province:'KwaZulu-Natal',type:'salon',mapPending:true)];
  },onViewAll:(_){}))));
  await t.pump(const Duration(milliseconds:400));await t.pumpAndSettle();
  expect(queries,['Avoca Hills','Durban']);expect(find.text('Address-only salon'),findsOneWidget);
  expect(find.text('Verified businesses in your area'),findsOneWidget);
  await t.pumpWidget(const SizedBox.shrink());
 });
 testWidgets('Approved owner sees business name before opening workspace',(t)async{
  t.view.physicalSize=const Size(440,1050);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final session=PublicStatusSession();addTearDown(session.dispose);
  const profile=ApprovedBusinessProfile(name:'Address-only salon',category:'retail',businessType:'salon',address:'Verified address',area:'Avoca Hills',city:'Durban',province:'KwaZulu-Natal',freeListingActive:true);
  await t.pumpWidget(MaterialApp(home:DirectoryAccountPage(session:session,onSignup:()async{},snapshotLookup:(_)async=>const DirectoryOwnerSnapshot(DirectoryOwnerStatus.approved,membershipActive:true,mapPublicationPending:true,profile:profile))));
  await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('approved-business-name')),findsOneWidget);
  final manage=find.byKey(const ValueKey('directory-manage-business'));
  await t.ensureVisible(manage);await t.tap(manage);await t.pumpAndSettle();
  expect(find.text('Address-only salon'),findsOneWidget);
  await t.pumpWidget(const SizedBox.shrink());
 });

 test('Public listing contact and payment metadata is explicitly declared',(){
  final data=PublicCardDetails.parse({'cashAccepted':true,'onlinePaymentsAccepted':false,
    'publicPhone':'+27820000001','publicWhatsApp':'+27820000002','logoUrl':'https://teyza.co.za/public-business-logos/logo.png'});
  expect(data.paymentLabel,'Cash only');expect(data.phone,'+27820000001');
  expect(data.whatsapp,'+27820000002');expect(data.logoUrl,isNotEmpty);
  final private=PublicCardDetails.parse({'publicPhone':'private@example.invalid','publicWhatsApp':'https://example.invalid','logoUrl':'https://example.invalid/logo.png','onlinePaymentRequested':true});
  expect(private.phone,isEmpty);expect(private.whatsapp,isEmpty);expect(private.logoUrl,isEmpty);expect(private.onlinePaymentsAccepted,false);
 });
 testWidgets('Unified public business card displays verified mark, real payment and contact state',(t)async{
  var opened=0,called=0,chatted=0;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:PublicDiscoveryCard(name:'Fixture shop',description:'Groceries',location:'Durban',
    verified:true,shopEnabled:true,rating:4.5,ratingCount:3,details:const PublicCardDetails(cashAccepted:true),onOpen:()=>opened++,onCall:()=>called++,onChat:()=>chatted++))));
  expect(find.byTooltip('Teyza Verified'),findsOneWidget);
  expect(find.text('4.5 (3)'),findsOneWidget);expect(find.text('Cash only'),findsOneWidget);
  await t.tap(find.text('Shop here'));await t.tap(find.byTooltip('Call'));await t.tap(find.byTooltip('Chat'));
  expect([opened,called,chatted],[1,1,1]);
 });

 test('Verified listings are a stable priority group, including address-only businesses',(){
  NearbyMapBusiness row(String id,bool verified)=>NearbyMapBusiness(id:id,name:id,category:'spaza',
   description:'Shop',point:const LatLng(-29.74,30.99),verified:verified,onProfile:(){},onDirections:(){});
  final a=row('ordinary',false),b=row('verified mapped',true),c=row('ordinary 2',false);
  const d=VerifiedBusinessListing(id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',name:'Approved address listing',address:'Verified address',city:'Durban',area:'Avoca Hills',province:'KwaZulu-Natal',type:'salon',mapPending:true);
  expect(verifiedBusinessPriority([a,b,c,d]),[b,d,a,c]);
 });
 test('Sponsored carousel accepts only current server-published advertisements',(){
  final now=DateTime(2026,12,8);
  final eligible={'id':'valid','shopId':'merchant','title':'Approved offer','sponsored':true,
   'endsAt':now.millisecondsSinceEpoch+1000,'imageUrl':'https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaMobile?shopperAdPhoto=valid'};
  expect(eligibleDiscoveryAds([eligible,{...eligible,'sponsored':false},{...eligible,'endsAt':0},{...eligible,'imageUrl':'https://example.invalid/ad.png'}],now),[eligible]);
 });
 test('Local catalogue includes only nearby orderable, priced and available stock',(){
  const point=LatLng(-29.74,30.99);
  const stock=Product('headphones','Headphones','Electronics','',1500,4);
  const unavailable=Product('empty','No stock','Electronics','',1500,0,inStock:false);
  const shop=Shop('merchant','Verified shop','Durban','','',true,false,[stock,unavailable],latitude:-29.74,longitude:30.99,shopCategory:'variety',vpsCommerce:true,identityVerified:true);
  const distant=Shop('far','Far shop','Durban','','',true,false,[stock],latitude:-29.90,longitude:30.99,shopCategory:'variety',vpsCommerce:true,identityVerified:true);
  const unverified=Shop('ordinary','Unverified','Durban','','',true,false,[stock],latitude:-29.74,longitude:30.99,shopCategory:'variety',vpsCommerce:true);
  const noOrders=Shop('paused','Paused','Durban','','',true,false,[stock],latitude:-29.74,longitude:30.99,shopCategory:'variety',vpsCommerce:true,identityVerified:true,onlineOrdersReady:false);
  final entries=localSaleableProducts([shop,distant,unverified,noOrders],point,3);
  expect(entries.map((x)=>x.product.id),['headphones']);
 });
 testWidgets('Shopper plus opens local products and shows exact empty message',(t)async{
  t.view.physicalSize=const Size(440,1050);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  SharedPreferences.setMockInitialValues({});
  final session=PublicStatusSession();addTearDown(session.dispose);
  await t.pumpWidget(TeyzaAccountsApp(session:session,nativeMap:false,initialPoint:const LatLng(-29.74,30.99),requestSpacing:Duration.zero,loader:(_,__,___)async=>[],localCatalogueLoader:()async=>[]));
  await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('nav-cart')),findsNothing);
  expect(find.byKey(const ValueKey('home-floating-basket')),findsNothing);
  await t.tap(find.byKey(const ValueKey('nav-grow')));await t.pumpAndSettle();
  expect(find.text('Products near you'),findsOneWidget);
  expect(find.text('No products on sale near you'),findsOneWidget);
  expect(find.text('Grow on Teyza'),findsNothing);
  await t.pumpWidget(const SizedBox.shrink());
 });
 test('Non-grocery stock from a spaza stays out of shopping',(){
  const shop=Shop('merchant','Corner store','Durban','','',true,false,[
   Product('lamp','Lamp','Homeware','',1500,4)],
   latitude:-29.74,longitude:30.99,identityVerified:true,shopCategory:'spaza');
  expect(localSaleableProducts([shop],const LatLng(-29.74,30.99),3),isEmpty);
 });
 testWidgets('Premium local catalogue never inserts examples on refresh and keeps them out of the basket',(t)async{
  t.view.physicalSize=const Size(440,1050);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final session=PublicStatusSession();addTearDown(session.dispose);
  final basket=LocalCommerceBasket(session);addTearDown(basket.dispose);
  const headphones=Product('headphones','Headphones','Electronics','',1500,4);
  const cable=Product('cable','Cable','Electronics','',2400,3);
  var stock=<Product>[headphones];
  Shop merchant()=>Shop('merchant','Verified shop','Durban','','',true,false,stock,
    latitude:-29.74,longitude:30.99,shopCategory:'variety',vpsCommerce:true,identityVerified:true);
  Widget page({String? merchantId})=>MaterialApp(home:LocalCommercePage(
    point:const LatLng(-29.74,30.99),radiusKm:3,area:'Durban',session:session,basket:basket,
    onSignIn:()async=>false,loader:()async=>[merchant()],merchantId:merchantId));
  await t.pumpWidget(page());await t.pumpAndSettle();
  await t.tap(find.byKey(const ValueKey('market-tile-Electronics & appliances')));await t.pumpAndSettle();
  final grid=find.byKey(const ValueKey('local-grid-Electronics'));
  expect(t.widget<PremiumProductGrid>(grid).children.map((w)=>w.key),[
   const ValueKey('local-product-merchant-headphones')]);
  expect(find.byKey(const ValueKey('local-example-buy-Free-range eggs')),findsNothing);
  expect(basket.count,0);
  stock=[headphones,cable];
  await t.tap(find.byTooltip('Refresh products'));await t.pumpAndSettle();
  expect(t.widget<PremiumProductGrid>(grid).children.map((w)=>w.key),[
   const ValueKey('local-product-merchant-cable'),const ValueKey('local-product-merchant-headphones')]);
  expect(find.byKey(const ValueKey('local-example-buy-Free-range eggs')),findsNothing);
  expect(basket.count,0);
  await t.pumpWidget(const SizedBox.shrink());
  await t.pumpWidget(page(merchantId:'merchant'));await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('local-example-disclosure')),findsNothing);
  expect(find.byKey(const ValueKey('catalogue-category-Pantry')),findsNothing);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
 });
 testWidgets('Local Buy updates the shared basket and opens the verified checkout',(t)async{
  t.view.physicalSize=const Size(440,1100);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final session=PublicStatusSession();addTearDown(session.dispose);
  final basket=LocalCommerceBasket(session);addTearDown(basket.dispose);
  const stock=Product('headphones','Headphones','Electronics','',1500,4);
  const shop=Shop('merchant','Verified shop','Durban','','',true,false,[stock],latitude:-29.74,longitude:30.99,shopCategory:'variety',vpsCommerce:true,identityVerified:true);
  var count=0;
  await t.pumpWidget(MaterialApp(home:LocalCommercePage(point:const LatLng(-29.74,30.99),radiusKm:3,area:'Durban',session:session,basket:basket,
    onSignIn:()async=>false,loader:()async=>[shop],checkoutOpener:(_,merchant,items)async{
      count++;expect(merchant.id,'merchant');expect(items.single['quantity'],1);expect(items.single['priceCents'],1500);return false;
    })));
  await t.pumpAndSettle();
  final buy=find.byKey(const ValueKey('local-buy-merchant-headphones'));
  await t.scrollUntilVisible(buy,160,scrollable:find.byType(Scrollable).first);await t.pumpAndSettle();
  await Scrollable.ensureVisible(t.element(buy),alignment:.5);await t.pumpAndSettle();
  expect(buy.hitTestable(),findsOneWidget);
  expect(t.widget<IconButton>(buy).onPressed,isNotNull);
  await t.tap(buy.hitTestable());await t.pumpAndSettle();
  expect(basket.count,1);expect(basket.total,1500);
  expect(find.byKey(const ValueKey('local-basket-checkout')),findsNothing);
  await t.tap(find.byKey(const ValueKey('local-cart-open')));await t.pumpAndSettle();
  await t.ensureVisible(find.byKey(const ValueKey('local-basket-checkout')));
  await t.tap(find.byKey(const ValueKey('local-basket-checkout')));await t.pumpAndSettle();
  expect(count,1);expect(basket.count,1);
  await t.pumpWidget(const SizedBox.shrink());
 });
 testWidgets('Approved account opens seller profile first and dashboard on explicit action',(t)async{
  t.view.physicalSize=const Size(440,1050);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  SharedPreferences.setMockInitialValues({});
  final session=PublicStatusSession();addTearDown(session.dispose);
  const profile=ApprovedBusinessProfile(name:'Approved fixture',category:'retail',businessType:'salon',address:'Verified address',area:'Avoca Hills',city:'Durban',province:'KwaZulu-Natal',freeListingActive:true);
  await t.pumpWidget(TeyzaAccountsApp(session:session,nativeMap:false,initialPoint:const LatLng(-29.74,30.99),requestSpacing:Duration.zero,
   loader:(_,__,___)async=>[],ownerLookup:(_)async=>const DirectoryOwnerSnapshot(DirectoryOwnerStatus.approved,membershipActive:true,profile:profile)));
  await t.pumpAndSettle();
  await t.tap(find.byKey(const ValueKey('directory-header-login')));await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('seller-account-profile')),findsOneWidget);
  expect(find.text('Approved fixture'),findsOneWidget);
  expect(find.byKey(const ValueKey('shopper-account-profile')),findsNothing);
  expect(find.text('My business'),findsNothing);
  final manage=find.byKey(const ValueKey('directory-manage-business'));
  await t.ensureVisible(manage);await t.tap(manage);await t.pumpAndSettle();
  expect(find.text('My business'),findsOneWidget);
  expect(find.text('Grow'),findsOneWidget);
  await t.pumpWidget(const SizedBox.shrink());
 });
 test('Market categories remain stable and legacy types map to the correct destinations',(){
  expect(shoppingMarketCategories.length,14);
  expect(shoppingMarketCategories.map((g)=>g.label),isNot(contains('Groceries')));
  expect(serviceMarketCategories.length,31);
  expect(localShoppingGroup('Dairy & Eggs'),'Groceries');
  expect(localShoppingGroup('Clothes'),'Clothing & fashion');
  expect(localShoppingGroup('Fashion & accessories'),'Clothing & fashion');
  expect(localShoppingGroup('Household'),'Homeware & furniture');
  expect(localShoppingGroup('Electronics'),'Electronics & appliances');
  expect(localServiceGroup('Other service',name:'Roof waterproofing'),'Roofing & waterproofing');
  expect(localServiceGroup('Electrical',name:'Replace circuit breaker'),'Electrical');
  String? group(bool services,String type,String name,List<String> types)=>localDirectoryMarketGroup(
    services:services,shopCategory:'variety',businessType:type,types:types,name:name);
  expect(group(true,'plumber','Example company',[]),'Plumbing');
  expect(group(true,'electrician','Example company',[]),'Electrical');
  expect(group(true,'building','Example company',[]),'Building & construction');
  expect(group(true,'','Local plumber',['plumber']),'Plumbing');
  expect(group(true,'clothing_shop','Fashion shop',[]),isNull);
  expect(group(false,'clothing_shop','Fashion shop',[]),'Clothing & fashion');
  expect(group(false,'','Neighbourhood Pharmacy',['pharmacy']),'Health & pharmacy');
  expect(group(false,'plumber','Example company',[]),isNull);
 });
 testWidgets('Services category shows matching local directory providers and published price guides only',(t)async{
  t.view.physicalSize=const Size(440,1300);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final session=PublicStatusSession();addTearDown(session.dispose);
  final basket=LocalCommerceBasket(session);addTearDown(basket.dispose);
  const plumber=OnlineShop('local-plumber','Independent plumber','Durban','Local street','fixture','overture_maps','',-29.74,30.99,shopCategory:'variety',types:['plumber']);
  const electrician=OnlineShop('local-electrician','Independent electrician','Durban','Other street','fixture','overture_maps','',-29.74,30.99,shopCategory:'variety',types:['electrician']);
  const distant=OnlineShop('distant','Distant plumber','Durban','Far away','fixture','overture_maps','',-29.2,30.99,shopCategory:'variety',types:['plumber']);
  const merchant=Shop('service-provider','Verified service provider','Durban','','',false,false,[],
   identityVerified:true,latitude:-29.74,longitude:30.99,shopCategory:'variety',serviceHighlights:[
    {'kind':'service','name':'Repair leaking tap','type':'Plumbing','priceCents':45000},
    {'kind':'service','name':'Replace circuit breaker','type':'Electrical','priceCents':65000},
    {'kind':'product','name':'Plumbing supplies','type':'Plumbing','priceCents':50000},
   ]);
  final queries=<String>[];
  await t.pumpWidget(MaterialApp(home:LocalCommercePage(point:const LatLng(-29.74,30.99),radiusKm:3,area:'Durban',
    session:session,basket:basket,onSignIn:()async=>false,loader:()async=>[merchant],
    directoryLoader:(_,kind,__,query)async{queries.add(query);return kind=='variety'?[plumber,electrician,distant]:[];})));
  await t.pumpAndSettle();
  await t.tap(find.text('Services'));await t.pumpAndSettle();
  final plumbing=find.byKey(const ValueKey('market-tile-Plumbing'));
  await t.ensureVisible(plumbing);await t.tap(plumbing);await t.pumpAndSettle();
  expect(queries,contains('plumb'));
  expect(find.text('Repair leaking tap'),findsOneWidget);
  expect(find.textContaining('Price guide: R450.00'),findsOneWidget);
  expect(find.text('Replace circuit breaker'),findsNothing);
  expect(find.text('Plumbing supplies'),findsNothing);
  final provider=find.byKey(const ValueKey('local-directory-local-plumber'));
  expect(provider,findsOneWidget);
  expect(find.byKey(const ValueKey('local-directory-local-electrician')),findsNothing);
  expect(find.byKey(const ValueKey('local-directory-distant')),findsNothing);
  expect(find.text('Fresh & Clean Laundry'),findsNothing);
  expect(find.descendant(of:provider,matching:find.text('Price not published')),findsOneWidget);
  final chat=find.descendant(of:provider,matching:find.byTooltip('Chat'));
  await t.ensureVisible(chat);await t.pumpAndSettle();await t.tap(chat);await t.pumpAndSettle();
  expect(find.text('Not yet verified by Teyza'),findsOneWidget);
  await t.tap(find.text('OK'));await t.pumpAndSettle();
  expect(basket.count,0);expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
 });
 testWidgets('Shopping categories remain present and clothing filters out grocery stock and examples',(t)async{
  t.view.physicalSize=const Size(440,1100);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final session=PublicStatusSession();addTearDown(session.dispose);
  final basket=LocalCommerceBasket(session);addTearDown(basket.dispose);
  const shirt=Product('shirt','Cotton shirt','Clothing','',12500,4);
  const milk=Product('milk','Milk','Dairy','',1500,4);
  const shop=Shop('merchant','Local retailer','Durban','','',true,false,[shirt,milk],shopCategory:'variety',vpsCommerce:true,
   latitude:-29.74,longitude:30.99,identityVerified:true);
  await t.pumpWidget(MaterialApp(home:LocalCommercePage(point:const LatLng(-29.74,30.99),radiusKm:3,area:'Durban',
   session:session,basket:basket,onSignIn:()async=>false,loader:()async=>[shop])));
  await t.pumpAndSettle();
  final seeAll=find.byKey(const ValueKey('market-all-categories'));
  await t.ensureVisible(seeAll);await t.tap(seeAll);await t.pumpAndSettle();
  expect(find.text('All shopping categories'),findsOneWidget);
  final clothing=find.byKey(const ValueKey('all-market-category-Clothing & fashion'));
  await t.ensureVisible(clothing);await t.tap(clothing);await t.pumpAndSettle();
  expect(find.byKey(const ValueKey('local-product-merchant-shirt')),findsOneWidget);
  expect(find.byKey(const ValueKey('local-product-merchant-milk')),findsNothing);
  expect(find.byKey(const ValueKey('local-example-disclosure')),findsNothing);
  expect(find.text('R125.00'),findsOneWidget);
  expect(basket.count,0);expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
 });

  testWidgets('First launch welcomes guests once, allows cancelled login and keeps browsing free', (t) async {
    SharedPreferences.setMockInitialValues({});
    const channel = MethodChannel('za.co.teyza/referral-install');
    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      expect(call.method, 'read');
      return null;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    final s = ShopperSession()..isReady = true;
    addTearDown(s.dispose);
    t.view.physicalSize = const Size(320, 568);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    Widget app() => TeyzaAccountsApp(
      session: s, nativeMap: false, initialRoute: '/', showLaunchIntro: true,
      initialPoint: const LatLng(-29.74, 30.99),
      requestSpacing: Duration.zero, loader: (_, _, _) async => [],
    );
    await t.pumpWidget(app());
    await t.pumpAndSettle();
    expect(find.text('Thank you for selecting Teyza!'), findsOneWidget);
    expect(find.text('Shop online'), findsOneWidget);
    expect(find.text('Talk to local businesses'), findsOneWidget);
    expect(find.text('Grow your business'), findsOneWidget);
    expect(find.text('Confirm your location'), findsNothing);
    expect(find.byType(ReferralChallengePage), findsNothing);
    expect(find.byKey(const ValueKey('welcome-share')),findsNothing);
    final explore = find.byKey(const ValueKey('welcome-explore'));
    await t.ensureVisible(explore);
    await t.pumpAndSettle();
    t.view.physicalSize = const Size(390, 844);
    await t.pumpAndSettle();
    await t.tap(explore);
    await t.pumpAndSettle();
    expect(find.byType(ShopperWelcome), findsNothing);
    expect(find.byKey(const ValueKey('directory-header-login')), findsOneWidget);
    expect(s.userId, isNull);
    await t.pumpWidget(const SizedBox.shrink());
    await t.pumpWidget(app());
    await t.pump(const Duration(seconds: 4));
    await t.pumpAndSettle();
    expect(find.byType(ShopperWelcome), findsNothing);
    expect(t.takeException(), isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Personal link opens a single welcome before location, even on an existing install', (t) async {
    SharedPreferences.setMockInitialValues({
      directoryLocationKey: const DirectoryLocation(LatLng(-29.74, 30.99), 'Durban').encode(),
    });
    expect(await needsShopperWelcome(), isFalse);
    final s = ShopperSession()..isReady = true;
    addTearDown(s.dispose);
    final code = List.filled(32, 'c').join();
    await t.pumpWidget(TeyzaAccountsApp(
      session: s, nativeMap: false, initialRoute: '/i/$code', showLaunchIntro: true,
      initialPoint: const LatLng(-29.74, 30.99),
      requestSpacing: Duration.zero, loader: (_, _, _) async => [],
    ));
    await t.pumpAndSettle();
    expect(t.widget<ShopperWelcome>(find.byType(ShopperWelcome)).invitation, code);
    expect(find.text('Sign in to Teyza'), findsOneWidget);
    expect(find.byKey(const ValueKey('directory-header-login'), skipOffstage: false), findsNothing);
    await t.binding.handlePopRoute();
    await t.pumpAndSettle();
    expect(find.byType(ShopperWelcome), findsNothing);
    expect(find.byKey(const ValueKey('directory-header-login')), findsOneWidget);
    expect(t.takeException(), isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('An explicit invitation arriving during first launch replaces the welcome and survives guest browsing', (t) async {
    SharedPreferences.setMockInitialValues({});
    const channel = MethodChannel('za.co.teyza/referral-install');
    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async => null);
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    final s = ShopperSession()..isReady = true;
    addTearDown(s.dispose);
    final code = List.filled(32, 'b').join();
    await t.pumpWidget(TeyzaAccountsApp(
      session: s, nativeMap: false, initialRoute: '/', showLaunchIntro: true,
      initialPoint: const LatLng(-29.74, 30.99),
      requestSpacing: Duration.zero, loader: (_, _, _) async => [],
    ));
    await t.pumpAndSettle();
    final nav = Navigator.of(t.element(find.byType(ShopperWelcome)));
    nav.pushNamed('/i/$code');
    await t.pumpAndSettle();
    expect(find.byType(ShopperWelcome, skipOffstage: false), findsOneWidget);
    expect(t.widget<ShopperWelcome>(find.byType(ShopperWelcome)).invitation, code);
    final explore = find.byKey(const ValueKey('welcome-explore'));
    await t.ensureVisible(explore);
    await t.pumpAndSettle();
    await t.tap(explore);
    await t.pumpAndSettle();
    expect(find.byType(ShopperWelcome), findsNothing);
    final store = await SharedPreferences.getInstance();
    expect(store.getStringList('teyza.referral.incoming.v1')?.first, code);
    expect(s.userId, isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });
}
