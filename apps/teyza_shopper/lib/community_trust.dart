import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'address188.dart';
export 'address188.dart' show acceptableFix;
import 'package:url_launcher/url_launcher.dart';
import 'shopper_auth.dart';
import 'shopper_delivery_profile.dart';
import 'community_evidence_page.dart';
import 'community_onboarding_page.dart';

ShopperSession? communitySession;
typedef Data187=Map<String,dynamic>;
class MarketProblem implements Exception{
 final String message;
 const MarketProblem(this.message);
 @override String toString()=>message;
}
Future<Data187> marketCall(String action,Data187 payload,{String? owner})async{
 final session=communitySession;
 final req=http.Request('POST',Uri.https('teyza.co.za','/community/v1/$action'))..followRedirects=false;
 req.headers['Content-Type']='application/json';
 if(!['near','picture'].contains(action)){
  if(session==null||owner==null||owner!=session.userId||session.anonymousShopper)throw const MarketProblem('Sign in to Teyza first.');
  final token=await session.freshIdToken();
  if(session.userId!=owner||communitySession!=session)throw const MarketProblem('Please sign in again.');
  req.headers['Authorization']='Bearer $token';
 }
 req.body=jsonEncode(payload);
 final res=await req.send().then(http.Response.fromStream).timeout(const Duration(seconds:35));
 if(owner!=null&&(session?.userId!=owner||communitySession!=session))throw const MarketProblem('Account changed.');
 if(res.statusCode==200)return jsonDecode(utf8.decode(res.bodyBytes)) as Data187;
 String reason='';
 try{reason=jsonDecode(res.body)['error'] as String;}catch(_){}
 throw MarketProblem(switch(reason){
  'location'=>'Stand at the selected address with precise GPS on and try again.',
  'phone'=>'Verify your mobile number before continuing.',
  'identity_provider_required'=>'Identity verification is not yet connected. Your address has not been verified.',
  'address_service_unavailable'=>'The address index is unavailable. Check or type your current address.',
  'address'=>'Select your full street address again.',
  'duplicate'=>'Choose three different views.',
  'photo'=>'Use three clear photos of at least 160 pixels per side.',
  'sign_in'=>'Sign in again to continue.',
  _=>'This service is unavailable. Please try again later.'
 });
}
String marketError(Object e)=>e is MarketProblem?e.message:'Service unavailable. Check your connection and try again.';
class TrustEntry extends StatelessWidget{
 final String role;
 final VoidCallback? refresh;
 const TrustEntry(this.role,{super.key,this.refresh});
 @override Widget build(BuildContext context)=>Card(color:const Color(0xffe6f6f0),child:ListTile(
 leading:const Icon(Icons.verified_user_outlined),title:Text('Complete your $role profile'),subtitle:const Text('Address, location and identity'),trailing:const Icon(Icons.chevron_right),
 onTap:()async{await Navigator.push(context,MaterialPageRoute<void>(builder:(_)=>TrustPage(role)));if(context.mounted)refresh?.call();}));
}
class TrustPage extends StatefulWidget{
 final String role;
 final Future<List<String>> Function()? currentAddress;
 final Future<Data187> Function()? profileStatus;
 final Future<Data187> Function()? ownEvidenceStatus;
 final Widget Function(String role,String address)? ownEvidenceBuilder;
 final Future<ShopperDeliveryProfile?> Function(String uid)? savedAddress;
 final Future<Data187> Function(Data187)? sandboxStart;
 final Future<bool> Function(Uri)? captureLauncher;
 const TrustPage(this.role,{super.key,this.currentAddress,this.profileStatus,this.ownEvidenceStatus,this.ownEvidenceBuilder,this.savedAddress,this.sandboxStart,this.captureLauncher});
 @override State<TrustPage> createState()=>_TrustState();
}
class _TrustState extends State<TrustPage> with WidgetsBindingObserver{
 final uid=communitySession?.userId;
 final address=TextEditingController();
 List options=[];
 Data187? selected;
 String info='';
 Timer? debounce;
 int rev=0;
 bool busy=false,consent=false,done=false,started=false,reviewAddress=false;
 @override void initState(){super.initState();WidgetsBinding.instance.addObserver(this);if(communityOnboardingQa&&communitySession!=null&&widget.currentAddress==null&&widget.profileStatus==null)return;unawaited(check());
  if(uid!=null&&communitySession?.anonymousShopper==false)WidgetsBinding.instance.addPostFrameCallback((_){if(mounted&&!done&&address.text.isEmpty&&!busy)unawaited(fillAddress());});
 }
 @override void dispose(){WidgetsBinding.instance.removeObserver(this);debounce?.cancel();address.dispose();super.dispose();}
 @override void didChangeAppLifecycleState(AppLifecycleState state){if(state==AppLifecycleState.resumed&&started&&!busy)unawaited(check());}
 Future<Data187> call(String action,[Data187? args])=>marketCall(action,{'role':widget.role,...?args},owner:uid);
 bool searching=false,offline=false,identityReady=true,sandboxReady=false,sandboxPassed=false,ownReady=false,ownReceived=false;
 String sandboxState="not_started";
 String? addressSource;
 String profileNote='';
 String ownIssue='Checking private verification readiness…';
 Future<void> check()async{
  if(uid==null){setState(()=>info='Sign in to Teyza first.');return;}
  if(busy)return;
  if(communityOwnEvidenceQa&&['seller','lender','borrower','owner','business_owner'].contains(widget.role)){
    try {
      final session=communitySession;
      if(session!=null&&uid!=null){
        final evidence=await (widget.ownEvidenceStatus?.call()??ownEvidenceCall(session,uid!,'status',{}));
        if(mounted&&communitySession?.userId==uid)setState((){ownReady=evidence['captureReady']==true;ownReceived=evidence['state']=='evidence_received';ownIssue=ownReady?'':'Verification capture is not enabled for this account yet.';});
      }
    }catch(e){if(mounted&&communitySession?.userId==uid)setState((){ownReady=false;ownIssue=e is EvidenceProblem?e.message:'Could not connect to Teyza’s private verification service. Refresh status.';});}
  }
  if(communityOwnEvidenceQa&&widget.role=='business_owner'){if(mounted)setState((){offline=false;identityReady=false;done=false;});return;}
  try{final r=await (widget.profileStatus?.call()??call('status'));if(mounted&&communitySession?.userId==uid)setState((){
   offline=false;identityReady=r['identityReady']!=false;done=r['verified']==true;
   sandboxReady=r['sandboxReady']==true; sandboxPassed=sandboxReady&&r['sandboxPassed']==true;
   sandboxState=sandboxReady?(r['sandboxState'] as String? ?? 'not_started'):'not_started';
   profileNote=done?'Verified · ${r["area"]}':sandboxPassed?'Sandbox face check passed. Your real identity and address are not verified.':sandboxState=='failed'||sandboxState=='uncertain'?'Sandbox check needs review. No automatic retry.':started?'Finish the identity checks and refresh.':'';
  });}
  catch(e){if(mounted&&communitySession?.userId==uid)setState((){offline=true;profileNote=e is MarketProblem&&e.message.contains('Sign in')?e.message:'Profile verification is offline. You can still find your address.';});}
 }
 void selectAddress(Data187 choice){
  debounce?.cancel();rev++;
  FocusScope.of(context).unfocus();
  setState((){
   selected=choice;address.text=choice['label'] as String;options=[];consent=false;searching=false;
   info=choice['key']==null?'Address suggestion only. Check the street number and town.':'Check this address before continuing.';
  });
 }
 void search(String q){
  final version=++rev;debounce?.cancel();
  setState((){selected=null;options=[];info='';consent=false;searching=false;});
  if(q.trim().length<4)return;
  debounce=Timer(const Duration(milliseconds:650),()async{
   if(!mounted||version!=rev)return;
   setState(()=>searching=true);
   final server=offline?Future<Data187>.value(<String,dynamic>{}):call('addresses',{'q':q.trim()}).timeout(const Duration(seconds:5)).catchError((Object _) => <String,dynamic>{});
   final local=suggestPhone(q.trim()).timeout(const Duration(seconds:10)).catchError((Object _)=><String>[]);
   final r=await server;
   if(!mounted||version!=rev)return;
   final results=[for(final o in (r['addresses'] is List?r['addresses']:[]))if(o is Data187&&o['label'] is String&&o['label'].toString().trim().isNotEmpty)o];
   if(results.isNotEmpty){setState((){options=results;searching=false;addressSource=r['sourceAttribution'] is String?r['sourceAttribution']:null;});return;}
   final labels=await local;
   if(!mounted||version!=rev)return;
   setState((){
    options=[for(final label in labels)<String,dynamic>{'label':label}];searching=false;
    if(options.isEmpty)info='No exact suggestion yet. Enter your full street number and town.';
   });
  });
 }
 Future<void> fillAddress() async {
  final account=uid;
  if(account==null||communitySession?.anonymousShopper!=false)return;
  try{
   final saved=await (widget.savedAddress?.call(account)??ShopperDeliveryProfileStore().load(account)).timeout(const Duration(seconds:3));
   if(!mounted||communitySession?.userId!=account||done||address.text.isNotEmpty)return;
   if(saved!=null&&saved.address.trim().length>=8){
    selectAddress({'label':saved.address.trim()});
    setState(()=>info='Saved account address. Confirm this is where you are now.');
    return;
   }
  }catch(_){}
  if(mounted&&communitySession?.userId==account&&!done&&address.text.isEmpty)await locate();
 }
 void nextAddress(){
  if(busy||uid==null||communitySession?.userId!=uid)return;
  if(address.text.trim().length<4){setState(()=>info='Enter your full street address before continuing.');return;}
  debounce?.cancel();rev++;
  FocusScope.of(context).unfocus();
  setState((){reviewAddress=true;searching=false;options=[];consent=false;info='';});
 }
 Future<List<String>> _currentAddress()async{final g=await deviceFix();return phoneLabels(g.latitude,g.longitude);}
 Future<void> locate()async{
  if(busy)return;
  debounce?.cancel();rev++;
  setState((){busy=true;options=[];selected=null;consent=false;searching=false;info='Finding your address…';});
  try{
   final labels=await (widget.currentAddress?.call()??_currentAddress());
   if(!mounted||communitySession?.userId!=uid||done)return;
   if(labels.isEmpty)throw const AddressIssue('No South African street found here. Type your full address.');
   selectAddress({'label':labels.first});
  }catch(e){info=e is AddressIssue?e.text:'Could not locate your street. Type your full address or try again.';}
  finally{if(mounted)setState(()=>busy=false);}
 }
 Future<void> begin()async{
  if(busy||!reviewAddress||!consent||address.text.trim().length<4||uid==null||communitySession?.userId!=uid)return;
  if(communityOwnEvidenceQa&&['seller','lender','borrower','owner','business_owner'].contains(widget.role)){
    if(!ownReady){setState(()=>info=ownIssue);return;}
    final session=communitySession;
    if(session==null)return;
    await Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>widget.ownEvidenceBuilder?.call(widget.role,address.text.trim())??CommunityEvidencePage(session:session,role:widget.role,address:address.text.trim())));
    if(mounted)await check();
    return;
  }
  if(sandboxReady&&!offline){await beginSandbox();return;}
  if(offline||!identityReady){setState(()=>info='Verification service is unavailable. Your address is not verified. Refresh status when Teyza restores the service.');return;}
  debounce?.cancel();rev++;
  setState((){busy=true;info='Checking the selected address…';});
  try{
   if(selected?['key']==null){
    final response=await call('addresses',{'q':address.text.trim()});
    if(!mounted)return;
    final exact=(response['addresses'] as List).whereType<Data187>().where((o)=>o['key'] is String&&o['label'] is String&&normalAddress(o['label'])==normalAddress(address.text)).toList();
    if(exact.length!=1){
     reviewAddress=false;
     options=(response['addresses'] as List).whereType<Data187>().where((o)=>o['key'] is String&&o['label'] is String).toList();
     selected=null;consent=false;
     throw const AddressIssue('Check your house number and town, then select an exact match.');
    }
    selected=exact.single;
   }
   if(!mounted)return;
   final g=await deviceFix();
   if(!mounted||communitySession?.userId!=uid)return;
   final r=await call('begin',{'key':selected!['key'],'consent':true,'gps':{'lat':g.latitude,'lng':g.longitude,'accuracy':g.accuracy,'mock':g.isMocked,'time':g.timestamp.millisecondsSinceEpoch~/1000}});
   if(!mounted)return;
   final url=Uri.parse(r['launch'] as String);
   if(url.origin!='https://teyza.co.za'||url.userInfo.isNotEmpty||url.path!='/community/verify')throw const MarketProblem('Verification service unavailable.');
   started=true;
   info='Finish the checks and return to Teyza.';
   if(!await launchUrl(url,mode:LaunchMode.externalApplication))throw const MarketProblem('Unable to open verification.');
   }catch(e){info=e is AddressIssue?e.text:e is MarketProblem&&!e.message.contains('unavailable')?e.message:'Verification is offline. Your address has not been verified.';}finally{if(mounted)setState(()=>busy=false);}
 }
 Future<void> beginSandbox() async {
  if(!sandboxReady||sandboxPassed||busy||!consent||uid==null||communitySession?.userId!=uid)return;
  if(sandboxState=='failed'||sandboxState=='uncertain'){setState(()=>info='Sandbox check needs review. No automatic retry.');return;}
  setState(()=>busy=true);
  try {
   final r=await (widget.sandboxStart?.call({'sandbox':true,'consent':true})??call('begin',{'sandbox':true,'consent':true}));
   if(!mounted||communitySession?.userId!=uid)return;
   if(r['sandboxReady']!=true||r['verified']!=false||r['identityReady']!=false||r['publishing']!=false)throw const MarketProblem('Unexpected verification response.');
   sandboxState=r['sandboxState'] as String? ?? 'uncertain';
   sandboxPassed=r['sandboxPassed']==true;
   if(sandboxPassed){info='Sandbox face check passed. No real identity or address verified.';return;}
   final url=Uri.tryParse(r['launch'] as String? ?? '');
   if(url==null||url.scheme!='https'||url.host!='www.verifynow.co.za'||url.port!=443||url.userInfo.isNotEmpty||url.hasQuery||url.path!='/biometrics/liveness'||!RegExp(r'^lv_[A-Za-z0-9_-]{20,250}$').hasMatch(url.fragment)){
     info=sandboxState=='pending'?'Sandbox check pending. Refresh after completing it.':'Sandbox check needs review. No automatic retry.';return;
   }
   started=true;info='Complete the simulated check, then return to Teyza. Do not enter real identity data.';
   if(!await (widget.captureLauncher?.call(url)??launchUrl(url,mode:LaunchMode.externalApplication)))throw const MarketProblem('Unable to open sandbox verification.');
  }catch(e){info=marketError(e);}finally{if(mounted)setState(()=>busy=false);}
 }
 @override Widget build(BuildContext context)=>communityOnboardingQa&&communitySession!=null&&widget.currentAddress==null&&widget.profileStatus==null?CommunityOnboardingPage(session:communitySession!,role:widget.role,addressSearch:(q)async{final r=await marketCall('addresses',{'role':['seller','lender','borrower'].contains(widget.role)?widget.role:'seller','q':q},owner:uid);return [for(final o in (r['addresses'] is List?r['addresses']:[]))if(o is Data187&&o['label'] is String)o['label'] as String];}):Scaffold(appBar:AppBar(title:Text('Your ${widget.role} profile')),body:ListView(padding:const EdgeInsets.all(22),children:[
  LinearProgressIndicator(value:done?1:started ? 0.75 : selected!=null ? 0.5 : 0.25),
  const SizedBox(height:20),
  AnimatedSwitcher(duration:const Duration(milliseconds:250),child:Text(done?'Profile verified':started?'Check verification':selected==null?'Find your address':'Confirm your location',key:ValueKey((done,started,selected!=null)),style:Theme.of(context).textTheme.headlineSmall)),
  if(!done&&uid!=null&&!reviewAddress)...[
   const SizedBox(height:14),const Text('Use your physical South African address while you are there. Only the neighbourhood is shown publicly.'),
   const SizedBox(height:8),
   const Text('We try to fill your current address automatically when location permission is available. Check or edit it below. Verification uses a separate, fresh GPS reading after consent.'),
   TextField(controller:address,enabled:!busy,onChanged:search,maxLength:150,decoration:const InputDecoration(labelText:'Street number, street and town',prefixIcon:Icon(Icons.search))),
   if(searching)const LinearProgressIndicator(),
   if(addressSource!=null)Text(addressSource!,style:Theme.of(context).textTheme.bodySmall),
   for(final o in options)ListTile(leading:const Icon(Icons.place_outlined),title:Text(o['label'] as String),onTap:()=>selectAddress(o as Data187)),
   FilledButton(key:const ValueKey('community-profile-next'),onPressed:busy?null:nextAddress,child:const Text('Next')),
  ],
  if(!done&&uid!=null&&reviewAddress)...[
   const SizedBox(height:12),
   Text('Review your address',style:Theme.of(context).textTheme.titleLarge),
   ListTile(leading:const Icon(Icons.location_on_outlined),title:Text(address.text),subtitle:const Text('Not verified yet')),
   TextButton(onPressed:busy?null:()=>setState((){reviewAddress=false;consent=false;info='';}),child:const Text('Edit address')),
   if(communityOwnEvidenceQa&&['seller','lender','borrower','owner','business_owner'].contains(widget.role))...[
    const Card(child:Padding(padding:EdgeInsets.all(16),child:Text('Teyza verification: your own ID, proof of address, front-camera movement prompts and current location. No per-check charge. Private review required.'))),
    if(ownReceived)const Text('Evidence received — awaiting review.'),
    if(!ownReady)Text(ownIssue),
   ]else if(sandboxReady&&!offline)...[
    const Card(child:Padding(padding:EdgeInsets.all(16),child:Text('SANDBOX ONLY · Simulated face check. No real identity, documents, bank details, GPS or payment will be submitted. Publishing and booking remain disabled.'))),
    if(sandboxPassed)const Text('Sandbox check completed successfully. Real profile verification is still required.'),
   ]else...[
    const Text('Next steps: confirm location, live face scan, ID and proof of address.'),
    if(widget.role!='borrower')const Text('A matching payout account is required.'),
   ],
   if(!communityOwnEvidenceQa&&(offline||(!identityReady&&!sandboxReady)))const Card(child:Padding(padding:EdgeInsets.all(16),child:Text('Verification is currently unavailable. You cannot publish or book items until your profile is verified. No documents or payment will be collected.'))),
   CheckboxListTile(contentPadding:EdgeInsets.zero,value:consent,onChanged:busy?null:(v)=>setState(()=>consent=v==true),title:Text(communityOwnEvidenceQa?'Continue to Teyza’s private verification.':sandboxReady?'I agree to a fictional sandbox check only.':'Use my current location and address for verification.')),
   FilledButton(key:const ValueKey('community-start-verification'),onPressed:busy||!consent||(!communityOwnEvidenceQa&&sandboxPassed)?null:begin,child:Text(communityOwnEvidenceQa?'Continue to verification':sandboxReady?'Start sandbox verification':'Start verification')),
  ],
  if(busy)const LinearProgressIndicator(),
  Padding(padding:const EdgeInsets.symmetric(vertical:16),child:Text(info)),
  if(profileNote.isNotEmpty)Text(profileNote),
  OutlinedButton(onPressed:busy?null:done?()=>Navigator.pop(context):check,child:Text(done?'Done':'Refresh status'))
 ]));
}
