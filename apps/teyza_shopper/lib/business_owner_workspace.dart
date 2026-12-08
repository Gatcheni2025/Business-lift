import 'dart:async';
import 'package:flutter/material.dart';
import 'directory_owner_status.dart';
import 'shopper_auth.dart';
import 'shopper_design.dart';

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
      const Text('Plan activation is separate from listing approval. No payment starts here.'),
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
  bool get sameOwner=>uid!=null&&widget.session.userId==uid&&widget.session.idToken!=null&&!widget.session.anonymousShopper;
  bool get approved=>sameOwner&&snapshot.status==DirectoryOwnerStatus.approved;
  @override void initState(){
    super.initState();WidgetsBinding.instance.addObserver(this);
    widget.session.addListener(changed);
  }
  void changed(){if(mounted&&!sameOwner)setState(()=>snapshot=const DirectoryOwnerSnapshot(DirectoryOwnerStatus.unavailable));}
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
  Widget tile(IconData icon,String title,String description,int next)=>Card(child:InkWell(
    onTap:()=>setState(()=>tab=next),borderRadius:BorderRadius.circular(16),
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
  String get publication=>snapshot.mapPublicationPending==true?'Map placement awaiting verification':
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
    const SizedBox(height:18),Text('Manage your business',style:Theme.of(context).textTheme.titleLarge),
    const SizedBox(height:8),
    Row(crossAxisAlignment:CrossAxisAlignment.start,children:[Expanded(child:tile(Icons.inventory_2_outlined,'Products','Selling plan · R99/month',1)),Expanded(child:tile(Icons.campaign_outlined,'Advertising','R29 per 7 days',3))]),
    Row(crossAxisAlignment:CrossAxisAlignment.start,children:[Expanded(child:tile(Icons.storefront_outlined,'Business profile','View verified details',4)),Expanded(child:tile(Icons.card_membership_outlined,'Membership','Review current listing',4))]),
  ]);
  Widget products()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    panel('Sell on Teyza','R99 per month for the selling subscription. Your existing listing membership does not include selling.'),
    const ListTile(leading:Icon(Icons.inventory_2_outlined),title:Text('Add products'),subtitle:Text('Catalogue, pricing and stock require the verified selling entitlement and connected merchant service.')),
    panel('Activation not connected yet','Product management will be enabled only after the server verifies your selling plan. No payment or product publication is started from this screen.'),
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
      continuous?(cap?'Renew weekly up to '+(blocks*7).toString()+' days. Maximum estimated spend R'+(blocks*29).toString()+'.':'Renew weekly until cancelled. No maximum total selected.'):'One campaign for '+(blocks*7).toString()+' days; no renewal.'),
    panel('Campaign estimate only','Activation, verified payment, campaign submission and review are not connected yet. This estimate creates no advert or debit authorisation.'),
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
      if(date!=null) ListTile(leading:const Icon(Icons.event_outlined),title:const Text('Current membership ends'),subtitle:Text(MaterialLocalizations.of(context).formatMediumDate(date))),
      panel('Public map',publication),
      OutlinedButton.icon(onPressed:widget.onRegistration,icon:const Icon(Icons.open_in_new),label:const Text('View registration status on website')),
    ]);
  }
  @override Widget build(BuildContext context)=>Scaffold(
    appBar:AppBar(title:Text(tab==4?'Business profile':tab==1?'Products':tab==3?'Advertising':'My business'),
      actions:[IconButton(tooltip:'Refresh verified business',onPressed:checking?null:refresh,icon:const Icon(Icons.refresh))]),
    body:SafeArea(child:!approved?Center(child:Padding(padding:const EdgeInsets.all(24),child:Column(mainAxisSize:MainAxisSize.min,children:[
      const Text('Verified business access is unavailable. Sign in with your original account or refresh.'),
      TextButton(onPressed:checking||!sameOwner?null:refresh,child:const Text('Refresh')),
    ]))):ListView(padding:const EdgeInsets.all(16),children:[
      if(checking)const LinearProgressIndicator(),
      switch(tab){1=>products(),3=>advertising(),4=>profile(),_=>home()},
    ])),
    bottomNavigationBar:approved?SafeArea(child:NavigationBar(selectedIndex:tab,onDestinationSelected:(index){
      if(checking)return;if(index==2){unawaited(grow());return;}setState(()=>tab=index);
    },destinations:const [
      NavigationDestination(icon:Icon(Icons.home_outlined),label:'Home'),
      NavigationDestination(icon:Icon(Icons.inventory_2_outlined),label:'Products'),
      NavigationDestination(icon:CircleAvatar(backgroundColor:TeyzaDesign.forest,child:Icon(Icons.add,color:Colors.white)),label:'Grow'),
      NavigationDestination(icon:Icon(Icons.campaign_outlined),label:'Ads'),
      NavigationDestination(icon:Icon(Icons.person_outline),label:'Profile'),
    ])):null);
}
