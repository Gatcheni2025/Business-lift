import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'community_evidence_page.dart';
import 'address188.dart';
import 'shopper_auth.dart';
import 'shopper_delivery_profile.dart';

String? communityMobile(String input) {
  final cleaned=input.replaceAll(RegExp(r'[\s()-]'),'');
  final value=RegExp(r'^0[1-9]\d{8}$').hasMatch(cleaned)?'+27${cleaned.substring(1)}':cleaned;
  return RegExp(r'^\+27[1-9]\d{8}$').hasMatch(value)?value:null;
}
class CommunityOnboardingPage extends StatefulWidget {
  final ShopperSession session;final String role;
  final EvidenceRequest? request;
  final Future<List<String>> Function()? locate;
  final Future<List<String>> Function(String)? addressSearch,deviceAddressSearch;
  final Future<ShopperDeliveryProfile?> Function(String)? savedAddress;
  final Widget Function(String,String)? evidenceBuilder;
  const CommunityOnboardingPage({super.key,required this.session,required this.role,this.request,this.locate,this.addressSearch,this.deviceAddressSearch,this.savedAddress,this.evidenceBuilder});
  @override State<CommunityOnboardingPage> createState()=>_CommunityOnboardingState();
}
class _CommunityOnboardingState extends State<CommunityOnboardingPage>{
  late final String? uid=widget.session.userId;
  final phone=TextEditingController(),code=TextEditingController(),address=TextEditingController();
  bool testOnly=false,loading=true,busy=false,locating=false,phoneVerified=false,smsConsent=false,addressConsent=false,captureReady=false,received=false,changed=false,edited=false,contactLoaded=false,statusLoaded=false,addressSaved=false,profileSaved=false;
  String? challenge,masked;String reviewState='',profileAdmissionState='';
  String note='',addressSearchNote='';bool searchingAddress=false;Timer? cooldown,debounce;int seconds=0,queryRev=0;List<String> suggestions=[];
  bool get current=>mounted&&!changed&&uid!=null&&uid==widget.session.userId&&!widget.session.anonymousShopper;
  Future<Data> call(String a,Data b)=>widget.request?.call(a,b)??ownEvidenceCall(widget.session,uid!,a,b);
  @override void initState(){super.initState();widget.session.addListener(accountChanged);unawaited(refresh());}
  void accountChanged(){if(mounted&&(uid!=widget.session.userId||widget.session.anonymousShopper)){cooldown?.cancel();debounce?.cancel();phone.clear();code.clear();address.clear();setState(()=>changed=true);}}
  @override void dispose(){widget.session.removeListener(accountChanged);cooldown?.cancel();debounce?.cancel();phone.dispose();code.dispose();address.dispose();super.dispose();}
  String message(Object e)=>e is EvidenceProblem?e.message:'The service could not confirm this step. Refresh status before retrying.';
  Future<void> refresh()async{
    if(!current)return;
    setState((){loading=true;contactLoaded=false;statusLoaded=false;note='';});
    try{
      final contact=await call('contact-status',{'role':widget.role});
      if(!current)return;
      if(contact['publishing']!=false||contact['booking']!=false||contact['payments']!=false)throw StateError('Unexpected contact status.');
      if(contact['phoneVerified'] is! bool||contact['addressSaved'] is! bool||contact['phone']!=null&&contact['phone'] is! String||contact['addressSaved']==true&&(contact['address'] is! String||(contact['address'] as String).trim().isEmpty))throw StateError('Incomplete contact status.');
      setState((){
        contactLoaded=true;testOnly=contact['syntheticOnly']==true;phoneVerified=contact['phoneVerified']==true;
        masked=contact['phone'] as String?;profileSaved=contact['profileSaved']==true;addressSaved=contact['addressSaved']==true;
        if(addressSaved&&contact['address'] is String){address.text=contact['address'] as String;edited=false;addressConsent=false;}
        else if(!edited&&contact['address'] is String&&address.text.isEmpty)address.text=contact['address'] as String;
        if(phoneVerified){challenge=null;code.clear();}
        note='';
      });
      if(!phoneVerified&&contact['pendingChallengeId'] is String&&contact['pendingExpiresAt'] is int&&(contact['pendingExpiresAt'] as int)>DateTime.now().millisecondsSinceEpoch){
        setState((){challenge=contact['pendingChallengeId'] as String;masked=contact['pendingPhone'] as String?;smsConsent=true;final resend=contact['resendAfter'];if(resend is int)startCooldown(((resend-DateTime.now().millisecondsSinceEpoch)/1000).ceil().clamp(0,60).toInt());});
      }
      if(phoneVerified){
        try{
          final status=await call('status',{'role':widget.role});
          if(!current)return;
          if(!['not_started','evidence_received'].contains(status['state']))throw StateError('Incomplete profile status.');
          if(status['state']=='evidence_received'&&status['profileRole']!=widget.role)throw StateError('Unexpected profile role.');
          setState((){
            statusLoaded=true;captureReady=status['captureReady']==true;received=status['state']=='evidence_received';
            profileSaved=profileSaved||status['profileSaved']==true||received;
            reviewState=status['reviewState'] is String?status['reviewState'] as String:'';
            profileAdmissionState=status['profileAdmissionState'] is String?status['profileAdmissionState'] as String:'';
          });
          if(!addressSaved&&!received&&address.text.isEmpty&&!edited)unawaited(fillAddress());
        }catch(e){if(current)setState(()=>note=message(e));}
      }
    }catch(e){if(current)setState(()=>note=message(e));}finally{if(current)setState(()=>loading=false);}
  }
  void startCooldown([int remaining=60]){cooldown?.cancel();seconds=remaining;if(seconds<=0)return;cooldown=Timer.periodic(const Duration(seconds:1),(timer){if(!current){timer.cancel();return;}setState(()=>seconds--);if(seconds<=0)timer.cancel();});}
  Future<void> send()async{
    final n=communityMobile(phone.text);
    if(!current||busy||loading||!contactLoaded||phoneVerified||seconds>0||!smsConsent||n==null)return;
    setState((){busy=true;note='';});
    try{
      final r=await call('phone-send',{'phone':n,'consent':true});
      if(!current)return;
      if(!['sms_sent','sms_pending_confirmation'].contains(r['state'])||r['challengeId'] is! String||r['publishing']!=false)throw StateError('Unexpected SMS response.');
      setState((){challenge=r['challengeId'] as String;masked=r['phone'] as String?;code.clear();startCooldown();if(r['state']=='sms_pending_confirmation')note='SMS acknowledgement was delayed. If you received a code, enter it; do not request another yet.';});
    }catch(e){if(current)setState((){note=message(e);startCooldown();});}
    finally{if(current)setState(()=>busy=false);}
  }
  Future<void> confirm()async{
    if(!current||busy||loading||!contactLoaded||phoneVerified||challenge==null||!RegExp(r'^\d{6}$').hasMatch(code.text.trim()))return;
    setState(()=>busy=true);
    try{
      final r=await call('phone-confirm',{'challengeId':challenge!,'code':code.text.trim()});
      if(!current)return;
      if(r['state']!='phone_verified'||r['phoneVerified']!=true||r['publishing']!=false)throw StateError('Unconfirmed code.');
      code.clear();phone.clear();await refresh();
    }catch(e){if(current)setState(()=>note=message(e));}finally{if(current)setState(()=>busy=false);}
  }
  Future<void> fillAddress()async{
    if(!current||locating||edited||address.text.isNotEmpty)return;
    setState(()=>locating=true);
    try{
      final saved=await (widget.savedAddress?.call(uid!)??ShopperDeliveryProfileStore().load(uid)).timeout(const Duration(seconds:3));
      if(!current||edited||address.text.isNotEmpty){if(current)setState(()=>locating=false);return;}
      if(saved!=null&&saved.address.trim().length>=8){setState((){address.text=saved.address.trim();locating=false;});return;}
    }catch(_){/* Continue to the device suggestion. */}
    try{
      if(!current||edited||address.text.isNotEmpty)return;
      final list=await (widget.locate?.call()??_locate()).timeout(const Duration(seconds:32));
      if(current&&!edited&&address.text.isEmpty&&list.isNotEmpty)setState(()=>address.text=list.first);
    }catch(_){if(current&&!edited&&address.text.isEmpty)setState(()=>note='Enter your street address manually if location could not fill it.');}
    finally{if(current)setState(()=>locating=false);}
  }
  Future<List<String>> _locate()async{final f=await deviceFix();return phoneLabels(f.latitude,f.longitude);}
  void addressChanged(String value){
    final rev=++queryRev;debounce?.cancel();
    setState((){edited=true;addressConsent=false;suggestions=[];addressSearchNote='';searchingAddress=false;});
    final q=value.trim();
    if(q.length<4)return;
    // TEST addresses intentionally have no real-world map result.
    if(RegExp(r'^TEST\b',caseSensitive:false).hasMatch(q)){
      setState(()=>addressSearchNote='Fictional test address. Enter it manually.');return;
    }
    debounce=Timer(const Duration(milliseconds:450),()async{
      if(!current||rev!=queryRev||busy)return;
      setState(()=>searchingAddress=true);
      // Both providers are suggestion sources only. A manually entered address
      // remains editable and still needs independent proof and GPS review.
      final server=widget.addressSearch==null?Future<List<String>>.value([]):
        widget.addressSearch!(q).timeout(const Duration(seconds:7)).catchError((Object _)=><String>[]);
      final device=(widget.deviceAddressSearch?.call(q)??suggestPhone(q)).timeout(const Duration(seconds:12)).catchError((Object _)=><String>[]);
      final fromServer=await server;
      if(!current||rev!=queryRev||busy)return;
      if(fromServer.isNotEmpty){
        setState(()=>suggestions=fromServer.where((v)=>v.trim().isNotEmpty).toSet().take(5).toList());
      }
      final fromDevice=await device;
      if(!current||rev!=queryRev||busy)return;
      final labels=[...fromServer,...fromDevice].where((v)=>v.trim().isNotEmpty).toSet().take(5).toList();
      setState((){suggestions=labels;searchingAddress=false;addressSearchNote=labels.isEmpty?'No matching suggestion. Type the full address manually.':'';});
    });
  }
  Future<void> next()async{
    final text=address.text.trim();
    if(!current||busy||loading||!contactLoaded||!statusLoaded||!phoneVerified||received||addressSaved||text.length<8||!addressConsent)return;
    if(testOnly&&!RegExp(r'^TEST\b').hasMatch(text)){setState(()=>note='This controlled test accepts a fictional TEST address only. Tap Use fictional test address below.');return;}
    debounce?.cancel();queryRev++;setState((){busy=true;suggestions=[];searchingAddress=false;addressSearchNote='';});
    try{
      final r=await call('address-save',{'role':widget.role,'address':text,'consent':true});
      if(!current)return;
      if(r['phoneVerified']!=true||r['addressSaved']!=true||r['address']!=text||r['publishing']!=false)throw StateError('Address could not be confirmed.');
      setState((){addressSaved=true;profileSaved=true;addressConsent=false;edited=false;statusLoaded=false;});
      final status=await call('status',{'role':widget.role});
      if(!current)return;
      if(status['state']=='evidence_received'){await refresh();return;}
      if(status['state']!='not_started')throw StateError('Incomplete profile status.');
      setState((){statusLoaded=true;captureReady=status['captureReady']==true;});
      if(!captureReady){setState(()=>note='Address saved. Private evidence collection is not enabled yet. Refresh later.');return;}
      if(!context.mounted)return;
      await openEvidence(text);
    }catch(e){if(current)setState(()=>note=message(e));}
    finally{if(current)setState(()=>busy=false);}
  }
  Future<void> openEvidence(String text)async{
    if(!current||!context.mounted)return;
    await Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>widget.evidenceBuilder?.call(widget.role,text)??CommunityEvidencePage(session:widget.session,role:widget.role,address:text)));
    if(current)await refresh();
  }
  Future<void> resumeEvidence()async{
    if(!current||loading||busy||!contactLoaded||!statusLoaded||!phoneVerified||!addressSaved||received||!captureReady||address.text.trim().length<8)return;
    setState(()=>busy=true);
    try{await openEvidence(address.text.trim());}
    catch(e){if(current)setState(()=>note=message(e));}
    finally{if(current)setState(()=>busy=false);}
  }
  @override Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:Text('Your ${widget.role.replaceAll('_',' ')} profile')),body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
    if(changed||uid==null)const Text('Your account changed. Sign in again.')else...[
    if(loading)...[
      const LinearProgressIndicator(),
      const SizedBox(height:16),
      const Text('Loading your saved profile…'),
    ]else if(!contactLoaded)...[
      const Text('We could not load your saved profile. Your information has not been reset.'),
    ]else...[
    LinearProgressIndicator(value:received?1:phoneVerified ? 0.65 : 0.25),
    const SizedBox(height:16),
    if(!phoneVerified)...[
      Text('Step 1 · Verify mobile number',style:Theme.of(context).textTheme.headlineSmall),
      Text(testOnly?'Controlled test: use the fictional number and code from the terminal. No SMS is sent.':'Your mobile number will be confirmed by Teyza’s SMS provider and linked to this signed-in account.'),
      TextField(controller:phone,enabled:!busy&&!loading&&challenge==null,keyboardType:TextInputType.phone,decoration:const InputDecoration(labelText:'South African mobile number',hintText:'071 234 5678'),onChanged:(_)=>setState((){})),
      CheckboxListTile(value:smsConsent,onChanged:busy||loading?null:(v)=>setState(()=>smsConsent=v==true),title:Text(testOnly?'Request fictional test code (no SMS or charges).':'Send me a verification SMS via Twilio.')),
      FilledButton(key:const ValueKey('community-phone-send'),onPressed:busy||loading||seconds>0||!smsConsent||communityMobile(phone.text)==null?null:send,child:Text(seconds>0?'Resend in ${seconds}s':challenge==null?'Send SMS code':'Resend SMS code')),
      if(challenge!=null)...[
        Text(testOnly?'Fictional code is in the terminal. No SMS will arrive.':'Code sent to ${masked??"your number"}'),
        TextField(controller:code,enabled:!busy,keyboardType:TextInputType.number,autofillHints:const [AutofillHints.oneTimeCode],inputFormatters:[FilteringTextInputFormatter.digitsOnly,LengthLimitingTextInputFormatter(6)],decoration:InputDecoration(labelText:testOnly?'Six-digit fictional test code':'Six-digit SMS code'),onChanged:(_)=>setState((){})),
        FilledButton(key:const ValueKey('community-phone-confirm'),onPressed:busy||code.text.length!=6?null:confirm,child:const Text('Verify mobile number')),
        TextButton(onPressed:busy?null:()=>setState((){challenge=null;code.clear();note='Enter the correct mobile number.';}),child:const Text('Change mobile number')),
      ],
    ]else...[
      ListTile(leading:const Icon(Icons.check_circle,color:Colors.green),title:const Text('Mobile number confirmed'),subtitle:Text(masked??'')),
      if(addressSaved&&address.text.isNotEmpty)ListTile(leading:const Icon(Icons.lock_outline),title:const Text('Saved private address'),subtitle:Text(address.text)),
      if(!statusLoaded)...[
        const Text('Saved contact information is shown above. Refresh status to check your evidence.'),
      ]else if(received)...[
        Text('Step 3 · Private evidence received',style:Theme.of(context).textTheme.headlineSmall),
        const Text('Your profile is saved. Your evidence is subject to independent review, not automatic identity or address approval.'),
        if(profileAdmissionState=='approved')const Text('Private profile role approved. This is not government identity verification.'),
        if(profileAdmissionState=='revoked')const Text('Private role approval withdrawn. Contact Teyza for a new review.'),
        if(reviewState.isNotEmpty)Text(reviewState=='pending_review'?'Review status: awaiting review':'Review status: ${reviewState.replaceAll('_',' ')}'),
        FilledButton(onPressed:()=>Navigator.pop(context),child:const Text('Continue to item')),
      ]else if(addressSaved)...[
        const Text('Your mobile number and address are saved. Complete only the remaining identity evidence step.'),
        FilledButton(key:const ValueKey('community-resume-evidence'),onPressed:busy||!captureReady?null:resumeEvidence,child:const Text('Continue identity verification')),
        if(!captureReady)const Text('Private evidence collection is not enabled yet. Refresh later.'),
      ]else...[
        if(profileSaved)const Text('Your previous profile has saved progress. Confirm the address if its proof is no longer current.'),
        Text('Step 2 · Confirm your address',style:Theme.of(context).textTheme.headlineSmall),
        const Text('We will suggest your saved or current address. You can always type or edit it. Your full address remains private.'),
        if(testOnly)Card(color:const Color(0xfffff1d6),child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          const Text('Controlled test only: normal address suggestions may be checked, but only a fictional TEST address can be saved.'),
          TextButton(key:const ValueKey('community-test-address'),onPressed:busy||loading?null:(){address.text='TEST 12 Fictional Street, Durban';addressChanged(address.text);setState(()=>note='');},child:const Text('Use fictional test address')),
        ]))),

        if(locating)const Text('Finding an address suggestion. You can type now.'),
        TextField(key:const ValueKey('community-confirm-address'),controller:address,enabled:!busy&&!loading,maxLength:220,decoration:const InputDecoration(labelText:'House number, street, suburb and town'),onChanged:addressChanged),
        if(searchingAddress)const LinearProgressIndicator(),
        if(addressSearchNote.isNotEmpty)Text(addressSearchNote),
        for(final label in suggestions)ListTile(title:Text(label),leading:const Icon(Icons.place_outlined),onTap:busy?null:(){debounce?.cancel();queryRev++;setState((){address.text=label;edited=true;suggestions=[];addressConsent=false;searchingAddress=false;addressSearchNote='';});}),
        CheckboxListTile(value:addressConsent,onChanged:busy||loading?null:(v)=>setState(()=>addressConsent=v==true),title:Text(testOnly?'Use this fictional address for the controlled test.':'This is my own address. Save it privately for verification.')),
        FilledButton(key:const ValueKey('community-address-next'),onPressed:busy||loading||!addressConsent||address.text.trim().length<8?null:next,child:const Text('Next · Verify identity')),
        if(!captureReady)const Text('Address saving and identity approval are separate. Verification may be unavailable until the private service is ready.'),
      ],
    ],
    ],
    if(!loading&&busy)const LinearProgressIndicator(),
    if(note.isNotEmpty)Padding(padding:const EdgeInsets.all(8),child:Text(note)),
    TextButton(onPressed:busy||loading?null:refresh,child:const Text('Refresh status')),
    ]
  ])));
}

