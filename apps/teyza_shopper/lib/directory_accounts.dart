import 'community_public_browse.dart' show communityPublicBrowseQa;
import 'community_trust.dart' show communitySession,TrustPage;
import 'community_evidence_page.dart' show communityOwnEvidenceQa;
import 'markets.dart';
import 'international_shop.dart';
import 'local_benefits.dart' show LocalBenefits;
import 'package:shared_preferences/shared_preferences.dart';
// Account-enabled public discovery experience, independent of the legacy
// commerce backend. Do not enable seller, payment or approval actions here.
import 'dart:async';
import 'package:flutter/material.dart';
import 'listing_chat.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import 'business_registration_link.dart';
import 'business_owner_workspace.dart';
import 'verified_business_directory.dart';
import 'directory_preview.dart';
import 'directory_owner_status.dart';
import 'nearby_marketplace.dart';
import 'shopper_auth.dart';
import 'agent_owner_login.dart';
import 'native_agent_owner.dart';
import 'native_agent_owner_page.dart';
import 'profile_pictures.dart';
import 'shopper_chat.dart' show ShopperConversation;
import 'shopper_design.dart';
import 'public_discovery_card.dart';
import 'shopper_splash.dart';
import 'shopper_welcome.dart';
import 'teyza_native_map.dart';
import 'local_commerce.dart';
import 'map_shopping.dart';
import 'local_benefits_api.dart';
import 'shopper_home.dart' show Shop,rand;
import 'local_sponsored_discovery.dart';
import 'shop_orders.dart';
import 'vps_commerce_api.dart';
import 'teyza_referrals.dart';
import 'shopper_discovery.dart' show findOnlineShops;
import 'supplier_storefront.dart';
import 'shop_deep_link.dart';
import 'vps_supplier_checkout.dart';
import 'vps_business_services.dart';
import 'community_items.dart';

Future<void> main()async{
  WidgetsFlutterBinding.ensureInitialized();
  configureTeyzaMapbox();
  await startMarkets();
  runApp(ValueListenableBuilder<String>(valueListenable:selectedMarket,builder:(_,code,child)=>canShop(code)
   ? const TeyzaAccountsApp(showLaunchIntro:true)
   : MaterialApp(key:ValueKey(code),theme:TeyzaDesign.theme(),debugShowCheckedModeBanner:false,initialRoute:"/",home:InternationalShop(code))));
}

class TeyzaAccountsApp extends StatefulWidget {
  final ShopperSession? session;
  final LatLng? initialPoint;
  final NearbyDirectoryLoader? loader;
  final bool nativeMap,showLaunchIntro;
  final bool premiumShop;
  final SupplierFeedLoader? supplierLoader;
  final Duration requestSpacing;
  final Future<bool> Function(Uri)? openWebsite;
  final String? initialRoute;
  final VerifiedBusinessSearch? verifiedSearch;
  final LocalCatalogueLoader? localCatalogueLoader;
  final LocalRequest? localRequest;
  final LocalSponsoredLoader? sponsoredLoader;
  final Future<DirectoryOwnerSnapshot> Function(ShopperSession)? ownerLookup;
  final Future<bool> Function()? nativeSessionLookup;
  final Widget Function(String role)? ownerEvidenceEntryBuilder;
  const TeyzaAccountsApp({super.key,this.session,this.initialPoint,this.loader,
    this.nativeMap=true,this.showLaunchIntro=false,this.premiumShop=const bool.fromEnvironment('TEYZA_PREMIUM_SHOP_151'),this.supplierLoader,this.requestSpacing=const Duration(milliseconds:850),
    this.openWebsite,this.initialRoute,this.verifiedSearch,this.localCatalogueLoader,this.localRequest,this.sponsoredLoader,this.ownerLookup,this.nativeSessionLookup,this.ownerEvidenceEntryBuilder});
  @override
  State<TeyzaAccountsApp> createState()=>_TeyzaAccountsAppState();
}
class _TeyzaAccountsAppState extends State<TeyzaAccountsApp> with WidgetsBindingObserver{
  bool checkingMembership=false;
  String? lastUid;
  void sessionChanged(){
    if(lastUid==session.userId)return;
    if(lastUid!=null)supplierStore?.clearSaved();
    lastUid=session.userId;
    if(lastUid!=null)unawaited(checkMembership());
  }
  @override void didChangeAppLifecycleState(AppLifecycleState state){
    if(state==AppLifecycleState.resumed&&widget.session==null){unawaited(checkMembership());final store=supplierStore;if(store!=null)unawaited(store.refresh());}
  }
  @override Future<bool> didPushRouteInformation(RouteInformation information) async {
    // WidgetsApp converts incoming platform URIs into relative named routes;
    // validate the original Shop URI before it can discard its authority.
    // Other native links continue to the existing WidgetsApp route handler.
    if(information.uri.path!='/shop')return false;
    final link=ShopDeepLink.parse(information.uri.toString());
    if(link==null||supplierStore==null)return true;
    final nav=navigator.currentState;
    if(nav==null||!mounted)return false;
    unawaited(nav.push<void>(shopRoute(RouteSettings(name:information.uri.toString()),link)));
    return true;
  }
  Future<void> checkMembership()async{
    if(checkingMembership||!mounted||session.userId==null||session.anonymousShopper||session.idToken==null)return;
    final uid=session.userId;
    checkingMembership=true;
    try{
      final snapshot=await fetchDirectoryOwnerSnapshot(session);
      if(!mounted||session.userId!=uid)return;
      final plan=snapshot.membership;
      if(plan==null||snapshot.registrationId==null)return;
      final prefs=await SharedPreferences.getInstance();
      final key='teyza.notice.${uid}.${snapshot.registrationId}';
      if(snapshot.status!=DirectoryOwnerStatus.approved)return;
      final paid=snapshot.verifiedMembershipActive&&plan.state=='paid';
      if(plan.cycle>0&&!paid&&plan.state!='failed')return;
      final event=paid?'paid.${plan.cycle}':plan.state=='failed'?'failed.${plan.cycle}':'approved';
      if(prefs.getString(key)==event||plan.cancelled)return;
      final context=navigator.currentState?.overlay?.context;
      if(!mounted||session.userId!=uid||context==null||!context.mounted)return;
      final open=await showDialog<bool>(context:context,builder:(dialog)=>ListenableBuilder(
        listenable:session,builder:(_,child)=>session.userId!=uid?const AlertDialog(content:Text('Account changed.')):AlertDialog(
        icon:const Icon(Icons.verified_rounded,color:Color(0xff14765b),size:48),
        title:Text(paid?'Membership active':plan.state=='failed'?'Payment failed':'Your business is approved!'),
        content:Text(paid?(plan.cycle==1?'Your initial R59 payment was confirmed. Your receipt is in My business.':'Your ${plan.name} renewal payment was confirmed. Your receipt is in My business.'):
          '${plan.name} · ${plan.status}'),
        actions:[
          TextButton(onPressed:()=>Navigator.pop(dialog,false),child:const Text('Close')),
          FilledButton(onPressed:()=>Navigator.pop(dialog,true),child:const Text('My business')),
        ])));
      if(!mounted||session.userId!=uid)return;
      await prefs.setString(key,event);
      if(open==true&&mounted&&session.userId==uid)navigator.currentState?.push(accountRoute(seller:true));
    }catch(_){/* The dashboard can refresh independently when the device reconnects. */}
    finally{checkingMembership=false;}
  }
  final navigator=GlobalKey<NavigatorState>();
  late final ShopperSession session=widget.session??ShopperSession();
  late final LocalCommerceBasket basket;
  SupplierStore? supplierStore;
  Route<void>? _firstWelcome;
  late final IncomingInvitation invitations;
  bool _explicitInvite = false;
  Future<String?> _readPlay() async {
    final code = await playInstallInvitation();
    if (!mounted || _explicitInvite || code == null) return null;
    unawaited(invitations.capture(code));
    return code;
  }
  @override
  void initState(){
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    communitySession=session;
    basket=LocalCommerceBasket(session);
    if(widget.premiumShop){
      supplierStore=SupplierStore(loader:widget.supplierLoader??fetchSupplierFeed,
       onSignIn:checkoutLogin,
       checkoutApi:supplierCheckout160Enabled?VpsSupplierCheckout(session):null,
       supplierCart:supplierCheckout160Enabled?SupplierCart(session):null);
      unawaited(supplierStore!.refresh());
    }
    invitations=IncomingInvitation(session);
    unawaited(_refreshNativeSaved());
    final initial = widget.initialRoute ?? WidgetsBinding.instance.platformDispatcher.defaultRouteName;
    if (referralCodeFromRoute(initial) == null && widget.showLaunchIntro) {
      unawaited(invitations.restore());
    }
    if(widget.session==null){
      session.addListener(sessionChanged);
      unawaited(session.restore().whenComplete(sessionChanged));
    }
  }

