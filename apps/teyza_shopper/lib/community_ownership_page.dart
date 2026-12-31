import 'dart:convert';
import 'package:flutter/foundation.dart' show compute;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'community_evidence_page.dart';
import 'seller_selfie_camera.dart';
import 'shopper_auth.dart';
import 'community_trust.dart' show TrustPage;

// The controlled test deliberately accepts only low-risk fictional items.
const controlledItemCategories=<String>[
 'Tools and garden equipment','Home appliances','Furniture and household items','Other items',
];
bool controlledItemTitle(String title)=>RegExp(r'^TEST\b',caseSensitive:false).hasMatch(title.trim());
bool controlledItemValue(int? cents)=>cents!=null&&cents>0&&cents<500000;
bool needsOwnershipProof(String category,int replacementCents,bool ownerIsLister)=>
 !ownerIsLister||['Cars and vehicles','Machinery and industrial equipment','Electronics and computers','Photography and audio'].contains(category)||replacementCents>=500000;
int? replacementValue(String text){
 final m=RegExp(r'^(\d{1,7})(?:[.,](\d{1,2}))?$').firstMatch(text.trim());
 if(m==null)return null;
 final cents=int.parse(m.group(1)!)*100+int.parse((m.group(2)??'').padRight(2,'0'));
 return cents>=1&&cents<=1000000000?cents:null;
}
class CommunityOwnershipPage extends StatefulWidget{
 final ShopperSession session;
 final String category,condition,transactionKind,itemName;
 final List<String> photoHashes;
 final EvidenceRequest? request;
 final bool controlledTest;
 const CommunityOwnershipPage({super.key,required this.session,required this.category,required this.condition,required this.transactionKind,required this.itemName,required this.photoHashes,this.request,this.controlledTest=false});
 @override State<CommunityOwnershipPage> createState()=>_OwnershipState();
}
class _OwnershipState extends State<CommunityOwnershipPage>{
 late final String? uid=widget.session.userId;
 final value=TextEditingController();
 bool ownerIsLister=true,consent=false,busy=false;
 Uint8List? proof;
 String note='',invite='';
 String? invitedCaseId;
 bool get current=>mounted&&uid!=null&&uid==widget.session.userId&&!widget.session.anonymousShopper;
 EvidenceRequest get request=>widget.request??((a,b)=>ownEvidenceCall(widget.session,uid!,a,b));
 @override void initState(){super.initState();protectEvidenceScreen(true);}
 @override void dispose(){protectEvidenceScreen(false);value.dispose();proof=null;invite='';super.dispose();}
 Future<void> capture()async{
  if(!current||busy||!ownerIsLister||widget.controlledTest)return;
  setState(()=>busy=true);
  try{
   final photo=await Navigator.push<Uint8List>(context,MaterialPageRoute(builder:(_)=>SellerSelfieCameraPage(session:widget.session,profilePicture:true,preferFront:false,privateEvidence:true,captureTitle:'Photograph your proof of ownership')));
   if(current&&photo!=null){final jpg=await compute(privateJpeg,photo);if(current)setState(()=>proof=jpg);}
  }catch(_){if(current)setState(()=>note='Retake a clear proof of ownership.');}
  finally{if(current)setState(()=>busy=false);}
 }
 Future<void> submit()async{
  final cents=replacementValue(value.text);
  if(!current||busy||!consent||cents==null||ownerIsLister&&needsOwnershipProof(widget.category,cents,true)&&proof==null)return;
    if(widget.controlledTest&&(!controlledItemTitle(widget.itemName)||!controlledItemCategories.contains(widget.category)||!controlledItemValue(cents)||!ownerIsLister)){
      setState(()=>note='For this controlled test, use a TEST title, a low-risk category and your own item valued below R5,000.');return;
    }
  setState(()=>busy=true);
  try{
    final r=await request('item-draft',{'category':widget.category,'condition':widget.condition,'transactionKind':widget.transactionKind,'itemName':widget.itemName,'itemPhotoHashes':widget.photoHashes,
      'replacementCents':cents,'ownerIsLister':ownerIsLister,'ownershipDocument':!widget.controlledTest&&ownerIsLister&&proof!=null?base64Encode(proof!):null,'authorityDocument':null});
    if(!current)return;
    if(r['verified']!=false||r['publishing']!=false||r['id'] is! String)throw StateError('Request unconfirmed.');
    if(r['state']=='owner_evidence_required'&&r['ownerInvite'] is String)setState((){invite=r['ownerInvite'];invitedCaseId=r['id'] as String;note='Give this private code only to the actual owner. They must verify their own profile and confirm permission.';});
    else {Navigator.pop(context,r['id']);}
  }catch(e){if(current)setState(()=>note=e is EvidenceProblem?e.message:'Item evidence not confirmed. Refresh saved drafts before trying again.');}
  finally{if(current)setState(()=>busy=false);}
 }
 @override Widget build(BuildContext context){
  final amount=replacementValue(value.text);
  final required=needsOwnershipProof(widget.category,amount??0,ownerIsLister);
  return Scaffold(appBar:AppBar(title:const Text('Item ownership')),body:ListView(padding:const EdgeInsets.all(20),children:[
   Text(widget.itemName,style:Theme.of(context).textTheme.headlineSmall),
   Text('${widget.category} · ${widget.condition=='new'?'New':'Used'} · ${widget.transactionKind=='rent'?'For rent':'For sale'}'),
   const Text('A verified profile is separate from proof that you own or have permission to offer this item.'),
   if(widget.controlledTest)const Text('Controlled test: fictional self-owned item, no proof documents or real payments. Value must be below R5,000.')else SegmentedButton<bool>(segments:const [ButtonSegment(value:true,label:Text('I own it')),ButtonSegment(value:false,label:Text('Another owner'))],selected:{ownerIsLister},onSelectionChanged:busy||invite.isNotEmpty?null:(v)=>setState((){ownerIsLister=v.first;proof=null;consent=false;})),
   TextField(controller:value,enabled:!busy&&invite.isEmpty,onChanged:(_)=>setState((){}),keyboardType:const TextInputType.numberWithOptions(decimal:true),decoration:const InputDecoration(labelText:'Approximate replacement value (R)')),
   if(widget.controlledTest)const Text('No ownership document needed for this fictional item.')else if(ownerIsLister)...[
    Text(required?'Proof of ownership required for this item.':'Optional proof of ownership.'),
    OutlinedButton.icon(onPressed:busy?null:capture,icon:Icon(proof==null?Icons.document_scanner_outlined:Icons.check),label:Text(proof==null?'Capture receipt or ownership document':'Ownership document captured')),
    if(proof!=null&&!required)TextButton(onPressed:busy?null:()=>setState(()=>proof=null),child:const Text('Remove optional document')),
   ]else const Text('The actual owner must verify their own address and ID, upload proof of ownership, and confirm permission. Do not upload another person’s documents.'),
   CheckboxListTile(value:consent,onChanged:busy||invite.isNotEmpty?null:(v)=>setState(()=>consent=v==true),title:const Text('These details are correct. I consent to private ownership review.')),
   if(invite.isEmpty)FilledButton(onPressed:busy||!consent||amount==null||ownerIsLister&&required&&proof==null||widget.controlledTest&&!controlledItemValue(amount)?null:submit,child:const Text('Submit ownership evidence')),
   if(invite.isNotEmpty)...[SelectableText(invite),OutlinedButton(onPressed:()=>Clipboard.setData(ClipboardData(text:invite)),child:const Text('Copy private owner invitation code')),
    if(communityReviewedDraftQa&&invitedCaseId!=null)FilledButton(onPressed:()=>Navigator.pop(context,invitedCaseId),child:const Text('Save item and continue later'))],
   if(busy)const LinearProgressIndicator(),
   if(note.isNotEmpty)Text(note),
  ]));
 }
}
class CommunityOwnerInvitePage extends StatefulWidget{
 final ShopperSession session;
 const CommunityOwnerInvitePage({super.key,required this.session});
 @override State<CommunityOwnerInvitePage> createState()=>_OwnerInviteState();
}
class _OwnerInviteState extends State<CommunityOwnerInvitePage>{
 final code=TextEditingController();
 late final String? uid=widget.session.userId;
 Data? item;
 Uint8List? proof,authority;
 bool busy=false,consent=false;
 String info='';
 bool get current=>mounted&&uid!=null&&uid==widget.session.userId&&!widget.session.anonymousShopper;
 Future<Data> call(String a,Data b)=>ownEvidenceCall(widget.session,uid!,a,b);
 @override void initState(){super.initState();protectEvidenceScreen(true);}
 @override void dispose(){protectEvidenceScreen(false);code.dispose();proof=null;authority=null;super.dispose();}
 Future<void> lookup()async{
  if(!current||busy)return;setState(()=>busy=true);
  try{final r=await call('owner-preview',{'invite':code.text.trim()});if(current)setState((){item=r;info='';});}
  catch(_){if(current)setState(()=>info='Invitation invalid, expired or unavailable.');}
  finally{if(current)setState(()=>busy=false);}
 }
 Future<void> capture(bool permission)async{
  if(!current||busy)return;setState(()=>busy=true);
  try{final p=await Navigator.push<Uint8List>(context,MaterialPageRoute(builder:(_)=>SellerSelfieCameraPage(session:widget.session,profilePicture:true,preferFront:false,privateEvidence:true,captureTitle:permission?'Photograph authorisation to lend or sell':'Photograph your proof of ownership')));
   if(p!=null&&current){final j=await compute(privateJpeg,p);if(current)setState((){if(permission){authority=j;}else{proof=j;}});}}
  catch(_){if(current)setState(()=>info='Retake a clear document photo.');}
  finally{if(current)setState(()=>busy=false);}
 }
 Future<void> submit()async{
  if(!current||busy||!consent||proof==null||authority==null||item?['profileEvidenceReady']!=true)return;
  setState(()=>busy=true);
  try{final r=await call('owner-submit',{'invite':code.text.trim(),'ownershipDocument':base64Encode(proof!),'authorityDocument':base64Encode(authority!),'consent':true});
   if(current&&r['state']=='pending_review'&&r['verified']==false)setState((){info='Your ownership and permission evidence is awaiting private review.';item=null;proof=null;authority=null;consent=false;code.clear();});}
  catch(_){if(current)setState(()=>info='Submission not confirmed. Refresh or contact Teyza.');}
  finally{if(current)setState(()=>busy=false);}
 }
 @override Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:const Text('Confirm item owner')),body:ListView(padding:const EdgeInsets.all(20),children:[
  TextField(controller:code,onChanged:(_)=>setState((){item=null;proof=null;authority=null;consent=false;}),enabled:!busy,decoration:const InputDecoration(labelText:'Private owner invitation code')),
  OutlinedButton(onPressed:busy?null:lookup,child:const Text('Find invited item')),
  if(item!=null)...[
   Text(item!['itemName'].toString(),style:Theme.of(context).textTheme.headlineSmall),
   Text('${item!['condition']} · ${item!['transactionKind']} · ${item!['category']}'),
   if(item!['profileEvidenceReady']!=true)FilledButton(onPressed:busy?null:()async{await Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>const TrustPage('owner')));await lookup();},child:const Text('Verify my own profile first')),
   if(item!['profileEvidenceReady']==true)...[
    OutlinedButton(onPressed:busy?null:()=>capture(false),child:Text(proof==null?'Capture my ownership document':'Ownership document captured')),
    OutlinedButton(onPressed:busy?null:()=>capture(true),child:Text(authority==null?'Capture permission document':'Permission document captured')),
    CheckboxListTile(value:consent,onChanged:busy?null:(v)=>setState(()=>consent=v==true),title:const Text('I own this item and authorise the listed rental or sale. My documents may be reviewed privately.')),
    FilledButton(onPressed:busy||!consent||proof==null||authority==null?null:submit,child:const Text('Submit for review')),
   ],
  ],
  if(busy)const LinearProgressIndicator(),if(info.isNotEmpty)Text(info),
 ]));
}

