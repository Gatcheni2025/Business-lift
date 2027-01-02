import 'selling_benefits.dart';
import 'teyza_work_page.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import 'native_owner_registration_page.dart';
import 'native_agent_owner.dart';
import 'native_agent_selling_page.dart';
import 'native_agent_shop_page.dart';
import 'native_owner_location_page.dart';
import 'native_owner_storefront_page.dart';
import 'shopper_design.dart';
import 'verified_business_directory.dart';

/// Isolated native registration status page, deliberately not a legacy
/// ShopperSession or seller entitlement. Shop tools use the isolated native
/// bearer and server-derived merchant registration.
class NativeAgentOwnerPage extends StatefulWidget {
  final NativeOwnerClient? client;
  final String? invitation;
  final bool paymentReturn;
  const NativeAgentOwnerPage({super.key,this.client,this.invitation,this.paymentReturn=false});
  @override State<NativeAgentOwnerPage> createState()=>_NativeAgentOwnerPageState();
}
class _NativeAgentOwnerPageState extends State<NativeAgentOwnerPage> with WidgetsBindingObserver{
  late final client=widget.client??NativeOwnerClient(allowControlledPilot:true);
  final mobile=TextEditingController(),secret=TextEditingController();
  NativeOwnerStatus? status;
  bool busy=true,otp=false,commerceReady=false,onboardingReady=false;
  bool sessionChecked=false,sessionCheckFailed=false;
  NativeSellingStatus? selling;
  late bool _pendingPaymentReturn=widget.paymentReturn;
  String? challenge,error;
  Timer? _approvalTimer;
  @override void initState(){super.initState();WidgetsBinding.instance.addObserver(this);_start();if(widget.invitation!=null)WidgetsBinding.instance.addPostFrameCallback((_) {if(mounted)_registration(invitation:widget.invitation);});}
  @override void didChangeAppLifecycleState(AppLifecycleState state){if(state==AppLifecycleState.resumed)_checkApproval();}
  void _scheduleApproval(){
    if(status?.state=='pending_review'){_approvalTimer??=Timer.periodic(const Duration(seconds:30),(_)=>_checkApproval());}
    else{_approvalTimer?.cancel();_approvalTimer=null;}
  }
  void _checkApproval(){
    if(!mounted||busy||status==null||status!.businessApproved||status!.state!='pending_review'||ModalRoute.of(context)?.isCurrent!=true||WidgetsBinding.instance.lifecycleState==AppLifecycleState.paused||WidgetsBinding.instance.lifecycleState==AppLifecycleState.hidden||WidgetsBinding.instance.lifecycleState==AppLifecycleState.inactive)return;
    setState(()=>busy=true);_start();
  }
  @override void dispose(){_approvalTimer?.cancel();WidgetsBinding.instance.removeObserver(this);mobile.dispose();secret.dispose();if(widget.client==null)client.dispose();super.dispose();}
  Future<void> _start() async{
    try{if(mounted)setState(()=>error=null);final onboarding=await client.onboardingReady();final s=await client.status();final commerce=await _commerce(s);if(mounted)setState((){status=s;sessionChecked=true;sessionCheckFailed=false;commerceReady=commerce?.approved==true;selling=commerce;onboardingReady=onboarding;});}
    catch(_){if(mounted)setState((){sessionCheckFailed=true;error='Your account could not be restored. Try again; your sign-in has not been cleared.';});}
    finally{if(mounted){setState(()=>busy=false);_scheduleApproval();_resumePaymentReturn();}}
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
        if(mounted)setState((){status=next;sessionChecked=true;sessionCheckFailed=false;commerceReady=commerce?.approved==true;selling=commerce;challenge=null;mobile.clear();});
        if(mounted&&!otp&&onboardingReady&&next.state=='not_submitted'&&ModalRoute.of(context)?.isCurrent==true){
          await _registration();
        }
      }
    }catch(_){if(mounted)setState(()=>error='Could not verify this sign-in. Check your details or try again later.');}
    finally{if(mounted){setState(()=>busy=false);_scheduleApproval();_resumePaymentReturn();}}
  }
  void _resumePaymentReturn(){
    if(agentCommerceHeld)return;
    if(sessionCheckFailed||!_pendingPaymentReturn||status?.businessApproved!=true)return;
    WidgetsBinding.instance.addPostFrameCallback((_){
      if(!mounted||!_pendingPaymentReturn||ModalRoute.of(context)?.isCurrent!=true)return;
      _pendingPaymentReturn=false;
      _open(NativeAgentSellingPage(client:client,verifyOnOpen:true));
    });
  }
  Future<NativeSellingStatus?> _commerce(NativeOwnerStatus? s) async {
    if(agentCommerceHeld)return null;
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
      if(mounted)setState((){status=null;sessionChecked=true;sessionCheckFailed=false;_approvalTimer?.cancel();_approvalTimer=null;selling=null;commerceReady=false;challenge=null;error=confirmed?null:'Signed out on this device. Server sign-out could not be confirmed.';});
    }catch(_){if(mounted)setState(()=>error='Sign-out could not be completed. Try again.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  String _heading(NativeOwnerStatus s)=>switch(s.state){
    'approved'=>'Business approved', 'pending_review'=>'Awaiting Admin review',
    'needs_correction'=>'Correction required','rejected'=>'Application not approved',
    'verification_expired'=>'Verification needs review',_=>'Continue your registration'
  };
  String _address(NativeBusinessProfile? p)=>p==null?'':[p.address,p.area,p.city,p.province].where((v)=>v.isNotEmpty).join(', ');
  Widget _surface(Widget child)=>Material(
    color:Colors.white,
    shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(20),side:const BorderSide(color:TeyzaDesign.border)),
    clipBehavior:Clip.antiAlias,
    child:child,
  );
  Widget _section(String title,List<Widget> children)=>Padding(
    padding:const EdgeInsets.only(top:22),
    child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Text(title,style:Theme.of(context).textTheme.titleMedium?.copyWith(color:TeyzaDesign.ink,fontWeight:FontWeight.w700)),
      const SizedBox(height:10),
      _surface(Column(children:children)),
    ]),
  );
  Widget _tile(IconData icon,String title,String subtitle,VoidCallback? onTap)=>ListTile(
    contentPadding:const EdgeInsets.symmetric(horizontal:16,vertical:7),
    leading:Container(width:44,height:44,decoration:BoxDecoration(color:TeyzaDesign.softMint,borderRadius:BorderRadius.circular(14)),
      child:Icon(icon,color:TeyzaDesign.forest)),
    title:Text(title,style:const TextStyle(color:TeyzaDesign.ink,fontWeight:FontWeight.w700)),
    subtitle:Text(subtitle,style:const TextStyle(color:TeyzaDesign.muted)),
    trailing:onTap==null?null:const Icon(Icons.chevron_right_rounded,color:TeyzaDesign.muted),onTap:onTap,
  );
  Widget _shortcut(IconData icon,String label,VoidCallback? onTap)=>Expanded(child:_surface(
    InkWell(borderRadius:BorderRadius.circular(20),onTap:onTap,
      child:Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Icon(icon,color:TeyzaDesign.forest,size:26),const SizedBox(height:12),
        Text(label,style:const TextStyle(fontWeight:FontWeight.w700,color:TeyzaDesign.ink)),
        const SizedBox(height:4),const Icon(Icons.arrow_forward_rounded,size:17,color:TeyzaDesign.muted),
      ])),
    ),
  ));
  void _location(NativeBusinessProfile? profile)=>_open(NativeOwnerLocationPage(client:client,profile:profile));
  Future<void> _view(NativeOwnerStatus owner) async {
    if(busy||owner.profile==null)return;
    setState(()=>busy=true);
    try{
      final listing=await findOwnerPublicProfile(owner.registrationId,owner.profile!.name);
      if(!mounted||status!=owner)return;
      if(listing!=null){
        openVerifiedBusinessProfile(context,listing);
      }else{
        await _open(NativeOwnerStorefrontPage(client:client,name:owner.profile!.name,ownerPreview:owner.profile));
      }
    }catch(_){
      if(mounted&&status==owner)await _open(NativeOwnerStorefrontPage(client:client,name:owner.profile!.name,ownerPreview:owner.profile));
    }finally{if(mounted)setState(()=>busy=false);}
  }
  Widget _dashboard(NativeOwnerStatus s){
    final p=s.profile;
    final name=p?.name??'Your business';
    final address=_address(p);
    return Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      TeyzaBrandPanel(padding:const EdgeInsets.all(20),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Row(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Container(width:50,height:50,decoration:BoxDecoration(color:Colors.white,borderRadius:BorderRadius.circular(15)),
            child:const Icon(Icons.storefront_rounded,color:TeyzaDesign.forest,size:30)),
          const SizedBox(width:14),
          Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            Text(name,style:const TextStyle(color:Colors.white,fontSize:25,fontWeight:FontWeight.w800,height:1.12)),
            if(p!=null&&p.category.isNotEmpty)Padding(padding:const EdgeInsets.only(top:5),child:Text(p.category.replaceAll('_',' '),style:const TextStyle(color:Colors.white70))),
          ])),
        ]),
        const SizedBox(height:15),
        Wrap(spacing:8,runSpacing:8,crossAxisAlignment:WrapCrossAlignment.center,children:[
          Container(padding:const EdgeInsets.symmetric(horizontal:10,vertical:6),decoration:BoxDecoration(color:TeyzaDesign.softMint,borderRadius:BorderRadius.circular(30)),
            child:const Row(mainAxisSize:MainAxisSize.min,children:[Icon(Icons.verified_rounded,size:17,color:TeyzaDesign.leaf),SizedBox(width:5),Text('Teyza Verified',style:TextStyle(color:TeyzaDesign.forest,fontWeight:FontWeight.w700))])),
          Text(s.membershipActive?'Free listing · R0/month':'Listing activation pending',style:const TextStyle(color:Colors.white,fontWeight:FontWeight.w600)),
        ]),
      ])),
      const SizedBox(height:16),
      _surface(Padding(padding:const EdgeInsets.all(17),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Row(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Container(width:42,height:42,decoration:BoxDecoration(color:p?.locationReady==true?TeyzaDesign.softMint:TeyzaDesign.softOrange,borderRadius:BorderRadius.circular(13)),child:const Icon(Icons.location_on_outlined,color:TeyzaDesign.forest)),
          const SizedBox(width:12),
          Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            Text(p?.locationReady==true?'Business location':'Confirm your location',style:const TextStyle(fontSize:17,fontWeight:FontWeight.w700,color:TeyzaDesign.ink)),
            const SizedBox(height:3),
            Text(address.isEmpty?'Review and confirm your business address.':address,style:const TextStyle(color:TeyzaDesign.muted)),
          ])),
        ]),
        if(p?.locationReady==true)const Padding(padding:EdgeInsets.only(top:10),child:Text('Business address confirmed',style:TextStyle(color:TeyzaDesign.forest,fontWeight:FontWeight.w600))),
        if(p?.locationReady!=true)...[
        const SizedBox(height:13),
        SizedBox(width:double.infinity,child:FilledButton.icon(
          key:const ValueKey('confirm-business-address'),
          onPressed:busy?null:()=>_location(p),
          icon:const Icon(Icons.location_on_outlined),
          label:const Text('Confirm business address'),
          style:FilledButton.styleFrom(backgroundColor:TeyzaDesign.forest,foregroundColor:Colors.white,padding:const EdgeInsets.symmetric(vertical:15,horizontal:12),shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(14))),
        )),
        const Padding(padding:EdgeInsets.only(top:9),child:Text('Confirm your location so it can be reviewed for the shopper map.',style:TextStyle(color:TeyzaDesign.muted,fontSize:12))),],
      ]))),
      const SizedBox(height:22),
      if(!agentCommerceHeld)...[
      Text('Manage business',style:Theme.of(context).textTheme.titleMedium?.copyWith(color:TeyzaDesign.ink,fontWeight:FontWeight.w700)),
      const SizedBox(height:10),
      Row(crossAxisAlignment:CrossAxisAlignment.start,children:[
        _shortcut(Icons.inventory_2_outlined,'Products',busy?null:()=>_open(NativeAgentShopPage(client:client))),
        const SizedBox(width:10),
        _shortcut(Icons.receipt_long_outlined,'Orders',busy?null:()=>_open(NativeAgentShopPage(client:client,initialOrders:true))),
      ]),
      ],
      _section('Your business',[
        _tile(Icons.edit_outlined,'Edit business profile','Add a business description, logo and shop photos',busy?null:()=>_open(NativeOwnerStorefrontPage(client:client,name:name))),
        _tile(Icons.storefront_outlined,'View business profile',p==null?'Refresh to load business details':'See your Teyza profile as customers see it',busy?null:p==null?()=>_start():()=>_view(s)),
      ]),
      if(workEnabled)_section('Teyza Work',[
        _tile(Icons.work_outline,'Staffing & recruitment','Free vacancies and local talent',busy?null:()=>_open(TeyzaWorkPage(call:client.workCall,employer:true))),
      ]),
      if(!agentCommerceHeld)_section('Selling & payments',[
        _tile(Icons.shopping_bag_outlined,selling?.sellingActive==true?'Manage selling subscription':'Sell on Teyza',selling?.sellingActive==true?'Selling is active. R99 from the trial end date, cancel anytime.':'7-day free trial, then R99/month · listing stays free',busy?null:()=>_open(NativeAgentSellingPage(client:client))),
        const SellingBenefits(),
        if(!commerceReady)_tile(Icons.info_outline,'Selling status unavailable','Open selling to check current availability.',null),
      ]),
      const SizedBox(height:22),
    ]);
  }
  @override Widget build(BuildContext context)=>Scaffold(
    backgroundColor:TeyzaDesign.ivory,
    appBar:AppBar(title:Text(status?.businessApproved==true?'My business':'Business account'),actions:[if(status?.businessApproved==true)IconButton(onPressed:busy?null:()async{setState(()=>busy=true);await _start();},tooltip:'Refresh business',icon:const Icon(Icons.refresh_rounded))]),
    body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
      if(busy)const LinearProgressIndicator(),
      if(error!=null)Padding(padding:const EdgeInsets.symmetric(vertical:12),child:Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error))),
      if(!sessionChecked||sessionCheckFailed)...[
        const Text('Opening your business account…'),
        if(!busy)FilledButton.icon(onPressed:(){setState(()=>busy=true);unawaited(_start());},icon:const Icon(Icons.refresh),label:const Text('Try again')),
        if(!busy&&sessionCheckFailed)TextButton(onPressed:_logout,child:const Text('Sign out')),
      ]else if(status!=null)...[
        if(status!.businessApproved)_dashboard(status!),
        if(!status!.businessApproved)Text(_heading(status!),style:Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height:8),
        if(!status!.businessApproved)const Text('Continue verification to activate your business listing.'),
        const SizedBox(height:16),
        if(!status!.businessApproved)OutlinedButton(onPressed:busy?null:()async{setState(()=>busy=true);await _start();},child:const Text('Refresh status')),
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
