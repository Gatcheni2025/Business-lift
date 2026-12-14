import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'shopper_auth.dart';
import 'shopper_welcome.dart';
import 'teyza_referral_copy.dart';

const referralEndpoint='https://teyza.co.za/api/referrals/v1';
const teyzaAndroidPackage='com.asiyedriver.asiye';
const teyzaIosStore='https://apps.apple.com/za/app/id6827037733';
bool validReferralCode(String code)=>RegExp(r'^[a-f0-9]{32}$').hasMatch(code);
Uri teyzaPlayStoreUri({String? invitationCode}){
 if(invitationCode!=null&&!validReferralCode(invitationCode))throw const FormatException('Invalid invitation code');
 return Uri.https('play.google.com','/store/apps/details',{
  'id':teyzaAndroidPackage,
  if(invitationCode!=null)'referrer':'teyza_invite='+invitationCode,
 });
}
/// One owned short URL: OS association opens an installed app; otherwise
/// the server redirects to the correct store, with the Android referrer.
Uri referralShareUri(String code){
 if(!validReferralCode(code))throw const FormatException('Invalid invitation code');
 return Uri.https('teyza.co.za','/i/'+code);
}
String generalTeyzaInvitation()=>'Discover shops, products and services near you with Teyza.\n\nDownload or open Teyza:\nhttps://teyza.co.za/i/';
/// Manual entry is available on both platforms, including already installed
/// Android apps and iOS where the store does not deliver a personal code.
String? referralCodeFromInput(String input){
 final value=input.trim();
 if(validReferralCode(value.toLowerCase()))return value.toLowerCase();
 if(value.length>500)return null;
 final previous=referralCodeFromRoute(value);
 if(previous!=null)return previous;
 final u=Uri.tryParse(value);
 if(u==null||u.scheme!='https'||u.host!='play.google.com'||u.hasPort||u.hasFragment||u.userInfo.isNotEmpty||
   u.path!='/store/apps/details'||u.queryParametersAll.length!=2||
   u.queryParametersAll['id']?.length!=1||u.queryParameters['id']!=teyzaAndroidPackage||
   u.queryParametersAll['referrer']?.length!=1)return null;
 final referrer=u.queryParameters['referrer']!;
 const prefix='teyza_invite=';
 if(!referrer.startsWith(prefix))return null;
 final code=referrer.substring(prefix.length);
 return validReferralCode(code)?code:null;
}
String? referralCodeFromRoute(String route){
 final u=Uri.tryParse(route);
 if(u==null||u.hasFragment||u.userInfo.isNotEmpty||u.hasPort)return null;
 final owned=(u.scheme=='https'&&u.host=='teyza.co.za'||!u.hasScheme&&!u.hasAuthority);
 if(owned&&u.path.startsWith('/i/')){
  if(u.hasQuery||u.pathSegments.length!=2)return null;
  final value=u.pathSegments.last;
  return validReferralCode(value)?value:null;
 }
 if(
    !((u.path=='/referral'&&(u.scheme=='teyza'&&u.host=='open'||!u.hasScheme&&!u.hasAuthority))||
      (const ['/referral.html','/referrals.html'].contains(u.path)&&(u.scheme=='https'&&u.host=='teyza.co.za'||!u.hasScheme&&!u.hasAuthority)))||
    u.queryParametersAll.length!=1)return null;
 final codes=u.queryParametersAll['code'];
 return codes!=null&&codes.length==1&&validReferralCode(codes.single)?codes.single:null;
}
String referralShareMessage(String code) =>
    'Need some cash during the festive season?\n\n'
    'Share Teyza and earn R50 when 10 new friends sign in through your link.\n\n'
    'Download the Teyza App and discover shops, products and services near you.\n\n'
    'To get started, download Teyza using this link\n'
    '${referralShareUri(code)}\n\n'
    'Installing the Teyza App? Reopen my invitation after installation and sign in.';

String _eventId()=>List.generate(16,(_)=>Random.secure().nextInt(256).toRadixString(16).padLeft(2,'0')).join();
bool referralSignedIn(ShopperSession s)=>s.userId!=null&&s.idToken!=null&&!s.anonymousShopper;

class ReferralReward{
 final String id;final String? choice;
 const ReferralReward(this.id,this.choice);
}
/// Google Play retains the invitation during install. Other platforms use
/// the original invitation link or its visible code; no fingerprinting.
const _referrerChannel=MethodChannel('za.co.teyza/referral-install');
Future<String?> playInstallInvitation()async{
 if(kIsWeb||defaultTargetPlatform!=TargetPlatform.android)return null;
 try{
  final code=await _referrerChannel.invokeMethod<String>('read').timeout(const Duration(seconds:8));
  return code!=null&&validReferralCode(code)?code:null;
 }catch(_){return null;}
}
Future<void> acknowledgePlayInvitation(String code)async{
 if(kIsWeb||defaultTargetPlatform!=TargetPlatform.android||!validReferralCode(code))return;
 try{await _referrerChannel.invokeMethod<void>('acknowledge',code).timeout(const Duration(seconds:3));}catch(_){}
}