  Future<bool> _startDirectory() async {
    final play = _readPlay();
    final firstVisit = await needsShopperWelcome();
    if (!mounted) return false;
    final nav = navigator.currentState;
    if (nav == null || nav.canPop()) return false;
    if (firstVisit && !referralSignedIn(session)) {
      // Show the welcome immediately. Android can resolve the install link
      // while the shopper reads the benefits or signs in.
      final page = MaterialPageRoute<void>(builder: (_) => ReferralEntryPage(
        session: session, signIn: rewardLogin, tracker: invitations, installInvitation: play,
      ));
      _firstWelcome = page;
      await nav.push(page);
      _firstWelcome = null;
      return false;
    }
    unawaited(_restorePlayInvite(play));
    return true;
  }

  Future<void> _restorePlayInvite(Future<String?> play) async {
    final code = await play;
    if (!mounted || code == null) return;
    final nav = navigator.currentState;
    if (nav == null || nav.canPop()) return;
    nav.push(MaterialPageRoute<void>(builder: (_) => ReferralEntryPage(
      session: session, signIn: rewardLogin, tracker: invitations, code: code,
    )));
  }

  @override
  void dispose(){
    WidgetsBinding.instance.removeObserver(this);
    if(widget.session==null)session.removeListener(sessionChanged);
    invitations.dispose();
    if(identical(communitySession,session))communitySession=null;
    basket.dispose();
    supplierStore?.dispose();
    if(widget.session==null)session.dispose();
    super.dispose();
  }
  Future<void> signup({String? placeId})async{
    final uri=teyzaRegistrationUri(placeId:placeId);
    var opened=false;
    try{
      opened=await (widget.openWebsite?.call(uri)??launchUrl(uri,mode:LaunchMode.externalApplication));
    }catch(_){/* Keep an actionable failure state. */}
    if(!opened&&mounted){
      final context=navigator.currentContext;
      if(context!=null)ScaffoldMessenger.maybeOf(context)?.showSnackBar(
        const SnackBar(content:Text('Could not open the business registration website. Please try again.')));
    }
  }
  bool _nativeSaved=false,_accountOpening=false;
  Future<void> _refreshNativeSaved() async {
    if(!nativeOwnerBuildReady)return;
    // An externally supplied social session owns its own storage boundary.
    // Apps that inject one may explicitly inject their native session lookup.
    if(widget.session!=null&&widget.nativeSessionLookup==null)return;
    NativeOwnerClient? client;
    try{
      final lookup=widget.nativeSessionLookup;
      final saved=await (lookup!=null?lookup():(client=NativeOwnerClient(allowControlledPilot:true)).hasStoredSession()).timeout(const Duration(seconds:3));
      if(mounted&&saved!=_nativeSaved)setState(()=>_nativeSaved=saved);
    }catch(_){/* Keep the last known session hint on storage failure. */}
    finally{client?.dispose();}
  }
  Future<void> _openAccount({bool seller=false}) async {
    if(_accountOpening)return;
    _accountOpening=true;
    try{
      await _refreshNativeSaved();
      if(!mounted)return;
      final n=navigator.currentState;
      if(n==null)return;
      if(_nativeSaved&&(seller||session.idToken==null||session.anonymousShopper)){
        await n.push<void>(MaterialPageRoute(builder:(_)=>const NativeAgentOwnerPage()));
      }else{await n.push(accountRoute(seller:seller));}
      await _refreshNativeSaved();
    }finally{_accountOpening=false;}
  }
  Route<void> accountRoute({String? provider,bool seller=false,RouteSettings? settings})=>MaterialPageRoute<void>(
    settings:settings,builder:(_)=>DirectoryAccountPage(session:session,provider:provider,seller:seller,
      onSignup:signup,nativeSessionSaved:_nativeSaved,snapshotLookup:widget.ownerLookup));
  Route<void> shopRoute(RouteSettings settings,ShopDeepLink link)=>MaterialPageRoute<void>(
    settings:settings,builder:(_)=>directory(shopLink:link));
  Route<void>? returnRoute(RouteSettings settings){
    final shopLink=supplierStore==null?null:ShopDeepLink.parse(settings.name??'');
    if(shopLink!=null){
      // Push a normal, reversible Shop navigation over the existing route.
      // A link arriving during an account or payment screen must not discard it.
      return shopRoute(settings,shopLink);
    }
    final invite=referralCodeFromRoute(settings.name??'');
    if (invite != null) {
      _explicitInvite = true;
      unawaited(invitations.capture(invite));
      // An explicit link opened during onboarding supersedes the generic
      // welcome, including an outstanding Android install referrer.
      final previous = _firstWelcome;
      if (previous != null) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && previous.isActive && !previous.isCurrent) {
            navigator.currentState?.removeRoute(previous);
          }
        });
      }
      return MaterialPageRoute<void>(settings: settings, builder: (_) =>
        ReferralEntryPage(session: session, signIn: rewardLogin, tracker: invitations, code: invite));
    }
    final ownerLink=settings.name??'';
    final paymentReturn=NativeOwnerClient.sellingReturnFromLink(ownerLink);
    if(!agentCommerceHeld&&nativeOwnerBuildReady&&paymentReturn!=null)return MaterialPageRoute<void>(
      settings:const RouteSettings(name:'/agent-owner-payment-return'),
      builder:(_)=>const NativeAgentOwnerPage(paymentReturn:true));
    if(nativeOwnerBuildReady&&NativeOwnerClient.dashboardFromLink(ownerLink))return MaterialPageRoute<void>(settings:const RouteSettings(name:'/agent-owner-dashboard'),builder:(_)=>const NativeAgentOwnerPage());
    final nativeInvite=NativeOwnerClient.invitationFromLink(ownerLink.startsWith('/agent-native-owner.html#')?'https://teyza.co.za$ownerLink':ownerLink);
    if(nativeOwnerBuildReady&&nativeInvite!=null)return MaterialPageRoute<void>(settings:const RouteSettings(name:'/agent-owner-onboarding'),builder:(_)=>NativeAgentOwnerPage(invitation:'https://teyza.co.za/agent-native-owner.html#$nativeInvite'));
    final provider=registrationReturnProvider(settings.name??'');
    return provider==null?null:accountRoute(provider:provider,settings:settings);
  }
  Future<bool> rewardLogin()async{
    if(referralSignedIn(session))return true;
    return checkoutLogin(reward:true);
  }
  Future<bool> checkoutLogin({bool reward=false})async{
    final n=navigator.currentState;if(n==null)return false;
    final result=await n.push<bool>(MaterialPageRoute(builder:(_)=>DirectoryAccountPage(session:session,onSignup:signup,checkoutIntent:true,rewardIntent:reward)));
    return result==true&&session.userId!=null&&session.idToken!=null&&!session.anonymousShopper;
  }
  Future<void> openBusinessChat(String id,String name) async {
    final n=navigator.currentState;
    if(n==null)return;
    if(session.idToken==null||session.anonymousShopper||session.userId==null){
      final signedIn=await n.push<bool>(MaterialPageRoute(builder:(_)=>DirectoryAccountPage(
        session:session,onSignup:signup,checkoutIntent:true,chatIntent:true)));
      if(signedIn!=true||!mounted||!n.mounted||session.idToken==null||session.anonymousShopper)return;
    }
    await n.push<void>(MaterialPageRoute(builder:(_)=>businessMessages(session,shop:ShopperConversation(id,name))));
  }
  Future<Shop?> lookupBusiness(String id,LatLng point)async{
    final rows=await (widget.localCatalogueLoader?.call()??
      (widget.loader!=null||!teyzaVpsCommerceEnabled?Future.value(<Shop>[]):
        fetchVpsCommerceFeed('catalogue',point,1).then(parseVpsCatalogue)));
    final available=localSaleableProducts(rows,point,1).where((p)=>p.shop.id==id);
    return available.isEmpty?null:available.first.shop;
  }
  void openLocalCommerce(LatLng point,int radius,String area,{bool cart=false,bool preferDelivery=false,String? merchantId,String? merchantName}){
    if(cart&&basket.shop!=null&&basket.shop!.latitude!=null&&basket.shop!.longitude!=null){
      // Revalidate the saved merchant, not an unrelated map center.
      point=LatLng(basket.shop!.latitude!,basket.shop!.longitude!);radius=1;
      merchantId=basket.shop!.id;merchantName=basket.shop!.name;
    }
    final n=navigator.currentState;if(n==null)return;
    n.push(MaterialPageRoute<void>(builder:(_)=>localCommercePage(point,radius,area,cart:cart,preferDelivery:preferDelivery,merchantId:merchantId,merchantName:merchantName)));
  }
  Widget localCommercePage(LatLng point,int radius,String area,{bool cart=false,bool preferDelivery=false,bool embedded=false,String? merchantId,String? merchantName})=>LocalCommercePage(key:embedded?ValueKey("nearby-${point.latitude}-${point.longitude}-$radius-$area"):null,embedded:embedded,point:point,radiusKm:radius,area:area,
      session:session,basket:basket,initialCart:cart,preferDelivery:preferDelivery,onSignIn:checkoutLogin,merchantId:merchantId,merchantName:merchantName,
      onCommunityItem:communityPublicBrowseQa&&merchantId==null&&!cart?(id,center,km){
        final n=navigator.currentState;if(n==null)return;
        unawaited(n.push<void>(MaterialPageRoute(builder:(_)=>CommunityPublicMapPage(point:center,radius:km.clamp(1,20).toInt(),area:area,nativeMap:widget.nativeMap&&teyzaMapboxEnabled,initialItemId:id,signIn:shoppingLogin,onVerifyBorrower:()=>unawaited(_openBorrowVerification())))));
      }:null,
      openServices:(tab,km)async{
        final n=navigator.currentState;if(n==null)return;
        if(!referralSignedIn(session)&&!await shoppingLogin())return;
        if(!mounted||!n.mounted||!referralSignedIn(session))return;
        await n.push(MaterialPageRoute<void>(builder:(_)=>LocalBenefits(
          session:session,centre:point,km:km,area:area,initialTab:tab,
          request:widget.localRequest,chat:openBusinessChat,
          buy:(id,name,location)=>openLocalCommerce(location,1,name,merchantId:id,merchantName:name))));
      },
      loader:widget.localCatalogueLoader??(widget.loader!=null?()async=>[]:null),
      directoryLoader:(center,kind,km,query)=>widget.loader?.call(center,kind,km)??findOnlineShops(
       area:area,latitude:center.latitude,longitude:center.longitude,category:kind,radiusKm:km,query:query,includeApproved:true));
  Future<bool> shoppingLogin()async{
    final n=navigator.currentState;
    if(n==null)return false;
    if(referralSignedIn(session))return true;
    final ok=await n.push<bool>(MaterialPageRoute(builder:(_)=>DirectoryAccountPage(
      session:session,onSignup:signup,checkoutIntent:true,localIntent:true)));
    return ok==true&&mounted&&n.mounted&&referralSignedIn(session);
  }
  Future<List<Shop>> catalogueAt(LatLng point,int km)async{
    if(widget.localCatalogueLoader!=null)return widget.localCatalogueLoader!();
    if(widget.loader!=null)return [];
    if(!teyzaVpsCommerceEnabled)throw StateError('Commerce unavailable');
    return parseVpsCatalogue(await fetchVpsCommerceFeed('catalogue',point,km));
  }
  Future<String?> buyFromMap(MapOffer offer, bool preferDelivery, bool Function() stillCurrent)async{
    final n=navigator.currentState;
    if(n==null)return null;
    final route=n.canPop();
    final uid=session.userId;
    bool current()=>mounted&&n.mounted&&uid==session.userId&&n.canPop()==route&&stillCurrent();
    bool replace=false;
    final old=basket.shop?.id;
    if(basket.count>0&&old!=offer.shopId){
      final previousName=basket.shop!.name;
      replace=await showDialog<bool>(context:n.overlay!.context,builder:(ctx)=>AlertDialog(
        title:const Text('Start a new basket?'),
        content:Text('Your basket contains items from '+previousName+'. You can order from one shop at a time.'),
        actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Keep basket')),
          FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Start new basket'))]))??false;
      if(!current()||!replace)return null;
    }
    final shops=await catalogueAt(offer.point,1).timeout(const Duration(seconds:30));
    if(!current()||basket.shop?.id!=old)return null;
    final live=localSaleableProducts(shops,offer.point,1);
    final row=live.where((e)=>e.shop.id==offer.shopId&&e.product.id==offer.productId).firstOrNull;
    if(row==null)return 'This item is no longer available to order from that shop.';
    if(row.product.priceCents!=offer.cents||row.product.name!=offer.productName||
       (offer.confirmed&&(row.shop.pickup!=offer.pickup||
        (row.shop.delivery?row.shop.deliveryFeeCents:null)!=offer.deliveryCents))){
      return 'The price or fulfilment options changed. Review the refreshed listing.';
    }
    if(old==offer.shopId&&basket.reconcile(live)){
      return 'Some items in your basket changed. Review the basket before adding more.';
    }
    if(!basket.add(row.shop,row.product,replace:replace))return 'You already have the available quantity in your basket.';
    openLocalCommerce(offer.point,1,row.shop.area,cart:true,preferDelivery:preferDelivery);
    return null;
  }
  void openLocalOrders(){
    navigator.currentState?.push(MaterialPageRoute<void>(builder:(_)=>Scaffold(appBar:AppBar(title:const Text('My orders')),
      body:ShopOrdersPanel(session:session,api:teyzaVpsCommerceEnabled?VpsCommerceApi(session):null,onLogin:()=>unawaited(checkoutLogin())))));
  }
  bool _cashOpening=false;
  // Cash actions always show which account will own the item.
  Future<bool> _confirmCashAccount(String action) async {
    final n=navigator.currentState;
    if(n==null)return false;
    final ok=await n.push<bool>(MaterialPageRoute(builder:(_)=>DirectoryAccountPage(
      session:session,onSignup:signup,checkoutIntent:true,localIntent:true,cashAction:action)));
    if(ok!=true||!mounted||!n.mounted||!referralSignedIn(session))return false;
    final uid=session.userId;
    try {
      await session.freshIdToken().timeout(const Duration(seconds:15));
      return mounted&&n.mounted&&referralSignedIn(session)&&session.userId==uid;
    } catch (_) {
      if(mounted&&n.mounted)await showDialog<void>(context:n.context,builder:(ctx)=>AlertDialog(
        title:const Text('Could not confirm your account'),
        content:const Text('Your sign-in could not be confirmed. Check your connection and sign in again before continuing.'),
        actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('OK'))]));
      return false;
    }
  }
  Future<void> _openBorrowVerification() async {
    if(_cashOpening)return;
    _cashOpening=true;
    try{
      final n=navigator.currentState;
      if(n==null||!await _confirmCashAccount('Borrow an item'))return;
      if(!mounted||!n.mounted||!referralSignedIn(session))return;
      await n.push<void>(MaterialPageRoute(builder:(_)=>const TrustPage('borrower')));
    }finally{_cashOpening=false;}
  }
  Future<void> _openCommunityDraft(CommunityListingKind kind) async {
    if(_cashOpening)return;
    _cashOpening=true;
    try{
      final n=navigator.currentState;
      if(n==null)return;
      if(!await _confirmCashAccount(kind==CommunityListingKind.lend?'Lend items':'Sell one item'))return;
      if(!mounted||!n.mounted||!referralSignedIn(session))return;
      await n.push<void>(MaterialPageRoute(builder:(_)=>CommunityListingPage(kind:kind)));
    }finally{_cashOpening=false;}
  }
  Future<void> _openBusinessCash() async {
    if(_cashOpening)return;
    _cashOpening=true;
    try{
      await _refreshNativeSaved();
      if(!mounted)return;
      final n=navigator.currentState;
      if(n==null)return;
      // Always expose the two choices. A saved session is not evidence of
      // an active business, and an outage must not look like ownership.
      final context=n.context;
      final choice=await showModalBottomSheet<String>(context:context,showDragHandle:true,builder:(sheet)=>SafeArea(child:Padding(
        padding:const EdgeInsets.fromLTRB(20,8,20,20),child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.stretch,children:[
          Text('Sell as a business',style:Theme.of(sheet).textTheme.headlineSmall),
          const SizedBox(height:8),const Text('Start a new business registration or sign in to your existing Teyza business.'),const SizedBox(height:16),
          FilledButton.icon(key:const ValueKey('cash-register-business'),onPressed:()=>Navigator.pop(sheet,'register'),icon:const Icon(Icons.storefront_outlined),label:const Text('Register a business')),
          OutlinedButton.icon(key:const ValueKey('cash-login-business'),onPressed:()=>Navigator.pop(sheet,'login'),icon:const Icon(Icons.login),label:const Text('Log in as a business owner')),
        ]))));
      if(!mounted||!n.mounted||choice==null)return;
      if(choice=='login') {
        await n.push<void>(MaterialPageRoute(builder:(_)=>DirectoryAccountPage(
          session:session,onSignup:signup,seller:true,nativeSessionSaved:_nativeSaved,
          snapshotLookup:widget.ownerLookup,cashBusinessLogin:true)));
        return;
      }
      if(!await _confirmCashAccount('Register a business'))return;
      if(mounted&&n.mounted&&referralSignedIn(session)){
        // Re-check ownership after authentication; an existing application must not be duplicated.
        final uid=session.userId;
        DirectoryOwnerSnapshot? status;
        try{status=await (widget.ownerLookup?.call(session)??fetchDirectoryOwnerSnapshot(session));}catch(_){}
        if(!mounted||!n.mounted||session.userId!=uid||!referralSignedIn(session))return;
        if(status?.status==DirectoryOwnerStatus.notRegistered){
          if(communityOwnEvidenceQa){
            await n.push<void>(MaterialPageRoute<void>(builder:(_)=>widget.ownerEvidenceEntryBuilder?.call('business_owner')??const TrustPage('business_owner')));
          }else{await signup();}
        }
        else if(status==null||status.status==DirectoryOwnerStatus.unavailable||status.status==DirectoryOwnerStatus.accountReview){
          await showDialog<void>(context:n.context,builder:(ctx)=>AlertDialog(
            title:const Text('Business registration check unavailable'),
            content:const Text('We could not check whether this account already owns a business. Your existing registration is safe. Try again or log in as a business owner.'),
            actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('OK'))]));
        }else{await _openAccount(seller:true);}
      }
    }finally{_cashOpening=false;}
  }
  void _openSellOptions() {
    if(communityItemsQa){unawaited(_openBusinessCash());return;}
    unawaited(_openAccount(seller:true));
  }
  Widget directory({bool intro=false,ShopDeepLink? shopLink})=>ListenableBuilder(listenable:basket,builder:(context,_)=>TeyzaDirectoryScreen(
    initialPoint:widget.initialPoint,loader:widget.loader,
    nativeMap:widget.nativeMap&&teyzaMapboxEnabled,
    requestSpacing:widget.requestSpacing,showPreviewBanner:false,showLaunchIntro:intro,supplierStore:supplierStore,
    initiallyShop:shopLink!=null,initialSupplierProductId:shopLink?.productId,
    onAccount:()=>unawaited(_openAccount()),
    // The existing business-account route handles authentication and ownership.
    // Selling permission is still determined by the existing server gates.
    onGrow:supplierStore==null?null:_openSellOptions,
    onCommunityLend:communityItemsQa?(point,radius,area)=>unawaited(_openCommunityDraft(CommunityListingKind.lend)):null,
    onCommunitySell:communityItemsQa?()=>unawaited(_openCommunityDraft(CommunityListingKind.sell)):null,
    onCommunityBorrow:communityItemsQa?()=>unawaited(_openBorrowVerification()):null,
    onUpdateBusiness:()=>unawaited(signup()),
    shopping:MapShopping(session:session,catalogue:catalogueAt,buy:buyFromMap,signIn:shoppingLogin,
      chat:openBusinessChat,request:widget.localRequest,
      openShop:(id,name,point)=>openLocalCommerce(point,1,name,merchantId:id,merchantName:name),
      share:()=>navigator.currentState?.push(accountRoute()),
      seller:()=>unawaited(_openAccount(seller:true))),
    onLocalProducts:(point,radius,area)=>openLocalCommerce(point,radius,area),
    nearbyShopBuilder:(point,radius,area)=>localCommercePage(point,radius,area,embedded:true),
    onLocalCart:(point,radius,area)=>openLocalCommerce(point,radius,area,cart:true),
    onLocalOrders:openLocalOrders,
    onBusinessServices:businessServices158Enabled?(point,radius,area)async{
      final n=navigator.currentState;if(n==null)return;
      if(!referralSignedIn(session)&&!await shoppingLogin())return;
      if(!mounted||!n.mounted||!referralSignedIn(session))return;
      await n.push<void>(MaterialPageRoute(builder:(_)=>BusinessServiceMarketplacePage(session:session,latitude:point.latitude,longitude:point.longitude,area:area,radiusKm:radius)));
    }:null,
    basketCount:basket.count,basketLabel:rand(basket.total),
    merchantLookup:lookupBusiness,
    onShopProducts:(id,name,point)=>openLocalCommerce(point,1,name,merchantId:id,merchantName:name),
    sponsoredLoader:widget.sponsoredLoader??(widget.loader==null?(point)=>fetchLocalSponsoredAds(point):null),
    verifiedSearch:widget.verifiedSearch??(widget.loader==null?(q)=>findVerifiedBusinesses(q):null),
    onVerifiedListings:(q)=>navigator.currentState?.push(MaterialPageRoute<void>(builder:(_)=>VerifiedBusinessDirectoryPage(initialQuery:q,search:widget.verifiedSearch))),
    accountAction:ListenableBuilder(listenable:session,builder:(context,_){
      final signedIn=session.idToken!=null&&session.userId!=null&&!session.anonymousShopper;
      return IconButton.outlined(key:const ValueKey('directory-header-login'),
        tooltip:signedIn||_nativeSaved||session.restorePending?'Account':'Sign in',
        onPressed:()=>unawaited(_openAccount()),
        style:IconButton.styleFrom(foregroundColor:Colors.white,
          backgroundColor:Colors.white.withValues(alpha:.06),
          side:BorderSide(color:Colors.white.withValues(alpha:.35)),
          minimumSize:const Size(48,48)),
        icon:signedIn?PersonalPicture(session,size:24):const Icon(Icons.person_outline_rounded,size:23));
    })));
  @override
  Widget build(BuildContext context)=>MaterialApp(
    title:'Teyza',debugShowCheckedModeBanner:false,theme:TeyzaDesign.theme(),
    builder:(context,child)=>ListingChat(start:openBusinessChat,child:child!),
    navigatorKey:navigator,initialRoute:widget.initialRoute,
    routes:{'/':(_)=>directory()},onGenerateRoute:returnRoute,
    onGenerateInitialRoutes:(name){
      final shopLink=supplierStore==null?null:ShopDeepLink.parse(name);
      if(shopLink!=null){
        // The first route itself is the marketplace, with Shop selected.
        // Nationwide browsing needs neither a location prompt nor onboarding.
        return [MaterialPageRoute<void>(settings:const RouteSettings(name:'/'),
          builder:(_)=>_DirectoryStart(start:null,
            directory:(_)=>directory(shopLink:shopLink)))];
      }
      final returned=returnRoute(RouteSettings(name:name));
      return [MaterialPageRoute<void>(settings:const RouteSettings(name:'/'),
        builder: (_) => _DirectoryStart(
          start: widget.showLaunchIntro && returned == null ? _startDirectory : null,
          directory: (intro) => directory(intro: intro),
        )),if(returned!=null)returned];
    });
}

