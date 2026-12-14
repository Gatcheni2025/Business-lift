import 'dart:async';
import 'package:flutter/material.dart';
import 'listing_chat.dart';
import 'package:geolocator/geolocator.dart';
import 'directory_owner_status.dart';
import 'shopper_auth.dart';
import 'shopper_design.dart';
import 'business_operations.dart';
import 'vps_commerce_api.dart';
import 'seller_banking_page.dart';
import 'shop_orders.dart';
import 'vps_merchant_products.dart';
import 'package:url_launcher/url_launcher.dart';

// Listing approval is independent of paid commerce and advertising.
// Until the VPS merchant and billing contracts exist, display honest plan
// information and calculations; do not authorize purchases or seller writes.
class BusinessGrowthPage extends StatefulWidget {
  const BusinessGrowthPage({super.key});
  @override
  State<BusinessGrowthPage> createState()=>_BusinessGrowthPageState();
}
class _BusinessGrowthPageState extends State<BusinessGrowthPage> {
  final controller=PageController();
  int page=0;
  @override void dispose(){controller.dispose();super.dispose();}
  Widget offer(BuildContext context,{required int index,required IconData icon,required String title,
    required String price,required List<String> benefits,required String button}){
    return ListView(padding:const EdgeInsets.all(20),children:[
      Container(padding:const EdgeInsets.all(24),decoration:BoxDecoration(
        gradient:index==0?TeyzaDesign.businessesGradient:TeyzaDesign.brandGradient,
        borderRadius:BorderRadius.circular(28)),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Icon(icon,size:52,color:index==0?TeyzaDesign.ink:Colors.white),
          const SizedBox(height:20),
          Text(title,style:TextStyle(fontSize:28,fontWeight:FontWeight.w800,color:index==0?TeyzaDesign.ink:Colors.white)),
          const SizedBox(height:8),
          Text(price,style:TextStyle(fontSize:22,fontWeight:FontWeight.w800,color:index==0?TeyzaDesign.ink:Colors.white)),
        ])),
      const SizedBox(height:18),
      for(final benefit in benefits) ListTile(contentPadding:EdgeInsets.zero,leading:const Icon(Icons.check_circle_outline,color:TeyzaDesign.leaf),title:Text(benefit)),
      const SizedBox(height:12),
      FilledButton(onPressed:()=>Navigator.of(context).pop(index),child:Text(button)),
      const SizedBox(height:8),
      const Text('Plan activation is separate from listing approval. Continue on the Teyza website to review the offer. No payment starts here.'),
    ]);
  }
  @override Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:const Text('Grow on Teyza')),
    body:SafeArea(child:Column(children:[
      Row(mainAxisAlignment:MainAxisAlignment.center,children:[
        ChoiceChip(label:const Text('Advertise'),selected:page==0,onSelected:(_)=>controller.animateToPage(0,duration:const Duration(milliseconds:250),curve:Curves.easeOut)),
        const SizedBox(width:8),
        ChoiceChip(label:const Text('Sell'),selected:page==1,onSelected:(_)=>controller.animateToPage(1,duration:const Duration(milliseconds:250),curve:Curves.easeOut)),
      ]),
      Expanded(child:PageView(controller:controller,onPageChanged:(value)=>setState(()=>page=value),children:[
        offer(context,index:0,icon:Icons.campaign_outlined,title:'Advertise on Teyza',price:'R29 / 7 days',
          benefits:const ['Promote your business or products','Reach customers in your local area','Choose a once-off or continuous campaign'],button:'Plan an advert'),
        offer(context,index:1,icon:Icons.storefront_outlined,title:'Sell on Teyza',price:'R99 / month',
          benefits:const ['Add and manage your product catalogue','Show prices and stock','Reach shoppers and manage orders when merchant services are active'],button:'Explore selling'),
      ])),
      Padding(padding:const EdgeInsets.only(bottom:12),child:Text(page==0?'1 of 2 · Swipe to see selling':'2 of 2 · Swipe to see advertising')),
    ])));
}

