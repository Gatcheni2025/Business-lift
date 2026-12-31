import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/foundation.dart' show compute;
import 'package:flutter/services.dart' show MethodChannel, MissingPluginException, PlatformException;
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:image/image.dart' as im;
import 'shopper_auth.dart';
import 'address188.dart';
import 'seller_selfie_camera.dart';
import 'community_pose.dart';

const communityOwnEvidenceQa=bool.fromEnvironment('TEYZA_OWN_EVIDENCE_QA');
const communityOnboardingQa=bool.fromEnvironment('TEYZA_COMMUNITY_ONBOARDING_QA');
const communityReviewedDraftQa=bool.fromEnvironment('TEYZA_REVIEWED_DRAFT_QA');
const evidenceConsentVersion='teyza-face-id-address-review-v2';
typedef Data=Map<String,dynamic>;
typedef EvidenceRequest=Future<Data> Function(String,Data);
class EvidenceProblem implements Exception {
  final String code,message;
  const EvidenceProblem(this.code,this.message);
}
String evidenceMessage(String code)=>switch(code){
 'capture_disabled'||'pilot_not_enabled'=>'Verification capture is not enabled for this account yet.',
 'sign_in'=>'Sign in again before starting verification.',
 'phone_required'=>'Verify your mobile number first.',
 'phone_in_use'=>'This mobile number is already linked to another account.',
 'otp_invalid'=>'That code was not accepted. Check the SMS and retry.',
 'otp_expired'=>'This code request has expired. Request a new code.',
 'otp_unavailable'=>'SMS delivery could not be confirmed. Do not request another immediately.',
 'address_required'=>'Save and confirm your own address first.',
 'address_change_requires_review'=>'Your existing evidence uses a different address. Contact Teyza to arrange a new review before changing it.',
 'address'=>'Enter your complete street address, suburb and town.',
 'profile_evidence_required'=>'Complete your own ID and proof of address first.',
 'owner_address_and_id_required'=>'The actual item owner must complete their own profile.',
 'item_limit'=>'You have reached the number of private item reviews allowed.',
 'item_conflict'=>'These item details differ from the saved ownership review.',
 'item'||'invalid'=>'Check the item details and required documents.',
 'test_item_title'=>'Enter a fictional item name starting with TEST.',
 'test_item_category'=>'Choose a low-risk controlled test item category.',
 'test_item_value'=>'Enter a fictional amount below R5,000.',
 'test_item_owner'=>'Use your own fictional item for this test.',
 'test_item_document'=>'Do not submit ownership documents in this controlled test.',
 'payload_too_large'=>'The upload exceeded the accepted size. Refresh status before retrying.',

 'challenge_pending'=>'A previous selfie check is still active. Wait up to five minutes before starting another.',
 'challenge'=>'The selfie check expired or was already used. Refresh status before starting another.',
 'location'=>'A fresh, precise GPS reading is required. Turn on precise location and move somewhere with a clear signal.',
 'duplicate_image'=>'The photos must be different. Retake the document or selfie that was repeated.',
 'image'||'id_document'=>'A document or selfie was not accepted. Retake a clear, complete photo.',
 'pending_review'=>'Evidence has already been received. Refresh status instead of submitting again.',
 'reviewed_item_changed'=>'The item photos or details changed. Start a new ownership review.',
 'draft_changed_requires_new_review'=>'This saved draft differs from your submission. Check your existing reviewed draft.',
 'profile_required'=>'Your profile must be reviewed for this role before proceeding.',
 'item_approval_required'=>'Your item must be explicitly approved before public listing.',
 'publication_change_requires_review'=>'This listing already has a public review request. Withdraw or contact Teyza before changing it.',
 'borrower_approval_required'=>'Complete and obtain approval for your borrower profile first.',
 'item_unavailable'=>'This item is not currently available for checkout, or it belongs to your own account.',
 'payment_not_enabled'=>'Secure payment is not enabled yet.',
 'bank_collection_disabled'=>'Bank account verification is not enabled yet.',
 'capacity'||'rate_limited'=>'Verification is busy. Refresh status and try later.',
 _=>'Verification could not be completed. Refresh status before trying again.'
};
Future<void> protectEvidenceScreen(bool enabled)async{
  try{await const MethodChannel('za.co.teyza/community-pose').invokeMethod<void>('secureScreen',enabled);}
  on MissingPluginException{/* Non-Android prototype: no device protection claim. */}
  on PlatformException{/* Keep capture fail-closed unless native pilot validated. */}
}