const referralRewardChoices=['data','airtime','cash','wicode'];
String referralMoney(int cents)=>'R'+(cents/100).toStringAsFixed(2);
String referralRewardLabel(String choice)=>switch(choice){
 'data'=>'Data voucher','airtime'=>'Airtime voucher','cash'=>'Cash','wicode'=>'wiCode retail voucher',_=>'Voucher'
};

class ContinuingReferralSnapshot{
 final bool unlocked;
 final int completed,earnedCents,availableCents,pendingCents,fulfilledCents;
 final String? choice,status;
 final int? requestedCents;
 const ContinuingReferralSnapshot({required this.unlocked,required this.completed,
 required this.earnedCents,required this.availableCents,required this.pendingCents,
 required this.fulfilledCents,this.choice,this.status,this.requestedCents});
 factory ContinuingReferralSnapshot.fromJson(Object? raw){
  if(raw is! Map<String,dynamic>)throw const FormatException('Invalid continuing reward response');
  int n(String k){final x=raw[k];if(x is! int||x<0||x>100000000000)throw const FormatException('Invalid continuing reward amount');return x;}
  final unlocked=raw['unlocked'],completed=n('completed'),earned=n('earnedCents'),
    available=n('availableCents'),pending=n('pendingCents'),fulfilled=n('fulfilledCents');
  final r=raw['request'];
  if(unlocked is! bool||completed*100!=earned||available+pending+fulfilled!=earned||
      [available,pending,fulfilled].any((n)=>n%100!=0)||(!unlocked&&earned!=0)||
      (r==null&&pending!=0))throw const FormatException('Invalid continuing reward totals');
  if(r!=null&&(r is! Map<String,dynamic>||!referralRewardChoices.contains(r['choice'])||
     !const ['pending_review','approved'].contains(r['status'])||r['amountCents']!=pending||pending<=0))
   throw const FormatException('Invalid continuing reward request');
  final claim=r as Map<String,dynamic>?;
  return ContinuingReferralSnapshot(unlocked:unlocked,completed:completed,earnedCents:earned,
   availableCents:available,pendingCents:pending,fulfilledCents:fulfilled,
   choice:claim?['choice'] as String?,status:claim?['status'] as String?,requestedCents:claim?['amountCents'] as int?);
 }
}
class ReferralChallengeSnapshot{
 final int joined;
 final bool verifiedProgress;
 final int? rewardCents;
 final bool linked;
 final String status;
 final String? earnedDate,rewardChoice;
 const ReferralChallengeSnapshot({required this.verifiedProgress,required this.joined,required this.linked,required this.status,this.earnedDate,this.rewardChoice,this.rewardCents});
 factory ReferralChallengeSnapshot.fromJson(Object? raw){
  if(raw is! Map<String,dynamic>)throw const FormatException('Invalid challenge response');
  final n=raw['confirmedShares'],j=raw['joined'],linked=raw['linked'],state=raw['status'],date=raw['earnedDate'],choice=raw['rewardChoice'];
  if(n is! int||n<0||n>10000||j is! int||j<0||j>1000000000||linked is! bool||state is! String||
    !const ['locked','earned','pending_review','approved','rejected','fulfilled'].contains(state)||
    (n<10)!=(state=='locked')||(n<10)!=(date==null)||
    (date!=null&&(date is! String||DateTime.tryParse(date)==null))||
    (raw['rewardCents']!=null&&raw['rewardCents']!=5000)||
    (choice!=null&&!const ['voucher','data','airtime','cash','wicode'].contains(choice))||
    (choice!=null&&!const ['approved','fulfilled'].contains(state))||(state=='fulfilled'&&choice==null)){
   throw const FormatException('Invalid challenge totals');
  }
  final verified = raw['progressBasis'] == 'verified_signins';
  if (verified && n != min(j, 10000)) throw const FormatException('Mismatched invitation totals');
  // During an upgrade a v3 response can still provide a verified join count,
  // but its self-reported unlock, dates and reward options are untrusted.
  return ReferralChallengeSnapshot(verifiedProgress:verified,joined:j,linked:linked,
    status:verified?state:'locked',earnedDate:verified?date as String?:null,
    rewardChoice:verified?choice as String?:null,rewardCents:raw['rewardCents'] as int?);
 }
}
class ReferralSnapshot{
 final String code;
 final int shareActions,joined,pending,approved,fulfilled,fulfilledCents;
 final bool referred;
 final String? myProofStatus;
 final List<ReferralReward> availableRewards;
 final ReferralChallengeSnapshot? challenge;
 final ContinuingReferralSnapshot? continuing;
 const ReferralSnapshot({required this.code,required this.shareActions,required this.joined,required this.pending,required this.approved,required this.fulfilled,required this.fulfilledCents,required this.referred,this.myProofStatus,this.availableRewards=const [],this.challenge,this.continuing});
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
   fulfilled:n('fulfilled'),fulfilledCents:n('fulfilledCents'),referred:referred,myProofStatus:status as String?,availableRewards:List.unmodifiable(rewards),challenge:v.containsKey('challenge')?ReferralChallengeSnapshot.fromJson(v['challenge']):null,
   continuing:v.containsKey('continuing')&&v['challenge']?['progressBasis']=='verified_signins'?ContinuingReferralSnapshot.fromJson(v['continuing']):null);
  if(out.continuing!=null&&(out.challenge==null||out.continuing!.unlocked!=(out.challenge!.joined>=10)||out.continuing!.completed>out.challenge!.joined))throw const FormatException('Invalid continuing reward eligibility');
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
  if(!const ['dashboard','share','join','claim','reward_request','challenge_dashboard','challenge_join','challenge_claim','challenge_reward_request','challenge_continuing_request'].contains(action))throw StateError('Invalid referral action.');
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
    throw StateError(switch(result.statusCode){401=>'Sign in again using your verified Teyza account. (REF-HTTP-401)',403=>'The referral service could not authorize this account. (REF-HTTP-403)',409=>'This invitation or purchase is not eligible, or is already recorded. (REF-HTTP-409)',429=>'Too many requests. Try again later. (REF-HTTP-429)',_=>'Share & Earn is unavailable. Refresh to try again. (REF-HTTP-'+result.statusCode.toString()+')'});
   }
   final bytes=<int>[];await for(final chunk in result.stream.timeout(const Duration(seconds:15))){if(bytes.length+chunk.length>65536)throw const FormatException('Response too large');bytes.addAll(chunk);}
   final body=jsonDecode(utf8.decode(bytes));
   if(uid!=session.userId||!referralSignedIn(session))throw StateError('Account changed. Reopen Share & Earn.');
   if(body is! Map<String,dynamic>)throw const FormatException('Invalid referral response');
   return ReferralSnapshot.fromJson(body);
  }finally{if(client==null)remote.close();}
 }
}
/// Incoming invitations belong to the recipient. No share, clipboard or
/// WhatsApp event is allowed to write this state or to award credit.
class IncomingInvitation with WidgetsBindingObserver {
  static const _key = 'teyza.referral.incoming.v1';
  final ShopperSession session;
  final ReferralRequest request;
  final Future<void> Function(String) acknowledge;
  String? _code, _boundUid;
  int _received = 0;
  bool _disposed = false;
  Future<void> _tail = Future.value();
  String? _lastUser;

