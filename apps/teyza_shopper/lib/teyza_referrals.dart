import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import 'shopper_auth.dart';

const referralEndpoint='https://teyza.co.za/api/referrals/v1';
bool validReferralCode(String code)=>RegExp(r'^[a-f0-9]{32}$').hasMatch(code);
Uri referralShareUri(String code){
 if(!validReferralCode(code))throw const FormatException('Invalid invitation code');
 return Uri.https('teyza.co.za','/referral.html',{'code':code});
}
String? referralCodeFromRoute(String route){
 final u=Uri.tryParse(route);
 if(u==null||u.hasFragment||u.userInfo.isNotEmpty||u.hasPort||u.path!='/referral'||
    !(u.scheme=='teyza'&&u.host=='open'||!u.hasScheme&&!u.hasAuthority)||
    u.queryParametersAll.length!=1)return null;
 final codes=u.queryParametersAll['code'];
 return codes!=null&&codes.length==1&&validReferralCode(codes.single)?codes.single:null;
}
String referralShareMessage(String code)=>'Discover shops and services near you with Teyza. Join using my invitation link, then shop at a listed business and submit your proof of purchase. '+referralShareUri(code).toString();
String _eventId()=>List.generate(16,(_)=>Random.secure().nextInt(256).toRadixString(16).padLeft(2,'0')).join();
bool referralSignedIn(ShopperSession s)=>s.userId!=null&&s.idToken!=null&&!s.anonymousShopper;

