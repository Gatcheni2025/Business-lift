import 'package:flutter/material.dart';
import 'native_owner_registration_page.dart';
import 'native_agent_owner.dart';
import 'native_agent_selling_page.dart';
import 'native_agent_shop_page.dart';
import 'native_owner_location_page.dart';

/// Isolated native registration status page, deliberately not a legacy
/// ShopperSession or seller entitlement. Shop tools use the isolated native
/// bearer and server-derived merchant registration.
class NativeAgentOwnerPage extends StatefulWidget {
  final NativeOwnerClient? client;
  final String? invitation;
  const NativeAgentOwnerPage({super.key,this.client,this.invitation});
  @override State<NativeAgentOwnerPage> createState()=>_NativeAgentOwnerPageState();
}
class _NativeAgentOwnerPageState extends State<NativeAgentOwnerPage>{
  late final client=widget.client??NativeOwnerClient(allowControlledPilot:true);
  final mobile=TextEditingController(),secret=TextEditingController();
  NativeOwnerStatus? status;
  bool busy=true,otp=false,commerceReady=false,onboardingReady=false;
  NativeSellingStatus? selling;
  String? challenge,error;
  @override void initState(){super.initState();_start();if(widget.invitation!=null)WidgetsBinding.instance.addPostFrameCallback((_) {if(mounted)_registration(invitation:widget.invitation);});}
  @override void dispose(){mobile.dispose();secret.dispose();if(widget.client==null)client.dispose();super.dispose();}
  Future<void> _start() async{
    try{final onboarding=await client.onboardingReady();final s=await client.status();final commerce=await _commerce(s);if(mounted)setState((){status=s;commerceReady=commerce?.approved==true;selling=commerce;onboardingReady=onboarding;});}
    catch(_){if(mounted)setState(()=>error='Registration status is temporarily unavailable.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  Future<void> _run() async{
    if(busy)return;
    setState((){busy=true;error=null;});
    try{
      if(otp&&challenge==null){
        final c=await client.startOtp(mobile.text);
        if(mounted)setState(()=>challenge=c);
      }else{
        final value=secret.text;secret.clear();
        if(otp){await client.confirmOtp(challenge!,value);}else{await client.password(mobile.text,value);}
        final next=await client.status();if(next==null)throw const NativeOwnerUnavailable(401);
        final commerce=await _commerce(next);
        if(mounted)setState((){status=next;commerceReady=commerce?.approved==true;selling=commerce;challenge=null;mobile.clear();});
      }
    }catch(_){if(mounted)setState(()=>error='Could not verify this sign-in. Check your details or try again later.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  Future<NativeSellingStatus?> _commerce(NativeOwnerStatus? s) async {
    if(s?.businessApproved!=true)return null;
    try{return await client.sellingStatus();}catch(_){return null;}
  }
  Future<void> _open(Widget page) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>page));
    if(mounted){setState(()=>busy=true);await _start();}
  }
  Future<void> _registration({String? invitation}) async{
    await Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>NativeOwnerRegistrationPage(client:client,signedIn:status!=null&&invitation==null,invitation:invitation)));
    if(mounted){setState(()=>busy=true);await _start();}
  }
  Future<void> _logout() async{
    if(busy)return;
    setState(()=>busy=true);
    try{
      final confirmed=await client.logout();
      if(mounted)setState((){status=null;selling=null;commerceReady=false;challenge=null;error=confirmed?null:'Signed out on this device. Server sign-out could not be confirmed.';});
    }catch(_){if(mounted)setState(()=>error='Sign-out could not be completed. Try again.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  String _heading(NativeOwnerStatus s)=>switch(s.state){
    'approved'=>'Business approved', 'pending_review'=>'Awaiting Admin review',
    'needs_correction'=>'Correction required','rejected'=>'Application not approved',
    'verification_expired'=>'Verification needs review',_=>'Continue your registration'
  };
  Widget _section(String title,List<Widget> children)=>Padding(padding:const EdgeInsets.only(top:20),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    Text(title,style:Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight:FontWeight.w700)),
    const SizedBox(height:8),Card(clipBehavior:Clip.antiAlias,child:Column(children:children))
  ]));
  Widget _tile(IconData icon,String title,String subtitle,VoidCallback? onTap)=>ListTile(
    leading:CircleAvatar(backgroundColor:const Color(0xffe6f2ec),foregroundColor:const Color(0xff09694f),child:Icon(icon)),
    title:Text(title,style:const TextStyle(fontWeight:FontWeight.w600)),subtitle:Text(subtitle),trailing:onTap==null?null:const Icon(Icons.chevron_right),onTap:onTap,
  );
  Widget _profile(NativeBusinessProfile p,NativeOwnerStatus s)=>Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    Container(width:double.infinity,padding:const EdgeInsets.all(20),decoration:BoxDecoration(borderRadius:BorderRadius.circular(20),gradient:const LinearGradient(colors:[Color(0xff06483f),Color(0xff11795f)])),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Row(children:[const CircleAvatar(radius:27,backgroundColor:Colors.white,foregroundColor:Color(0xff09694f),child:Icon(Icons.storefront,size:28)),const SizedBox(width:14),Expanded(child:Text(p.name,style:const TextStyle(color:Colors.white,fontSize:24,fontWeight:FontWeight.w700)))]),
      const SizedBox(height:12),
      if(p.category.isNotEmpty)Text(p.category.replaceAll('_',' '),style:const TextStyle(color:Colors.white70)),
      const SizedBox(height:8),
      const Row(children:[Icon(Icons.verified,color:Colors.white,size:21),SizedBox(width:7),Text('Teyza Verified',style:TextStyle(color:Colors.white,fontWeight:FontWeight.w600))]),
      const SizedBox(height:12),
      Text(s.membershipActive?'Free business listing · R0/month':'Listing activation pending',style:const TextStyle(color:Colors.white)),
    ])),
    const SizedBox(height:12),
    if(!p.locationReady)Card(color:const Color(0xfffff4d8),child:Padding(padding:const EdgeInsets.all(14),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      const Text('Make your business visible on the map',style:TextStyle(fontWeight:FontWeight.w700)),
      const Text('Your listing is approved. Confirm the address and location so customers can find you.'),
      const SizedBox(height:8),FilledButton.icon(onPressed:busy?null:()=>_open(NativeOwnerLocationPage(client:client,profile:p)),icon:const Icon(Icons.location_on_outlined),label:const Text('Confirm business address'))
    ]))),
    _section('Your business',[
      _tile(Icons.storefront_outlined,'View business profile',p.locationReady?'Approved business details':'Map publication pending',busy?null:()=>_open(Scaffold(appBar:AppBar(title:const Text('Business profile')),body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[Text(p.name,style:Theme.of(context).textTheme.headlineMedium),const Text('Teyza Verified'),const SizedBox(height:12),Text([p.address,p.area,p.city,p.province].where((v)=>v.isNotEmpty).join(', ')),Text(p.category.replaceAll('_',' ')),const SizedBox(height:16),Text(p.locationReady?'Location confirmed; public discovery depends on directory publication.':'Location verification pending')]))))),
      const Divider(height:1),
      _tile(Icons.location_on_outlined,'Business address',[p.address,p.area,p.city,p.province].where((v)=>v.isNotEmpty).join(', '),busy||p.locationReady?null:()=>_open(NativeOwnerLocationPage(client:client,profile:p))),
    ]),
    _section('Manage business',[
      _tile(Icons.inventory_2_outlined,'Products','Manage catalogue and stock',busy?null:()=>_open(NativeAgentShopPage(client:client))),
      const Divider(height:1),
      _tile(Icons.receipt_long_outlined,'Orders','View and manage customer orders',busy?null:()=>_open(NativeAgentShopPage(client:client,initialOrders:true))),
    ]),
    _section('Selling & payments',[
      _tile(Icons.shopping_bag_outlined,selling?.sellingActive==true?'Selling subscription active':'Sell on Teyza',selling?.sellingActive==true?'Manage subscription':'Optional R99/month · listing stays free',busy?null:()=>_open(NativeAgentSellingPage(client:client))),
      if(!commerceReady)_tile(Icons.info_outline,'Selling status unavailable','Refresh or open selling to check current availability.',null),
    ]),
  ]);
  @override Widget build(BuildContext context)=>Scaffold(
    appBar:AppBar(title:Text(status?.businessApproved==true?'My business':'Business account')),
    body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
      if(busy)const LinearProgressIndicator(),
      if(error!=null)Padding(padding:const EdgeInsets.symmetric(vertical:12),child:Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error))),
      if(status!=null)...[
        if(status!.profile!=null)_profile(status!.profile!,status!),
        if(!status!.businessApproved||status!.profile==null)Text(_heading(status!),style:Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height:8),
        if(!status!.businessApproved||status!.profile==null)Text(status!.businessApproved?(status!.membershipActive?'Welcome to Teyza! Your business has been verified and your free listing is active.':'Your business has been approved. Refresh to check your listing.'):'Your account does not confer business approval.'),
        const SizedBox(height:16),
        OutlinedButton(onPressed:busy?null:()async{setState(()=>busy=true);await _start();},child:const Text('Refresh status')),
        if(!status!.businessApproved&&onboardingReady)FilledButton(onPressed:busy?null:()=>_registration(),child:const Text('Continue registration in the App')),
        OutlinedButton(onPressed:busy?null:_logout,child:const Text('Sign out')),
      ]else...[
        Text('Sign in with your mobile number',style:Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height:8),
        const Text('For accounts registered by a Teyza agent. Use the mobile number and password created when your number was verified. No Google or Apple sign-in is required.'),
        const SizedBox(height:16),
        if(onboardingReady)SegmentedButton<bool>(segments:const [ButtonSegment(value:false,label:Text('Password')),ButtonSegment(value:true,label:Text('SMS code'))],selected:{otp},
          onSelectionChanged:busy?null:(v)=>setState((){otp=v.first;challenge=null;secret.clear();error=null;})),
        TextField(controller:mobile,enabled:!busy&&challenge==null,autofillHints:const [AutofillHints.telephoneNumber],keyboardType:TextInputType.phone,decoration:const InputDecoration(labelText:'Mobile number')),
        if(!otp||challenge!=null)TextField(controller:secret,enabled:!busy,obscureText:!otp,keyboardType:otp?TextInputType.number:TextInputType.visiblePassword,
          autofillHints:otp?const [AutofillHints.oneTimeCode]:const [AutofillHints.password],decoration:InputDecoration(labelText:otp?'Six-digit SMS code':'Password')),
        if(challenge!=null)TextButton(onPressed:busy?null:()=>setState((){challenge=null;secret.clear();}),child:const Text('Change mobile number')),
        const SizedBox(height:16),
        FilledButton(onPressed:busy?null:_run,child:Text(otp&&challenge==null?'Send verification code':'Sign in')),
        if(onboardingReady)OutlinedButton.icon(onPressed:busy?null:()=>_registration(),icon:const Icon(Icons.person_add_alt_1),label:const Text('Register with an agent invitation')),
      ]
    ])),
  );
}