  IncomingInvitation(this.session, {ReferralRequest? request,
      this.acknowledge = acknowledgePlayInvitation})
      : request = request ?? ReferralApi(session).call {
    session.addListener(_sessionChanged);
    WidgetsBinding.instance.addObserver(this);
  }

  void dispose() {
    _disposed = true;
    session.removeListener(_sessionChanged);
    WidgetsBinding.instance.removeObserver(this);
  }

  Future<void> _enqueue(Future<void> Function() operation) {
    return _tail = _tail.then((_) async {
      if (!_disposed) await operation();
    }).onError<Exception>((_, _) {
      // An unavailable device store must not block browsing or sign-in.
    });
  }

  Future<void> restore() => _enqueue(() async {
    final prefs = await SharedPreferences.getInstance();
    final entry = prefs.getStringList(_key);
    if (entry == null || entry.length != 3 || !validReferralCode(entry[0])) return;
    _code = entry[0];
    _received = int.tryParse(entry[1]) ?? 0;
    _boundUid = entry[2].isEmpty ? null : entry[2];
    await _verify();
  });

  Future<void> capture(String code) => _enqueue(() async {
    if (!validReferralCode(code)) return;
    if (_code != code) {
      _code = code;
      _boundUid = null;
      _received = DateTime.now().millisecondsSinceEpoch;
      await _persist();
    }
    await _verify();
  });

  Future<void> _persist() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (_code == null) {
        await prefs.remove(_key);
      } else {
        await prefs.setStringList(_key, [_code!, '$_received', _boundUid ?? '']);
      }
    } catch (_) { /* Keep the pending code in memory. */ }
  }

  void _sessionChanged() {
    if (session.isBusy || !session.isReady) return;
    final uid = referralSignedIn(session) ? session.userId : null;
    if (uid == _lastUser) return;
    _lastUser = uid;
    if (uid != null) unawaited(_enqueue(_verify));
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(_enqueue(_verify));
  }

  Future<void> _verify() async {
    final code = _code;
    if (_disposed || code == null) return;
    final expired = DateTime.now().millisecondsSinceEpoch - _received >
        const Duration(days: 7).inMilliseconds;
    if (!expired) {
      if (session.isBusy || !session.isReady || !referralSignedIn(session)) return;
      final uid = session.userId!;
      if (_boundUid != null && _boundUid != uid) return;
      _boundUid = uid;
      _lastUser = uid;
      await _persist();
      if (_disposed || session.userId != uid || !referralSignedIn(session)) return;
      try {
        final result = await request('challenge_join', {'code': code});
        if (result.challenge?.linked != true) return;
      } on StateError catch (e) {
        // A permanent eligibility conflict cannot become credit on a retry.
        if (!e.message.toString().contains('REF-HTTP-409')) return;
      } on Exception {
        return; // Retry transient failures on resume or the next launch.
      }
    }
    _code = null;
    _boundUid = null;
    await _persist();
    await acknowledge(code);
  }

  Future<bool> settled(String incoming) async {
    await _tail;
    return !_disposed && _code != incoming;
  }
}

class ReferralEntryPage extends StatefulWidget {
  final ShopperSession session;
  final Future<bool> Function() signIn;
  final String? code;
  final Future<String?>? installInvitation;
  final IncomingInvitation? tracker;
  final ReferralRequest? request;
  final Future<bool> Function(Uri)? launch;