class ReferralReward{
 final String id;final String? choice;
 const ReferralReward(this.id,this.choice);
}
class ReferralSnapshot{
 final String code;
 final int shareActions,joined,pending,approved,fulfilled,fulfilledCents;
 final bool referred;
 final String? myProofStatus;
 final List<ReferralReward> availableRewards;
 const ReferralSnapshot({required this.code,required this.shareActions,required this.joined,required this.pending,required this.approved,required this.fulfilled,required this.fulfilledCents,required this.referred,this.myProofStatus,this.availableRewards=const []});
 factory ReferralSnapshot.fromJson(Map<String,dynamic> v){
  int n(String k){final x=v[k];if(x is! int||x<0||x>1000000000)throw const FormatException('Invalid rewards response');return x;}
  final code=v['code'],referred=v['referred'],status=v['myProofStatus'];
  if(v['ok']!=true||code is! String||!validReferralCode(code)||referred is! bool||
   status!=null&&!const ['pending_review','approved','rejected','fulfilled'].contains(status))throw const FormatException('Invalid rewards response');
  final rawRewards=v['availableRewards'];
  if(rawRewards is! List||rawRewards.length>100)throw const FormatException('Invalid available rewards');
  final rewards=<ReferralReward>[];
  final ids=<String>{};
  for(final r in rawRewards){
   if(r is! Map<String,dynamic>||r['id'] is! String||!RegExp(r'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$').hasMatch(r['id'] as String)||r['choice']!=null&&!const ['cash','voucher'].contains(r['choice'])||!ids.add(r['id'] as String))throw const FormatException('Invalid reward');
   rewards.add(ReferralReward(r['id'] as String,r['choice'] as String?));
  }
  final out=ReferralSnapshot(code:code,shareActions:n('shareActions'),joined:n('joined'),pending:n('pending'),approved:n('approved'),
   fulfilled:n('fulfilled'),fulfilledCents:n('fulfilledCents'),referred:referred,myProofStatus:status as String?,availableRewards:List.unmodifiable(rewards));
  if(out.fulfilledCents!=out.fulfilled*5000||out.pending+out.approved+out.fulfilled>out.joined||out.availableRewards.length>out.approved||!referred&&status!=null)throw const FormatException('Invalid rewards totals');
  return out;
 }
}
typedef ReferralRequest=Future<ReferralSnapshot> Function(String action,Map<String,dynamic> data);
class ReferralApi{
 final ShopperSession session;
 final http.Client? client;
 const ReferralApi(this.session,{this.client});
 Future<ReferralSnapshot> call(String action,Map<String,dynamic> data)async{
  if(!const ['dashboard','share','join','claim','reward_request'].contains(action))throw StateError('Invalid referral action.');
  if(!referralSignedIn(session))throw StateError('Sign in to continue.');
  final uid=session.userId,token=await session.freshIdToken();
  if(uid!=session.userId||!referralSignedIn(session))throw StateError('Account changed. Reopen Share & Earn.');
  final remote=client??http.Client();
  try{
   final req=http.Request('POST',Uri.parse(referralEndpoint))..followRedirects=false
    ..headers.addAll({'Authorization':'Bearer '+token,'Content-Type':'application/json','Accept':'application/json'})
    ..body=jsonEncode({'action':action,'data':data});
   final result=await remote.send(req).timeout(const Duration(seconds:90));
   if(result.statusCode!=200){
    await result.stream.drain<void>().timeout(const Duration(seconds:10));
    throw StateError(switch(result.statusCode){401=>'Sign in again to continue.',409=>'This invitation or purchase is not eligible, or is already recorded.',429=>'Too many requests. Try again later.',_=>'Share & Earn is not available yet. Please try again later.'});
   }
   final bytes=<int>[];await for(final chunk in result.stream.timeout(const Duration(seconds:15))){if(bytes.length+chunk.length>65536)throw const FormatException('Response too large');bytes.addAll(chunk);}
   final body=jsonDecode(utf8.decode(bytes));
   if(uid!=session.userId||!referralSignedIn(session))throw StateError('Account changed. Reopen Share & Earn.');
   if(body is! Map<String,dynamic>)throw const FormatException('Invalid referral response');
   return ReferralSnapshot.fromJson(body);
  }finally{if(client==null)remote.close();}
 }
}
class ReferralEntryPage extends StatelessWidget{
 final ShopperSession session;final Future<bool> Function() signIn;final String? code;
 const ReferralEntryPage({super.key,required this.session,required this.signIn,this.code});
 @override Widget build(BuildContext context)=>Scaffold(
  appBar:AppBar(title:const Text('Share & Earn')),
  body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
   const Icon(Icons.card_giftcard_rounded,size:54,color:Color(0xFF0D5456)),
   const SizedBox(height:12),
   Text(code==null?'Share Teyza with friends and family':'You have been invited to Teyza',style:Theme.of(context).textTheme.headlineSmall),
   const SizedBox(height:8),const Text('When a new friend joins through your link and makes a qualifying purchase at a listed business, you can earn R50 cash back or a R50 meal voucher. Only the inviter receives this referral reward.'),
   const SizedBox(height:12),if(code!=null)SelectableText('Invitation code: '+code!),
   FilledButton(onPressed:()async{
    if((referralSignedIn(session)||await signIn())&&context.mounted&&referralSignedIn(session)){
     Navigator.of(context).pushReplacement(MaterialPageRoute<void>(builder:(_)=>ReferralDashboardPage(session:session,initialCode:code)));
    }
   },child:Text(referralSignedIn(session)?'Continue to Share & Earn':'Sign in to continue')),
  ])));
}
class ReferralDashboardPage extends StatefulWidget{
 final ShopperSession session;final String? initialCode;final ReferralRequest? request;
 const ReferralDashboardPage({super.key,required this.session,this.initialCode,this.request});
 @override State<ReferralDashboardPage> createState()=>_ReferralDashboardPageState();
}
class _ReferralDashboardPageState extends State<ReferralDashboardPage>{
 static const _teal=Color(0xFF0D5456);
 late final String? uid=widget.session.userId;
 late final TextEditingController code=TextEditingController(text:widget.initialCode??'');
 final merchant=TextEditingController(),address=TextEditingController();
 ReferralSnapshot? snapshot;
 String? error,notice;
 bool busy=false,consent=false;
 String kind='receipt';
 DateTime? date;
 Uint8List? image;
 String? mime;
 bool get sameUser=>referralSignedIn(widget.session)&&uid==widget.session.userId;
 ReferralRequest get request=>widget.request??ReferralApi(widget.session).call;
 @override void initState(){super.initState();widget.session.addListener(_sessionChanged);WidgetsBinding.instance.addPostFrameCallback((_){if(mounted)perform('dashboard',{});});}
 void _sessionChanged(){if(mounted&&!sameUser){image?.fillRange(0,image!.length,0);setState((){snapshot=null;image=null;error='Account changed. Sign in and reopen Share & Earn.';});}}
 @override void dispose(){widget.session.removeListener(_sessionChanged);code.dispose();merchant.dispose();address.dispose();image?.fillRange(0,image!.length,0);super.dispose();}
 Future<bool> perform(String action,Map<String,dynamic> data,{String? message})async{
  if(busy||!sameUser)return false;
  setState((){busy=true;error=null;notice=null;});
  try{
   final next=await request(action,data);
   if(!mounted||!sameUser)return false;
   setState((){snapshot=next;notice=message;});
   return true;
  }catch(e){
   if(mounted&&sameUser)setState(()=>error=e is StateError?e.message.toString():'Share & Earn is unavailable. Try again.');
   return false;
  }finally{if(mounted)setState(()=>busy=false);}
 }
 Future<void> share(bool whatsapp)async{
  final s=snapshot;if(s==null||busy||!sameUser)return;
  final message=referralShareMessage(s.code);
  try{
   if(whatsapp){if(!await launchUrl(Uri.https('wa.me','/',{'text':message}),mode:LaunchMode.externalApplication))throw StateError('WhatsApp could not open. Copy the link instead.');}
   else{await Clipboard.setData(ClipboardData(text:referralShareUri(s.code).toString()));}
   if(!mounted||!sameUser)return;
   await perform('share',{'eventId':_eventId()},message:whatsapp?'WhatsApp opened. Send your invitation to a friend.':'Invitation link copied.');
  }catch(e){if(mounted)setState(()=>error='Could not share the link. Try copying it instead.');}
 }
 Future<void> pick(ImageSource source)async{
  if(busy||!sameUser)return;
  try{
   final file=await ImagePicker().pickImage(source:source,maxWidth:1800,maxHeight:1800,imageQuality:80);
   if(file==null)return;
   if(await file.length()>3*1024*1024)throw StateError('Use an image smaller than 3 MB.');
   final bytes=await file.readAsBytes();
   final type=bytes.length>=3&&bytes[0]==255&&bytes[1]==216&&bytes[2]==255?'image/jpeg':
    bytes.length>=8&&bytes[0]==137&&bytes[1]==80&&bytes[2]==78&&bytes[3]==71?'image/png':null;
   if(bytes.length>3*1024*1024||type==null)throw StateError('Choose a JPEG or PNG under 3 MB.');
   if(!mounted||!sameUser){bytes.fillRange(0,bytes.length,0);return;}
   image?.fillRange(0,image!.length,0);
   setState((){image=bytes;mime=type;error=null;});
  }catch(e){if(mounted)setState(()=>error=e is StateError?e.message.toString():'Could not capture the photo. Please try again.');}
 }
 Future<void> submit()async{
  final bytes=image,d=date;if(bytes==null||d==null||!consent||!sameUser||busy)return;
  if(merchant.text.trim().length<2||address.text.trim().length<3){setState(()=>error='Enter the listed business name and address.');return;}
  final y=d.year.toString().padLeft(4,'0'),m=d.month.toString().padLeft(2,'0'),day=d.day.toString().padLeft(2,'0');
  if(await perform('claim',{'merchant':merchant.text.trim(),'address':address.text.trim(),'purchaseDate':'$y-$m-$day','kind':kind,'mime':mime,'image':base64Encode(bytes),'consent':true},message:'Proof submitted for review. Only your inviter can receive the referral reward.')){
   if(mounted){bytes.fillRange(0,bytes.length,0);setState(()=>image=null);}
  }
 }
 Widget stat(String title,String value)=>Expanded(child:Padding(padding:const EdgeInsets.all(6),child:Column(children:[Text(value,style:const TextStyle(fontSize:23,fontWeight:FontWeight.w900,color:_teal)),Text(title,textAlign:TextAlign.center,style:const TextStyle(fontSize:12))])));
 String statusLabel(String s)=>switch(s){'pending_review'=>'Pending review','approved'=>'Approved — awaiting fulfilment','fulfilled'=>'Inviter reward fulfilled','rejected'=>'Not approved',_=>'Unavailable'};
 @override Widget build(BuildContext context){
  final s=snapshot;
  return Scaffold(appBar:AppBar(backgroundColor:_teal,foregroundColor:Colors.white,title:const Text('Share & Earn'),actions:[IconButton(tooltip:'Refresh referral dashboard',onPressed:busy||!sameUser?null:()=>perform('dashboard',{}),icon:const Icon(Icons.refresh))]),
   body:SafeArea(child:ListView(padding:const EdgeInsets.all(12),children:[
    Container(padding:const EdgeInsets.all(16),decoration:BoxDecoration(gradient:const LinearGradient(colors:[Color(0xFF063D40),Color(0xFF087353)]),borderRadius:BorderRadius.circular(16)),child:const Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
     Text('A meal or cash on us!',style:TextStyle(color:Colors.white,fontWeight:FontWeight.w800,fontSize:18)),
     Text('R50',style:TextStyle(color:Color(0xFFFFD477),fontSize:46,fontWeight:FontWeight.w900,height:1.1)),
     Text('Share with friends or family. A qualifying first purchase by a new shopper you invited earns you R50 cash back or a Teyza voucher.',style:TextStyle(color:Colors.white,fontSize:13)),
    ])),
    if(busy)const LinearProgressIndicator(),
    if(error!=null)Padding(padding:const EdgeInsets.symmetric(vertical:10),child:Text(error!,key:const ValueKey('referral-error'),style:TextStyle(color:Theme.of(context).colorScheme.error))),
    if(notice!=null)Padding(padding:const EdgeInsets.symmetric(vertical:8),child:Text(notice!,style:const TextStyle(color:_teal,fontWeight:FontWeight.w700))),
    if(s==null)...[
     const SizedBox(height:12),const Text('Your personal invitation link and rewards are loaded from Teyza. They are not generated or credited locally.'),
     OutlinedButton(onPressed:busy||!sameUser?null:()=>perform('dashboard',{}),child:const Text('Load my referral dashboard')),
    ]else...[
     const SizedBox(height:12),
     Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      const Text('Your personal invitation link',style:TextStyle(fontSize:16,fontWeight:FontWeight.w800)),
      const SizedBox(height:6),SelectableText(referralShareUri(s.code).toString(),key:const ValueKey('referral-personal-link')),
      const SizedBox(height:7),FilledButton.icon(key:const ValueKey('referral-share-whatsapp'),onPressed:busy?null:()=>share(true),icon:const Icon(Icons.share),label:const Text('Share with friends or family')),
      OutlinedButton.icon(key:const ValueKey('referral-copy'),onPressed:busy?null:()=>share(false),icon:const Icon(Icons.copy),label:const Text('Copy my link')),
     ]))),
     Card(child:Padding(padding:const EdgeInsets.all(10),child:Column(children:[
      Row(children:[stat('Share actions',s.shareActions.toString()),stat('People joined',s.joined.toString())]),
      const Text('Share actions count copies and share launches, not confirmed recipients.',style:TextStyle(fontSize:11),textAlign:TextAlign.center),
      const Divider(),Row(children:[stat('Pending review',s.pending.toString()),stat('Approved',s.approved.toString()),stat('Rewarded',s.fulfilled.toString())]),
      Text('Total rewards fulfilled: R'+(s.fulfilledCents/100).toStringAsFixed(2),key:const ValueKey('referral-fulfilled-total'),style:const TextStyle(fontSize:16,fontWeight:FontWeight.w800,color:_teal)),
     ]))),
     if(s.availableRewards.isNotEmpty)...[
      const SizedBox(height:10),const Text('Your approved rewards',style:TextStyle(fontSize:18,fontWeight:FontWeight.w800)),
      for(final r in s.availableRewards)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
       const Text('R50 reward approved',style:TextStyle(fontSize:16,fontWeight:FontWeight.w800,color:_teal)),
       if(r.choice!=null)Text(r.choice=='cash'?'Cash requested — awaiting Teyza fulfilment':'Meal voucher requested — awaiting Teyza fulfilment')else ...[
        const Text('Choose your reward. Teyza will verify fulfilment separately.'),
        Row(children:[Expanded(child:OutlinedButton(key:ValueKey('reward-cash-'+r.id),onPressed:busy?null:()=>perform('reward_request',{'id':r.id,'choice':'cash'},message:'Cash requested. Teyza will process the approved reward.'),child:const Text('R50 cash'))),const SizedBox(width:8),Expanded(child:FilledButton(key:ValueKey('reward-voucher-'+r.id),onPressed:busy?null:()=>perform('reward_request',{'id':r.id,'choice':'voucher'},message:'Meal voucher requested. Teyza will process the approved reward.'),child:const Text('Meal voucher')))]),
       ],
      ]))),
     ],
     if(!s.referred)...[
      const SizedBox(height:8),const Text('Were you invited?',style:TextStyle(fontWeight:FontWeight.w800,fontSize:16)),
      TextField(controller:code,key:const ValueKey('referral-code-input'),maxLength:32,autocorrect:false,decoration:const InputDecoration(labelText:'Invitation code',helperText:'Enter the code from your friend’s link.')),
      OutlinedButton(key:const ValueKey('referral-join'),onPressed:busy?null:(){
       final value=code.text.trim().toLowerCase();
       if(!validReferralCode(value)){setState(()=>error='Enter a valid invitation code.');return;}
       perform('join',{'code':value},message:'Invitation linked. Shop at a listed business and submit your purchase proof.');
      },child:const Text('Link invitation')),
     ]else if(s.myProofStatus==null)...[
      const SizedBox(height:10),const Text('Submit proof of purchase',style:TextStyle(fontSize:18,fontWeight:FontWeight.w800)),
      const Text('Visit a real shop or service listed on Teyza. Your proof is reviewed for your inviter’s reward, not a reward for you.'),
      TextField(controller:merchant,maxLength:180,decoration:const InputDecoration(labelText:'Listed business name')),
      TextField(controller:address,maxLength:300,decoration:const InputDecoration(labelText:'Business address / area')),
      OutlinedButton.icon(onPressed:busy?null:()async{
       final now=DateTime.now();final chosen=await showDatePicker(context:context,initialDate:date??now,firstDate:DateTime(now.year-1),lastDate:now);
       if(chosen!=null&&mounted)setState(()=>date=chosen);
      },icon:const Icon(Icons.calendar_month),label:Text(date==null?'Select purchase date':MaterialLocalizations.of(context).formatMediumDate(date!))),
      SegmentedButton<String>(segments:const [ButtonSegment(value:'receipt',label:Text('Receipt')),ButtonSegment(value:'purchase_photo',label:Text('Purchase photo'))],selected:{kind},onSelectionChanged:busy?null:(v)=>setState(()=>kind=v.single)),
      const SizedBox(height:8),
      Row(children:[Expanded(child:OutlinedButton.icon(key:const ValueKey('referral-camera'),onPressed:busy?null:()=>pick(ImageSource.camera),icon:const Icon(Icons.camera_alt_outlined),label:const Text('Take photo'))),const SizedBox(width:8),Expanded(child:OutlinedButton.icon(onPressed:busy?null:()=>pick(ImageSource.gallery),icon:const Icon(Icons.photo_library_outlined),label:const Text('Choose photo')))]),
      if(image!=null)const ListTile(leading:Icon(Icons.check_circle_outline,color:_teal),title:Text('Photo ready for secure upload'),subtitle:Text('Make sure the business, purchase and date are clear.')),
      CheckboxListTile(contentPadding:EdgeInsets.zero,value:consent,onChanged:busy?null:(v)=>setState(()=>consent=v??false),title:const Text('I agree to submit this photo for purchase verification.'),subtitle:const Text('Avoid faces, card details and unrelated personal information. Teyza reviewers use this evidence to assess the referral reward.')),
      FilledButton(key:const ValueKey('referral-submit-proof'),onPressed:busy||image==null||date==null||!consent?null:submit,child:const Text('Submit proof for review')),
     ]else...[
      ListTile(leading:const Icon(Icons.receipt_long_outlined),title:const Text('My submitted purchase proof'),subtitle:Text(statusLabel(s.myProofStatus!))),
      const Text('Any qualifying reward belongs to the person who invited you.'),
     ],
    ],
    const SizedBox(height:14),const Text('One qualifying first purchase per new referred account. No self-referrals. Campaign eligibility and genuine purchase verification apply. Cash or voucher fulfilment is handled by Teyza; no automatic payouts.',style:TextStyle(fontSize:12)),
   ])));
 }
}
