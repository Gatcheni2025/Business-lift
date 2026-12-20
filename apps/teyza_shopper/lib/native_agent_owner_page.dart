import 'package:flutter/material.dart';
import 'native_owner_registration_page.dart';
import 'native_agent_owner.dart';
import 'native_agent_selling_page.dart';
import 'native_agent_shop_page.dart';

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
  String? challenge,error;
  @override void initState(){super.initState();_start();if(widget.invitation!=null)WidgetsBinding.instance.addPostFrameCallback((_) {if(mounted)_registration(invitation:widget.invitation);});}
  @override void dispose(){mobile.dispose();secret.dispose();if(widget.client==null)client.dispose();super.dispose();}
  Future<void> _start() async{
    try{final onboarding=await client.onboardingReady();final s=await client.status();final ready=s?.businessApproved==true&&await client.ready();if(mounted)setState((){status=s;commerceReady=ready;onboardingReady=onboarding;});}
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
        final ready=next.businessApproved&&await client.ready();
        if(mounted)setState((){status=next;commerceReady=ready;challenge=null;mobile.clear();});
      }
    }catch(_){if(mounted)setState(()=>error='Could not verify this sign-in. Check your details or try again later.');}
    finally{if(mounted)setState(()=>busy=false);}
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
      if(mounted)setState((){status=null;challenge=null;error=confirmed?null:'Signed out on this device. Server sign-out could not be confirmed.';});
    }catch(_){if(mounted)setState(()=>error='Sign-out could not be completed. Try again.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  String _heading(NativeOwnerStatus s)=>switch(s.state){
    'approved'=>'Business approved', 'pending_review'=>'Awaiting Admin review',
    'needs_correction'=>'Correction required','rejected'=>'Application not approved',
    'verification_expired'=>'Verification needs review',_=>'Continue your registration'
  };
  Widget _profile(NativeBusinessProfile p,NativeOwnerStatus s)=>Card(
    child:Padding(padding:const EdgeInsets.all(20),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Row(children:[CircleAvatar(radius:28,child:Icon(Icons.storefront)),const SizedBox(width:12),
        Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[Text(p.name,style:Theme.of(context).textTheme.titleLarge),const Text('Teyza Verified')]))]),
      const SizedBox(height:12),
      if(p.category.isNotEmpty)Text(p.category.replaceAll('_',' ')),
      Text([p.address,p.area,p.city,p.province].where((v)=>v.isNotEmpty).join(', ')),
      const SizedBox(height:8),
      Text(s.membershipActive?'Free listing active • R0/month':'Listing activation pending'),
      if(!p.locationReady)const Padding(padding:EdgeInsets.only(top:8),child:Text('Map placement pending: your business address or GPS pin must be confirmed through Teyza Admin.')),
      OutlinedButton.icon(onPressed:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>Scaffold(appBar:AppBar(title:const Text('Business profile')),body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[Text(p.name,style:Theme.of(context).textTheme.headlineMedium),const Text('Teyza Verified'),const SizedBox(height:12),Text([p.address,p.area,p.city,p.province].where((v)=>v.isNotEmpty).join(', ')),Text(p.category.replaceAll('_',' ')),Text(p.locationReady?'Location recorded; public map visibility is checked separately.':'Location verification pending')]))))),icon:const Icon(Icons.storefront),label:const Text('View business')),
    ])));
  @override Widget build(BuildContext context)=>Scaffold(
    appBar:AppBar(title:const Text('Business account')),
    body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
      if(busy)const LinearProgressIndicator(),
      if(error!=null)Padding(padding:const EdgeInsets.symmetric(vertical:12),child:Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error))),
      if(status!=null)...[
        if(status!.profile!=null)_profile(status!.profile!,status!),
        Text(_heading(status!),style:Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height:8),
        Text(status!.businessApproved?(status!.membershipActive?'Welcome to Teyza! Your business has been verified and your free listing is active.':'Your business has been approved. Refresh to check your listing.'):'Your account does not confer business approval.'),
        const SizedBox(height:16),
        OutlinedButton(onPressed:busy?null:()async{setState(()=>busy=true);await _start();},child:const Text('Refresh status')),
        if(!status!.businessApproved&&onboardingReady)FilledButton(onPressed:busy?null:()=>_registration(),child:const Text('Continue registration in the App')),
        if(status!.businessApproved&&commerceReady)FilledButton.icon(onPressed:busy?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>NativeAgentSellingPage(client:client))),icon:const Icon(Icons.storefront),label:const Text('Sell on Teyza — R99/month')),
        if(status!.businessApproved&&status!.membershipActive&&commerceReady)FilledButton.icon(onPressed:busy?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>NativeAgentShopPage(client:client))),icon:const Icon(Icons.inventory_2_outlined),label:const Text('My shop — products and orders')),
        if(status!.businessApproved&&!commerceReady)const Text('Shop management is not yet available for this account. Your free business listing is separate from optional selling.'),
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