  const ReferralEntryPage({
    super.key, required this.session, required this.signIn,
    this.code, this.installInvitation, this.tracker, this.request, this.launch,
  });

  @override
  State<ReferralEntryPage> createState() => _ReferralEntryPageState();
}

class _ReferralEntryPageState extends State<ReferralEntryPage> {
  bool _working = false;

  @override
  void initState() {
    super.initState();
    unawaited(rememberShopperWelcome());
  }

  Future<void> _continue({required bool share}) async {
    if (_working) return;
    setState(() => _working = true);
    try {
      if (!referralSignedIn(widget.session) && !await widget.signIn()) return;
      if (!mounted || !referralSignedIn(widget.session)) return;
      final signedInUser = widget.session.userId;
      // The Play referrer may arrive during sign-in. Wait for it before
      // requesting the new shopper’s own share link.
      final code = widget.code ?? await widget.installInvitation;
      if (!mounted || ModalRoute.of(context)?.isCurrent != true ||
          !referralSignedIn(widget.session) || widget.session.userId != signedInUser) return;
      final tracker = widget.tracker;
      if (code != null && tracker != null) {
        final done = await tracker.settled(code);
        if (!mounted || widget.session.userId != signedInUser ||
            !referralSignedIn(widget.session) || ModalRoute.of(context)?.isCurrent != true) return;
        if (!done) {
          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            content: Text('Invitation saved. Teyza will retry when you return to the app.')));
          unawaited(tracker.capture(code));
          return;
        }
      }
      final page = ReferralChallengePage(
        session: widget.session, initialCode: tracker == null ? code : null, startSharing: share,
        request: widget.request, launch: widget.launch,
      );
      Navigator.of(context).pushReplacement(MaterialPageRoute<void>(builder: (_) => page));
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<String?>(
    future: widget.installInvitation,
    initialData: widget.code,
    builder: (context, invite) => ListenableBuilder(
      listenable: widget.session,
      builder: (context, _) => ShopperWelcome(
        invitation: widget.code ?? invite.data,
        signedIn: referralSignedIn(widget.session),
        onShare: _working ? null : () => _continue(share: true),
        onAccept: _working ? null : () => _continue(share: false),
        onExplore: () {
          Navigator.of(context).maybePop();
        },
      ),
    ),
  );
}

class ReferralDashboardPage extends StatefulWidget{
 final ShopperSession session;final String? initialCode;final ReferralRequest? request;final bool historicalOnly;
 const ReferralDashboardPage({super.key,required this.session,this.initialCode,this.request,this.historicalOnly=false});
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
   else{await Clipboard.setData(ClipboardData(text:message));}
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
    if(!widget.historicalOnly)Container(padding:const EdgeInsets.all(16),decoration:BoxDecoration(gradient:const LinearGradient(colors:[Color(0xFF063D40),Color(0xFF087353)]),borderRadius:BorderRadius.circular(16)),child:const Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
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
     if(!widget.historicalOnly)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      const Text('Your personal invitation',style:TextStyle(fontSize:16,fontWeight:FontWeight.w800)),
      const SizedBox(height:6),const Text('Google Play & App Store · Invitation code'),SelectableText(s.code,key:const ValueKey('referral-personal-link')),
      const SizedBox(height:7),FilledButton.icon(key:const ValueKey('referral-share-whatsapp'),onPressed:busy?null:()=>share(true),icon:const Icon(Icons.share),label:const Text('Share with friends or family')),
      OutlinedButton.icon(key:const ValueKey('referral-copy'),onPressed:busy?null:()=>share(false),icon:const Icon(Icons.copy),label:const Text('Copy invitation')),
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
     if(!s.referred&&!widget.historicalOnly)...[
      const SizedBox(height:8),const Text('Were you invited?',style:TextStyle(fontWeight:FontWeight.w800,fontSize:16)),
      TextField(controller:code,key:const ValueKey('referral-code-input'),maxLength:32,autocorrect:false,decoration:const InputDecoration(labelText:'Invitation code',helperText:'Enter the code from your friend’s link.')),
      OutlinedButton(key:const ValueKey('referral-join'),onPressed:busy?null:(){
       final value=code.text.trim().toLowerCase();
       if(!validReferralCode(value)){setState(()=>error='Enter a valid invitation code.');return;}
       perform('join',{'code':value},message:'Invitation linked. Shop at a listed business and submit your purchase proof.');
      },child:const Text('Link invitation')),
     ]else if(s.referred&&s.myProofStatus==null)...[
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
     ]else if(s.myProofStatus!=null)...[
      ListTile(leading:const Icon(Icons.receipt_long_outlined),title:const Text('My submitted purchase proof'),subtitle:Text(statusLabel(s.myProofStatus!))),
      const Text('Any qualifying reward belongs to the person who invited you.'),
     ],
    ],
    const SizedBox(height:14),const Text('One qualifying first purchase per new referred account. No self-referrals. Campaign eligibility and genuine purchase verification apply. Cash or voucher fulfilment is handled by Teyza; no automatic payouts.',style:TextStyle(fontSize:12)),
   ])));
 }
}


