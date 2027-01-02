import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart' show compute;
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import 'community_evidence_page.dart';
import 'shopper_auth.dart';
import 'teyza_mobile_api.dart';

const communityPaymentQa=bool.fromEnvironment('TEYZA_COMMUNITY_PAYMENT_QA');
String paymentMoney(int cents)=>'R${(cents~/100)}.${(cents%100).toString().padLeft(2,'0')}';
bool validCommunityQuote(Data q,{required String purpose,required String id,required int days}){
 if(q['purpose']!=purpose||q['itemId']!=id||q['currency']!='ZAR'||q['days']!=days)return false;
 final subtotal=q['subtotalCents'],fee=q['teyzaFeeCents'],total=q['totalCents'],owner=q['ownerReceivableCents'];
 if(subtotal is! int||fee is! int||total is! int||owner is! int||subtotal<=0||fee<0)return false;
 if(purpose=='listing')return subtotal==1500&&fee==0&&owner==0&&total==1500;
 if(purpose=='rent')return fee==1500&&owner==subtotal-1500&&total==subtotal;
 return owner==subtotal&&fee==0&&total==subtotal;
}
Uri? safePaystackCheckout(Object? raw){
 if(raw is! String)return null;
 final u=Uri.tryParse(raw);return u!=null&&u.scheme=='https'&&u.host=='checkout.paystack.com'&&u.userInfo.isEmpty&&u.port==443&&!u.hasFragment&&u.path.length>1?u:null;
}

