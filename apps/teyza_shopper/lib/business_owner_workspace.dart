import 'business_hub.dart';
import 'vps_business_services.dart';
import 'selling_benefits.dart';
import 'teyza_work_page.dart';
import 'seller_notifications.dart';
import 'seller_push.dart';
import 'teyza_mobile_api.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import 'local_benefits.dart';
import 'benefits_hub.dart';
import 'listing_chat.dart';
import 'shopper_chat.dart' show ShopperConversation;
import 'package:geolocator/geolocator.dart';
import 'directory_owner_status.dart';
import 'shopper_auth.dart';
import 'profile_pictures.dart';
import 'shopper_design.dart';
import 'business_operations.dart';
import 'business_contacts.dart';
import 'vps_commerce_api.dart';
import 'owner_registration_documents.dart';
import 'verified_business_directory.dart';
import 'public_discovery_card.dart';
import 'shop_orders.dart';
import 'vps_merchant_products.dart';
import 'product_sourcing.dart';
import 'local_benefits_api.dart';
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
  final VerifiedBusinessSearch? publishedSearch;
  const BusinessOwnerWorkspace({super.key,required this.session,required this.initial,
    required this.onRegistration,this.lookup,this.publishedSearch});
  @override State<BusinessOwnerWorkspace> createState()=>_BusinessOwnerWorkspaceState();
}
class _BusinessOwnerWorkspaceState extends State<BusinessOwnerWorkspace> with WidgetsBindingObserver {
  late final String? uid=widget.session.userId;
  late DirectoryOwnerSnapshot snapshot=widget.initial;
  int unread=0;
  StreamSubscription<void>? notices;
  Future<void> updateUnread()async{
    if(!sameOwner||snapshot.membership==null)return;
    try{
      final data=await TeyzaMobileApi(widget.session).call('notification_list');
      if(mounted&&sameOwner)setState(()=>unread=mobileRows(data['notifications']).where((row)=>row['read']!=true).length);
    }catch(_){/* A lost connection must not clear the unread count. */}
  }
  Future<void> inbox()async{
    await Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>SellerNotificationsPage(session:widget.session)));
    if(mounted&&sameOwner){await updateUnread();if(mounted)await refresh();}
  }
  int tab=0, blocks=1;
  bool checking=false,continuous=false,cap=true;
  bool get sameOwner=>!accountChanged&&uid!=null&&widget.session.userId==uid&&widget.session.idToken!=null&&!widget.session.anonymousShopper;
  bool get approved=>sameOwner&&snapshot.status==DirectoryOwnerStatus.approved;
  @override void initState(){
    super.initState();WidgetsBinding.instance.addObserver(this);
    widget.session.addListener(changed);
    if(snapshot.membership!=null){
      unawaited(updateUnread());
      notices=SellerPush(widget.session).updates.stream.listen((_){
        if(mounted&&sameOwner){unawaited(updateUnread());unawaited(refresh());}
      });
    }
    unawaited(loadStorefront());
  }

  VerifiedBusinessListing? published;
  int profileRequest=0;
  Future<void> loadStorefront() async {
    final reg=snapshot.registrationId,p=snapshot.profile,request=++profileRequest;
    if(!approved||reg==null||reg.isEmpty||p==null||!snapshot.verifiedMembershipActive)return;
    bool current()=>mounted&&approved&&profileRequest==request&&snapshot.registrationId==reg;
    if(teyzaVpsCommerceEnabled){
      unawaited(checkSavedAddress(reg,request));
    }
    if(snapshot.mapPublicationPending==true&&teyzaVpsCommerceEnabled){
      unawaited(ownerMapReview(widget.session,reg).then((state){
        if(!current()||locating||mapReviewMessage!=null)return;
        setState(()=>mapReviewMessage=switch(state){
          'pending_review'=>'Location sent to Admin. Waiting for review.',
          'needs_correction'=>'Admin requested a location correction. Capture the shop pin again.',
          'not_required'=>'Location recorded. Refresh your business profile.',
          _=>'Confirm your location at the shop to request a map pin.'
        });
      },onError:(Object _){if(current()&&!locating&&mapReviewMessage==null)setState(()=>mapReviewMessage='Could not refresh the location review. Try again.');}));
    }
    final query=p.name.trim();
    if(query.length<2)return;
    try{
      final search=widget.publishedSearch;
      if(search==null&&!teyzaVpsCommerceEnabled)return;
      final rows=await (search??findVerifiedBusinesses)(query.length<=80?query:query.substring(0,80));
      if(!current())return;
      // Never substitute a similarly named business or a private registration image.
      final match=rows.where((item)=>item.id==reg).firstOrNull;
      if(match!=null)setState(()=>published=match);
    }catch(_){ /* Keep the owner's registration summary available offline. */ }
  }
  void openSourcing(){
    if(!approved||checking||!snapshot.verifiedMembershipActive||snapshot.registrationId==null)return;
    final reg=snapshot.registrationId!;
    Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>ProductSourcingPage(
      session:widget.session,owner:reg,
      findSuppliers:(p)=>openBenefit('Wholesale',product:p),
      supply:()=>openBenefit('Wholesale',supplying:true))));
  }
  void openBenefit(String start,{LocalRow? product,bool supplying=false}){
    if(!mounted||!approved||checking||snapshot.registrationId==null)return;
    final dashboard=ModalRoute.of(context);
    final registration= snapshot.registrationId!;
    Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>LocalBenefits(
      session:widget.session,owner:registration,initialTab:start,sourcingProduct:product,initialSupplying:supplying,
      chat:(id,name) async {
        if(!mounted||!approved||checking||dashboard?.isActive!=true||
           snapshot.registrationId!=registration||!vpsCommerceId(id)||id==registration)return;
        await Navigator.of(context).push(MaterialPageRoute<void>(
          builder:(_)=>businessMessages(widget.session,shop:ShopperConversation(id,name))));
      },products:(){
        if(!mounted||!approved||dashboard?.isActive!=true)return;
        Navigator.of(context).popUntil((r)=>r==dashboard);
        select(1);
      })));
  }
  bool accountChanged=false;
  void changed(){if(mounted&&!sameOwner)setState((){accountChanged=true;snapshot=const DirectoryOwnerSnapshot(DirectoryOwnerStatus.unavailable);});}
  @override void dispose(){notices?.cancel();widget.session.removeListener(changed);WidgetsBinding.instance.removeObserver(this);super.dispose();}
  @override void didChangeAppLifecycleState(AppLifecycleState state){if(state==AppLifecycleState.resumed&&sameOwner&&!editingPhoto&&ModalRoute.isCurrentOf(context)==true)unawaited(refresh());}
  Future<void> refresh()async{
    if(!sameOwner||checking)return;
    setState(()=>checking=true);
    DirectoryOwnerSnapshot value;
    try{value=await (widget.lookup?.call()??fetchDirectoryOwnerSnapshot(widget.session));}
    catch(_){value=const DirectoryOwnerSnapshot(DirectoryOwnerStatus.unavailable);}
    if(!mounted)return;
    setState((){checking=false;published=null;mapReviewMessage=null;addressConfirmed=null;addressCheckFailed=false;snapshot=sameOwner?value:const DirectoryOwnerSnapshot(DirectoryOwnerStatus.unavailable);});
    unawaited(loadStorefront());
  }
  Future<void> grow()async{
    if(!approved||checking)return;
    final choice=await showModalBottomSheet<int>(context:context,showDragHandle:true,
      backgroundColor:Colors.white,shape:const RoundedRectangleBorder(borderRadius:BorderRadius.vertical(top:Radius.circular(28))),
      builder:(ctx)=>SafeArea(child:SingleChildScrollView(padding:const EdgeInsets.fromLTRB(20,4,20,22),child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        Text('Grow your business',style:Theme.of(ctx).textTheme.headlineSmall),
        const SizedBox(height:6),const Text('Choose what you want to do on Teyza.'),
        const SizedBox(height:16),
        Card(color:const Color(0xFFEAF4F2),child:ListTile(key:const ValueKey('growth-sell-option'),contentPadding:const EdgeInsets.all(14),
          leading:const CircleAvatar(backgroundColor:TeyzaDesign.forest,foregroundColor:Colors.white,child:Icon(Icons.storefront_outlined)),
          title:const Text('Sell on Teyza',style:TextStyle(fontWeight:FontWeight.w800)),subtitle:const Text('Add products and sell · R99/month'),
          trailing:const Icon(Icons.chevron_right),onTap:()=>Navigator.pop(ctx,1))),
        Card(color:const Color(0xFFF8F3E8),child:ListTile(key:const ValueKey('growth-advertise-option'),contentPadding:const EdgeInsets.all(14),
          leading:const CircleAvatar(backgroundColor:Color(0xFF866727),foregroundColor:Colors.white,child:Icon(Icons.campaign_outlined)),
          title:const Text('Advertise your business',style:TextStyle(fontWeight:FontWeight.w800)),subtitle:const Text('Reach more customers · R29/7 days'),
          trailing:const Icon(Icons.chevron_right),onTap:()=>Navigator.pop(ctx,3))),
      ]))));
    if(mounted&&approved&&choice!=null)setState(()=>tab=choice);
  }
  void registrationDocuments(){
    final reg=snapshot.registrationId;
    if(!approved||checking||reg==null)return;
    Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>OwnerRegistrationDocumentsPage(
      session:widget.session,registrationId:reg,profile:snapshot.profile)));
  }
  void openContacts(){
    final id=snapshot.registrationId;
    if(!approved||checking||id==null)return;
    Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>BusinessContactsPage(
      session:widget.session,registrationId:id,
      publicSettings:()=>settings(BusinessOperationsSection.contacts))));
  }
  void settings(BusinessOperationsSection section){
    if(!approved||checking)return;
    Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>BusinessOperationsPage(session:widget.session,registrationId:snapshot.registrationId,section:section)));
  }
  bool locating=false;
  bool? addressConfirmed;
  bool addressCheckFailed=false;
  Future<void> checkSavedAddress(String reg,int request)async{
    try{
      final state=await ownerMapReview(widget.session,reg,capture:{'method':'confirm_address','confirm':false});
      if(mounted&&approved&&snapshot.registrationId==reg&&profileRequest==request&&!locating){
        setState((){addressConfirmed=state=='not_required';addressCheckFailed=false;});
      }
    }catch(_){
      if(mounted&&approved&&snapshot.registrationId==reg&&profileRequest==request&&!locating){
        setState(()=>addressCheckFailed=true);
      }
    }
  }
  bool get showAddressReminder=>addressConfirmed==false||addressCheckFailed;
  bool get showMapReminder=>snapshot.mapPublicationPending==true&&mapReviewMessage!='Location recorded. Refresh your business profile.';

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
      setState((){addressConfirmed=state=='not_required';addressCheckFailed=false;});
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(state=='not_required'?'Address confirmed. Map placement is checked separately.':'Address confirmation requires review.')));
    }catch(_){
      if(mounted&&approved)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Could not confirm the address. Refresh your business account and try again.')));
    }finally{if(mounted)setState(()=>locating=false);}
  }
  Future<void> contactSupport()async{
    if(!approved||checking)return;
    final uri=Uri.https('wa.me','/27798261972',{'text':'Hi Teyza, I need help with my business account.'});
    var opened=false;
    try{opened=await launchUrl(uri,mode:LaunchMode.externalApplication);}catch(_){}
    if(mounted&&!opened)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('WhatsApp could not open. Contact +27 79 826 1972 or email support@teyza.co.za.')));
  }
  Future<void> advertiseProduct()async{
    if(!approved||checking||!sameOwner||snapshot.registrationId==null)return;
    final reg=snapshot.registrationId!;
    final uid=widget.session.userId;
    try{
      final result=await VpsCommerceApi(widget.session).call('merchant_products');
      if(!mounted||!sameOwner||uid!=widget.session.userId||reg!=snapshot.registrationId)return;
      if(result['registrationId']!=reg)throw StateError('Business changed.');
      final list=mobileRows(result['products']).where((p)=>vpsCommerceId(p['id'])&&p['published']==true&&p['stock'] is int&&p['stock']>0&&p['name'] is String&&p['priceCents'] is int).toList();
      final product=await showModalBottomSheet<String>(context:context,useSafeArea:true,showDragHandle:true,builder:(ctx)=>ListenableBuilder(
        listenable:widget.session,builder:(_,__)=>!sameOwner||uid!=widget.session.userId?const Text('Sign in again.'):ListView(shrinkWrap:true,padding:const EdgeInsets.all(16),children:[
          Text('Choose a product to promote',style:Theme.of(ctx).textTheme.titleLarge),
          const Text('Use a published product with available stock. You will review the advert and price before payment.'),
          if(list.isEmpty)...[
            const Text('No published products with stock. Add products first.'),
            FilledButton(onPressed:(){Navigator.pop(ctx);select(1);},child:const Text('Add products')),
          ],
          for(final p in list)ListTile(title:Text(p['name']),subtitle:Text(localMoney(p['priceCents'])),trailing:const Icon(Icons.chevron_right),onTap:()=>Navigator.pop(ctx,p['id'] as String)),
        ])));
      if(product!=null&&mounted&&sameOwner&&reg==snapshot.registrationId&&uid==widget.session.userId){
        final checked=await LocalApi(widget.session).call('advert_product',{'owner':reg,'id':product});
        if(!mounted||!sameOwner||reg!=snapshot.registrationId||uid!=widget.session.userId)return;
        if(checked['shop']!=reg||checked['product'] is! Map||checked['product']['id']!=product)throw StateError('Product unavailable.');
        await openGrowthWebsite(true,product:product);
      }
    }catch(_){if(mounted&&sameOwner)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Could not load your catalogue. Open Products and refresh.')));}
  }
  Future<void> openGrowthWebsite(bool advertising,{String? product})async{
    if(!approved||checking)return;
    final reg=snapshot.registrationId;
    if(reg==null||!RegExp(r'^[a-f0-9-]{36}$').hasMatch(reg)){
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Refresh your verified business profile before continuing.')));return;
    }
    final uri=Uri.https('teyza.co.za','/business-growth.html',{'service':advertising?'advertise':'sell','business':reg,
      if(advertising&&product!=null&&vpsCommerceId(product))'product':product,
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
  bool editingPhoto=false;
  Future<void> editLogo()=>editBusinessPicture();
  Future<void> editCover()=>editBusinessPicture(cover:true);
  Future<void> editBusinessPicture({bool cover=false})async{
    final reg=snapshot.registrationId;
    if(editingPhoto||!approved||checking||reg==null)return;
    editingPhoto=true;
    final old=cover?published?.details.coverUrl:published?.details.logoUrl;
    try{
      final saved=await editProfilePicture(context,widget.session,business:reg,label:name,cover:cover);
      if(!mounted||!approved||snapshot.registrationId!=reg)return;
      if(saved&&old!=null&&old.isNotEmpty)unawaited(NetworkImage(old).evict());
      if(saved){
        setState(()=>published=null);
        await loadStorefront();
      }
    }finally{editingPhoto=false;}
  }
  Future<void> editAbout()async{
    final reg=snapshot.registrationId;
    if(editingPhoto||!approved||checking||reg==null)return;
    editingPhoto=true;
    try{
      final changed=await Navigator.of(context).push<bool>(MaterialPageRoute(builder:(_)=>BusinessAboutEditor(session:widget.session,business:reg)));
      if(changed==true&&mounted&&approved&&snapshot.registrationId==reg){
        setState(()=>published=null);await loadStorefront();
      }
    }finally{editingPhoto=false;}
  }
  Widget ownerCard({bool showOpen=true,bool compact=false}){
    final p=snapshot.profile;
    final listing=published;
    final details=listing?.details??const PublicCardDetails();
    final area=[p?.area,p?.city,p?.province].whereType<String>().map((v)=>v.trim()).where((v)=>v.isNotEmpty&&!(p?.address??'').toLowerCase().contains(v.toLowerCase())).toSet().join(', ');
    final type=p?.businessType.replaceAll('_',' ').trim()??'';
    return Container(key:const ValueKey('owner-registration-profile-card'),padding:const EdgeInsets.all(18),
      decoration:BoxDecoration(gradient:TeyzaDesign.brandGradient,borderRadius:BorderRadius.circular(24)),
      child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        if(!compact&&snapshot.registrationId!=null)...[
          ClipRRect(borderRadius:BorderRadius.circular(16),child:AspectRatio(aspectRatio:16/9,child:PublicBusinessCover(details:details,verified:listing!=null))),
          Align(alignment:Alignment.centerLeft,child:TextButton.icon(key:const ValueKey('seller-edit-cover'),style:TextButton.styleFrom(foregroundColor:Colors.white),onPressed:checking?null:editCover,icon:const Icon(Icons.photo_camera_outlined),label:Text(details.coverUrl.isEmpty?'Add shop cover photo':'Edit shop cover photo'))),
          const SizedBox(height:8),
        ],
        Row(crossAxisAlignment:CrossAxisAlignment.center,children:[
          InkWell(onTap:checking||snapshot.registrationId==null?null:editLogo,
            borderRadius:BorderRadius.circular(16),
            child:Stack(children:[
              Container(width:64,height:64,decoration:BoxDecoration(color:Colors.white.withValues(alpha:.17),borderRadius:BorderRadius.circular(16)),
                child:ClipRRect(borderRadius:BorderRadius.circular(16),child:PublicBusinessArtwork(
                  details:details,verified:listing!=null,fit:BoxFit.contain,fallback:const Icon(Icons.storefront_outlined,color:Colors.white,size:30)))),
              if(snapshot.registrationId!=null)const Positioned(right:0,bottom:0,child:CircleAvatar(radius:12,backgroundColor:Colors.white,
                child:Icon(Icons.photo_camera_outlined,size:15,color:TeyzaDesign.forest))),
            ])),
          const SizedBox(width:13),
          Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            Text(name,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(color:Colors.white,fontSize:22,fontWeight:FontWeight.w800)),
            const SizedBox(height:4),const Row(children:[Icon(Icons.verified,color:Colors.white,size:16),SizedBox(width:6),Expanded(child:Text('Teyza Verified',style:TextStyle(color:Colors.white,fontWeight:FontWeight.w600)))]),
          ])),
        ]),
        if(snapshot.registrationId!=null)Align(alignment:Alignment.centerLeft,
          child:TextButton.icon(key:const ValueKey('seller-edit-picture'),
            style:TextButton.styleFrom(foregroundColor:Colors.white),
            onPressed:checking?null:editLogo,icon:const Icon(Icons.edit_outlined,size:18),
            label:Text(details.logoUrl.isEmpty?'Add logo or shop photo':'Edit logo or shop photo'))),
        if(type.isNotEmpty)...[
          const SizedBox(height:10),Text(type,style:const TextStyle(color:Colors.white,fontWeight:FontWeight.w700)),
        ],
        if(snapshot.registrationId!=null)TextButton.icon(key:const ValueKey('seller-edit-about'),style:TextButton.styleFrom(foregroundColor:Colors.white),onPressed:checking?null:editAbout,icon:const Icon(Icons.edit_note),label:Text(details.aboutBusiness.isEmpty?'Add about your business':'Edit about your business')),
        if(details.aboutBusiness.isNotEmpty)...[
          const SizedBox(height:4),Text(details.aboutBusiness,key:const ValueKey('owner-public-about'),maxLines:3,overflow:TextOverflow.ellipsis,style:const TextStyle(color:Colors.white)),
        ],
        if(p!=null&&p.address.isNotEmpty)...[
          const SizedBox(height:14),Row(crossAxisAlignment:CrossAxisAlignment.start,children:[const Icon(Icons.location_on_outlined,color:Colors.white,size:17),const SizedBox(width:6),Expanded(child:Text(p.address,style:const TextStyle(color:Colors.white,fontSize:13)))])],
        if(area.isNotEmpty)Padding(padding:const EdgeInsets.only(top:3,left:23),child:Text(area,style:const TextStyle(color:Colors.white))),
        if(snapshot.mapPublicationPending!=null||listing!=null)
          Padding(padding:const EdgeInsets.only(top:8),child:Text(
            (listing?.mapPending??snapshot.mapPublicationPending)==true?
              (listing==null?'Map pin pending':'Address listed · Map pin pending'):
            listing==null?'Location recorded · Publication unconfirmed':'Public profile · Location recorded',
            key:const ValueKey('owner-map-status'),style:const TextStyle(color:Colors.white,fontWeight:FontWeight.w600))),
        if(listing!=null)TextButton.icon(key:const ValueKey('owner-public-preview'),
          style:TextButton.styleFrom(foregroundColor:Colors.white),
          onPressed:checking?null:()=>openVerifiedBusinessProfile(context,listing),
          icon:const Icon(Icons.visibility_outlined),label:const Text('View public profile')),
        const SizedBox(height:14),
        Container(padding:const EdgeInsets.symmetric(horizontal:12,vertical:10),decoration:BoxDecoration(color:Colors.white.withValues(alpha:.13),borderRadius:BorderRadius.circular(13)),
          child:Row(children:[const Icon(Icons.card_membership_outlined,color:Colors.white,size:19),const SizedBox(width:8),
            Expanded(child:Text(snapshot.verifiedMembershipActive?'Listing membership active':'Listing membership not confirmed',
              style:const TextStyle(color:Colors.white,fontWeight:FontWeight.w700,fontSize:13)))])),
        if(showOpen)...[
          const SizedBox(height:10),
          FilledButton.tonalIcon(key:const ValueKey('owner-view-registration-card'),onPressed:checking?null:registrationDocuments,
            icon:const Icon(Icons.badge_outlined),label:const Text('View profile & documents')),
        ],
      ]));
  }
  Widget dashboardAction(IconData icon,String title,String detail,VoidCallback action)=>Material(
    color:Colors.white,borderRadius:BorderRadius.circular(18),child:InkWell(onTap:checking?null:action,borderRadius:BorderRadius.circular(18),
      child:Container(padding:const EdgeInsets.all(13),decoration:BoxDecoration(borderRadius:BorderRadius.circular(18),border:Border.all(color:TeyzaDesign.border)),
        child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Container(width:39,height:39,decoration:BoxDecoration(color:TeyzaDesign.softMint,borderRadius:BorderRadius.circular(12)),child:Icon(icon,color:TeyzaDesign.forest,size:21)),
          const SizedBox(height:10),Text(title,style:const TextStyle(fontSize:15,fontWeight:FontWeight.w800)),
          const SizedBox(height:3),Text(detail,style:const TextStyle(fontSize:12,color:TeyzaDesign.muted)),
        ]))));
  Widget dashboardRow(Widget left,Widget right)=>Padding(padding:const EdgeInsets.only(bottom:10),child:Row(crossAxisAlignment:CrossAxisAlignment.start,children:[Expanded(child:left),const SizedBox(width:10),Expanded(child:right)]));
  Widget home()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    const Text('Business overview',style:TextStyle(fontSize:23,fontWeight:FontWeight.w800)),
    const SizedBox(height:5),const Text('Manage your profile, customers and payments.',style:TextStyle(color:TeyzaDesign.muted)),
    const SizedBox(height:14),ownerCard(compact:true),
    if(snapshot.membership case final Membership m)
      Card(child:Padding(padding:const EdgeInsets.all(16),child:Column(
        crossAxisAlignment:CrossAxisAlignment.stretch,children:[
          Text(m.name,style:Theme.of(context).textTheme.titleLarge),
          Text(m.status),
          Text(m.firstPaymentCollected?'Initial R${m.firstRate} payment confirmed':'Initial R${m.firstRate} payment not confirmed',
            key:const ValueKey('first-membership-payment-status'),style:const TextStyle(fontWeight:FontWeight.w700)),
          if(m.firstPaymentCollected&&m.due!=null&&!m.cancelled)Text('R${m.rate} renewal due on ${MaterialLocalizations.of(context).formatMediumDate(m.due!)}'),
          if(!m.firstPaymentCollected&&!m.cancelled)Text('R${m.firstRate} first month, then R${m.rate} per month.'),
          if(m.agentAssisted&&!m.firstPaymentCollected&&!m.cancelled&&approved&&
              const ['activation_required','checkout','queued','processing'].contains(m.state))
            FilledButton.icon(key:const ValueKey('agent-membership-activate'),
              onPressed:checking||!sameOwner?null:()async{
                final opened=await launchUrl(Uri.https('teyza.co.za','/business-membership-activation.html'),mode:LaunchMode.externalApplication);
                if(!opened&&mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Could not open secure membership activation.')));
              },icon:const Icon(Icons.lock_outline),label:Text(m.state=='activation_required'?'Activate membership':'Continue membership payment')),
          if(m.receipts.isNotEmpty)ExpansionTile(title:const Text('Payment receipts'),children:[for(final r in m.receipts)ListTile(title:SelectableText(r))]),
          OutlinedButton.icon(key:const ValueKey('membership-refresh-payment'),onPressed:checking||!sameOwner?null:refresh,
            icon:const Icon(Icons.refresh),label:Text(checking?'Checking payment status…':'Check payment status')),
        ]))),
    if(approved&&snapshot.registrationId!=null)...[
      const SizedBox(height:12),
      if (snapshot.verifiedMembershipActive && vpsCommerceId(snapshot.registrationId))
        Card(color:TeyzaDesign.softMint,margin:const EdgeInsets.only(bottom:12),child:ListTile(
          key:const ValueKey('owner-supplier-matching'),
          leading:const Icon(Icons.handshake_outlined,color:TeyzaDesign.forest),
          title:const Text('Find suppliers & buyers',style:TextStyle(fontWeight:FontWeight.bold)),
          subtitle:Text(snapshot.mapPublicationPending==true
            ? 'Check your map location to match nearby.'
            : 'Request prices, compare quotes or supply local businesses.'),
          trailing:const Icon(Icons.chevron_right),
          onTap:checking?null:openSourcing)),
      SellerActions(onOpen:openBenefit),
    ],
    const SizedBox(height:12),
    if(showAddressReminder||showMapReminder)Card(margin:EdgeInsets.zero,child:Column(children:[
      if(showAddressReminder)ListTile(leading:const Icon(Icons.location_on_outlined,color:TeyzaDesign.forest),title:Text(addressCheckFailed?'Check business address status':'Confirm business address',style:const TextStyle(fontWeight:FontWeight.w700)),
        subtitle:Text(addressCheckFailed?'Unable to verify saved confirmation. Retry.':snapshot.profile?.address.isNotEmpty==true?'Review saved address':'Address requires confirmation'),
        trailing:const Icon(Icons.chevron_right),onTap:checking||locating?null:addressCheckFailed?refresh:confirmBusinessAddress),
      if(showMapReminder) ...[
        const Divider(height:1,indent:16,endIndent:16),
        ListTile(leading:const Icon(Icons.my_location,color:TeyzaDesign.forest),title:const Text('Set my shop map pin'),subtitle:Text(locating?'Checking location…':'Request public map placement'),trailing:const Icon(Icons.chevron_right),onTap:checking||locating?null:captureShopLocation),
        if(mapReviewMessage!=null)Padding(padding:const EdgeInsets.all(12),child:Text(mapReviewMessage!)),
      ],
    ])),
    if(approved&&workEnabled)Card(child:ListTile(key:const ValueKey('teyza-work-employer'),leading:const Icon(Icons.work_outline,color:TeyzaDesign.forest),title:const Text('Staffing & recruitment'),subtitle:const Text('Free vacancies and local talent'),trailing:const Icon(Icons.chevron_right),onTap:checking?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>TeyzaWorkPage(call:socialWork(widget.session),employer:true))))),
    const SizedBox(height:22),Text('Manage business',style:Theme.of(context).textTheme.titleLarge),
    const SizedBox(height:10),
    dashboardRow(dashboardAction(Icons.shopping_bag_outlined,'Orders','Manage customer orders',()=>select(5)),dashboardAction(Icons.chat_bubble_outline,'Messages','Customer enquiries',()=>select(6))),
    dashboardRow(dashboardAction(Icons.inventory_2_outlined,'Products','Catalogue & stock',()=>select(1)),dashboardAction(Icons.account_balance_wallet_outlined,'Get paid','Cash & card payments',()=>settings(BusinessOperationsSection.payments))),
    dashboardRow(dashboardAction(Icons.local_shipping_outlined,'Delivery','Collection & delivery',()=>settings(BusinessOperationsSection.delivery)),dashboardAction(Icons.contact_phone_outlined,'Contacts','Find & add business contacts',openContacts)),
    if(approved)Card(child:ListTile(
      key:const ValueKey('business-tools-177'),
      leading:const Icon(Icons.dashboard_customize_outlined,color:TeyzaDesign.forest),
      title:const Text('Business tools'),
      subtitle:const Text('Growth plan, marketing, quotes, stock and more'),
      trailing:const Icon(Icons.chevron_right),
      onTap:checking||!sameOwner?null:(){
        final business=name;
        Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>BusinessHub(
          session:widget.session,name:business,
          orders:(){if(mounted&&sameOwner)select(5);},
          chat:(){if(mounted&&sameOwner)select(6);},
          suppliers:(){if(mounted&&sameOwner)openBenefit('Wholesale');},
        )));
      })),
    if(approved&&businessServices158Enabled)Card(child:ListTile(key:const ValueKey('business-services-158'),leading:const Icon(Icons.home_repair_service_outlined,color:TeyzaDesign.forest),title:const Text('Business Services'),subtitle:const Text('Service listings, quotations & bookings'),trailing:const Icon(Icons.chevron_right),onTap:checking||!sameOwner?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>BusinessServiceOwnerPage(session:widget.session))))),
    const SizedBox(height:6),
    Card(margin:EdgeInsets.zero,child:Column(children:[
      ListTile(leading:const Icon(Icons.notifications_outlined),title:const Text('Notifications'),trailing:const Icon(Icons.chevron_right),onTap:()=>settings(BusinessOperationsSection.notifications)),
      const Divider(height:1,indent:16,endIndent:16),
      ListTile(leading:const Icon(Icons.support_agent),title:const Text('Teyza support'),trailing:const Icon(Icons.chevron_right),onTap:()=>select(7)),
    ])),
  ]);
  Widget products()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    if(snapshot.membership case final Membership m)
      panel(m.name,m.tier=='plus'?'Selling is included with an active Business Plus membership.':'Business Listing does not include online selling.')
    else panel('Sell on Teyza','R99 per month for the selling subscription. Your existing listing membership does not include selling.'),
    if(snapshot.verifiedMembershipActive)FilledButton.icon(onPressed:checking?null:openSourcing,icon:const Icon(Icons.price_check),label:const Text('Product costs & suppliers')),
    if(teyzaVpsCommerceEnabled) FilledButton.icon(onPressed:checking||snapshot.registrationId==null?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>VpsMerchantProductsPage(session:widget.session,registrationId:snapshot.registrationId!))),icon:const Icon(Icons.inventory_2_outlined),label:const Text('Manage products and stock'))
    else const ListTile(leading:Icon(Icons.inventory_2_outlined),title:Text('Add products'),subtitle:Text('Catalogue, pricing and stock require the verified selling entitlement and connected merchant service.')),
    const SellingBenefits(),
    if(snapshot.membership==null)FilledButton.icon(key:const ValueKey('sell-now'),onPressed:checking?null:()=>openGrowthWebsite(false),icon:const Icon(Icons.open_in_new),label:const Text('Sell now')),
    if(snapshot.membership==null)const Text('Continue on the secure Teyza website using your original business account. Selling is R99 per month, separate from listing. Eligible businesses can review recurring consent, pay with Paystack and manage their subscription on the website.'),
  ]);
  Widget advertising()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    panel('Advertise on Teyza','Choose a product from your selling catalogue or promote your whole business. R29 per seven-day block.'),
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
    FilledButton.icon(key:const ValueKey('advertise-product'),onPressed:checking?null:advertiseProduct,icon:const Icon(Icons.inventory_2_outlined),label:const Text('Promote a product')),
    OutlinedButton.icon(key:const ValueKey('advertise-your-shop'),onPressed:checking?null:()=>openGrowthWebsite(true),icon:const Icon(Icons.storefront_outlined),label:const Text('Promote whole business')),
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
    FilledButton.icon(onPressed:checking?null:contactSupport,icon:const Icon(Icons.chat_bubble_outline),label:const Text('Chat on WhatsApp')),
    const Text('+27 79 826 1972'),
    const SizedBox(height:12),
    const Text('Opens the official Teyza WhatsApp chat. Never share passwords, OTPs or card details.'),
  ]);
  Widget profile(){
    final p=snapshot.profile;
    final date=p?.membershipEndsAt?.toLocal();
    return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      ownerCard(),
      const SizedBox(height:12),
      Card(child:ListTile(key:const ValueKey('owner-personal-photo'),
        leading:PersonalPicture(widget.session,size:42),title:const Text('Edit personal profile picture'),
        subtitle:const Text('Private to your shopper account'),trailing:const Icon(Icons.chevron_right),
        onTap:checking?null:()=>editProfilePicture(context,widget.session))),
      Card(child:ListTile(leading:const Icon(Icons.folder_copy_outlined,color:TeyzaDesign.forest),title:const Text('Registration & uploaded documents'),subtitle:const Text('Private business verification records'),trailing:const Icon(Icons.chevron_right),onTap:checking?null:registrationDocuments)),
      if(p!=null)...[
        ListTile(leading:const Icon(Icons.location_on_outlined),title:Text(p.address.isEmpty?'Address unavailable':p.address),subtitle:Text([p.area,p.city,p.province].where((s)=>s.isNotEmpty).join(', '))),
        ListTile(leading:const Icon(Icons.category_outlined),title:const Text('Business category'),subtitle:Text(p.category)),
      ],
      panel('Listing membership',snapshot.verifiedMembershipActive?'Active':'Not confirmed'),
      if(date!=null) ListTile(leading:const Icon(Icons.event_outlined),title:const Text('Current membership ends'),subtitle:Text(MaterialLocalizations.of(context).formatFullDate(date))),
      panel('Public map',publication),
      ListTile(leading:const Icon(Icons.location_on_outlined),title:Text(addressConfirmed==true?'Business address confirmed':'Confirm business address'),subtitle:addressConfirmed==true?const Text('Contact support if the address changes.'):null,onTap:checking||locating||addressConfirmed==true?null:confirmBusinessAddress),
      ListTile(leading:const Icon(Icons.contact_phone_outlined),title:const Text('Public contact details'),onTap:()=>settings(BusinessOperationsSection.contacts)),
      ListTile(leading:const Icon(Icons.account_balance_wallet_outlined),title:const Text('Get paid'),onTap:()=>settings(BusinessOperationsSection.payments)),
      ListTile(leading:const Icon(Icons.local_shipping_outlined),title:const Text('Delivery & collection'),onTap:()=>settings(BusinessOperationsSection.delivery)),
      ListTile(leading:const Icon(Icons.notifications_outlined),title:const Text('Notifications'),onTap:()=>settings(BusinessOperationsSection.notifications)),
      ListTile(leading:const Icon(Icons.support_agent),title:const Text('Teyza support'),onTap:()=>select(7)),
      OutlinedButton.icon(onPressed:widget.onRegistration,icon:const Icon(Icons.open_in_new),label:const Text('View registration status on website')),
    ]);
  }
  @override Widget build(BuildContext context)=>Scaffold(
    backgroundColor:const Color(0xFFF5F7F6),
    appBar:AppBar(title:Text(switch(tab){4=>'Business profile',1=>'Products',3=>'Advertising',5=>'Manage orders',6=>'Customer messages',7=>'Support',_=>'My business'}),
      actions:[
        if(approved&&snapshot.membership!=null)IconButton(tooltip:'Membership and notifications',onPressed:checking?null:inbox,icon:Badge.count(count:unread,isLabelVisible:unread>0,child:const Icon(Icons.notifications_outlined)))
        else if(approved)IconButton(key:const ValueKey('business-bell'),tooltip:'Notifications',onPressed:checking?null:()=>settings(BusinessOperationsSection.notifications),icon:const Icon(Icons.notifications_outlined)),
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