Future<Data> ownEvidenceCall(ShopperSession session,String uid,String action,Data data) async {
  if(!communityOwnEvidenceQa||session.userId!=uid||session.anonymousShopper)throw StateError('Sign in to your approved pilot account.');
  if(!['status','begin','submit','erase','item-draft','owner-submit','owner-preview','item-status',if(communityReviewedDraftQa)...['listing-draft','my-drafts','listing-status'],if(const bool.fromEnvironment('TEYZA_COMMUNITY_PAYMENT_QA'))...['payout-status','payout-enroll','payout-withdraw','payment-quote','payment-start','payment-status'],if(communityOnboardingQa)...['contact-status','phone-send','phone-confirm','address-save','publication-preview','publication-consent','publication-auto-consent','publication-withdraw']].contains(action))throw StateError('Invalid request.');
  final token=await session.freshIdToken();
  if(session.userId!=uid)throw StateError('Account changed.');
  final req=http.Request('POST',Uri.https('teyza.co.za','/community/evidence/v1/$action'))..followRedirects=false;
  req.headers['Content-Type']='application/json';
  req.headers['Authorization']='Bearer $token';
  req.body=jsonEncode(data);
  final response=await req.send().then(http.Response.fromStream).timeout(const Duration(seconds:40));
  if(session.userId!=uid)throw StateError('Account changed.');
  if(response.statusCode!=200){
    String code='unavailable';
    try{final value=jsonDecode(response.body);if(value is Map&&value['error'] is String)code=value['error'] as String;}catch(_){}
    if(response.statusCode==403&&code=='unavailable')code='capture_disabled';
    if(response.statusCode==401)code='sign_in';
    if(response.statusCode==413)code='payload_too_large';
    throw EvidenceProblem(code,evidenceMessage(code));
  }
  return jsonDecode(response.body) as Data;
}
Uint8List privateJpeg(Uint8List bytes) {
  if(bytes.length>8*1024*1024)throw const FormatException('Photo too large.');
  final decoder=im.findDecoderForData(bytes);
  final info=decoder?.startDecode(bytes);
  if(info==null||info.width*info.height>12000000||info.numFrames!=1)throw const FormatException('Invalid photo.');
  final raw=decoder!.decodeFrame(0);
  if(raw==null)throw const FormatException('Invalid photo.');
  final oriented=im.bakeOrientation(raw).convert(format:im.Format.uint8,numChannels:3);
  final clean=im.Image.fromBytes(width:oriented.width,height:oriented.height,bytes:oriented.getBytes().buffer,numChannels:3);
  final resized=clean.width>1800||clean.height>1800?im.copyResize(clean,width:clean.width>=clean.height?1800:null,height:clean.height>clean.width?1800:null):clean;
  final jpg=im.encodeJpg(resized,quality:88);
  if(jpg.length>2000000)throw const FormatException('Retake a smaller photo.');
  return jpg;
}

