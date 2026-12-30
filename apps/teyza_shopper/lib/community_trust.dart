import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:geolocator/geolocator.dart';
import 'package:url_launcher/url_launcher.dart';
import 'shopper_auth.dart';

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
  'address'=>'Select your full street address again.',
  'duplicate'=>'Choose three different views.',
  'photo'=>'Use three clear photos of at least 160 pixels per side.',
  'sign_in'=>'Sign in again to continue.',
  _=>'This service is unavailable. Please try again later.'
 });
}
String marketError(Object e)=>e is MarketProblem?e.message:'Service unavailable. Check your connection and try again.';
bool acceptableFix(double metres,bool mock,int age)=>metres.isFinite&&metres>0&&metres<=50&&!mock&&age>=0&&age<=120;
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
 const TrustPage(this.role,{super.key});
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
 bool busy=false,consent=false,done=false,started=false;
 @override void initState(){super.initState();WidgetsBinding.instance.addObserver(this);unawaited(check());}
 @override void dispose(){WidgetsBinding.instance.removeObserver(this);debounce?.cancel();address.dispose();super.dispose();}
 @override void didChangeAppLifecycleState(AppLifecycleState state){if(state==AppLifecycleState.resumed&&started&&!busy)unawaited(check());}
 Future<Data187> call(String action,[Data187? args])=>marketCall(action,{'role':widget.role,...?args},owner:uid);
 Future<void> check()async{
  if(busy)return;
  setState(()=>busy=true);
  try{final r=await call('status');if(mounted){done=r['verified']==true;info=done?'Verified · ${r["area"]}':started?'Verification is incomplete. Check again after finishing the secure steps.':'';}}
  catch(e){info=marketError(e);}finally{if(mounted)setState(()=>busy=false);}
 }
 void search(String q){
  final version=++rev;debounce?.cancel();
  setState((){selected=null;options=[];info='';consent=false;});
  if(q.trim().length<4)return;
  debounce=Timer(const Duration(milliseconds:420),()async{
   try{final result=await call('addresses',{'q':q.trim()});
    if(mounted&&version==rev)setState((){options=result['addresses'] as List;if(options.isEmpty)info='Include your street number, street and town.';});
   }catch(e){if(mounted&&version==rev)setState(()=>info=marketError(e));}
  });
 }
 Future<void> begin()async{
  if(busy||selected==null||!consent)return;
  setState((){busy=true;info='Checking current location…';});
  try{
   if(!await Geolocator.isLocationServiceEnabled())throw const MarketProblem('Turn on location services.');
   var p=await Geolocator.checkPermission();
   if(p==LocationPermission.denied)p=await Geolocator.requestPermission();
   if(![LocationPermission.always,LocationPermission.whileInUse].contains(p))throw const MarketProblem('Allow precise location in Settings.');
   final g=await Geolocator.getCurrentPosition(locationSettings:const LocationSettings(accuracy:LocationAccuracy.high,timeLimit:Duration(seconds:25)));
   if(!acceptableFix(g.accuracy,g.isMocked,DateTime.now().difference(g.timestamp).inSeconds))throw const MarketProblem('A recent, precise location is required. Try again outside.');
   if(!mounted)return;
   final r=await call('begin',{'key':selected!['key'],'consent':true,'gps':{'lat':g.latitude,'lng':g.longitude,'accuracy':g.accuracy,'mock':g.isMocked,'time':g.timestamp.millisecondsSinceEpoch~/1000}});
   if(!mounted)return;
   final url=Uri.parse(r['launch'] as String);
   if(url.origin!='https://teyza.co.za'||url.userInfo.isNotEmpty||url.path!='/community/verify')throw const MarketProblem('Verification service unavailable.');
   started=true;
   info='Finish the checks and return to Teyza.';
   if(!await launchUrl(url,mode:LaunchMode.externalApplication))throw const MarketProblem('Unable to open verification.');
  }catch(e){info=marketError(e);}finally{if(mounted)setState(()=>busy=false);}
 }
 @override Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:Text('Your ${widget.role} profile')),body:ListView(padding:const EdgeInsets.all(22),children:[
  LinearProgressIndicator(value:done?1:started ? 0.75 : selected!=null ? 0.5 : 0.25),
  const SizedBox(height:20),
  AnimatedSwitcher(duration:const Duration(milliseconds:250),child:Text(done?'Profile verified':started?'Check verification':selected==null?'Find your address':'Confirm your location',key:ValueKey((done,started,selected!=null)),style:Theme.of(context).textTheme.headlineSmall)),
  if(!done&&uid!=null)...[
   const SizedBox(height:14),const Text('Use your physical South African address while you are there. Only the neighbourhood is shown publicly.'),
   TextField(controller:address,enabled:!busy,onChanged:search,maxLength:150,decoration:const InputDecoration(labelText:'Street number, street and town',prefixIcon:Icon(Icons.search))),
   for(final o in options)ListTile(title:Text(o['label'] as String),onTap:()=>setState((){selected=o as Data187;address.text=o['label'] as String;options=[];})),
   if(selected!=null)...[
    const Text('Next • GPS, live face scan, ID and proof of address'),
    if(widget.role!='borrower')const Text('A matching payout account is required.'),
    CheckboxListTile(contentPadding:EdgeInsets.zero,value:consent,onChanged:busy?null:(v)=>setState(()=>consent=v==true),title:const Text('Use my current location and address for verification.')),
    FilledButton(onPressed:busy||!consent?null:begin,child:const Text('Check GPS and continue')),
   ]
  ],
  if(busy)const LinearProgressIndicator(),
  Padding(padding:const EdgeInsets.symmetric(vertical:16),child:Text(info)),
  OutlinedButton(onPressed:busy?null:done?()=>Navigator.pop(context):check,child:Text(done?'Done':'Refresh status'))
 ]));
}