// Mount the directory only when it can actually show the location prompt.
// Once mounted, keep its map and basket alive underneath subsequent routes.
class _DirectoryStart extends StatefulWidget {
  final Future<bool> Function()? start;
  final Widget Function(bool intro) directory;
  const _DirectoryStart({required this.start, required this.directory});

  @override
  State<_DirectoryStart> createState() => _DirectoryStartState();
}

class _DirectoryStartState extends State<_DirectoryStart> {
  bool? _intro;
  bool _opened = false;

  @override
  void initState() {
    super.initState();
    final start = widget.start;
    if (start == null) {
      _intro = false;
    } else {
      WidgetsBinding.instance.addPostFrameCallback((_) async {
        if (!mounted) return;
        final intro = await start();
        if (mounted) setState(() => _intro = intro);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_intro == null || (!_opened && ModalRoute.isCurrentOf(context) != true)) {
      return const ShopperLaunchScreen();
    }
    _opened = true;
    return widget.directory(_intro!);
  }
}

class DirectoryAccountPage extends StatefulWidget{
  final ShopperSession session;
  final String? provider;
  final bool seller;
  final Future<void> Function() onSignup;
  final DirectoryOwnerStatusLookup? statusLookup;
  final Future<DirectoryOwnerSnapshot> Function(ShopperSession)? snapshotLookup;
  final bool autoOpenBusiness,checkoutIntent,chatIntent,rewardIntent,localIntent,workIntent,nativeSessionSaved,cashBusinessLogin;
  final String? cashAction;
  const DirectoryAccountPage({super.key,required this.session,required this.onSignup,this.provider,this.seller=false,this.statusLookup,this.snapshotLookup,this.autoOpenBusiness=false,this.checkoutIntent=false,this.chatIntent=false,this.rewardIntent=false,this.localIntent=false,this.workIntent=false,this.nativeSessionSaved=false,this.cashAction,this.cashBusinessLogin=false});
  @override
  State<DirectoryAccountPage> createState()=>_DirectoryAccountPageState();
}
class _DirectoryAccountPageState extends State<DirectoryAccountPage> with WidgetsBindingObserver{
  String? error;
  bool running=false;
  String? selectedProvider;
  bool agentPhoneReady=false;
  bool nativeAgentOwnerReady=false;
  Future<void> _checkNativeOwnerReady() async {
    final client=NativeOwnerClient(allowControlledPilot:true);
    try { final ready=await client.accountReady(); if(mounted)setState(()=>nativeAgentOwnerReady=ready); }
    finally { client.dispose(); }
  }
  late bool businessIntent = widget.provider != null || widget.seller;
  late bool explicitRole;
  String? roleUid;
  bool roleReady=false;
  VerifiedBusinessListing? accountListing;
  void chooseRole(bool seller){
    if(!signedIn||running||session.isBusy)return;
    statusGeneration++;
    setState((){
      explicitRole=true;businessIntent=seller;roleUid=session.userId;roleReady=true;
      checkedUid=null;ownerStatus=null;membershipActive=null;ownerSnapshot=null;statusDiagnostic=null;checkingOwner=false;accountListing=null;
    });
    if(seller)session.useSellerWorkspace();else session.useShopperWorkspace();
    if(seller)unawaited(_checkOwner());
  }
  Future<void> loadAccountArtwork(DirectoryOwnerSnapshot snapshot,int generation,String? uid)async{
    final reg=snapshot.registrationId,p=snapshot.profile;
    if(reg==null||p==null||!snapshot.verifiedMembershipActive||!teyzaVpsCommerceEnabled)return;
    try{
      final query=p.name.trim();if(query.length<2)return;
      final rows=await findVerifiedBusinesses(query.length>80?query.substring(0,80):query);
      if(!mounted||!signedIn||session.userId!=uid||statusGeneration!=generation||!businessIntent)return;
      final match=rows.where((r)=>r.id==reg).firstOrNull;
      if(match!=null)setState(()=>accountListing=match);
    }catch(_){/* Keep the verified registration summary and brand fallback. */}
  }
  DirectoryOwnerStatus? ownerStatus;
  bool? membershipActive;
  DirectoryOwnerSnapshot? ownerSnapshot;
  String? statusDiagnostic;
  bool checkingOwner = false;
  String? checkedUid;
  int statusGeneration = 0;
  void openDashboard(){
    final current=ownerSnapshot;
    if(!mounted||!signedIn||!businessIntent||checkingOwner||checkedUid!=session.userId||current==null||current.status!=DirectoryOwnerStatus.approved)return;
    Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>BusinessOwnerWorkspace(session:session,initial:current,onRegistration:widget.onSignup,
      lookup:widget.snapshotLookup!=null?()=>widget.snapshotLookup!(session):widget.statusLookup==null?null:()async=>DirectoryOwnerSnapshot(await widget.statusLookup!(session)))));
  }
  ShopperSession get session=>widget.session;
  bool get signedIn=>session.idToken!=null&&session.userId!=null&&!session.anonymousShopper;