/// New share-ten campaign; the authenticated server owns all totals.
class ReferralChallengePage extends StatefulWidget {
 final ShopperSession session;
 final String? initialCode;
 final ReferralRequest? request;
 final Future<bool> Function(Uri)? launch;
 final Future<void> Function(String)? copy;
 final bool startSharing,vouchersOnly;
 const ReferralChallengePage({super.key,required this.session,this.initialCode,this.request,this.launch,this.copy,this.startSharing=false,this.vouchersOnly=false});
 @override State<ReferralChallengePage> createState()=>_ReferralChallengePageState();
}
class _ReferralChallengePageState extends State<ReferralChallengePage> with WidgetsBindingObserver {
 static const _teal=Color(0xFF0D5456),_gold=Color(0xFFFFD477);
 late final String? uid=widget.session.userId;
 late final TextEditingController code=TextEditingController(text:widget.initialCode??'');
 final merchant=TextEditingController(),address=TextEditingController();
 ReferralSnapshot? snapshot;
 String? error,notice;
 bool busy=false,consent=false;
 late bool claimExpanded=!widget.vouchersOnly;
 bool get sameUser=>referralSignedIn(widget.session)&&uid==widget.session.userId;
 ReferralRequest get request=>widget.request??ReferralApi(widget.session).call;
 String kind='receipt';
 DateTime? date;
 Uint8List? image;
 String? mime;
 @override void initState(){
  super.initState();
  WidgetsBinding.instance.addObserver(this);
  // Bind this page to the account that opened it before async work starts.
  if(uid==null){error='Sign in to continue.';}
  widget.session.addListener(_sessionChanged);
  WidgetsBinding.instance.addPostFrameCallback((_){if(mounted)refresh(initial:true);});
 }
 void _sessionChanged(){if(mounted&&!sameUser){
  image?.fillRange(0,image!.length,0);
  setState((){snapshot=null;image=null;error='Account changed. Sign in and reopen Share & Earn.';});
 }}
 @override void didChangeAppLifecycleState(AppLifecycleState state) {
  if (state == AppLifecycleState.resumed && mounted && sameUser && !busy &&
      ModalRoute.of(context)?.isCurrent == true) unawaited(refresh());
 }
 @override void dispose(){
  WidgetsBinding.instance.removeObserver(this);
  widget.session.removeListener(_sessionChanged);code.dispose();merchant.dispose();address.dispose();
  image?.fillRange(0,image!.length,0);super.dispose();
 }
 Future<bool> perform(String action,Map<String,dynamic> data,{String? message})async{
  if(busy||!sameUser)return false;
  setState((){busy=true;error=null;notice=null;});
  try{
   final next=await request(action,data);
   if(!mounted||!sameUser)return false;
   if(next.challenge==null)throw StateError('The new referral service is not active. Please refresh later. (REF-SCHEMA)');
   setState((){snapshot=next;notice=message;});
   return true;
  }catch(e){
   if(mounted&&sameUser)setState(()=>error=e is StateError?e.message.toString():'Share & Earn could not refresh. Please try again.');
   return false;
  }finally{if(mounted)setState(()=>busy=false);}
 }
 Future<void> refresh({bool initial=false})async{
  if(!sameUser||busy)return;
  if(!await perform('challenge_dashboard',{})||!mounted||!sameUser)return;
  final incoming = widget.initialCode;
  if (initial && incoming != null && validReferralCode(incoming)) {
    if (!snapshot!.challenge!.linked) {
      await linkInvitation();
      // Keep any linking error visible. Opening WhatsApp would clear it.
      if (!mounted || !sameUser || snapshot?.challenge?.linked != true) return;
    } else {
      await acknowledgePlayInvitation(incoming);
    }
  }
  // Only an explicit Share tap can open the WhatsApp composer.
  if(initial&&widget.startSharing&&!widget.vouchersOnly&&mounted&&sameUser&&snapshot!=null){
   await share(whatsapp:true);
  }
 }
 Future<void> linkInvitation()async{
  final value=referralCodeFromInput(code.text);
  if(value==null){setState(()=>error='Enter a valid invitation code or paste the personal invitation link.');return;}
  if (!await perform('challenge_join', {'code': value}) || !mounted || !sameUser) return;
  if (snapshot?.challenge?.linked != true) {
    setState(() => error = 'Invitation could not be linked. Try again.');
    return;
  }
  setState(() => notice = 'Invitation linked. You can now discover businesses and share your own link.');
  await acknowledgePlayInvitation(value);
 }
 Future<bool> launchMessage(String message)async{
  final uri=Uri.https('wa.me','/',{'text':message});
  return widget.launch==null?launchUrl(uri,mode:LaunchMode.externalApplication):widget.launch!(uri);
 }
 Future<void> copyText(String text)async{
  if(widget.copy!=null){await widget.copy!(text);return;}
  await Clipboard.setData(ClipboardData(text:text));
 }
 Future<void> share({required bool whatsapp,bool tracked=true})async{
  if(busy||!sameUser)return;
  final s=snapshot;
  if(tracked&&s==null)return;
  setState((){busy=true;error=null;notice=null;});
  try{
   final message=tracked?referralShareMessage(s!.code):generalTeyzaInvitation();
   if(!mounted||!sameUser)return;
   if(whatsapp){
    if(!await launchMessage(message))throw StateError('WhatsApp could not open. Copy the invitation instead.');
   }else{await copyText(message);}
   if(mounted&&sameUser)setState(()=>notice=tracked?'Your progress updates automatically when a new friend signs in through your link.':'Shared general app-store links. This is not a tracked referral.');
  }catch(e){if(mounted&&sameUser)setState(()=>error=e is StateError?e.message.toString():'Could not share. Try copying the link.');}
  finally{if(mounted)setState(()=>busy=false);}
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
  if(await perform('challenge_claim',{'merchant':merchant.text.trim(),'address':address.text.trim(),'purchaseDate':'$y-$m-$day','kind':kind,'mime':mime,'image':base64Encode(bytes),'consent':true},message:'Your purchase proof was submitted. Teyza will verify it before you can redeem your reward.')){
   if(mounted){bytes.fillRange(0,bytes.length,0);setState(()=>image=null);}
  }
 }