class CommunityEvidencePage extends StatefulWidget {
  final ShopperSession session;
  final String role,address;
  final EvidenceRequest? request;
  final Future<Uint8List?> Function(String,bool)? capture;
  final Future<FacePose> Function(Uint8List,int)? poseDetector;
  final Future<Data> Function()? location;
  const CommunityEvidencePage({super.key,required this.session,required this.role,required this.address,this.request,this.capture,this.poseDetector,this.location});
  @override State<CommunityEvidencePage> createState()=>_EvidenceState();
}
class _EvidenceState extends State<CommunityEvidencePage>{
  late final String? uid=widget.session.userId;
  bool agree=false,busy=false,received=false;
  String type='smart_card',note='';
  Uint8List? front,back,addressDoc;
  final List<Uint8List> selfies=[];
  final poses=<FacePose>[];
  bool get current=>mounted&&uid!=null&&widget.session.userId==uid&&!widget.session.anonymousShopper;
  EvidenceRequest get request=>widget.request??((action,data)=>ownEvidenceCall(widget.session,uid!,action,data));
  @override void initState(){super.initState();protectEvidenceScreen(true);}
  @override void dispose(){protectEvidenceScreen(false);front=null;back=null;addressDoc=null;selfies.clear();poses.clear();super.dispose();}
  Future<Uint8List?> snap(String prompt,bool useFront)async {
    if(!current)return null;
    if(widget.capture!=null)return widget.capture!(prompt,useFront);
    final result=await Navigator.push<Uint8List>(context,MaterialPageRoute(builder:(_)=>SellerSelfieCameraPage(
      session:widget.session,profilePicture:!useFront,preferFront:useFront,captureTitle:prompt,privateEvidence:true,
      posePrompt:useFront?prompt:null,validatePose:useFront?(bytes)async{
        final clean=await compute(privateJpeg,bytes);
        final frame=await LocalPoseDetector().checkFrame(clean,DateTime.now().millisecondsSinceEpoch);
        final guidance=guidePose(frame,prompt);
        return guidance.ready?null:guidance.message+' Retake this selfie.';
      }:null)));
    if(!current||result==null)return null;
    return compute(privateJpeg,result);
  }
  Future<void> doc(String which)async {
    if(busy||!agree)return;
    setState(()=>busy=true);
    try{
      final photo=await snap(switch(which){'front'=>'Photograph your ID information page','back'=>'Photograph the back of your ID card',_=>'Photograph your proof of address'},false);
      if(current&&photo!=null)setState((){if(which=='front'){front=photo;}else if(which=='back'){back=photo;}else{addressDoc=photo;}});
    }catch(_){if(current)setState(()=>note='Retake a clear photo of your document.');}
    finally{if(current)setState(()=>busy=false);}
  }
  bool get docsReady=>front!=null&&addressDoc!=null&&(type!='smart_card'||back!=null);
  Future<void> runCapture()async {
    if(!agree||!docsReady||busy||!current)return;
    setState(()=>busy=true);
    var phase='challenge';
    try{
      // Start after documents are ready, so the live challenge remains fresh.
      final c=await request('begin',{'role':widget.role,'consent':true,'consentVersion':evidenceConsentVersion});
      if(!current)return;
      final nonce=c['nonce'],prompt=c['pose'];
      if(nonce is! String||prompt is! String||!['Turn your head slightly left','Turn your head slightly right','Look slightly upwards'].contains(prompt))throw StateError('Challenge unavailable.');
      selfies.clear();poses.clear();
      for(final instruction in ['Look straight at the camera',prompt,'Look straight again']){
        phase='camera';
        final photo=await snap(instruction,true);
        if(!current)return;
        if(photo==null)throw const EvidenceProblem('cancelled','Selfie confirmation was cancelled. Wait for the challenge to expire before starting again.');
        phase='movement';
        final t=DateTime.now().millisecondsSinceEpoch;
        final pose=await (widget.poseDetector?.call(photo,t)??LocalPoseDetector().check(photo,t));
        if(!current)return;
        if(selfies.length==1?!pose.follows(prompt):!pose.centered)throw EvidenceProblem('movement',pose.usable
          ? 'The confirmed photo did not pass the final movement check. Follow the live guide and try again once the challenge expires.'
          : 'The photo was confirmed, but one clear face could not be detected. Improve lighting and keep your face in the guide. Wait for the challenge to expire before retrying.');
        selfies.add(photo);poses.add(pose);
      }
      if(!motionSequence(poses,prompt))throw const EvidenceProblem('movement_timing','The three movement photos were not completed in the allowed time. Wait for the challenge to expire before trying again.');
      phase='location';
      final point=await (widget.location?.call()??_location());
      if(!current)return;
      // No face angles, templates, analytics or photos of unrelated people sent.
      phase='upload';
      final response=await request('submit',{'role':widget.role,'nonce':nonce,'address':widget.address,'gps':point,
       'photos':selfies.map(base64Encode).toList(),'idType':type,'idFront':base64Encode(front!),
       'idBack':type=='smart_card'?base64Encode(back!):null,'proofOfAddress':base64Encode(addressDoc!),'consentVersion':evidenceConsentVersion});
      if(!current)return;
      if(response['state']!='evidence_received'||response['verified']!=false||response['publishing']!=false)throw StateError('Submission not confirmed.');
      setState((){received=true;note='Evidence received. Awaiting a private review.';});
    }catch(e){if(current)setState(()=>note=e is EvidenceProblem?e.message:e is AddressIssue?e.text:switch(phase){
      'challenge'=>'Could not start the movement check. Refresh status before retrying.',
      'camera'=>'Could not take or confirm the selfie. Wait for the challenge to expire and try again.',
      'movement'=>'The phone could not check the selfie movement. Wait for the challenge to expire before retrying.',
      'location'=>'Could not obtain a precise GPS reading. Turn on precise location and try again after the challenge expires.',
      _=>'Evidence upload was not confirmed. Refresh status before retrying.'
    });}
    finally{
      selfies.clear();poses.clear();
      if(current)setState((){busy=false; if(received){front=null;back=null;addressDoc=null;}});
    }
  }
  Future<Data> _location()async{final f=await deviceFix();return {'lat':f.latitude,'lng':f.longitude,'accuracy':f.accuracy,'mock':f.isMocked,'capturedAt':f.timestamp.millisecondsSinceEpoch};}
  Future<void> refresh()async{
    if(busy||!current)return;setState(()=>busy=true);
    try{final r=await request('status',communityOnboardingQa?{'role':widget.role}:{});if(current)setState((){received=r['state']=='evidence_received';if(received){front=null;back=null;addressDoc=null;note='Evidence received. Awaiting private review.';}});}
    catch(_){if(current)setState(()=>note='Could not refresh verification status.');}
    finally{if(current)setState(()=>busy=false);}
  }
  Future<void> withdraw()async{
    final confirm=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Withdraw evidence?'),content:const Text('Your pending evidence and any dependent item reviews will be deleted.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Withdraw'))]));
    if(confirm!=true||!current)return;
    setState(()=>busy=true);
    try{final r=await request('erase',{});if(current&&r['state']=='deleted')setState((){received=false;agree=false;note='Submitted evidence withdrawn.';});}
    catch(_){if(current)setState(()=>note='Withdrawal not confirmed. Contact Teyza support.');}
    finally{if(current)setState(()=>busy=false);}
  }
  @override Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:const Text('Verify your Teyza profile')),
    body:ListView(padding:const EdgeInsets.all(20),children:[
      Text('Keep our marketplace safe',style:Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height:8),
      const Text('Independent review of identity, proof of address and location. No per-check fee. A completed camera scan does not mean your identity has been verified.'),
      if(received)const Card(child:ListTile(leading:Icon(Icons.pending_actions),title:Text('Evidence received'),subtitle:Text('Awaiting review. No listing or booking has been enabled.'))),
      if(!received)...[
        const Text('We collect photos of your own ID and address document, three front-camera captures and your current precise location. Only a separately authorised reviewer can access the encrypted evidence. Evidence is held for up to 30 days, or deleted earlier if you withdraw it. Your face and exact address are not displayed publicly. If camera movement is not accessible to you, contact support@teyza.co.za for an assisted review.'),
        CheckboxListTile(value:agree,onChanged:busy?null:(v)=>setState(()=>agree=v==true),title:const Text('I consent to these verification checks and confirm these are my own documents.')),
        ListTile(leading:const Icon(Icons.place_outlined),title:Text(widget.address),subtitle:const Text('Address not yet verified')),
        DropdownButtonFormField<String>(initialValue:type,items:const [
          DropdownMenuItem(value:'smart_card',child:Text('SA smart ID card')),
          DropdownMenuItem(value:'green_book',child:Text('SA green ID book')),
          DropdownMenuItem(value:'passport',child:Text('Passport'))],
          onChanged:!agree||busy?null:(v)=>setState((){type=v!;front=null;back=null;}),decoration:const InputDecoration(labelText:'Identity document')),
        OutlinedButton.icon(onPressed:!agree||busy?null:()=>doc('front'),icon:Icon(front==null?Icons.document_scanner_outlined:Icons.check),label:Text(front==null?'Capture ID information page':'ID captured')),
        if(type=='smart_card')OutlinedButton.icon(onPressed:!agree||busy?null:()=>doc('back'),icon:Icon(back==null?Icons.document_scanner_outlined:Icons.check),label:Text(back==null?'Capture ID back':'ID back captured')),
        OutlinedButton.icon(onPressed:!agree||busy?null:()=>doc('address'),icon:Icon(addressDoc==null?Icons.document_scanner_outlined:Icons.check),label:Text(addressDoc==null?'Capture proof of address':'Proof of address captured')),
        const SizedBox(height:10),
        FilledButton(onPressed:agree&&docsReady&&!busy?runCapture:null,child:const Text('Start selfie movement check')),
      ],
      if(busy)const LinearProgressIndicator(),
      if(note.isNotEmpty)Text(note),
      OutlinedButton(onPressed:busy?null:refresh,child:const Text('Refresh status')),
      if(received)TextButton(onPressed:busy?null:withdraw,child:const Text('Withdraw submitted evidence')),
    ]));
}

