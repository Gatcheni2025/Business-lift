import 'dart:math';
import 'dart:convert';
import 'dart:typed_data';
import 'package:image_picker/image_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'shopper_auth.dart';
import 'vps_commerce_api.dart';

String _requestId(){
 final random=Random.secure();
 final b=List<int>.generate(16,(_)=>random.nextInt(256));
 b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
 final h=b.map((v)=>v.toRadixString(16).padLeft(2,'0')).join();
 return [h.substring(0,8),h.substring(8,12),h.substring(12,16),h.substring(16,20),h.substring(20)].join('-');
}

class SellerBankingPage extends StatefulWidget{
 final ShopperSession session;
 final String registrationId;
 const SellerBankingPage({super.key,required this.session,required this.registrationId});
 @override State<SellerBankingPage> createState()=>_SellerBankingPageState();
}
class _SellerBankingPageState extends State<SellerBankingPage>{
 late final String? uid=widget.session.userId;
 late final VpsCommerceApi api=VpsCommerceApi(widget.session);
 final holder=TextEditingController(),number=TextEditingController();
 List<Map<String,dynamic>> banks=[];
 Map<String,dynamic>? status;
 String? bank,error;
 Uint8List? proof;
 void clearProof(){proof?.fillRange(0,proof!.length,0);proof=null;}
 String accountType='business',requestId=_requestId();
 bool consent=false,termsAccepted=false,busy=false;
 Map<String,dynamic>? get policy=>status?['policy'] is Map?Map<String,dynamic>.from(status!['policy'] as Map):null;
 bool get sameOwner=>mounted&&uid!=null&&widget.session.userId==uid&&widget.session.idToken!=null&&!widget.session.anonymousShopper;
 bool get editable=>sameOwner&&!busy&&status!=null&&policy!=null&&const ['not_submitted','expired','rejected'].contains(status!['bankStatus']);
 @override void initState(){super.initState();widget.session.addListener(accountChanged);load();}
 void accountChanged(){
  if(!sameOwner&&mounted){
   clearProof();holder.clear();number.clear();
   setState((){status=null;banks=[];bank=null;consent=false;termsAccepted=false;error='Your account changed. Reopen seller banking.';});
  }
 }
 @override void dispose(){widget.session.removeListener(accountChanged);holder.dispose();number.dispose();clearProof();super.dispose();}
 Future<void> load()async{
  if(!sameOwner||busy)return;
  setState((){busy=true;error=null;});
  try{
   final r=await api.call('seller_bank_status');
   if(!sameOwner)return;
   if(r['registrationId']!=widget.registrationId)throw StateError('Business changed');
   final canEdit=r['policy'] is Map&&const ['not_submitted','expired','rejected'].contains(r['bankStatus']);
   final list=canEdit?await api.call('seller_bank_list'):<String,dynamic>{'banks':[]};
   if(!sameOwner)return;
   if(list['banks'] is! List)throw const FormatException('Invalid bank list');
   final safe=(list['banks'] as List).whereType<Map>().map((x)=>Map<String,dynamic>.from(x)).where((x)=>x['code'] is String&&x['name'] is String).toList();
   final codes=<String>{};safe.removeWhere((x)=>!codes.add(x['code'] as String));
   setState((){if(policy?['id']!=(r['policy'] is Map?(r['policy'] as Map)['id']:null))termsAccepted=false;status=r;banks=safe;if(!codes.contains(bank))bank=null;});
  }catch(_){if(sameOwner)setState(()=>error='Seller banking is not available. Refresh or contact Teyza support.');}
  finally{if(mounted)setState(()=>busy=false);}
 }
 Future<void> chooseProof()async{
  if(!editable)return;
  try{
   final picked=await ImagePicker().pickImage(source:ImageSource.gallery,maxWidth:1600,maxHeight:1600,imageQuality:78);
   if(picked==null||!sameOwner)return;
   final bytes=await picked.readAsBytes();
   if(!sameOwner){bytes.fillRange(0,bytes.length,0);return;}
   if(bytes.length<128||bytes.length>245760){
    bytes.fillRange(0,bytes.length,0);
    setState(()=>error='Choose a clear JPG or PNG photo of your bank confirmation, up to 240 KB.');return;
   }
   setState((){clearProof();proof=bytes;error=null;});
  }catch(_){if(sameOwner)setState(()=>error='Proof could not be selected. Choose a readable bank confirmation image.');}
 }
 Future<void> submit()async{
  if(!editable||status?['proofOfAccountRequired']!=true||proof==null||!consent||!termsAccepted||bank==null||holder.text.trim().length<2||!RegExp(r'^[0-9]{5,20}$').hasMatch(number.text))return;
  setState((){busy=true;error=null;});
  try{
   final document=proof!;
   final size=document.length;
   final begun=await api.call('seller_bank_proof_begin',{'registrationId':widget.registrationId,'requestId':requestId,'size':size});
   if(!sameOwner||begun['state']!='uploading')throw StateError('Proof upload unavailable');
   for(var pos=0,index=0;pos<size;pos+=2700,index++){
    if(!sameOwner)throw StateError('Account changed');
    final end=min(size,pos+2700);
    final uploaded=await api.call('seller_bank_proof_chunk',{'requestId':requestId,'index':index,'base64':base64Encode(document.sublist(pos,end))});
    if(!sameOwner||uploaded['received']!=end)throw StateError('Proof upload incomplete');
   }
   final r=await api.call('seller_bank_submit',{'registrationId':widget.registrationId,'requestId':requestId,
    'bankCode':bank,'accountHolder':holder.text.trim(),'accountNumber':number.text,'accountType':accountType,'consent':true,'policyId':policy!['id'],'termsAccepted':true});
   if(!sameOwner)return;
   if(r['registrationId']!=widget.registrationId||r['bankStatus']!='pending_review'||r['proofSubmitted']!=true)throw StateError('Submission status changed');
   clearProof();holder.clear();number.clear();
   setState((){status={...status!,...r};bank=null;consent=false;termsAccepted=false;requestId=_requestId();});
  }catch(_){if(sameOwner)setState(()=>error='Submission could not be confirmed. Refresh your banking status before trying again.');}
  finally{if(mounted)setState(()=>busy=false);}
 }
 @override Widget build(BuildContext context){
  final state=status?['bankStatus'];
  final last=status?['bankLast4'];
  return Scaffold(appBar:AppBar(title:const Text('Banking & settlements'),actions:[IconButton(onPressed:busy?null:load,icon:const Icon(Icons.refresh),tooltip:'Refresh')]),
   body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
    if(busy)const LinearProgressIndicator(),
    const Icon(Icons.account_balance_outlined,size:44),
    const SizedBox(height:12),
    Text('Receive customer card payments',style:Theme.of(context).textTheme.headlineSmall),
    const Text('Your verified business bank account is used for Paystack settlements. Card payments and bank settlement are separate events.'),
    const SizedBox(height:16),
    if(status!=null)Card(child:ListTile(title:Text(switch(state){
      'verified'=>'Bank account verified','pending_review'=>'Bank details submitted for review',
      'review_required'=>'Bank account requires review','expired'=>'Previous submission expired','rejected'=>'Bank details need correction',_=>'Add your bank account'}),
      subtitle:Text(last is String?'Account ending '+last:'No verified bank account'),
      trailing:Icon(state=='verified'?Icons.verified_outlined:Icons.info_outline))),
    if(status?['cardPaymentsEligible']==true)const Text('Eligible to receive online customer payments.'),
    if(state=='pending_review')const Text('Your details and bank proof are encrypted and pending independent verification. Online card payments will remain unavailable until approval.'),
    if(state=='verified'&&status?['cardPaymentsEligible']!=true)const Text('Bank account verified. Selling subscription and payment activation must also be ready.'),
    if(status!=null&&policy==null&&state=='not_submitted')const Text('Settlement terms are awaiting publication. Banking setup will open after the terms are available.'),
    if(editable&&status?['proofOfAccountRequired']!=true)const Text('Proof-of-account verification is being connected. New submissions will open when secure document review is available.'),
    if(editable&&status?['proofOfAccountRequired']==true)...[
     const SizedBox(height:16),
     DropdownButtonFormField<String>(value:bank,isExpanded:true,decoration:const InputDecoration(labelText:'Bank'),
       items:banks.map((b)=>DropdownMenuItem<String>(value:b['code'] as String,child:Text(b['name'] as String,overflow:TextOverflow.ellipsis))).toList(),
       onChanged:(v)=>setState(()=>bank=v)),
     const SizedBox(height:12),
     DropdownButtonFormField<String>(value:accountType,decoration:const InputDecoration(labelText:'Account type'),
      items:const [DropdownMenuItem(value:'business',child:Text('Business')),DropdownMenuItem(value:'personal',child:Text('Personal'))],
      onChanged:(v)=>setState(()=>accountType=v??'business')),
     const SizedBox(height:12),
     TextField(controller:holder,enableSuggestions:false,autocorrect:false,maxLength:200,decoration:const InputDecoration(labelText:'Account holder name')),
     TextField(controller:number,keyboardType:TextInputType.number,obscureText:true,enableSuggestions:false,autocorrect:false,
       inputFormatters:[FilteringTextInputFormatter.digitsOnly,LengthLimitingTextInputFormatter(20)],decoration:const InputDecoration(labelText:'Bank account number')),
     const SizedBox(height:12),
     const Text('Proof of account (required)',style:TextStyle(fontWeight:FontWeight.bold)),
     const Text('Upload a clear image of a bank-issued account confirmation letter showing the account holder and account number. JPG or PNG, up to 240 KB. This document is private and is only used for verification.'),
     OutlinedButton.icon(onPressed:busy?null:chooseProof,icon:const Icon(Icons.upload_file),label:Text(proof==null?'Upload proof of account':'Replace selected proof')),
     if(proof!=null)const Text('Proof selected. It will be uploaded securely when you submit.'),
     CheckboxListTile(value:consent,onChanged:(v)=>setState(()=>consent=v==true),controlAffinity:ListTileControlAffinity.leading,
      title:const Text('I own or am authorised to use this bank account. I consent to secure processing and independent verification for Paystack settlements.')),
     Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      const Text('Settlement terms',style:TextStyle(fontWeight:FontWeight.bold)),
      Text('Teyza commission: '+((policy!['commissionBps'] as num)/100).toStringAsFixed(2)+'%'),
      Text(policy!['feeBearer']=='subaccount'?'Paystack transaction fees are deducted from the seller share.':'Teyza bears Paystack transaction fees.'),
      const Text('Paystack may charge Teyza for bank validation. This form does not debit your account.'),
      CheckboxListTile(value:termsAccepted,onChanged:(v)=>setState(()=>termsAccepted=v==true),controlAffinity:ListTileControlAffinity.leading,title:const Text('I accept these settlement terms.')),
     ]))),
     FilledButton.icon(onPressed:proof!=null&&consent&&termsAccepted&&bank!=null?submit:null,icon:const Icon(Icons.lock_outline),label:const Text('Submit banking details')),
     const Text('Submitting these details does not activate card payments or initiate a transfer.'),
    ],
    if(error!=null)...[const SizedBox(height:12),Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error))],
   ])));
 }
}