  @override
  void initState() {
    super.initState();
    explicitRole=widget.provider!=null||widget.seller;
    session.addListener(_sessionChanged);
    if(nativeOwnerBuildReady&&!widget.checkoutIntent){unawaited(_checkNativeOwnerReady());}
    if(ShopperSession.businessPhoneBuildReady&&!widget.checkoutIntent){unawaited(session.businessPhoneReady().then((ready){if(mounted)setState(()=>agentPhoneReady=ready);}));}
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) { if (mounted) _sessionChanged(); });
  }
  @override
  void dispose() {
    statusGeneration++;
    WidgetsBinding.instance.removeObserver(this);
    session.removeListener(_sessionChanged);
    super.dispose();
  }
  void _sessionChanged() {
    if (!mounted||widget.checkoutIntent) return;
    if (!signedIn) {
      if (roleUid!=null || checkedUid!=null || ownerStatus!=null || checkingOwner) {
        statusGeneration++;
        setState(() {
          roleUid=null;roleReady=false;explicitRole=true;selectedProvider=null;error=null;
          checkedUid=null;ownerStatus=null;membershipActive=null;ownerSnapshot=null;statusDiagnostic=null;checkingOwner=false;accountListing=null;
        });
      }
      return;
    }
    if(session.isBusy)return;
    if(roleUid!=session.userId){
      statusGeneration++;
      final changed=roleUid!=null;
      final explicit=widget.seller||widget.provider!=null||(!changed&&explicitRole);
      final known=session.hasWorkspaceChoice;
      setState((){
        roleUid=session.userId;roleReady=explicit||known;if(changed){selectedProvider=null;error=null;}
        businessIntent=explicit?(widget.seller||widget.provider!=null||businessIntent):known?session.sellerWorkspace:false;
        checkedUid=null;ownerStatus=null;membershipActive=null;ownerSnapshot=null;statusDiagnostic=null;checkingOwner=false;accountListing=null;
      });
      if(explicit){
        if(businessIntent)session.useSellerWorkspace();else session.useShopperWorkspace();
      }
    }
    if(session.hasWorkspaceChoice&&(!roleReady||businessIntent!=session.sellerWorkspace)){
      statusGeneration++;
      setState((){
        roleReady=true;businessIntent=session.sellerWorkspace;
        checkedUid=null;ownerStatus=null;membershipActive=null;ownerSnapshot=null;statusDiagnostic=null;checkingOwner=false;accountListing=null;
      });
    }
    if(roleReady&&!businessIntent)return;
    if(checkedUid!=session.userId&&!checkingOwner)unawaited(_checkOwner());
  }
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && mounted && signedIn && businessIntent && !session.isBusy && ModalRoute.isCurrentOf(context)==true) {
      unawaited(_checkOwner());
    }
  }
  Future<void> _checkOwner() async {
    if (widget.checkoutIntent||!signedIn || checkingOwner || session.isBusy || (roleReady&&!businessIntent)) return;
    final uid = session.userId;
    final generation = ++statusGeneration;
    setState(() { checkedUid = uid; checkingOwner = true; ownerStatus = null; membershipActive = null; ownerSnapshot = null; statusDiagnostic = null; accountListing=null; });
    var snapshot = const DirectoryOwnerSnapshot(DirectoryOwnerStatus.unavailable,diagnostic:'REG-NETWORK');
    try {
      final lookup = widget.statusLookup;
      Future<DirectoryOwnerSnapshot> readStatus() async => widget.snapshotLookup!=null?await widget.snapshotLookup!(session):lookup == null ? await fetchDirectoryOwnerSnapshot(session)
        : DirectoryOwnerSnapshot(await lookup(session));
      snapshot=await readStatus();
      if(snapshot.status==DirectoryOwnerStatus.unavailable &&
          const {'REG-HTTP-403','REG-LEGACY-403'}.contains(snapshot.diagnostic)){
        if(widget.snapshotLookup==null)await Future<void>.delayed(const Duration(milliseconds:350));
        if(mounted && generation==statusGeneration && signedIn && uid==session.userId && !session.isBusy){
          snapshot=await readStatus();
        }
      }
    } catch (_) { /* A lookup error never means the business is unregistered. */ }
    if (!mounted || generation != statusGeneration || !signedIn || uid != session.userId) return;
    final infer=!roleReady;
    final seller= infer ? !const [DirectoryOwnerStatus.notRegistered,DirectoryOwnerStatus.unavailable].contains(snapshot.status) : businessIntent;
    setState(() {
      roleReady=true;businessIntent=seller;
      ownerStatus=seller?snapshot.status:null;membershipActive=seller&&snapshot.membershipActive!=null?snapshot.verifiedMembershipActive:null;
      ownerSnapshot=seller?snapshot:null;statusDiagnostic=seller?snapshot.diagnostic:null;checkingOwner=false;
    });
    // Migrate older sessions once. An explicit shopper selection is never
    // overridden by ownership lookup or an approval response.
    if(infer){if(seller)session.useSellerWorkspace();else session.useShopperWorkspace();}
    if(seller&&snapshot.status==DirectoryOwnerStatus.approved)unawaited(loadAccountArtwork(snapshot,generation,uid));
  }
  bool get needsOwnerHelp => ownerStatus == DirectoryOwnerStatus.accountReview ||
      (ownerStatus == DirectoryOwnerStatus.unavailable &&
       const {'REG-HTTP-403','REG-LEGACY-403'}.contains(statusDiagnostic));
  Widget _ownerStatusCard() {
    final status = ownerStatus ?? DirectoryOwnerStatus.unavailable;
    final cardRequired=ownerSnapshot?.membership?.state=='card_required';
    final title = checkingOwner ? 'Checking business registration…' : switch (status) {
      DirectoryOwnerStatus.notRegistered => 'Your business is not registered',
      DirectoryOwnerStatus.draft => 'Complete business registration',
      DirectoryOwnerStatus.pendingReview => cardRequired?'Complete R0 card verification':'Verification in progress',
      DirectoryOwnerStatus.approved => 'Business approved',
      DirectoryOwnerStatus.needsCorrection => 'Registration needs correction',
      DirectoryOwnerStatus.rejected => 'Application not approved',
      DirectoryOwnerStatus.accountReview => 'Confirm your business account',
      DirectoryOwnerStatus.unavailable when needsOwnerHelp => 'Check your business sign-in',
      DirectoryOwnerStatus.unavailable => 'Business registration status unavailable',
    };
    final detail = checkingOwner ? 'Checking your business registration and membership.' : switch (status) {
      DirectoryOwnerStatus.notRegistered => 'Register your business to start using the seller workspace.',
      DirectoryOwnerStatus.pendingReview => cardRequired?'Finish secure card verification on the registration website. No membership fee is collected during registration.':'Your application is saved. Teyza checks your status when you return to the app.',
      DirectoryOwnerStatus.approved => 'Your business is approved. Open your business workspace to view your profile, listing and optional growth services.',
      DirectoryOwnerStatus.draft || DirectoryOwnerStatus.needsCorrection => 'Complete business registration using the same account.',
      DirectoryOwnerStatus.accountReview || DirectoryOwnerStatus.unavailable when needsOwnerHelp =>
        'We could not link this sign-in to a business. Sign out and sign back in with the original account, then refresh. '
        'If you deleted an account, wait for closure confirmation. Please avoid registering or paying again.',
      DirectoryOwnerStatus.rejected || DirectoryOwnerStatus.accountReview => 'Contact Teyza support or check your registration on the website.',
      DirectoryOwnerStatus.unavailable => 'We could not check your business registration. This does not mean that it was rejected or that you need to register again. Refresh your status or check the registration website using the same account.',
    };
    return Container(key: const ValueKey('directory-owner-status'),
      padding: const EdgeInsets.all(15), decoration: BoxDecoration(
        color: TeyzaDesign.softMint, borderRadius: BorderRadius.circular(18)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17)),
        if(!checkingOwner&&status==DirectoryOwnerStatus.approved&&ownerSnapshot?.profile==null)
          const Text('Business profile details have not loaded. Refresh status.'),
        const SizedBox(height: 6), Text(detail),
        if(!checkingOwner && (status==DirectoryOwnerStatus.draft||status==DirectoryOwnerStatus.needsCorrection))
          for(final hint in ownerSnapshot?.checkHints??const <String>[])
            ListTile(contentPadding:EdgeInsets.zero,leading:const Icon(Icons.radio_button_unchecked),title:Text(hint)),
        if (!checkingOwner && needsOwnerHelp) ...[
          const SizedBox(height: 10),
          TextButton(key: const ValueKey('owner-public-directory'),
            onPressed: () => Navigator.push(context,MaterialPageRoute<void>(
              builder: (_) => const VerifiedBusinessDirectoryPage())),
            child: const Text('Browse verified businesses')),
        ],
        if (!checkingOwner && status == DirectoryOwnerStatus.approved && membershipActive != null)
          Padding(padding: const EdgeInsets.only(top:8),child:Text(membershipActive!
            ? 'Listing membership active' : 'Listing membership not currently active')),
        if(!checkingOwner&&status==DirectoryOwnerStatus.approved&&ownerSnapshot?.membership!=null)
          Text(ownerSnapshot!.membership!.firstPaymentCollected?'Initial R${ownerSnapshot!.membership!.firstRate} payment confirmed':'Initial R${ownerSnapshot!.membership!.firstRate} payment not confirmed'),

        if (checkingOwner) const LinearProgressIndicator()
        else Align(alignment: Alignment.centerLeft, child: TextButton.icon(
          key: const ValueKey('directory-refresh-owner-status'),
          onPressed: _checkOwner, icon: const Icon(Icons.refresh), label: const Text('Refresh status'))),
      ]));
  }
  Future<void> perform(Future<void> Function() action,{String? provider})async{
    if(running||session.isBusy)return;
    setState((){running=true;error=null;if(provider!=null&&!widget.checkoutIntent)explicitRole=true;});
    try{
      await action();
      if(mounted&&provider!=null&&signedIn){
        setState(()=>selectedProvider=provider);
        if(widget.checkoutIntent&&!session.hasWorkspaceChoice)session.useShopperWorkspace();
        if(widget.checkoutIntent&&(widget.rewardIntent||widget.localIntent||widget.workIntent)&&ModalRoute.of(context)?.isCurrent==true)Navigator.of(context).pop(true);
      }
    }catch(e){
      if(mounted)setState(()=>error=directorySignInMessage(e,provider));
    }finally{if(mounted)setState(()=>running=false);}
  }
  Widget providerButton(String provider,IconData icon,Future<void> Function() action,bool available){
    final label=registrationProviderLabel(provider);
    final allowed=widget.provider==null||widget.provider==provider;
    return SizedBox(width:double.infinity,child:OutlinedButton.icon(
      style:OutlinedButton.styleFrom(foregroundColor:Colors.white,backgroundColor:provider=='google'?const Color(0xffaa4300):provider=='apple'?const Color(0xff00664b):const Color(0xff1857ae)),
      key:ValueKey('directory-login-'+provider),
      onPressed:running||session.isBusy||!session.isReady||!available||!allowed?null:()=>perform(action,provider:provider),
      icon:Icon(icon),label:Padding(padding:const EdgeInsets.symmetric(vertical:12),
        child:Text('Continue with '+label))));
  }
  Widget identityCard({required bool seller,required bool busy}){
    final current=roleUid==session.userId&&checkedUid==session.userId?ownerSnapshot:null;
    final approved=seller&&!checkingOwner&&current?.status==DirectoryOwnerStatus.approved;
    final profile=approved?current?.profile:null;
    final details=accountListing?.details??const PublicCardDetails();
    final name=seller?(profile?.name??'Business account'):(session.name?.trim().isNotEmpty==true?session.name!:'Teyza account');
    final label=seller?(profile?.businessType.replaceAll('_',' ').trim()??'Business owner'):(session.email??'Signed in');
    final locality=[profile?.area,profile?.city].whereType<String>().where((v)=>v.isNotEmpty).toSet().join(', ');
    final fg=seller?Colors.white:TeyzaDesign.ink;
    final sub=seller?const Color(0xffbddbd8):TeyzaDesign.muted;
    final avatar=seller?PublicBusinessArtwork(details:details,verified:approved&&accountListing!=null,fit:BoxFit.contain,
      fallback:const ColoredBox(color:TeyzaDesign.softMint,child:Icon(Icons.storefront_outlined,color:TeyzaDesign.forest,size:34))):PersonalPicture(session,size:72);
    return Container(key:ValueKey(seller?'seller-account-profile':'shopper-account-profile'),
      clipBehavior:Clip.antiAlias,decoration:BoxDecoration(color:seller?TeyzaDesign.deepTeal:Colors.white,
        borderRadius:BorderRadius.circular(26),border:Border.all(color:TeyzaDesign.border),
        boxShadow:const [BoxShadow(color:Color(0x14003a46),blurRadius:18,offset:Offset(0,6))]),
      child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        Stack(clipBehavior:Clip.none,children:[
          Container(height:108,width:double.infinity,decoration:BoxDecoration(gradient:seller?TeyzaDesign.brandGradient:
            const LinearGradient(begin:Alignment.topLeft,end:Alignment.bottomRight,colors:[Color(0xffd8f2df),Color(0xffc7e9ea),Color(0xffffe6bc)])),
            child:seller&&details.coverUrl.isNotEmpty?PublicBusinessCover(details:details,verified:approved):
            Padding(padding:const EdgeInsets.fromLTRB(18,16,18,30),child:Align(alignment:Alignment.topRight,
              child:Icon(seller?Icons.storefront_outlined:Icons.shopping_bag_outlined,size:40,color:seller?Colors.white70:TeyzaDesign.forest)))),
          Positioned(left:18,bottom:-30,child:Container(width:82,height:82,padding:const EdgeInsets.all(4),
            decoration:BoxDecoration(shape:BoxShape.circle,color:seller?TeyzaDesign.deepTeal:Colors.white),
            child:ClipOval(child:avatar))),
          if(approved)const Positioned(left:78,bottom:-26,child:CircleAvatar(radius:12,backgroundColor:TeyzaDesign.leaf,
            child:Icon(Icons.check,color:Colors.white,size:16))),
        ]),
        Padding(padding:const EdgeInsets.fromLTRB(18,38,18,16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Text(name,key:profile!=null?const ValueKey('approved-business-name'):null,
            style:TextStyle(fontSize:23,fontWeight:FontWeight.w800,color:fg)),
          Text(label.isEmpty?'Business owner':label,style:TextStyle(color:sub,fontSize:14)),
          if(!seller)TextButton.icon(key:const ValueKey('shopper-edit-picture'),
            style:TextButton.styleFrom(foregroundColor:TeyzaDesign.forest,padding:EdgeInsets.zero),
            onPressed:busy?null:()=>editProfilePicture(context,session),icon:const Icon(Icons.edit_outlined,size:18),
            label:const Text('Edit profile picture')),
          if(locality.isNotEmpty)...[const SizedBox(height:6),Text(locality,style:TextStyle(color:sub))],
          const SizedBox(height:12),
          Wrap(spacing:8,runSpacing:8,children:[
            Container(padding:const EdgeInsets.symmetric(horizontal:10,vertical:6),decoration:BoxDecoration(
              color:seller?const Color(0xff205764):TeyzaDesign.softMint,borderRadius:BorderRadius.circular(12)),
              child:Text(seller?(approved?'Teyza Verified':'Seller account'):'Shopper account',style:TextStyle(color:fg,fontWeight:FontWeight.w700))),
            if(approved&&membershipActive==true)Container(padding:const EdgeInsets.symmetric(horizontal:10,vertical:6),
              decoration:BoxDecoration(color:const Color(0xff205764),borderRadius:BorderRadius.circular(12)),
              child:const Text('Membership active',style:TextStyle(color:Colors.white,fontWeight:FontWeight.w700))),
          ]),
          if(approved&&details.aboutBusiness.isNotEmpty)...[const SizedBox(height:12),Text(details.aboutBusiness,maxLines:3,overflow:TextOverflow.ellipsis,style:TextStyle(color:sub))],
        ])),
      ]));
  }
  @override
  Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:Text(widget.cashAction!=null?widget.cashAction!+' · Account':widget.cashBusinessLogin?'Business owner sign-in':widget.localIntent?'Sign in to continue':widget.chatIntent?'Sign in to chat':widget.rewardIntent?'Sign in to Share & Earn':widget.checkoutIntent?'Sign in to checkout':'My Teyza account')),
    body:SafeArea(child:ListenableBuilder(listenable:session,builder:(context,_){
      final busy=running||session.isBusy;
      final hint=widget.provider;
      final restoring=!signedIn&&session.restorePending;
      return ListView(padding:const EdgeInsets.all(20),children:[
        if(!signedIn&&!restoring)...[
          const Center(child:TeyzaWordmark(width:158)),
          const SizedBox(height:24),
          Text(businessIntent?'Business owner sign-in':'Shopper sign-in',style:Theme.of(context).textTheme.headlineSmall),
          const SizedBox(height:8),
          if(hint!=null)Text('Use the same '+registrationProviderLabel(hint)+' account you used on the registration website.'),
        ],
        if(busy||!session.isReady)const LinearProgressIndicator(),
        if(error!=null)Padding(padding:const EdgeInsets.symmetric(vertical:12),
          child:Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error))),
        if(signedIn)...[
          if(widget.checkoutIntent)...[
            ListTile(contentPadding:EdgeInsets.zero,leading:PersonalPicture(session,size:50),
              title:Text(session.name?.trim().isNotEmpty==true?session.name!:'Teyza account'),subtitle:Text(session.email??'Signed in')),
            FilledButton(key:widget.cashAction!=null?const ValueKey('cash-confirm-account'):null,onPressed:busy?null:()=>Navigator.of(context).pop(true),child:Text(widget.cashAction!=null?'Continue as this account':widget.workIntent?'Continue to Skills Centre':widget.localIntent?'Continue shopping':widget.chatIntent?'Continue to chat':widget.rewardIntent?'Continue to Share & Earn':'Continue to checkout')),
            if(widget.cashAction!=null)Text('You are already signed in. You can continue or choose a different account.'),
          ]else if(!roleReady||roleUid!=session.userId)...[
            const LinearProgressIndicator(),
            const Padding(padding:EdgeInsets.all(12),child:Text('Opening your account…')),
          ]else...[
            identityCard(seller:businessIntent,busy:busy),
            const SizedBox(height:16),
            if(businessIntent)...[
              if(widget.cashBusinessLogin)...[
                const Text('Use your original business account. You may sign in with your registered mobile number or switch to a different social account.'),
                if(nativeAgentOwnerReady||widget.nativeSessionSaved)
                  OutlinedButton.icon(key:const ValueKey('directory-cash-native-owner'),onPressed:busy?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>const NativeAgentOwnerPage())),
                   icon:const Icon(Icons.phone_android),label:const Text('Business mobile number and password')),
              ],
              if(hint!=null&&selectedProvider!=hint)
                const Text('To continue with your original registration account, sign out and sign in again using the requested provider.'),
              if(!checkingOwner&&ownerStatus==DirectoryOwnerStatus.approved&&checkedUid==session.userId&&ownerSnapshot!=null)
                FilledButton.icon(key:const ValueKey('directory-manage-business'),onPressed:busy?null:openDashboard,
                  icon:const Icon(Icons.storefront_outlined),label:const Text('Manage my business')),
              const SizedBox(height:8),
              _ownerStatusCard(),
              const SizedBox(height:12),
              OutlinedButton.icon(key:const ValueKey('directory-continue-shopper'),
                onPressed:busy?null:()=>chooseRole(false),icon:const Icon(Icons.swap_horiz),label:const Text('Switch to shopper account')),
            ]else...[
              Card(child:ListTile(key:const ValueKey('account-view-vouchers'),leading:const Icon(Icons.confirmation_number_outlined,color:Color(0xFF0D5456)),title:const Text('View vouchers'),subtitle:const Text('Earned rewards, claims and verification status'),trailing:const Icon(Icons.chevron_right),onTap:busy?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>ReferralChallengePage(session:session,vouchersOnly:true))))),
              OutlinedButton.icon(onPressed:busy?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(
                builder:(_)=>businessMessages(session))),icon:const Icon(Icons.chat_bubble_outline),label:const Text('My conversations')),
              FilledButton.icon(onPressed:busy?null:()=>Navigator.of(context).popUntil((r)=>r.isFirst),
                icon:const Icon(Icons.shopping_bag_outlined),label:const Text('Continue shopping')),
              TextButton.icon(key:const ValueKey('directory-switch-seller'),onPressed:busy?null:()async{if(widget.nativeSessionSaved){await Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>const NativeAgentOwnerPage()));return;}if(mounted)chooseRole(true);},
                icon:const Icon(Icons.swap_horiz),label:const Text('Switch to business account')),
            ],
          ],
          const Divider(height:32),
          OutlinedButton(onPressed:busy?null:()=>perform(session.signOut),child:const Text('Sign out')),
        ]else if(restoring)...[
          const Text('Restoring your Teyza account…'),
          if(!busy&&restoring)...[
            const Text('Your sign-in is saved. Check your connection and try again.'),
            FilledButton.icon(onPressed:session.restore,icon:const Icon(Icons.refresh),label:const Text('Retry')),
            TextButton(onPressed:session.signOut,child:const Text('Sign out')),
          ]
        ]else...[
          if (hint == null&&!widget.checkoutIntent) Wrap(spacing: 8, runSpacing: 6, children: [
            ChoiceChip(key: const ValueKey('directory-shopper-intent'), label: const Text('Shopper'),
              selected: !businessIntent, onSelected: busy ? null : (_) => setState(() => businessIntent = false)),
            ChoiceChip(key: const ValueKey('directory-business-intent'), label: const Text('Business owner'),
              selected: businessIntent, onSelected: busy ? null : (_) => setState(() => businessIntent = true)),
          ]),
          const SizedBox(height:8),
          Text(businessIntent
            ? 'Use the same account you registered with. New to Teyza? Complete business registration below.'
            : (communityItemsQa&&widget.localIntent?'Create or sign in to your Teyza account using an available method below. No business registration is required.':'Sign in with Google, Apple or Facebook to use Teyza as a shopper. No business registration is required.')),
          const SizedBox(height:16),
          if(businessIntent&&nativeAgentOwnerReady&&hint==null&&!widget.checkoutIntent)
            OutlinedButton.icon(key:const ValueKey('directory-login-native-owner'),onPressed:busy?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>const NativeAgentOwnerPage())),
              icon:const Icon(Icons.phone_android),label:Text(communityItemsQa?'Sign in with mobile number and password':'Sign in with agent-registered mobile')),
          if(businessIntent&&agentPhoneReady&&hint==null&&!widget.checkoutIntent)
            OutlinedButton.icon(key:const ValueKey('directory-login-business-phone'),onPressed:busy||!session.isReady?null:()async{
              setState(()=>explicitRole=true);
              await showDialog<bool>(context:context,barrierDismissible:false,builder:(_)=>AgentOwnerLogin(session:session));
            },icon:const Icon(Icons.phone_android),label:Text(communityItemsQa?'Sign in with mobile number or SMS code':'Sign in with mobile number')),
          if(session.googleSignInAvailable)providerButton('google',Icons.account_circle_outlined,
            session.signInWithGoogle,session.googleSignInConfigured||session.googleRequest!=null),
          if(session.appleSignInAvailable)providerButton('apple',Icons.apple,session.signInWithApple,true),
          if(session.facebookSignInAvailable)providerButton('facebook',Icons.facebook,session.signInWithFacebook,true),
          if(hint=='apple'&&!session.appleSignInAvailable||communityItemsQa&&businessIntent&&!session.appleSignInAvailable)
            const Text('Sign in with Apple is available on iPhone. Use your original Apple account there.'),
          if(communityItemsQa&&businessIntent&&!session.facebookSignInAvailable)const Text('Facebook sign-in is not configured for this build.'),
          if(communityItemsQa&&businessIntent&&!nativeAgentOwnerReady&&!agentPhoneReady)const Text('Mobile sign-in is shown when the existing owner service confirms availability.'),
          const SizedBox(height:12),
          const Text('Browse nearby businesses without signing in.'),
        ],
        const SizedBox(height:24),
        if (!restoring&&!widget.checkoutIntent&&businessIntent&&(!signedIn || (roleReady&&!checkingOwner && const [DirectoryOwnerStatus.notRegistered,DirectoryOwnerStatus.draft,DirectoryOwnerStatus.needsCorrection].contains(ownerStatus)))) FilledButton.icon(style:FilledButton.styleFrom(backgroundColor:Colors.black,foregroundColor:Colors.white),key:const ValueKey('business-signup-website'),onPressed:()async{if(!signedIn)setState(()=>businessIntent=true);await widget.onSignup();},
          icon:const Icon(Icons.storefront_outlined),label:Padding(
            padding:const EdgeInsets.symmetric(vertical:12),child:Text(ownerStatus == DirectoryOwnerStatus.draft || ownerStatus == DirectoryOwnerStatus.needsCorrection
              ? 'Continue business registration' : 'Complete business registration'))),
        if (signedIn && roleReady&&businessIntent&&ownerStatus == DirectoryOwnerStatus.pendingReview) TextButton(onPressed: widget.onSignup,child: Text(ownerSnapshot?.membership?.state=='card_required'?'Complete R0 card verification':'View submitted application on website')),
        if (signedIn && roleReady&&businessIntent&&!checkingOwner && !needsOwnerHelp && const [DirectoryOwnerStatus.unavailable,DirectoryOwnerStatus.accountReview,DirectoryOwnerStatus.rejected].contains(ownerStatus))
          OutlinedButton.icon(key:const ValueKey('directory-check-registration-website'),onPressed:widget.onSignup,
            icon:const Icon(Icons.open_in_new),label:const Text('Check business registration on website')),
        const SizedBox(height:8),
        TextButton(onPressed:()=>widget.checkoutIntent?Navigator.of(context).pop(false):widget.seller?Navigator.of(context).pop():Navigator.of(context).popUntil((r)=>r.isFirst),child:Text(widget.localIntent||widget.seller?'Back to map':widget.chatIntent||widget.rewardIntent?'Back to businesses':widget.checkoutIntent?'Back to basket':'Back to businesses'))
      ]);
    })));
}
