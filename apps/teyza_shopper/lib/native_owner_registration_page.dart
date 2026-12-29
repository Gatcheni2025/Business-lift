import 'dart:async';
import 'package:url_launcher/url_launcher.dart';
import 'package:geolocator/geolocator.dart';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'native_agent_owner.dart';

/// Owner-only, app-native onboarding. An invitation is not an authentication
/// credential until the VPS verifies the OTP. Proof sessions remain in memory.
class NativeOwnerRegistrationPage extends StatefulWidget {
  final NativeOwnerClient client;
  final bool signedIn;
  final String? invitation;
  const NativeOwnerRegistrationPage({super.key,required this.client,this.signedIn=false,this.invitation});
  @override State<NativeOwnerRegistrationPage> createState()=>_NativeOwnerRegistrationPageState();
}
class _NativeOwnerRegistrationPageState extends State<NativeOwnerRegistrationPage> with WidgetsBindingObserver{
  final link=TextEditingController(),code=TextEditingController(),mobile=TextEditingController();
  final password=TextEditingController(),confirmation=TextEditingController();
  final picker=ImagePicker();
  String? invite,ticket,proof,error,success;
  bool busy=false,consent=false,publication=false,authority=false,genuine=false,serviceConsent=false;
  Timer? _approvalTimer;
  bool _returning=false, _finalSubmitted=false;
  Map<String,dynamic>? premises;
  Future<void> _confirmPremises() async {
    if(!await Geolocator.isLocationServiceEnabled())throw const NativeOwnerUnavailable(400);
    var permission=await Geolocator.checkPermission();
    if(permission==LocationPermission.denied)permission=await Geolocator.requestPermission();
    if(permission!=LocationPermission.whileInUse&&permission!=LocationPermission.always)throw const NativeOwnerUnavailable(400);
    final p=await Geolocator.getCurrentPosition(locationSettings:const LocationSettings(accuracy:LocationAccuracy.high,timeLimit:Duration(seconds:25)));
    if(p.isMocked||!p.accuracy.isFinite||p.accuracy<=0||p.accuracy>50||
       DateTime.now().difference(p.timestamp).abs()>const Duration(minutes:2)){
      if(mounted)setState(()=>error='Move outdoors at the business and try again. A current position within 50 metres is required.');
      return;
    }
    if(mounted)setState(()=>premises={'latitude':p.latitude,'longitude':p.longitude,
      'accuracyM':p.accuracy,'capturedAt':p.timestamp.millisecondsSinceEpoch,'onSite':true});
  }
  bool recurring=false;
  bool get standardPlan=>trial&&review?['cardMode']=='subscription_99'&&review?['paymentEnabled']==true;
  bool get realSetup=>trial&&review?['cardMode']=='live_zero_only'&&review?['paymentEnabled']==false;
  bool get trial=>review?['termsVersion']==trialTerms181;
  String stage='invitation',legal='id',whatsapp='none';
  String? type;
  Map<String,dynamic>? review;
  Set<String> saved={};
  int selected=0;
  Uint8List? photo;
  static const slots=['legal','selfie','frontage'];
  static const labels=['Identity document','Photo of the owner','Photo of the business'];
  static const groups={
    'spaza':'spaza_shop tuck_shop mini_market general_dealer small_grocery fruit_vegetables butchery bakery takeaway restaurant cafe clothing_shop hardware_store cellphone_shop furniture_store electronics_shop beauty_products_shop household_goods_shop sporting_goods_shop stationery_shop agricultural_products_shop automotive_parts_shop building_supplies_shop food_products_shop other_product_seller',
    'retail':'manufacturing_food manufacturing_clothing manufacturing_furniture manufacturing_packaging manufacturing_metal manufacturing_other salon barber beauty_nails tailoring laundry upholstery car_wash mechanic tyre_repair phone_repair printing cleaning plumber electrician building photography catering professional_services financial_services tech_services logistics education_training health_wellness agriculture events accommodation other_services',
    'wholesale':'wholesale_supplier',
  };
  @override void initState(){
    super.initState();WidgetsBinding.instance.addObserver(this);
    if(widget.signedIn){
      stage='loading';_run(_load);
    }else if(widget.invitation!=null){_accept(widget.invitation!);}
  }
  @override void didChangeAppLifecycleState(AppLifecycleState state){
    if(state==AppLifecycleState.resumed){
      if(widget.signedIn&&stage=='card_required'&&!busy){_run(_load);}else{_checkApproval();}
    }
  }
  void _checkApproval(){
    if(!mounted||busy||_returning||!widget.signedIn||stage!='pending_review'||
       ModalRoute.of(context)?.isCurrent!=true||
       WidgetsBinding.instance.lifecycleState==AppLifecycleState.paused||
       WidgetsBinding.instance.lifecycleState==AppLifecycleState.hidden||
       WidgetsBinding.instance.lifecycleState==AppLifecycleState.inactive)return;
    _run(_load);
  }
  void _approved(){
    if(!mounted||_returning)return;
    setState(()=>stage='approved');
    _approvalTimer?.cancel();
    _returning=true;
    WidgetsBinding.instance.addPostFrameCallback((_){
      if(!mounted)return;
      if(ModalRoute.of(context)?.isCurrent==true&&Navigator.of(context).canPop()){
        Navigator.of(context).pop();
      }else{
        _returning=false;
      }
    });
  }
  @override void dispose(){
    _approvalTimer?.cancel();WidgetsBinding.instance.removeObserver(this);
    _clearPhoto();for(final c in [link,code,mobile,password,confirmation]){c.clear();c.dispose();}
    proof=null;invite=null;ticket=null;super.dispose();
  }
  void _clearPhoto(){photo?.fillRange(0,photo!.length,0);photo=null;}
  void _accept(String value){
    final parsed=NativeOwnerClient.invitationFromLink(value);
    if(parsed==null){error='Use the private Teyza invitation received from your agent.';return;}
    link.clear();
    if(parsed.startsWith('setup.')){ticket=parsed.substring(6);stage='password';}else{invite=parsed;stage='otp';}
    error=null;
  }
  Future<void> _run(Future<void> Function() job) async{
    if(busy)return;setState((){busy=true;error=null;success=null;});
    try{await job();}
    on NativeOwnerUnavailable catch(e){if(mounted)setState(()=>error=switch(e.status){
      400=>'Check the information and consent, then try again.',
      401=>'Verification or sign-in could not be confirmed. Check your code or sign in again.',
      403=>'This registration is not currently available for this account. Contact Teyza support.',
      409=>'This step needs review. Your existing account or evidence has not been changed.',
      429=>'Please wait a moment before trying again.',
      _=>'Could not confirm this step. Your saved progress is retained. Try again.'});}
    catch(_){if(mounted)setState(()=>error='Could not confirm this step. Please try again.');}
    finally{if(mounted){setState(()=>busy=false);if(widget.signedIn&&stage=='pending_review'&&!_returning){_approvalTimer??=Timer.periodic(const Duration(seconds:30),(_)=>_checkApproval());}else{_approvalTimer?.cancel();_approvalTimer=null;}}}
  }
  Future<void> _load() async{
    final s=await widget.client.status();
    if(s==null)throw const NativeOwnerUnavailable(401);
    if(s.businessApproved){_approved();return;}
    if(s.state!='not_submitted'){if(mounted)setState(()=>stage=s.state);return;}
    final r=await widget.client.reviewContext();
    if(!mounted)return;
    if(r.containsKey('trialState')){
      if(r['termsVersion']!=trialTerms181||(r['paymentEnabled']==true&&r['cardMode']!='subscription_99')||r['ownerCommerceEnabled']==true)throw const NativeOwnerUnavailable(409);
      final current=r['trialState'];
      if(current!='documents'){
        if(!const ['card_required','review','trial','cancelled','processing','paid','payment_failed'].contains(current))throw const NativeOwnerUnavailable(503);
        setState((){review=r;stage=current as String;});
        return;
      }
    }
    final state=r['state'];
    if(state=='draft'){
      final d=r['details'];
      if(d is! Map||d['legalType']!='individual'){if(mounted)setState(()=>stage='additional');return;}
      final a=await widget.client.evidenceStatus();
      final completed=(a['assets'] as List).map((v)=>v['slot'] as String).toSet();
      if(mounted)setState((){review=r;saved=completed;selected=slots.indexWhere((x)=>!saved.contains(x));stage=selected<0?'declaration':'image';});
    }else if(state=='evidence_accepted'&&r['revision'] is int){
      if(mounted)setState((){review=r;stage=_finalSubmitted?'pending_review':'final';});
    }else if(const ['pending_review','needs_correction','rejected'].contains(state)){
      if(mounted)setState(()=>stage=state as String);
    }else{throw const NativeOwnerUnavailable(503);}
  }
  Future<void> _pick(ImageSource source) async{
    await _run(()async{
      final image=await picker.pickImage(source:source,maxWidth:2100,maxHeight:2100,imageQuality:88,preferredCameraDevice:selected==1?CameraDevice.front:CameraDevice.rear);
      if(image==null)return;
      final length=await image.length();
      if(length<1||length>10*1024*1024)throw const NativeOwnerUnavailable(400);
      final bytes=await image.readAsBytes();
      if(!mounted){bytes.fillRange(0,bytes.length,0);return;}
      setState((){_clearPhoto();photo=bytes;consent=false;});
    });
  }
  Future<void> _upload() async{
    final bytes=photo;
    if(bytes==null||!consent)return;
    await _run(() async{
      final slot=slots[selected],kind=selected==0?legal:selected==1?'selfie':'shop_front';
      final r=await widget.client.uploadEvidence(slot,kind,bytes,consent:true);
      if(!mounted)return;
      setState((){saved=(r['assets'] as List).map((v)=>v['slot'] as String).toSet();success='Image loaded securely';_clearPhoto();});
      await Future<void>.delayed(const Duration(milliseconds:850));
      if(!mounted)return;
      setState((){selected=slots.indexWhere((x)=>!saved.contains(x));consent=false;success=null;stage=selected<0?'declaration':'image';});
      if(selected<0)await _load();
    });
  }
  Future<void> _verify() async{
    final v=await widget.client.verifyInvitation(invite!,code.text.trim(),consent:consent);
    if(mounted)setState((){proof=v;invite=null;code.clear();consent=false;stage='password';});
  }
  Future<void> _create() async{
    if(password.text!=confirmation.text){setState(()=>error='The passwords do not match.');return;}
    await widget.client.createPassword(password.text,verificationSession:proof,ticket:ticket);
    if(mounted)setState((){proof=null;ticket=null;password.clear();confirmation.clear();stage='created';});
  }
  Widget check(String label,bool value,ValueChanged<bool> change)=>CheckboxListTile(contentPadding:EdgeInsets.zero,value:value,onChanged:busy?null:(v)=>setState(()=>change(v==true)),title:Text(label),controlAffinity:ListTileControlAffinity.leading);
  Widget action(String label,VoidCallback? cb)=>FilledButton(onPressed:busy?null:cb,child:Padding(padding:const EdgeInsets.symmetric(vertical:4),child:Text(label)));
  Widget field(TextEditingController controller,String label,{bool secret=false,TextInputType? keyboard,Iterable<String>? autofill})=>TextField(controller:controller,enabled:!busy,obscureText:secret,keyboardType:keyboard,autofillHints:autofill,decoration:InputDecoration(labelText:label,border:const OutlineInputBorder()));
  int get step=>stage=='card_required'?3:trial&&stage=='image'?4+selected:trial&&stage=='declaration'?7:trial?8:switch(stage){'invitation'||'otp'=>1,'password'||'created'=>2,'image'=>3+selected,'declaration'=>6,_=>7};
  String get heading=>switch(stage){
    'card_required'=>'Save a card privately','review'=>'Submitted for review',
    'trial'=>'Your 3-day trial has started','paid'=>'Payment verified',
    'cancelled'=>'Trial cancelled','processing'=>'Payment check in progress',
    'payment_failed'=>'Payment was unsuccessful','invitation'=>'Open your invitation','otp'=>'Verify your mobile number','password'=>'Create your private password','created'=>'You’re ready to sign in','image'=>labels[selected],'declaration'=>'Confirm your business details','final'=>'Your business is accepted','pending_review'=>'Awaiting Admin approval','approved'=>'Your business is approved','needs_correction'=>'Correction required','rejected'=>'Registration not approved','additional'=>'Additional documents required',_=>'Checking your registration'};
  @override Widget build(BuildContext context){
    final c=Theme.of(context).colorScheme;
    final d=review?['details'];
    return Scaffold(appBar:AppBar(title:const Text('Register your business')),
      body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
        Container(padding:const EdgeInsets.all(22),decoration:BoxDecoration(gradient:const LinearGradient(colors:[Color(0xff073f38),Color(0xff147963)]),borderRadius:BorderRadius.circular(24)),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Text('Step $step of ${trial?8:7}',style:const TextStyle(color:Color(0xffbce9cf),fontWeight:FontWeight.w600)),
          const SizedBox(height:10),Text(heading,style:const TextStyle(fontSize:26,fontWeight:FontWeight.bold,color:Colors.white)),
          const SizedBox(height:16),ClipRRect(borderRadius:BorderRadius.circular(10),child:LinearProgressIndicator(value:step/(trial?8:7),minHeight:7,backgroundColor:Colors.white24,color:const Color(0xff8ee5b1)))
        ])),
        const SizedBox(height:18),
        if(busy)...[const LinearProgressIndicator(),const SizedBox(height:8),Text(stage=='image'?'Processing securely…':'Please wait…')],
        if(success!=null)Card(color:const Color(0xffdff5e8),child:ListTile(leading:const Icon(Icons.check_circle,color:Color(0xff13734d)),title:Text(success!))),
        if(error!=null)Card(color:c.errorContainer,child:Padding(padding:const EdgeInsets.all(12),child:Text(error!,style:TextStyle(color:c.onErrorContainer)))),
        if(stage=='invitation')...[
          const Text('Open the invitation from your SMS or WhatsApp, or paste your private link below. You will finish all steps inside the App.'),
          const SizedBox(height:12),field(link,'Private invitation link'),action('Continue',()=>setState(()=>_accept(link.text)))],
        if(stage=='otp')...[
          const Text('Enter the six-digit code sent to your own phone. Never share it with your agent.'),const SizedBox(height:12),field(code,'Verification code',keyboard:TextInputType.number,autofill:const [AutofillHints.oneTimeCode]),
          check('I confirm this is my mobile number and consent to registration.',consent,(v)=>consent=v),
          action('Verify number',consent?()=>_run(_verify):null),
          ExpansionTile(title:const Text('Did not receive the code?'),children:[field(mobile,'Your mobile number',keyboard:TextInputType.phone),
            OutlinedButton(onPressed:busy||!consent?null:()=>_run(()async{await widget.client.requestInvitationSms(invite!,mobile.text,consent:true);if(mounted)setState(()=>success='SMS requested. Check your phone.');}),child:const Text('Send via SMS'))])],
        if(stage=='password')...[
          const Text('Welcome to Teyza! Your mobile number is verified. Use at least 12 characters. Never share your password with your agent.'),
          const SizedBox(height:12),field(password,'New password',secret:true,autofill:const [AutofillHints.newPassword]),const SizedBox(height:12),field(confirmation,'Confirm password',secret:true),action('Create password',()=>_run(_create))],
        if(stage=='created')...[
          const Icon(Icons.check_circle_outline,size:68,color:Color(0xff13734d)),const Text('Password created. Sign in with your mobile number and password to complete your business verification.'),action('Go to sign in',()=>Navigator.pop(context))],
        if(stage=='card_required')...[
          Text(standardPlan?'Set up your card privately with Paystack. Your agent cannot see your card details.':realSetup?'Pilot • Save your own card privately. R0 authorisation only. This pilot cannot collect subscription payments.':'Test registration • Use test details only. No real money will be taken.'),
          const SizedBox(height:12),
          const Text('R0 today. Your 72 hours start only after verification. After that, you pay R99 monthly. Cancel before the deadline to avoid the first payment.'),
          check(realSetup?'I agree to R0 card verification for this pilot. No subscription will be collected.':'I agree to save my card and authorise these recurring payments after the trial.',recurring,(v)=>recurring=v),
          action(realSetup||standardPlan?'Save my card • R0':'Set up test card • R0',recurring?()=>_run(()async{
            final url=await widget.client.setupTrialCard(review!['contextHash'] as String);
            if(!await launchUrl(url,mode:LaunchMode.externalApplication))throw const NativeOwnerUnavailable(503);
          }):null),
          action('Check card status',()=>_run(_load))],
        if(trial&&const ['review','trial','processing','paid','payment_failed','cancelled'].contains(stage))...[
          if(stage=='review')action('Check location again',()=>setState((){premises=null;stage='declaration';})),
          if(stage=='review')const Text('We could not confirm a unique business at this location. If already listed, sign in with the number linked to that listing. Your trial has not started.'),
          if(stage=='trial'&&review?['trialEndsAt'] is int)
            Text('Trial ends at ${DateTime.fromMillisecondsSinceEpoch(review!['trialEndsAt'] as int,isUtc:true).add(const Duration(hours:2)).toString().substring(0,16)} SAST. Standard price after the trial is R99 monthly.'),
          Text(standardPlan?'Cancel before the trial ends to avoid your first payment.':realSetup?'Pilot • No subscription charges or shop activation.':'Test mode • No live charges or shop activation.'),
          action('Refresh status',()=>_run(_load))],
        if(trial&&const ['documents','review','trial','card_required'].contains(review?['trialState']))
          TextButton(onPressed:busy?null:()async{
            final yes=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(
              title:const Text('Cancel registration and trial?'),content:const Text('No trial payment will be collected.'),
              actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Keep registration')),
              TextButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Cancel trial'))]));
            if(yes==true&&mounted)await _run(()async{await widget.client.cancelTrial();await _load();});
          },child:const Text('Cancel registration and trial')),
        if(stage=='image')...[
          Text('${saved.length} of 3 images securely loaded',style:Theme.of(context).textTheme.titleMedium),
          const Text('Choose a clear photo. It will be used privately for business verification.'),
          if(selected==0)DropdownButtonFormField<String>(initialValue:legal,items:const [DropdownMenuItem(value:'id',child:Text('South African ID')),DropdownMenuItem(value:'passport',child:Text('Passport'))],onChanged:busy?null:(v)=>setState(()=>legal=v!)),
          const SizedBox(height:12),
          Container(height:130,decoration:BoxDecoration(color:c.surfaceContainerHighest,borderRadius:BorderRadius.circular(20)),child:Center(child:Column(mainAxisSize:MainAxisSize.min,children:[Icon(photo==null?Icons.add_a_photo_outlined:Icons.image_outlined,size:42),Text(photo==null?'Capture or choose image':'Image selected')]))),
          Row(children:[Expanded(child:OutlinedButton.icon(onPressed:busy?null:()=>_pick(ImageSource.camera),icon:const Icon(Icons.photo_camera_outlined),label:const Text('Camera'))),const SizedBox(width:8),Expanded(child:OutlinedButton.icon(onPressed:busy?null:()=>_pick(ImageSource.gallery),icon:const Icon(Icons.photo_library_outlined),label:const Text('Gallery')))]),
          check('I consent to this photo being used for private verification.',consent,(v)=>consent=v),
          action('Upload and continue',photo!=null&&consent?()=>_upload():null)],
        if(stage=='declaration')...[
          if(d is Map)for(final k in ['name','address','area','city','province'])if(d[k] is String)Padding(padding:const EdgeInsets.only(bottom:5),child:Text(d[k] as String)),
          DropdownButtonFormField<String>(initialValue:type,isExpanded:true,decoration:const InputDecoration(labelText:'Business type'),items:[for(final e in groups.entries)for(final t in e.value.split(' '))DropdownMenuItem(value:'${e.key}:$t',child:Text(t.replaceAll('_',' ')))],onChanged:busy?null:(v)=>setState(()=>type=v)),
          DropdownButtonFormField<String>(initialValue:whatsapp,decoration:const InputDecoration(labelText:'WhatsApp preference'),items:const [DropdownMenuItem(value:'same',child:Text('My verified number uses WhatsApp')),DropdownMenuItem(value:'none',child:Text('No WhatsApp contact'))],onChanged:busy?null:(v)=>setState((){whatsapp=v!;if(v=='none')serviceConsent=false;})),
          if(whatsapp=='same')check('Teyza may contact me on WhatsApp about registration.',serviceConsent,(v)=>serviceConsent=v),
          check('The business details and photos are genuine.',genuine,(v)=>genuine=v),check('I consent to publication of the business address after approval.',publication,(v)=>publication=v),check('I am authorised to register this business.',authority,(v)=>authority=v),
          if(trial)...[
            const Text('At the business, confirm your location to check for an existing Teyza listing. Only the owner should do this.'),
            action(premises==null?'Confirm business location':'Refresh business location',publication&&authority?()=>_run(_confirmPremises):null),
            if(premises!=null)const Text('Location captured. Submit now to verify the listing.')],
          action(trial?'Confirm and submit':'Submit for Admin review',type!=null&&genuine&&publication&&authority&&(!trial||premises!=null)?()=>_run(()async{final t=type!.split(':');await widget.client.submitReview(trial:trial,premises:premises,contextHash:review!['contextHash'] as String,category:t.first,businessType:t.last,whatsapp:whatsapp,serviceConsent:serviceConsent,genuine:genuine,publicationConsent:publication,ownerAuthority:authority);if(trial){await _load();return;}if(mounted)setState(()=>stage='pending_review');}):null)],
        if(stage=='final')...[
          const Icon(Icons.verified_outlined,size:54,color:Color(0xff13734d)),const Text('Your verification has been accepted. Submit your business for final Admin approval. Your listing is free.'),
          action('Submit for final approval',()=>_run(()async{await widget.client.submitFreeListing(review!['revision'] as int,confirm:true);if(mounted)setState((){_finalSubmitted=true;stage='pending_review';});}))],
        if(const ['loading','pending_review','needs_correction','rejected','approved','additional','withdrawn','verification_expired'].contains(stage))...[
          Text(stage=='pending_review'?'Your business is awaiting Admin approval. We will open your dashboard automatically once approved.':stage=='additional'?'Contact Teyza support to complete the additional company documents.':'Check the current verification status.'),
          action('Refresh status',()=>_run(_load)),TextButton(onPressed:busy?null:()=>Navigator.pop(context),child:const Text('Back to business account'))]
      ])));
  }
}