class BusinessOwnerWorkspace extends StatefulWidget {
  final ShopperSession session;
  final DirectoryOwnerSnapshot initial;
  final Future<DirectoryOwnerSnapshot> Function()? lookup;
  final Future<void> Function() onRegistration;
  const BusinessOwnerWorkspace({super.key,required this.session,required this.initial,
    required this.onRegistration,this.lookup});
  @override State<BusinessOwnerWorkspace> createState()=>_BusinessOwnerWorkspaceState();
}
class _BusinessOwnerWorkspaceState extends State<BusinessOwnerWorkspace> with WidgetsBindingObserver {
  late final String? uid=widget.session.userId;
  late DirectoryOwnerSnapshot snapshot=widget.initial;
  int tab=0, blocks=1;
  bool checking=false,continuous=false,cap=true;
  bool get sameOwner=>!accountChanged&&uid!=null&&widget.session.userId==uid&&widget.session.idToken!=null&&!widget.session.anonymousShopper;
  bool get approved=>sameOwner&&snapshot.status==DirectoryOwnerStatus.approved;
  @override void initState(){
    super.initState();WidgetsBinding.instance.addObserver(this);
    widget.session.addListener(changed);
  }
  bool accountChanged=false;
  void changed(){if(mounted&&!sameOwner)setState((){accountChanged=true;snapshot=const DirectoryOwnerSnapshot(DirectoryOwnerStatus.unavailable);});}
  @override void dispose(){widget.session.removeListener(changed);WidgetsBinding.instance.removeObserver(this);super.dispose();}
  @override void didChangeAppLifecycleState(AppLifecycleState state){if(state==AppLifecycleState.resumed&&sameOwner)unawaited(refresh());}
  Future<void> refresh()async{
    if(!sameOwner||checking)return;
    setState(()=>checking=true);
    DirectoryOwnerSnapshot value;
    try{value=await (widget.lookup?.call()??fetchDirectoryOwnerSnapshot(widget.session));}
    catch(_){value=const DirectoryOwnerSnapshot(DirectoryOwnerStatus.unavailable);}
    if(!mounted)return;
    setState((){checking=false;snapshot=sameOwner?value:const DirectoryOwnerSnapshot(DirectoryOwnerStatus.unavailable);});
  }
  Future<void> grow()async{
    final choice=await Navigator.of(context).push<int>(MaterialPageRoute(builder:(_)=>const BusinessGrowthPage()));
    if(mounted&&approved&&choice!=null)setState(()=>tab=choice==0?3:1);
  }
  void settings(BusinessOperationsSection section){
    if(!approved||checking)return;
    Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>BusinessOperationsPage(session:widget.session,registrationId:snapshot.registrationId,section:section)));
  }
  bool locating=false;
  String? mapReviewMessage;
  Future<void> captureShopLocation() async {
    final business=snapshot.registrationId;
    if(locating||!approved||business==null)return;
    setState((){locating=true;mapReviewMessage=null;});
    try{
      var state=await ownerMapReview(widget.session,business);
      if(!mounted||!approved)return;
      if(state=='capture_required'||state=='needs_correction'){
        final consent=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(
          title:const Text('Are you at your business?'),
          content:Text('At ${snapshot.profile?.address??name}, use this device’s GPS to request a public map pin. Teyza will review the location.'),
          actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),
            FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Use business GPS'))],
        ));
        if(consent!=true||!mounted||!approved)return;
        var permission=await Geolocator.checkPermission();
        if(permission==LocationPermission.denied)permission=await Geolocator.requestPermission();
        if(permission!=LocationPermission.always&&permission!=LocationPermission.whileInUse){
          throw StateError('Allow location access while at the business and try again.');
        }
        final position=await Geolocator.getCurrentPosition(locationSettings:const LocationSettings(
          accuracy:LocationAccuracy.high,timeLimit:Duration(seconds:20)));
        if(!mounted||!approved)return;
        final age=DateTime.now().difference(position.timestamp);
        if(!position.accuracy.isFinite||position.accuracy<=0||position.accuracy>100||
            !position.latitude.isFinite||position.latitude< -35||position.latitude> -22||
            !position.longitude.isFinite||position.longitude<16||position.longitude>34||
            age>const Duration(minutes:5)||age< const Duration(seconds:-30)){
          throw StateError('GPS could not confirm the premises. Move closer to the storefront and try again.');
        }
        state=await ownerMapReview(widget.session,business,capture:{
          'latitude':position.latitude,'longitude':position.longitude,'accuracyM':position.accuracy,
          'capturedAt':position.timestamp.millisecondsSinceEpoch,'onSite':true,'publicationConsent':true,
        });
      }
      if(!mounted||!approved)return;
      setState(()=>mapReviewMessage=state=='pending_review'?'Your business location is waiting for Admin review.':
        state=='not_required'?'Your business already has a recorded location.':'Refresh your profile and check the location review.');
      if(state=='not_required')await refresh();
    }on StateError catch(e){
      if(mounted&&approved)setState(()=>mapReviewMessage=e.message.toString());
    }catch(_){
      if(mounted&&approved)setState(()=>mapReviewMessage='Could not confirm your location. Check that GPS and internet access are available, then try again.');
    }finally{if(mounted)setState(()=>locating=false);}
  }
  Future<void> confirmBusinessAddress() async {
    final business=snapshot.registrationId;
    final address=snapshot.profile?.address.trim()??'';
    if(!approved||checking||locating||business==null)return;
    if(address.isEmpty){
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Your saved address is missing. Contact Teyza support to correct it.')));
      return;
    }
    final confirmed=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(
      title:const Text('Confirm business address'),
      content:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.start,children:[
        const Text('Check that this is your current business address.'),
        const SizedBox(height:12),Text(address,style:const TextStyle(fontWeight:FontWeight.w700)),
        const SizedBox(height:12),
        const Text('If the address is incorrect, choose Cancel and contact support for a verified correction. Confirming this address does not buy an advert.'),
      ]),
      actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),
        FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Confirm address'))],
    ));
    if(confirmed!=true||!mounted||!approved||snapshot.registrationId!=business)return;
    setState(()=>locating=true);
    try{
      final state=await ownerMapReview(widget.session,business,capture:{'method':'confirm_address','confirm':true});
      if(!mounted||!approved||snapshot.registrationId!=business)return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(state=='not_required'?'Business address confirmed.':'Address confirmation requires review.')));
    }catch(_){
      if(mounted&&approved)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Could not confirm the address. Refresh your business account and try again.')));
    }finally{if(mounted)setState(()=>locating=false);}
  }
  Future<void> contactSupport()async{
    if(!approved||checking)return;
    final uri=Uri(scheme:'mailto',path:'support@teyza.co.za',query:'subject=Teyza%20business%20support');
    var opened=false;
    try{opened=await launchUrl(uri,mode:LaunchMode.externalApplication);}catch(_){}
    if(mounted&&!opened)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Email support@teyza.co.za for assistance.')));
  }
  Future<void> openGrowthWebsite(bool advertising)async{
    if(!approved||checking)return;
    final reg=snapshot.registrationId;
    if(reg==null||!RegExp(r'^[a-f0-9-]{36}$').hasMatch(reg)){
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Refresh your verified business profile before continuing.')));return;
    }
    final uri=Uri.https('teyza.co.za','/business-growth.html',{'service':advertising?'advertise':'sell','business':reg,
      if(advertising)'blocks':blocks.toString(),if(advertising)'mode':continuous?'continuous':'once',
      if(advertising)'capped':(!continuous||cap).toString()});
    var opened=false;
    try{opened=await launchUrl(uri,mode:LaunchMode.externalApplication);}catch(_){}
    if(mounted&&!opened)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('The Teyza website could not open. Please try again.')));
  }
  void select(int next){if(!approved||checking)return;setState(()=>tab=next);}
  Widget tile(IconData icon,String title,String description,int next)=>actionTile(icon,title,description,()=>select(next));
  Widget actionTile(IconData icon,String title,String description,VoidCallback action)=>Card(child:InkWell(
    onTap:action,borderRadius:BorderRadius.circular(16),
    child:Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Icon(icon,color:TeyzaDesign.forest,size:28),const SizedBox(height:10),
      Text(title,style:const TextStyle(fontSize:16,fontWeight:FontWeight.w800)),
      const SizedBox(height:4),Text(description),
    ]))));
  Widget panel(String title,String body)=>Card(child:Padding(padding:const EdgeInsets.all(16),
    child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Text(title,style:Theme.of(context).textTheme.titleLarge),const SizedBox(height:8),Text(body),
    ])));
  String get name=>snapshot.profile?.name??'Your approved business';
  String get publication=>snapshot.mapPublicationPending==true?'Address-only business listing':
    snapshot.mapPublicationPending==false?'Location recorded · public visibility not yet confirmed':'Map publication status unavailable';
  Widget home()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    Container(padding:const EdgeInsets.all(20),decoration:BoxDecoration(gradient:TeyzaDesign.brandGradient,
      borderRadius:BorderRadius.circular(24)),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      const Icon(Icons.verified_outlined,color:Colors.white,size:34),const SizedBox(height:12),
      Text(name,style:const TextStyle(color:Colors.white,fontSize:25,fontWeight:FontWeight.w800)),
      const Text('Approved business',style:TextStyle(color:Colors.white)),
      const SizedBox(height:18),
      Text(snapshot.membershipActive==true?(snapshot.profile?.freeListingActive==true?'Free listing membership active':'Listing membership active'):'Listing membership not confirmed',style:const TextStyle(color:Colors.white,fontSize:18,fontWeight:FontWeight.bold)),
      const SizedBox(height:6),Text(publication,style:const TextStyle(color:Colors.white)),
    ])),
    if(snapshot.mapPublicationPending==true)...[
      OutlinedButton.icon(onPressed:checking||locating?null:captureShopLocation,
        icon:const Icon(Icons.my_location),label:Text(locating?'Checking location…':'Set my shop map pin')),
      if(mapReviewMessage!=null)Text(mapReviewMessage!),
      const SizedBox(height:12),
      panel('Confirm your business address','Review and confirm your saved premises address. Map placement is a separate step.'),
      OutlinedButton.icon(onPressed:checking||locating?null:confirmBusinessAddress,icon:const Icon(Icons.location_on_outlined),label:const Text('Confirm business address')),
    ],
    const SizedBox(height:18),Text('Manage your business',style:Theme.of(context).textTheme.titleLarge),
    const SizedBox(height:8),
    Row(crossAxisAlignment:CrossAxisAlignment.start,children:[Expanded(child:tile(Icons.shopping_bag_outlined,'Orders','Order activity',5)),Expanded(child:tile(Icons.chat_bubble_outline,'Customer chat','Customer enquiries',6))]),
    Row(crossAxisAlignment:CrossAxisAlignment.start,children:[Expanded(child:tile(Icons.inventory_2_outlined,'Products','Selling plan · R99/month',1)),Expanded(child:tile(Icons.campaign_outlined,'Advertising','R29 per 7 days',3))]),
    Row(crossAxisAlignment:CrossAxisAlignment.start,children:[Expanded(child:actionTile(Icons.account_balance_wallet_outlined,'Get paid','Cash & online payments',()=>settings(BusinessOperationsSection.payments))),Expanded(child:actionTile(Icons.local_shipping_outlined,'Delivery','Collection & delivery',()=>settings(BusinessOperationsSection.delivery)))]),
    Row(crossAxisAlignment:CrossAxisAlignment.start,children:[Expanded(child:actionTile(Icons.notifications_outlined,'Notifications','Email & phone alerts',()=>settings(BusinessOperationsSection.notifications))),Expanded(child:tile(Icons.support_agent,'Teyza support','Get assistance',7))]),
    Row(crossAxisAlignment:CrossAxisAlignment.start,children:[Expanded(child:tile(Icons.storefront_outlined,'Business profile','View verified details',4)),Expanded(child:tile(Icons.card_membership_outlined,'Membership','Review current listing',4))]),
    if(teyzaVpsCommerceEnabled&&snapshot.registrationId!=null) actionTile(Icons.account_balance_outlined,'Banking & settlements','Add your bank account to receive customer payments',()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>SellerBankingPage(session:widget.session,registrationId:snapshot.registrationId!)))),
    actionTile(Icons.contact_phone_outlined,'Chat and call','Publish verified contact details',()=>settings(BusinessOperationsSection.contacts)),
  ]);
  Widget products()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    panel('Sell on Teyza','R99 per month for the selling subscription. Your existing listing membership does not include selling.'),
    if(teyzaVpsCommerceEnabled) FilledButton.icon(onPressed:checking||snapshot.registrationId==null?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>VpsMerchantProductsPage(session:widget.session,registrationId:snapshot.registrationId!))),icon:const Icon(Icons.inventory_2_outlined),label:const Text('Manage products and stock'))
    else const ListTile(leading:Icon(Icons.inventory_2_outlined),title:Text('Add products'),subtitle:Text('Catalogue, pricing and stock require the verified selling entitlement and connected merchant service.')),
    FilledButton.icon(key:const ValueKey('sell-now'),onPressed:checking?null:()=>openGrowthWebsite(false),icon:const Icon(Icons.open_in_new),label:const Text('Sell now')),
    const Text('Continue on the secure Teyza website using your original business account. Selling is R99 per month, separate from listing. Eligible businesses can review recurring consent, pay with Paystack and manage their subscription on the website.'),
  ]);
  Widget advertising()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    panel('Advertise on Teyza','Promote your products or business for R29 per seven-day block. Choose the campaign duration below.'),
    SegmentedButton<bool>(segments:const [ButtonSegment(value:false,label:Text('Once-off')),ButtonSegment(value:true,label:Text('Continuous'))],
      selected:{continuous},onSelectionChanged:(value)=>setState(()=>continuous=value.single)),
    if(continuous) SwitchListTile(contentPadding:EdgeInsets.zero,title:const Text('Set maximum campaign days'),value:cap,onChanged:(v)=>setState(()=>cap=v)),
    if(!continuous||cap)...[
      Text('Maximum duration: '+(blocks*7).toString()+' days',style:Theme.of(context).textTheme.titleMedium),
      Slider(key:const ValueKey('business-ad-days'),value:blocks.toDouble(),min:1,max:52,divisions:51,
        label:(blocks*7).toString()+' days',onChanged:(v)=>setState(()=>blocks=v.round())),
    ],
    panel(continuous?'R29 per 7 days':'Estimated once-off total: R'+(blocks*29).toString(),
      continuous?(cap?'Planned weekly renewal up to '+(blocks*7).toString()+' days. Maximum R'+(blocks*29).toString()+'. Automatic weekly billing is not yet enabled.':'Planned weekly renewal until cancelled. Automatic weekly billing is not yet enabled.'):'One campaign for '+(blocks*7).toString()+' days; no renewal.'),
    FilledButton.icon(key:const ValueKey('advertise-your-shop'),onPressed:checking?null:()=>openGrowthWebsite(true),icon:const Icon(Icons.open_in_new),label:const Text('Advertise your shop')),
    const Text('Review the confirmed once-off price on the secure Teyza website. Payment requires business clearance and confirmation of your saved business address. Paid advertisements are published after Admin review. Ongoing campaigns can be saved but automatic weekly billing is not enabled.'),
  ]);
  Widget orders()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    panel('Orders','View new, preparing, ready for collection, out for delivery, completed and cancelled orders when the merchant service is connected.'),
    if(teyzaVpsCommerceEnabled) FilledButton.icon(onPressed:checking?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>Scaffold(appBar:AppBar(title:const Text('Manage orders')),body:ShopOrdersPanel(session:widget.session,asOwner:true,api:VpsCommerceApi(widget.session))))),icon:const Icon(Icons.shopping_bag_outlined),label:const Text('Open order inbox'))
    else panel('Order inbox not connected','No live order count or customer payment status can be verified yet. Listing approval does not activate order processing.'),
    OutlinedButton.icon(onPressed:()=>settings(BusinessOperationsSection.notifications),icon:const Icon(Icons.notifications_outlined),label:const Text('Order notification preferences')),
    OutlinedButton.icon(onPressed:()=>settings(BusinessOperationsSection.payments),icon:const Icon(Icons.account_balance_wallet_outlined),label:const Text('Payment preferences')),
    OutlinedButton.icon(onPressed:()=>settings(BusinessOperationsSection.delivery),icon:const Icon(Icons.local_shipping_outlined),label:const Text('Delivery preferences')),
    TextButton(onPressed:()=>select(1),child:const Text('Explore selling plan')),
  ]);
  Widget chat()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    panel('Customer chat','Customers can message you directly on Teyza. Open your inbox to read their enquiries and reply.'),
    FilledButton.icon(onPressed:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>businessMessages(widget.session,asOwner:true))),
      icon:const Icon(Icons.forum_outlined),label:const Text('Open customer inbox')),
    FilledButton.icon(onPressed:()=>settings(BusinessOperationsSection.contacts),
      icon:const Icon(Icons.contact_phone_outlined),label:const Text('Manage phone and WhatsApp')),
    OutlinedButton.icon(onPressed:()=>settings(BusinessOperationsSection.notifications),icon:const Icon(Icons.notifications_outlined),label:const Text('Message alert preferences')),
    TextButton(onPressed:()=>select(7),child:const Text('Contact Teyza support')),
  ]);
  Widget support()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    panel('Teyza support','Get help with your profile, approval, subscriptions, products, payments and delivery.'),
    FilledButton.icon(onPressed:checking?null:contactSupport,icon:const Icon(Icons.mail_outline),label:const Text('Email Teyza support')),
    const Text('support@teyza.co.za'),
    const SizedBox(height:12),
    const Text('Direct support email is available through your mail app. In-app support conversations are not yet connected. Never share passwords, OTPs or card details.'),
  ]);
  Widget profile(){
    final p=snapshot.profile;
    final date=p?.membershipEndsAt?.toLocal();
    return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      panel(name,p==null?'Verified profile details are not available yet. Refresh your business account.':'Approved · '+p.businessType.replaceAll('_',' ')),
      if(p!=null)...[
        ListTile(leading:const Icon(Icons.location_on_outlined),title:Text(p.address.isEmpty?'Address unavailable':p.address),subtitle:Text([p.area,p.city,p.province].where((s)=>s.isNotEmpty).join(', '))),
        ListTile(leading:const Icon(Icons.category_outlined),title:const Text('Business category'),subtitle:Text(p.category)),
      ],
      panel('Listing membership',snapshot.membershipActive==true?(p?.freeListingActive==true?'Free listing active':'Active'):'Not confirmed'),
      if(date!=null) ListTile(leading:const Icon(Icons.event_outlined),title:const Text('Current membership ends'),subtitle:Text(MaterialLocalizations.of(context).formatFullDate(date))),
      panel('Public map',publication),
      ListTile(leading:const Icon(Icons.location_on_outlined),title:const Text('Confirm business address'),onTap:checking||locating?null:confirmBusinessAddress),
      ListTile(leading:const Icon(Icons.contact_phone_outlined),title:const Text('Public contact details'),onTap:()=>settings(BusinessOperationsSection.contacts)),
      ListTile(leading:const Icon(Icons.account_balance_wallet_outlined),title:const Text('Get paid'),onTap:()=>settings(BusinessOperationsSection.payments)),
      ListTile(leading:const Icon(Icons.local_shipping_outlined),title:const Text('Delivery & collection'),onTap:()=>settings(BusinessOperationsSection.delivery)),
      ListTile(leading:const Icon(Icons.notifications_outlined),title:const Text('Notifications'),onTap:()=>settings(BusinessOperationsSection.notifications)),
      ListTile(leading:const Icon(Icons.support_agent),title:const Text('Teyza support'),onTap:()=>select(7)),
      OutlinedButton.icon(onPressed:widget.onRegistration,icon:const Icon(Icons.open_in_new),label:const Text('View registration status on website')),
    ]);
  }
  @override Widget build(BuildContext context)=>Scaffold(
    appBar:AppBar(title:Text(switch(tab){4=>'Business profile',1=>'Products',3=>'Advertising',5=>'Manage orders',6=>'Customer messages',7=>'Support',_=>'My business'}),
      actions:[
        if(approved)IconButton(key:const ValueKey('business-bell'),tooltip:'Notifications',onPressed:checking?null:()=>settings(BusinessOperationsSection.notifications),icon:const Icon(Icons.notifications_outlined)),
        if(approved)IconButton(tooltip:'Teyza support',onPressed:checking?null:()=>select(7),icon:const Icon(Icons.support_agent)),
        IconButton(tooltip:'Refresh verified business',onPressed:checking?null:refresh,icon:const Icon(Icons.refresh)),
      ]),
    body:SafeArea(child:!approved?Center(child:Padding(padding:const EdgeInsets.all(24),child:Column(mainAxisSize:MainAxisSize.min,children:[
      const Text('Verified business access is unavailable. Sign in with your original account or refresh.'),
      TextButton(onPressed:checking||!sameOwner?null:refresh,child:const Text('Refresh')),
    ]))):ListView(padding:const EdgeInsets.all(16),children:[
      if(checking)const LinearProgressIndicator(),
      switch(tab){1=>products(),3=>advertising(),4=>profile(),5=>orders(),6=>chat(),7=>support(),_=>home()},
    ])),
    bottomNavigationBar:approved?SafeArea(child:NavigationBar(selectedIndex:tab==5?1:tab==6?3:tab==4?4:0,onDestinationSelected:(index){
      if(checking)return;if(index==2){unawaited(grow());return;}select(index==1?5:index==3?6:index);
    },destinations:const [
      NavigationDestination(icon:Icon(Icons.home_outlined),label:'Home'),
      NavigationDestination(icon:Icon(Icons.shopping_bag_outlined),label:'Orders'),
      NavigationDestination(icon:CircleAvatar(backgroundColor:TeyzaDesign.forest,child:Icon(Icons.add,color:Colors.white)),label:'Grow'),
      NavigationDestination(icon:Icon(Icons.chat_bubble_outline),label:'Chat'),
      NavigationDestination(icon:Icon(Icons.person_outline),label:'Profile'),
    ])):null);
}
