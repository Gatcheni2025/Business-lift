import 'dart:ui' as ui;
import 'package:flutter/services.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/sample_storefront.dart';
import 'package:teyza_shopper/public_discovery_card.dart';
import 'package:teyza_shopper/nearby_marketplace.dart';
import 'package:teyza_shopper/shopper_discovery.dart';
import 'package:teyza_shopper/teyza_reward_promotions.dart';
import 'package:teyza_shopper/shopper_design.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
void main(){
 testWidgets('All bundled example photos decode and both storefronts are isolated',(t)async{
  await t.runAsync(()async{
   final atlas=await rootBundle.load('assets/images/sample-photos.webp');
   final codec=await ui.instantiateImageCodec(atlas.buffer.asUint8List(atlas.offsetInBytes,atlas.lengthInBytes));
   final frame=await codec.getNextFrame();expect(frame.image.width,288);expect(frame.image.height,108);frame.image.dispose();codec.dispose();
   for(final p in sampleStorefront.products){
    final data=await rootBundle.load('assets/images/essentials/'+p.asset);
    final c=await ui.instantiateImageCodec(data.buffer.asUint8List(data.offsetInBytes,data.lengthInBytes));
    final f=await c.getNextFrame();expect(f.image.width,greaterThan(0));f.image.dispose();c.dispose();
   }
  });
  expect(sampleStorefront.isDemoShowcase&&sampleLaundry.isDemoShowcase,isTrue);
 });
 testWidgets('Compact business rows have equal outer dimensions at normal text size',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  await t.pumpWidget(MaterialApp(home:Scaffold(body:ListView(children:[
    PublicDiscoveryCard(key:const ValueKey('first'),name:'Fixture shop',description:'Groceries',location:'0.5 km',verified:true,compact:true,onOpen:(){}),
    PublicDiscoveryCard(key:const ValueKey('second'),name:'Fixture laundry',description:'Laundry',location:'0.8 km',compact:true,onOpen:(){},onClaim:(){}),
  ]))));
  expect(t.getSize(find.byKey(const ValueKey('first'))).height,lessThan(190));
  expect(t.getSize(find.byKey(const ValueKey('second'))).height,lessThan(230));
  expect(find.text('Claim 12 months free →'),findsNothing);
  expect(find.text('View business'),findsNWidgets(2));
  expect(t.takeException(),isNull);
 });
 testWidgets('Compact shopper action opens business at normal and large text sizes',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  var claimed=0,opened=0;
  for(final scale in [1.0,1.6]){
   await t.pumpWidget(MaterialApp(home:MediaQuery(
    data:MediaQueryData(size:const Size(390,844),textScaler:TextScaler.linear(scale)),
    child:Scaffold(body:ListView(children:[
     PublicDiscoveryCard(name:'Fixture laundry',description:'Laundry and cleaning',location:'0.8 km',compact:true,onOpen:(){opened++;},onClaim:(){claimed++;}),
    ])))));
   await t.pumpAndSettle();
   final claim=find.widgetWithText(FilledButton,'View business');
   expect(t.getSize(claim).height,greaterThanOrEqualTo(48));
   expect(find.text('See example verified shop'),findsNothing);
   expect(find.text('Subject to eligibility, approval and voucher redemption.'),findsNothing);
   await t.tap(claim.hitTestable());await t.pumpAndSettle();
   expect(t.takeException(),isNull);
  }
  expect(claimed,0);expect(opened,2);
 });
 testWidgets('Home scrolls horizontally; illustrative cards and promotions do not change real counts or maps',(t)async{
  SharedPreferences.setMockInitialValues({});
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  const point=LatLng(-29.8587,31.0218);
  NearbyMapBusiness real(String id,double lat,bool verified)=>NearbyMapBusiness(
   id:id,name:'Real fixture '+id,category:'spaza',description:'Groceries',
   point:LatLng(lat,point.longitude),verified:verified,onProfile:(){},onDirections:(){});
  var signedIn=0;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:TeyzaNearbyMarketplace(
   origin:point,locationLabel:'Durban',premiumDiscovery:true,nativeMap:false,requestSpacing:Duration.zero,
   onChooseLocation:(){},onRegister:(){},
   loadDirectory:(_,__,___)async=><OnlineShop>[],
   compose:(_)=>[real('one',point.latitude+.001,true),real('two',point.latitude+.002,false)],
  ))));
  await t.pumpAndSettle();
  expect(t.widget<Text>(find.byKey(const ValueKey('nearby-results-title'))).data,'Nearby');
  expect(find.text('2 nearby'),findsNothing);
  expect(find.text('See a sample storefront'),findsNothing);
  final carousel=find.byKey(const ValueKey('explore-business-carousel'));
  expect(t.widget<ListView>(carousel).scrollDirection,Axis.horizontal);
  expect(t.getSize(carousel).height,244);
  final scroll=find.descendant(of:carousel,matching:find.byType(Scrollable)).first;
  Future<void> reveal(Finder card,Finder action)async{
   await t.scrollUntilVisible(card,250,scrollable:scroll);await t.pumpAndSettle();
   await t.ensureVisible(action);await t.pumpAndSettle();
   expect(action.hitTestable(),findsOneWidget);
  }
  expect(find.byKey(const ValueKey('teyza-reward-airtime')),findsNothing);
  final closeOffer=find.byKey(const ValueKey('close-teyza-reward-offer'));
  final demo=find.byKey(const ValueKey('illustrative-storefront-grocery'));
  // The next real business separates the two sample storefronts.
  final list=t.widget<ListView>(carousel);
  final delegate=list.childrenDelegate as SliverChildBuilderDelegate;
  final builder=delegate.builder;
  final ctx=t.element(carousel);
  Key? itemKey(int i){final item=builder(ctx,i) as SizedBox;return ((item.child as Align).child as SizedBox).child?.key;}
  expect(itemKey(1),const ValueKey('illustrative-storefront-grocery'));
  expect(itemKey(2),const ValueKey('explore-carousel-two'));
  expect(itemKey(3),const ValueKey('illustrative-storefront-laundry'));
  expect(find.byKey(const ValueKey('teyza-reward-referral')),findsNothing);
  expect(delegate.childCount,4);
  final demoAction=find.descendant(of:demo,matching:find.text('View business'));
  await reveal(demo,demoAction);
  expect(find.byKey(const ValueKey('nearby-marker-one')),findsOneWidget);
  expect(find.byKey(const ValueKey('nearby-marker-two')),findsOneWidget);
  expect(find.byKey(const ValueKey('nearby-marker-illustrative-storefront-grocery')),findsNothing);
  await t.tap(demoAction.hitTestable());
  await t.pumpAndSettle();expect(find.byType(SampleStorefrontPage),findsOneWidget);
  expect(find.text('Unverified'),findsOneWidget);
  expect(find.byKey(const ValueKey('demo-read-only-notice')),findsOneWidget);
  expect(t.takeException(),isNull);
  await t.pageBack();await t.pumpAndSettle();
  t.state<ScrollableState>(scroll).position.jumpTo(0);await t.pumpAndSettle();
  TeyzaRewardCard(offer:TeyzaRewardOffer.referral,onSignIn:()async{signedIn++;return true;},
   onOpenReferrals:(){}).showDetails(t.element(carousel));
  await t.pumpAndSettle();
  expect(find.text('Earn R50'),findsWidgets);
  expect(find.textContaining('Once Teyza verifies 10 new sign-ins'),findsOneWidget);
  expect(find.textContaining('View vouchers, tap Claim'),findsOneWidget);
  expect(find.widgetWithText(FilledButton,'Sign in'),findsNothing);
  expect(find.widgetWithText(FilledButton,'Earn now'),findsOneWidget);
  expect(find.byKey(const ValueKey('open-referral-dashboard')),findsOneWidget);
  expect(find.text('Prepare claim email'),findsNothing);
  final more=find.byKey(const ValueKey('teyza-more-promotions'));
  await t.ensureVisible(more);await t.pumpAndSettle();
  await t.tap(more.hitTestable());await t.pumpAndSettle();
  expect(find.text('R5 airtime or 1 GB of data'),findsWidgets);
  expect(find.text('Prepare claim email'),findsOneWidget);
  final signIn=find.widgetWithText(FilledButton,'Sign in');
  await t.ensureVisible(signIn);await t.pumpAndSettle();await t.tap(signIn.hitTestable());await t.pumpAndSettle();
  expect(signedIn,1);expect(find.text('Signed in'),findsOneWidget);
  expect(find.byKey(const ValueKey('open-referral-dashboard')),findsNothing);
  await t.ensureVisible(closeOffer);await t.pumpAndSettle();
  await t.tap(closeOffer.hitTestable());await t.pumpAndSettle();
  expect(closeOffer,findsNothing);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());
 });
 testWidgets('Laundry storefront retains its six view-only services',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  await t.pumpWidget(MaterialApp(home:SampleStorefrontPage(store:sampleLaundry,onRegister:(){})));
  await t.pumpAndSettle();
  expect(find.text('Fresh & Clean Laundry'),findsWidgets);
  expect(find.text('Unverified'),findsOneWidget);
  expect(find.text('Services'),findsOneWidget);
  expect(find.byIcon(Icons.add_circle),findsNothing);
  expect(find.text('Book preview'),findsNothing);
  expect(t.takeException(),isNull);
 });
 testWidgets('Both promotion cards fit the normal carousel and disclose the manual claim process',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  var signedIn=0;
  for(final width in [300.0,340.0]){
  for(final offer in TeyzaRewardOffer.values){
   await t.pumpWidget(MaterialApp(theme:TeyzaDesign.theme(),home:Scaffold(body:Align(alignment:Alignment.topCenter,
    child:SizedBox(width:width,height:184,child:TeyzaRewardCard(offer:offer,onSignIn:()async{signedIn++;return true;},onOpenReferrals:(){}))))));
   await t.pumpAndSettle();
   expect(t.takeException(),isNull);
   expect(find.text('TEYZA  •  PROMOTION'),findsOneWidget);
   if (!offer.isAirtime) {
     expect(find.text('Invite.Earn.Shop'), findsOneWidget);
     expect(find.text('Earn R50 when 10 new friends sign in through your link. Log in to claim.'), findsOneWidget);
   }
   await t.tap(find.text(offer.isAirtime?'See offer & sign in →':'Invite & Earn →').hitTestable());await t.pumpAndSettle();
   expect(find.textContaining('Rewards are not automatic'),findsOneWidget);
   if(!offer.isAirtime){
    final earn=find.byKey(const ValueKey('open-referral-dashboard'));
    expect(find.widgetWithText(FilledButton,'Sign in'),findsNothing);
    await t.ensureVisible(earn);await t.pumpAndSettle();
    expect(t.widget<FilledButton>(earn).onPressed,isNotNull);
    await t.tap(earn.hitTestable());await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('close-teyza-reward-offer')),findsNothing);
    expect(t.takeException(),isNull);
    continue;
   }
   final claim=find.widgetWithText(OutlinedButton,'Prepare claim email');
   expect(t.widget<OutlinedButton>(claim).onPressed,isNull);
   final signIn=find.widgetWithText(FilledButton,'Sign in');
   await t.ensureVisible(signIn);await t.pumpAndSettle();
   await t.tap(signIn.hitTestable());await t.pumpAndSettle();
   expect(t.widget<OutlinedButton>(claim).onPressed,isNotNull);
   final closeOffer=find.byKey(const ValueKey('close-teyza-reward-offer'));
    await t.ensureVisible(closeOffer);await t.pumpAndSettle();
    await t.tap(closeOffer.hitTestable());await t.pumpAndSettle();
    expect(closeOffer,findsNothing);
   expect(t.takeException(),isNull);
  }
  }
  expect(signedIn,4);
 });
 testWidgets('Compact unverified real business exposes contact icons without opening chat or calling',(t)async{
  var called=0;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:PublicDiscoveryCard(name:'Unverified shop',
   description:'Local retailer',location:'Durban',compact:true,onOpen:(){},onChat:(){called++;},onCall:(){called++;}))));
  for(final action in ['Chat','Call']){
   await t.tap(find.byTooltip(action));await t.pumpAndSettle();
   expect(find.text('Not yet verified by Teyza'),findsOneWidget);
   expect(called,0);
   await t.tap(find.text('OK'));await t.pumpAndSettle();
  }
  expect(find.text('View business'),findsOneWidget);expect(t.takeException(),isNull);
 });

 testWidgets('Earn now requires successful login before opening sharing',(t)async{
  var opened=0,logins=0;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:SizedBox(height:184,width:340,child:TeyzaRewardCard(
   offer:TeyzaRewardOffer.referral,onSignIn:()async{logins++;return logins==2;},onOpenReferrals:(){opened++;})))));
  await t.pumpAndSettle();await t.tap(find.text('Invite & Earn →'));await t.pumpAndSettle();
  final earn=find.byKey(const ValueKey('open-referral-dashboard'));
  await t.ensureVisible(earn);await t.pumpAndSettle();await t.tap(earn.hitTestable());await t.pumpAndSettle();
  expect(logins,1);expect(opened,0);expect(find.text('Sign in to start sharing.'),findsOneWidget);
  await t.ensureVisible(earn);await t.pumpAndSettle();await t.tap(earn.hitTestable());await t.pumpAndSettle();
  expect(logins,2);expect(opened,1);expect(earn,findsNothing);
 });

 test('Initials are deterministic when the business has no logo',(){
  expect(businessInitials('GreenLeaf Market'),'GM');
  expect(businessInitials('  Rivermere Ventures  '),'RV');
  expect(businessInitials('Teyza'),'T');
 });
 testWidgets('Illustrated business cards have genuine stars, aligned actions and verified-only chat',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  var opened=0,contacts=0,claims=0;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:ListView(children:[
   for(final verified in [true,false])PublicDiscoveryCard(key:ValueKey(verified),businessCard:true,compact:true,
    name:verified?'GreenLeaf Market':'Rivermere Ventures',description:'Local business',location:'Durban, KwaZulu-Natal',
    verified:verified,rating:verified?4.5:null,ratingCount:verified?12:0,onOpen:(){opened++;},onChat:(){contacts++;},onCall:(){contacts++;},onClaim:(){claims++;}),
  ]))));
  final approved=find.byKey(const ValueKey(true)),independent=find.byKey(const ValueKey(false));
  expect(t.getSize(approved),t.getSize(independent));
  expect(find.text('GM'),findsOneWidget);expect(find.text('RV'),findsOneWidget);
  expect(find.text('Available after verification'),findsOneWidget);
  final rated=find.descendant(of:approved,matching:find.byKey(const ValueKey('business-card-rating')));
  final unrated=find.descendant(of:independent,matching:find.byKey(const ValueKey('business-card-rating')));
  expect(find.descendant(of:rated,matching:find.byIcon(Icons.star_rounded)),findsNWidgets(4));
  expect(find.descendant(of:rated,matching:find.byIcon(Icons.star_half_rounded)),findsOneWidget);
  expect(find.descendant(of:unrated,matching:find.byIcon(Icons.star_border_rounded)),findsNWidgets(5));
  expect(find.byTooltip('No ratings yet'),findsOneWidget);
  expect(find.byTooltip('Rating 4.5 out of 5 (12 reviews)'),findsOneWidget);
  expect(find.text('Phone'),findsNothing);
  final active=find.descendant(of:approved,matching:find.byKey(const ValueKey('business-card-chat')));
  final inactive=find.descendant(of:independent,matching:find.byKey(const ValueKey('business-card-chat')));
  expect(t.widget<FilledButton>(active).onPressed,isNotNull);
  expect(t.widget<FilledButton>(inactive).onPressed,isNotNull);
  await t.tap(active);await t.pumpAndSettle();
  await t.tap(inactive);await t.pumpAndSettle();
  expect(find.text('Not online'),findsOneWidget);
  await t.tap(find.text('OK'));await t.pumpAndSettle();
  expect(contacts,1);
  for(final card in [approved,independent]){
   final view=find.descendant(of:card,matching:find.byKey(const ValueKey('business-card-view')));
   expect(find.descendant(of:view,matching:find.text('View business')),findsOneWidget);
   expect(t.widget<FilledButton>(view).onPressed,isNotNull);
   await t.ensureVisible(view);await t.pumpAndSettle();await t.tap(view.hitTestable());await t.pumpAndSettle();
  }
  expect(opened,2);expect(claims,0);expect(find.text('Claim my business'),findsNothing);expect(t.takeException(),isNull);
 });

}
