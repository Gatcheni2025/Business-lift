import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'address188.dart';
export 'address188.dart' show acceptableFix;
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
 const TrustPage(this.role,{super.key,this.currentAddress,this.profileStatus});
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
 @override void initState(){super.initState();WidgetsBinding.instance.addObserver(this);unawaited(check());
  if(uid!=null&&communitySession?.anonymousShopper==false)WidgetsBinding.instance.addPostFrameCallback((_){if(mounted&&!done&&address.text.isEmpty&&!busy)unawaited(locate());});
 }
 @override void dispose(){WidgetsBinding.instance.removeObserver(this);debounce?.cancel();address.dispose();super.dispose();}
 @override void didChangeAppLifecycleState(AppLifecycleState state){if(state==AppLifecycleState.resumed&&started&&!busy)unawaited(check());}
 Future<Data187> call(String action,[Data187? args])=>marketCall(action,{'role':widget.role,...?args},owner:uid);
 bool searching=false,offline=false;
 String profileNote='';
 Future<void> check()async{
  if(uid==null){setState(()=>info='Sign in to Teyza first.');return;}
  if(busy)return;
  try{final r=await (widget.profileStatus?.call()??call('status'));if(mounted&&communitySession?.userId==uid)setState((){
   offline=false;done=r['verified']==true;profileNote=done?'Verified · ${r["area"]}':started?'Finish the identity checks and refresh.':'';
  });}
  catch(e){if(mounted&&communitySession?.userId==uid)setState((){offline=true;profileNote=e is MarketProblem&&e.message.contains('Sign in')?e.message:'Profile verification is offline. You can still find your address.';});}
 }
 void selectAddress(Data187 choice){
  debounce?.cancel();rev++;
  FocusScope.of(context).unfocus();
  setState((){
   selected=choice;address.text=choice['label'] as String;options=[];consent=false;searching=false;
   info=choice['key']==null?'Suggested by your phone. Check the street number and town.':'Check this address before continuing.';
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
   final results=[for(final o in (r['addresses'] is List?r['addresses']:[]))if(o is Data187&&o['key'] is String&&o['label'] is String)o];
   if(results.isNotEmpty){setState((){options=results;searching=false;});return;}
   final labels=await local;
   if(!mounted||version!=rev)return;
   setState((){
    options=[for(final label in labels)<String,dynamic>{'label':label}];searching=false;
    if(options.isEmpty)info='No exact suggestion yet. Enter your full street number and town.';
   });
  });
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
  if(busy||!consent||address.text.trim().length<4||uid==null||communitySession?.userId!=uid)return;
  debounce?.cancel();rev++;
  setState((){busy=true;info='Checking the selected address…';});
  try{
   if(selected?['key']==null){
    final response=await call('addresses',{'q':address.text.trim()});
    if(!mounted)return;
    final exact=(response['addresses'] as List).whereType<Data187>().where((o)=>o['key'] is String&&o['label'] is String&&normalAddress(o['label'])==normalAddress(address.text)).toList();
    if(exact.length!=1){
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
 @override Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:Text('Your ${widget.role} profile')),body:ListView(padding:const EdgeInsets.all(22),children:[
  LinearProgressIndicator(value:done?1:started ? 0.75 : selected!=null ? 0.5 : 0.25),
  const SizedBox(height:20),
  AnimatedSwitcher(duration:const Duration(milliseconds:250),child:Text(done?'Profile verified':started?'Check verification':selected==null?'Find your address':'Confirm your location',key:ValueKey((done,started,selected!=null)),style:Theme.of(context).textTheme.headlineSmall)),
  if(!done&&uid!=null)...[
   const SizedBox(height:14),const Text('Use your physical South African address while you are there. Only the neighbourhood is shown publicly.'),
   const SizedBox(height:8),
   const Text('We try to fill your current address automatically when location permission is available. Check or edit it below. Verification uses a separate, fresh GPS reading after consent.'),
   TextField(controller:address,enabled:!busy,onChanged:search,maxLength:150,decoration:const InputDecoration(labelText:'Street number, street and town',prefixIcon:Icon(Icons.search))),
   if(searching)const LinearProgressIndicator(),
   for(final o in options)ListTile(leading:const Icon(Icons.place_outlined),title:Text(o['label'] as String),onTap:()=>selectAddress(o as Data187)),
   if(address.text.trim().length>=4)...[
    const Text('Next • GPS, live face scan, ID and proof of address'),
    if(widget.role!='borrower')const Text('A matching payout account is required.'),
    CheckboxListTile(contentPadding:EdgeInsets.zero,value:consent,onChanged:busy?null:(v)=>setState(()=>consent=v==true),title:const Text('Use my current location and address for verification.')),
    FilledButton(key:const ValueKey('community-profile-next'),onPressed:busy||!consent?null:begin,child:const Text('Next')),
   ]
  ],
  if(busy)const LinearProgressIndicator(),
  Padding(padding:const EdgeInsets.symmetric(vertical:16),child:Text(info)),
  if(profileNote.isNotEmpty)Text(profileNote),
  OutlinedButton(onPressed:busy?null:done?()=>Navigator.pop(context):check,child:Text(done?'Done':'Refresh status'))
 ]));
}