 /// Store the same claim event across retries so a lost response cannot
 /// withdraw newly arrived credits a second time.
 Future<void> requestContinuing(String choice)async{
  if(busy||!sameUser||snapshot?.continuing?.unlocked!=true||
    (snapshot?.continuing?.availableCents??0)<=0)return;
  setState(()=>busy=true);
  String? event;
  try{
   final prefs=await SharedPreferences.getInstance();
   final key='teyza.referral.withdrawal.v3.'+uid!;
   final saved=prefs.getString(key)?.split(':');
   if(saved!=null&&saved.length==2&&validReferralCode(saved.first)&&referralRewardChoices.contains(saved.last)){
    if(choice!=saved.last){setState(()=>error='Retry your saved '+referralRewardLabel(saved.last)+' request first.');return;}
    event=saved.first;
   }else{
    event=_eventId();
    if(!await prefs.setString(key,event+':'+choice))throw StateError('Could not save request');
   }
   if(!mounted||!sameUser)return;
   setState(()=>busy=false);
   if(await perform('challenge_continuing_request',{'eventId':event,'choice':choice},message:'Reward request recorded. Awaiting Teyza verification and fulfilment.')){
    await prefs.remove(key);
   }
  }catch(_){if(mounted&&sameUser)setState(()=>error='Could not save the reward request. Please refresh or retry.');}
  finally{if(mounted)setState(()=>busy=false);}
 }
 List<Widget> rewardChoices(String prefix,ValueChanged<String> choose){
  return [
   OutlinedButton.icon(key:ValueKey(prefix+'-voucher'),onPressed:busy?null:()async{
    final choice=await showDialog<String>(context:context,builder:(ctx)=>SimpleDialog(
     title:const Text('Choose your voucher'),children:[
      SimpleDialogOption(onPressed:()=>Navigator.pop(ctx,'data'),child:const Text('Data voucher')),
      SimpleDialogOption(onPressed:()=>Navigator.pop(ctx,'airtime'),child:const Text('Airtime voucher')),
     ]));
    if(choice!=null&&mounted&&!busy&&sameUser)choose(choice);
   },icon:const Icon(Icons.phone_android_outlined),label:const Text('Voucher · data or airtime')),
   OutlinedButton.icon(key:ValueKey(prefix+'-cash'),onPressed:busy?null:()=>choose('cash'),icon:const Icon(Icons.payments_outlined),label:const Text('Cash')),
   OutlinedButton.icon(key:ValueKey(prefix+'-wicode'),onPressed:busy?null:()=>choose('wicode'),icon:const Icon(Icons.card_giftcard_outlined),label:const Text('wiCode retail voucher')),
  ];
 }
 Widget stat(String title,int value)=>Expanded(child:Column(children:[
  Text(value.toString(),style:const TextStyle(fontSize:26,color:_teal,fontWeight:FontWeight.w900)),
  Text(title,textAlign:TextAlign.center,style:const TextStyle(fontSize:12))]));
 Widget panel(List<Widget> children)=>Card(elevation:0,color:Colors.white,
  shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(18),side:const BorderSide(color:Color(0xFFE1EAE5))),
  child:Padding(padding:const EdgeInsets.all(14),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:children)));
 @override Widget build(BuildContext context){
  final s=snapshot,c=s?.challenge,ongoing=s?.continuing;
  final ready=c?.status=='earned';
  return Scaffold(backgroundColor:const Color(0xFFF6F8F6),
   appBar:AppBar(backgroundColor:_teal,foregroundColor:Colors.white,title:Text(widget.vouchersOnly?'My vouchers':'Share & Earn'),
    actions:[IconButton(tooltip:'Refresh referral dashboard',onPressed:busy||!sameUser?null:()=>refresh(),icon:const Icon(Icons.refresh))]),
   body:SafeArea(child:ListView(padding:const EdgeInsets.all(12),children:[
    Container(padding:const EdgeInsets.all(18),decoration:BoxDecoration(
     gradient:const LinearGradient(colors:[Color(0xFF063D40),Color(0xFF087353)]),
     borderRadius:BorderRadius.circular(20)),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      const Text(referralHeadline,style:TextStyle(color:Colors.white,fontWeight:FontWeight.w800,letterSpacing:1)),
      Text(c!=null&&c.verifiedProgress&&c.joined>=10?'Reward earned':'Earn R50',style:const TextStyle(color:_gold,fontSize:34,fontWeight:FontWeight.w900)),
      if(c!=null&&c.verifiedProgress&&c.rewardCents==5000&&c.joined>=10)const Text('R50 earned',style:TextStyle(color:_gold,fontSize:24,fontWeight:FontWeight.w900)),
      const Text('Earn R50 when 10 new friends sign in through your link. Open View vouchers to claim.',style:TextStyle(color:Colors.white,fontSize:14)),
      if(c!=null)...[
       const SizedBox(height:14),
       LinearProgressIndicator(value:min(c.joined,10)/10,color:_gold,backgroundColor:Colors.white24,borderRadius:BorderRadius.circular(8)),
       const SizedBox(height:7),
       Text(min(c.joined,10).toString()+' / 10 verified sign-ins',key:const ValueKey('challenge-progress'),style:const TextStyle(color:Colors.white,fontWeight:FontWeight.w800)),
      ],
    ])),
    if(busy)const LinearProgressIndicator(),
    if(error!=null)Padding(padding:const EdgeInsets.symmetric(vertical:10),child:Text(error!,key:const ValueKey('challenge-error'),style:TextStyle(color:Theme.of(context).colorScheme.error))),
    if(notice!=null)Padding(padding:const EdgeInsets.symmetric(vertical:8),child:Text(notice!,style:const TextStyle(color:_teal,fontWeight:FontWeight.w700))),
    if(c==null||s==null)...[
     panel([
      const Text('Your tracked invitation link is loaded from Teyza after sign-in. It is not generated on this phone.'),
      FilledButton(onPressed:busy||!sameUser?null:()=>refresh(),child:const Text('Load my referral dashboard')),
      const Text('You can still share Teyza while the service is unavailable. General download links do not count towards a reward.'),
      OutlinedButton.icon(key:const ValueKey('challenge-general-share'),onPressed:busy||!sameUser?null:()=>share(whatsapp:true,tracked:false),icon:const Icon(Icons.share),label:const Text('Share Teyza (not tracked)')),
      TextButton(onPressed:busy||!sameUser?null:()=>share(whatsapp:false,tracked:false),child:const Text('Copy app download links')),
     ]),
    ]else...[
     if(!widget.vouchersOnly)...[
     panel([
      Row(children:[stat('Verified sign-ins',c.joined),stat('Still needed',max(0,10-c.joined))]),
       const SizedBox(height:9),
       const Text('Each eligible new account counts once after sign-in. Sending, copying or opening a link alone earns nothing.'),
     ]),
     panel([
      const Text('Your personal invitation',style:TextStyle(fontSize:17,fontWeight:FontWeight.w800)),
      const SizedBox(height:6),
      SelectableText(referralShareUri(s.code).toString(),key:const ValueKey('challenge-personal-link')),
      const Text('One link for Android and iPhone.',style:TextStyle(fontSize:12,color:_teal,fontWeight:FontWeight.w700)),
      const SizedBox(height:6),
      FilledButton.icon(key:const ValueKey('challenge-share'),onPressed:busy?null:()=>share(whatsapp:true),icon:const Icon(Icons.share),label:const Text('Share via WhatsApp')),
      OutlinedButton.icon(key:const ValueKey('challenge-copy'),onPressed:busy?null:()=>share(whatsapp:false),icon:const Icon(Icons.copy),label:const Text('Copy invitation')),
     ]),
     OutlinedButton.icon(key:const ValueKey('challenge-view-vouchers'),onPressed:busy?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>ReferralChallengePage(session:widget.session,vouchersOnly:true))),icon:const Icon(Icons.confirmation_number_outlined),label:const Text('View vouchers')),
     ],
     if(c.verifiedProgress&&c.joined>=10)panel([
      const Text('Keep earning · R1 per successful referral',style:TextStyle(fontSize:18,fontWeight:FontWeight.w900,color:_teal)),
      const Text('Unlocked after earning R50. You do not have to withdraw R50 first. Each eligible new friend who signs in and links your invitation after unlocking earns R1.'),
      if(ongoing==null)const Text('Continuing referral service is not active yet. Refresh after the upgrade.')else...[
       Text(referralMoney(ongoing.availableCents),key:const ValueKey('continuing-available'),style:const TextStyle(fontSize:28,fontWeight:FontWeight.w900,color:_teal)),
       const Text('Available to request'),
       Row(children:[stat('Completed referrals',ongoing.completed),stat('R1 earned',ongoing.earnedCents~/100)]),
       Text('Pending: '+referralMoney(ongoing.pendingCents)+'  ·  Fulfilled: '+referralMoney(ongoing.fulfilledCents)),
       if(ongoing.status!=null)Text(referralRewardLabel(ongoing.choice!)+' requested — awaiting '+(ongoing.status=='approved'?'fulfilment':'review')),
       if(ongoing.availableCents>0&&ongoing.status==null)...rewardChoices('continuing-reward',(choice){requestContinuing(choice);}),
      ],
      const Text('No credit for copies, repeat accounts or self-referrals. Earlier referrals do not receive retroactive R1 credit. Claims are verified before fulfilment.',style:TextStyle(fontSize:11)),
     ]),
     panel([
      const Text('Claim your R50 reward',style:TextStyle(fontSize:18,fontWeight:FontWeight.w900)),
      const Text('Choose a data or airtime voucher, cash, or a wiCode retail voucher. Proof must be approved first.'),
      if(!c.verifiedProgress)const Text('Verified sign-ins are tracked. Reward claims will be available after the server update.')
       else if(c.status=='locked')Text('You need '+(10-c.joined).toString()+' more verified sign-ins to unlock R50.'),
      if(c.status=='earned')const Text('Congratulations! Your R50 challenge is earned. Submit a receipt or photo of your own purchase from a listed business to claim it.'),
      if(c.status=='pending_review')const Text('Purchase proof submitted — awaiting verification.'),
      if(c.status=='rejected')const Text('Purchase proof was not approved. Contact Teyza support for review.'),
      if(c.status=='fulfilled')const Text('Reward fulfilled by Teyza.'),
      if(c.status=='approved')...[
       if(c.rewardChoice!=null)Text('Requested: '+referralRewardLabel(c.rewardChoice!)+' — awaiting fulfilment.')else...[
        const Text('Purchase verified. Choose your reward type. Teyza will confirm availability and fulfilment.'),
        if(c.rewardCents==5000)...rewardChoices('challenge-reward',(choice){perform('challenge_reward_request',{'choice':choice},message:'Reward requested.');})else
         for(final choice in ['voucher','data','airtime'])OutlinedButton(key:ValueKey('challenge-reward-'+choice),onPressed:busy?null:()=>perform('challenge_reward_request',{'choice':choice},message:'Reward requested.'),child:Text(referralRewardLabel(choice))),
       ],
      ],
      if(ready&&!claimExpanded)FilledButton.icon(key:const ValueKey('voucher-claim'),onPressed:busy?null:()=>setState(()=>claimExpanded=true),icon:const Icon(Icons.card_giftcard_outlined),label:const Text('Claim')),
      if(ready&&claimExpanded)...[
      const Text('Add the nearest Teyza shop where you made your purchase.'),
      TextField(controller:merchant,maxLength:180,key:const ValueKey('voucher-shop-name'),decoration:const InputDecoration(labelText:'Nearest Teyza shop name')),
      TextField(controller:address,maxLength:300,key:const ValueKey('voucher-shop-address'),decoration:const InputDecoration(labelText:'Shop address / area')),
      OutlinedButton.icon(onPressed:busy?null:()async{
       final now=DateTime.now();final chosen=await showDatePicker(context:context,initialDate:date??now,firstDate:DateTime(now.year-1),lastDate:now);
       if(chosen!=null&&mounted)setState(()=>date=chosen);
      },icon:const Icon(Icons.calendar_month),label:Text(date==null?'Select purchase date':MaterialLocalizations.of(context).formatMediumDate(date!))),
      SegmentedButton<String>(segments:const [ButtonSegment(value:'receipt',label:Text('Receipt')),ButtonSegment(value:'purchase_photo',label:Text('Purchase photo'))],selected:{kind},onSelectionChanged:busy?null:(v)=>setState(()=>kind=v.single)),
      const SizedBox(height:8),
      Row(children:[Expanded(child:OutlinedButton.icon(key:const ValueKey('referral-camera'),onPressed:busy?null:()=>pick(ImageSource.camera),icon:const Icon(Icons.camera_alt_outlined),label:const Text('Take photo'))),const SizedBox(width:8),Expanded(child:OutlinedButton.icon(onPressed:busy?null:()=>pick(ImageSource.gallery),icon:const Icon(Icons.photo_library_outlined),label:const Text('Choose photo')))]),
      if(image!=null)const ListTile(leading:Icon(Icons.check_circle_outline,color:_teal),title:Text('Photo ready for secure upload'),subtitle:Text('Make sure the business, purchase and date are clear.')),
      CheckboxListTile(contentPadding:EdgeInsets.zero,value:consent,onChanged:busy?null:(v)=>setState(()=>consent=v??false),title:const Text('I agree to submit this photo for purchase verification.'),subtitle:const Text('Avoid faces, card details and unrelated personal information. Teyza reviewers use this evidence to assess your own reward.')),
      FilledButton(key:const ValueKey('referral-submit-proof'),onPressed:busy||image==null||date==null||!consent?null:submit,child:const Text('Submit proof for review')),

      ],
      const Text('One R50 challenge per eligible account. wiCode retailer availability and voucher denominations depend on the issuer. No automatic payouts.',style:TextStyle(fontSize:11)),
     ]),
     if(!widget.vouchersOnly&&!c.linked)panel([
      const Text('Were you invited?',style:TextStyle(fontWeight:FontWeight.w800,fontSize:16)),
      const Text('Paste your friend’s invitation link or code to complete their referral.',style:TextStyle(fontSize:12)),
      TextField(controller:code,key:const ValueKey('challenge-code-input'),maxLength:500,autocorrect:false,decoration:const InputDecoration(labelText:'Invitation link or code',counterText:'')),
      OutlinedButton(onPressed:busy?null:linkInvitation,child:const Text('Link invitation')),
     ]),
     if(s.referred||s.joined>0||s.availableRewards.isNotEmpty)
      TextButton(onPressed:busy?null:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>ReferralDashboardPage(session:widget.session,historicalOnly:true))),
       child:const Text('Previous campaign rewards')),
    ],
   ])));
 }
}