class CommunityPayoutPage extends StatefulWidget{
 final ShopperSession session;final String role;final EvidenceRequest? request;
 const CommunityPayoutPage({super.key,required this.session,required this.role,this.request});
 @override State<CommunityPayoutPage> createState()=>_CommunityPayoutState();
}
class _CommunityPayoutState extends State<CommunityPayoutPage>{
 late final uid=widget.session.userId;
 final account=TextEditingController(),holder=TextEditingController(),bank=TextEditingController();
 String type='savings';Uint8List? proof;Data? status;bool busy=false,consent=false;String message='';
 bool get current=>mounted&&uid!=null&&widget.session.userId==uid&&!widget.session.anonymousShopper;
 Future<Data> call(String action,Data data)=>widget.request?.call(action,data)??ownEvidenceCall(widget.session,uid!,action,data);
 @override void initState(){super.initState();widget.session.addListener(accountChanged);protectEvidenceScreen(true);load();}
 void clear(){account.clear();holder.clear();bank.clear();proof=null;consent=false;}
 @override void dispose(){widget.session.removeListener(accountChanged);for(final c in [account,holder,bank])c.dispose();proof=null;protectEvidenceScreen(false);super.dispose();}
 void accountChanged(){if(mounted&&!current)setState((){status=null;clear();message='Account changed. Sign in again.';});}
 Future<void> load()async{
  if(!current||busy)return;setState((){busy=true;status=null;message='';});
  try{final r=await call('payout-status',{'role':widget.role});if(current)setState(()=>status=r);}
  catch(_){if(current)setState(()=>message='Bank setup is unavailable. Your approved profile remains saved.');}
  finally{if(current)setState(()=>busy=false);}
 }
 Future<void> chooseProof(ImageSource source)async{
  if(!current||busy)return;setState(()=>busy=true);
  try{final x=await ImagePicker().pickImage(source:source,maxWidth:2000,maxHeight:2000,imageQuality:88);
   if(x==null)return;final bytes=await x.readAsBytes();final p=await compute(privateJpeg,bytes);
   if(current)setState(()=>proof=p);
  }catch(_){if(current)setState(()=>message='Choose a clear JPG photo of your bank confirmation letter.');}
  finally{if(current)setState(()=>busy=false);}
 }
 Future<void> enroll()async{
  final d=status,num=account.text.trim();if(!current||busy||!consent||!RegExp(r'^\d{5,18}$').hasMatch(num)||holder.text.trim().isEmpty||bank.text.trim().isEmpty||proof==null||d?['profileApproved']!=true||d?['bankCollectionEnabled']!=true||d?['syntheticOnly']!=false)return;
  setState(()=>busy=true);
  try{final r=await call('payout-enroll',{'role':widget.role,'accountHolder':holder.text.trim(),'accountNumber':num,'bankName':bank.text.trim(),'accountType':type,'proofPhoto':base64Encode(proof!),'consent':true,'noticeVersion':'teyza-manual-bank-v1'});if(current)setState(()=>status=r);}
  catch(_){if(current)setState(()=>message='Bank details submission not confirmed. Refresh status before trying again.');}
  finally{if(current){setState((){busy=false;clear();});}}
 }
 Future<void> withdraw()async{
  if(!current||busy)return;final yes=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Withdraw bank details?'),content:const Text('This removes the saved bank details and prevents payouts until a replacement is approved.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Withdraw'))]));
  if(yes!=true||!current)return;setState(()=>busy=true);
  try{final r=await call('payout-withdraw',{'role':widget.role});if(current)setState(()=>status=r);}
  catch(_){if(current)setState(()=>message='Withdrawal not confirmed. Refresh bank status.');}
  finally{if(current)setState(()=>busy=false);}
 }
 @override Widget build(BuildContext context){
  final data=status,approved=data?['profileApproved']==true,ready=data?['bankReady']==true,enabled=data?['bankCollectionEnabled']==true&&data?['syntheticOnly']==false&&approved,pending=data?['payoutState']=='pending_admin_review';
  return Scaffold(appBar:AppBar(title:const Text('Get paid')),body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
   const Icon(Icons.account_balance_outlined,size:44),
   Text('Receive your money securely',style:Theme.of(context).textTheme.headlineSmall),
   const Text('Submit your own South African bank details and a bank confirmation letter. Only authorised Teyza reviewers can inspect them. No paid bank validation.'),
   const SizedBox(height:12),
   if(busy)const LinearProgressIndicator(),
   if(data!=null)...[
    ListTile(leading:Icon(approved?Icons.check_circle_outline:Icons.pending_outlined),title:Text(approved?'Profile approved':'Profile approval required')),
    ListTile(leading:Icon(ready?Icons.check_circle_outline:Icons.account_balance_wallet_outlined),title:Text(ready?'Bank details approved by Admin':pending?'Bank details awaiting Admin review':'Bank details not approved'),subtitle:Text(data['maskedAccount'] is String?data['maskedAccount'] as String:'No bank account saved')),
    if(!ready&&!pending&&enabled)...[
      TextField(controller:holder,enabled:!busy,textCapitalization:TextCapitalization.words,decoration:const InputDecoration(labelText:'Account holder name')),
      TextField(controller:bank,enabled:!busy,textCapitalization:TextCapitalization.words,decoration:const InputDecoration(labelText:'Bank name')),
      TextField(controller:account,enabled:!busy,keyboardType:TextInputType.number,obscureText:true,autocorrect:false,enableSuggestions:false,decoration:const InputDecoration(labelText:'Bank account number')),
      DropdownButtonFormField<String>(initialValue:type,decoration:const InputDecoration(labelText:'Account type'),items:const [DropdownMenuItem(value:'savings',child:Text('Savings')),DropdownMenuItem(value:'current',child:Text('Current / cheque')),DropdownMenuItem(value:'transmission',child:Text('Transmission'))],onChanged:busy?null:(v)=>setState(()=>type=v??'savings')),
      Wrap(spacing:8,children:[OutlinedButton.icon(onPressed:busy?null:()=>chooseProof(ImageSource.camera),icon:const Icon(Icons.camera_alt_outlined),label:const Text('Capture bank letter')),OutlinedButton.icon(onPressed:busy?null:()=>chooseProof(ImageSource.gallery),icon:const Icon(Icons.upload_file_outlined),label:const Text('Upload bank letter'))]),
      if(proof!=null)const Text('Bank confirmation letter attached'),
      CheckboxListTile(value:consent,onChanged:busy?null:(v)=>setState(()=>consent=v==true),title:const Text('This is my own bank account. I consent to secure storage and independent manual review of these details.')),
      FilledButton.icon(onPressed:busy||!consent||proof==null?null:enroll,icon:const Icon(Icons.account_balance_outlined),label:const Text('Submit bank details for Admin approval')),
    ],
    if(!ready&&!pending&&!enabled)const Text('Bank details intake is not enabled yet. No banking information has been collected.'),
    if(pending||ready)...[const Text('Admin review is not confirmation from the bank. No transfer is enabled yet.'),TextButton(onPressed:busy?null:withdraw,child:const Text('Withdraw bank details'))],
   ],
   if(message.isNotEmpty)Text(message),
   OutlinedButton.icon(onPressed:busy||!current?null:load,icon:const Icon(Icons.refresh),label:const Text('Refresh bank status')),
  ])));
 }
}

class CommunityPaymentPage extends StatefulWidget{
 final ShopperSession session;final String itemId,purpose;final String title;final int days;final EvidenceRequest? request;
 const CommunityPaymentPage({super.key,required this.session,required this.itemId,required this.purpose,required this.title,this.days=1,this.request});
 @override State<CommunityPaymentPage> createState()=>_CommunityPaymentState();
}
class _CommunityPaymentState extends State<CommunityPaymentPage>{
 late final uid=widget.session.userId;Data? quote;String? reference;DateTime? date,endDate;bool busy=false,ack=false;String message='';
 int get rentalDays{
  if(date==null||endDate==null)return widget.days;
  final count=endDate!.difference(DateTime(date!.year,date!.month,date!.day)).inDays+1;
  return count>=1?count:widget.days;
 }
 bool get current=>mounted&&uid!=null&&widget.session.userId==uid&&!widget.session.anonymousShopper;
 Future<Data> call(String action,Data data)=>widget.request?.call(action,data)??ownEvidenceCall(widget.session,uid!,action,data);
 @override void initState(){super.initState();widget.session.addListener(changedAccount);if(widget.purpose!='rent')load();}
 @override void dispose(){widget.session.removeListener(changedAccount);super.dispose();}
 void changedAccount(){if(mounted&&!current)setState((){quote=null;ack=false;reference=null;message='Account changed. Sign in again.';});}
 String? get day=>date==null?null:'${date!.year.toString().padLeft(4,'0')}-${date!.month.toString().padLeft(2,'0')}-${date!.day.toString().padLeft(2,'0')}';
 Future<void> load()async{
  if(!current||busy||reference!=null||widget.purpose=='rent'&&(date==null||endDate==null))return;
  setState((){busy=true;quote=null;ack=false;message='';});
  try{final q=await call('payment-quote',{'purpose':widget.purpose,'itemId':widget.itemId,'days':rentalDays,'startDate':widget.purpose=='rent'?day:null});
   if(!validCommunityQuote(q,purpose:widget.purpose,id:widget.itemId,days:rentalDays))throw StateError('Quote mismatch');
   if(current)setState(()=>quote=q);
  }catch(e){if(current)setState(()=>message=e is EvidenceProblem?e.message:'Payment quote unavailable. No money has been collected.');}
  finally{if(current)setState(()=>busy=false);}
 }
 Future<void> start()async{
  final q=quote;if(!current||busy||!ack||q==null||q['checkoutReady']!=true||q['syntheticOnly']!=false||q['payments']!=true||q['quoteId'] is! String)return;
  setState(()=>busy=true);
  try{final r=await call('payment-start',{'quoteId':q['quoteId'],'consent':true});
   if(!current)return;
   if(r['reference'] is! String||r['amountCents']!=q['totalCents']||r['currency']!='ZAR'||r['syntheticOnly']!=false)throw StateError('Checkout unconfirmed');
   setState(()=>reference=r['reference'] as String);
   final u=safePaystackCheckout(r['checkoutUrl']);
   if(r['paymentState']=='checkout'&&u!=null){if(!await launchUrl(u,mode:LaunchMode.externalApplication))throw StateError('Checkout unavailable');}
   else if(r['paymentState']!='paid')setState(()=>message='Check your payment status before retrying.');
  }catch(_){if(current)setState(()=>message='Checkout not confirmed. Do not pay again until status is checked.');}
  finally{if(current)setState(()=>busy=false);}
 }
 Future<void> refreshStatus()async{
  if(!current||busy||reference==null)return;setState(()=>busy=true);
  try{final r=await call('payment-status',{'reference':reference});
   if(current&&r['reference']==reference&&r['amountCents']==quote?['totalCents']&&r['currency']=='ZAR'&&r['syntheticOnly']==false){
    if(r['paymentState']=='paid'&&widget.purpose=='rent'&&day!=null){
     final start=DateTime.parse(day!);
     final end=(endDate??start.add(Duration(days:rentalDays-1))).toIso8601String().substring(0,10);
     try{await TeyzaMobileApi(widget.session).call('lender_booking_verify',{'listingId':widget.itemId,'reference':reference,'startDate':day,'endDate':end});}catch(_){}
    }
    setState(()=>message=r['paymentState']=='paid'?'Payment confirmed by Paystack.':'Payment not yet confirmed.');
   }
  }catch(_){if(current)setState(()=>message='Unable to confirm payment. Do not pay again.');}
  finally{if(current)setState(()=>busy=false);}
 }
 @override Widget build(BuildContext context){
  final q=quote,enabled=q?['checkoutReady']==true&&q?['syntheticOnly']==false&&q?['payments']==true;
  return Scaffold(appBar:AppBar(title:Text(widget.purpose=='listing'?'Listing fee':widget.purpose=='rent'?'Rental payment':'Buy item')),body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
   Text(widget.title,style:Theme.of(context).textTheme.headlineSmall),
   if(!current)const Text('Sign in to Teyza to continue.'),
   if(widget.purpose=='rent')...[
    Text('$rentalDays day(s)'),
    OutlinedButton(onPressed:busy||reference!=null||!current?null:()async{
      final now=DateTime.now(),today=DateTime(now.year,now.month,now.day);
      final selected=await showDatePicker(context:context,firstDate:today,lastDate:DateTime(today.year+10,today.month,today.day),initialDate:date??today);
      if(selected!=null&&current){setState((){date=selected;endDate??=selected.add(Duration(days:widget.days-1));});await load();}
    },child:Text(day??'Choose rental start date')),
    OutlinedButton(onPressed:busy||reference!=null||!current||date==null?null:()async{
      final selected=await showDatePicker(context:context,firstDate:date!,lastDate:DateTime(date!.year+10,date!.month,date!.day),initialDate:endDate??date!);
      if(selected!=null&&current){setState(()=>endDate=selected);await load();}
    },child:Text(endDate==null?'Choose rental end date':'End ${endDate!.year.toString().padLeft(4,'0')}-${endDate!.month.toString().padLeft(2,'0')}-${endDate!.day.toString().padLeft(2,'0')}')),
   ],
   if(busy)const LinearProgressIndicator(),
   if(q!=null)...[
    ListTile(title:Text(widget.purpose=='listing'?'Listing registration fee':widget.purpose=='rent'?'Rental · $rentalDays day(s)':'Item total'),trailing:Text(paymentMoney(q['subtotalCents'] as int))),
    if(widget.purpose=='rent'&&rentalDays>0)Text('${paymentMoney(((q['subtotalCents'] as int)/rentalDays).round())} / day'),
    if(widget.purpose=='rent')ListTile(title:const Text('R15 acceptance fee, once, from the lender payout'),trailing:Text(paymentMoney(q['teyzaFeeCents'] as int))),
    if(widget.purpose=='rent')const Text('A refundable deposit has no fee. An extension adds the daily rate times the extra days plus 12%, with no second R15 and no delivery fee.'),
    ListTile(title:const Text('Total'),trailing:Text(paymentMoney(q['totalCents'] as int),style:const TextStyle(fontWeight:FontWeight.bold))),
    if(!enabled)const Text('Payment is not open yet. No payment, confirmed booking or transfer will be made.'),
    if(enabled)CheckboxListTile(value:ack,onChanged:busy||reference!=null?null:(v)=>setState(()=>ack=v==true),title:const Text('I agree to the total shown and want to continue to Paystack.')),
    FilledButton.icon(onPressed:enabled&&ack&&!busy&&reference==null?start:null,icon:const Icon(Icons.lock_outline),label:const Text('Pay securely with Paystack')),
   ],
   if(reference!=null)OutlinedButton(onPressed:busy?null:refreshStatus,child:const Text('Check payment status')),
   if(message.isNotEmpty)Text(message),
   if(reference==null)OutlinedButton(onPressed:busy||!current?null:load,child:const Text('Refresh payment quote')),
  ])));
 }
}
