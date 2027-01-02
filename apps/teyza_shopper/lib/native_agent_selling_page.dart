import 'dart:async';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'native_agent_owner.dart';
import 'native_billing_identity.dart';
import 'shopper_design.dart';

class NativeAgentSellingPage extends StatefulWidget {
  final NativeOwnerClient client;
  final bool verifyOnOpen;
  final Future<bool> Function(Uri)? openCheckout;
  final Future<String?> Function(String provider,String nonce)? billingIdentity;
  const NativeAgentSellingPage({super.key,required this.client,this.openCheckout,this.billingIdentity,this.verifyOnOpen=false});
  @override State<NativeAgentSellingPage> createState()=>_NativeAgentSellingPageState();
}
class _NativeAgentSellingPageState extends State<NativeAgentSellingPage> with WidgetsBindingObserver {
  final email=TextEditingController(),code=TextEditingController();
  NativeSellingStatus? status;
  NativeSellingPayment? payment;
  bool busy=false,requested=false,manual=false,consent=false,uncertain=false,checkOnReturn=false,checkOnIdle=false;
  String? message;
  @override void initState(){super.initState();WidgetsBinding.instance.addObserver(this);unawaited(_refresh(verify:widget.verifyOnOpen));}
  @override void dispose(){WidgetsBinding.instance.removeObserver(this);email.dispose();code.dispose();super.dispose();}
  @override void didChangeAppLifecycleState(AppLifecycleState state){
    if(state!=AppLifecycleState.resumed||!mounted)return;
    // A pending server-issued reference survives a consumed lifecycle hint,
    // including external-browser cancellation and a previously interrupted refresh.
    // A foreground check only verifies the existing payment; it never starts one.
    final pending=(payment?.reference??status?.reference)!=null&&status?.sellingActive!=true;
    if(!checkOnReturn&&!pending)return;
    checkOnReturn=false;
    if(busy){checkOnIdle=true;}else{unawaited(_verifyExisting());}
  }
  bool get hasPayment=>payment!=null||status?.reference!=null||uncertain;
  int get step{
    if(status?.sellingActive==true)return 3;
    if(hasPayment)return 2;
    if(status?.billingRequired==true)return 0;
    return 1;
  }
  Future<void> _load({bool verify=false}) async {
    final s=await widget.client.sellingStatus();
    if(!mounted)return;
    final ref=s.reference??payment?.reference;
    setState((){
      status=s;
      if(!s.billingRequired){requested=false;email.clear();code.clear();}
      if(payment!=null&&ref!=payment!.reference)payment=null;
      if(ref!=null)uncertain=false;
      consent=false;
    });
    if(ref!=null){
      final p=await widget.client.readSelling(ref,verify:verify&&!s.sellingActive);
      final updated=verify?await widget.client.sellingStatus():s;
      if(mounted)setState((){status=updated;payment=p;});
    }
  }
  Future<void> _run(Future<void> Function() action)async{
    if(!mounted||busy)return;
    setState((){busy=true;message=null;});
    try{await action();}
    on NativeOwnerUnavailable catch(e){if(mounted)setState(()=>message=switch(e.status){
      400=>'Check the information entered and try again.',
      401=>'Please sign in again.',
      409=>'Your billing details or payment need review. Do not start another payment.',
      _=>'Selling is temporarily unavailable. Your free listing is not affected.',
    });}
    catch(_){if(mounted)setState(()=>message='Selling is temporarily unavailable. Your free listing is not affected.');}
    finally{
      if(mounted){
        setState(()=>busy=false);
        if(checkOnIdle){checkOnIdle=false;unawaited(_verifyExisting());}
      }
    }
  }
  Future<void> _refresh({bool verify=false})=>_run(()=>_load(verify:verify));
  Future<void> _verifyExisting()=>_run(()async{
    // The reference came from the authenticated owner endpoint, never the URL.
    // Verify it before touching billing inputs or rebuilding the wizard.
    final reference=payment?.reference??status?.reference;
    if(reference==null){await _load(verify:true);return;}
    if(status?.sellingActive==true)return;
    final verified=await widget.client.readSelling(reference,verify:true);
    final updated=await widget.client.sellingStatus();
    if(mounted)setState((){payment=verified;status=updated;uncertain=false;consent=false;});
  });
  Future<void> _open(Uri uri,{bool forPayment=false})async{
    if(forPayment)checkOnReturn=true;
    final opened=await (widget.openCheckout?.call(uri)??launchUrl(uri,mode:LaunchMode.externalApplication));
    if(!opened){if(forPayment)checkOnReturn=false;throw const NativeOwnerUnavailable(503);}
  }
  bool _socialAvailable(String provider)=>status?.billingSocialProviders.contains(provider)==true&&
    (widget.billingIdentity!=null||nativeBillingProviderAvailable(provider));
  Future<void> _connect(String provider)=>_run(()async{
    final nonce=await widget.client.beginBillingSocial(provider);
    final token=await (widget.billingIdentity??requestNativeBillingIdentity)(provider,nonce);
    if(token==null)return;
    try{await widget.client.confirmBillingSocial(provider,nonce,token);}
    on NativeOwnerUnavailable catch(e){
      if(e.status==403){if(mounted)setState(()=>message='This account could not supply a supported verified billing email. Try another account or verify an email manually.');return;}
      rethrow;
    }
    await _load();
    if(mounted&&status?.billingRequired==true)setState(()=>message='Billing verification is still pending. Refresh to confirm.');
  });
  Future<void> _begin()=>_run(()async{
    FocusManager.instance.primaryFocus?.unfocus();
    await widget.client.beginBillingEmail(email.text);
    if(mounted)setState(()=>requested=true);
  });
  Future<void> _confirm()=>_run(()async{
    FocusManager.instance.primaryFocus?.unfocus();
    final proof=code.text;code.clear();
    await widget.client.confirmBillingEmail(proof);
    await _load();
    if(mounted&&status?.billingRequired==true)setState(()=>message='Verification is still pending. Refresh to confirm.');
  });
  Future<void> _checkout() async{
    if(busy||hasPayment||status?.available!=true||status?.billingRequired!=false||!consent)return;
    await _run(()async{
      // An uncertain response must not automatically initiate another charge.
      setState(()=>uncertain=true);
      final p=await widget.client.startSelling(recurringConsent:consent);
      if(!mounted)return;
      setState((){payment=p;uncertain=false;consent=false;});
      if(p.checkout!=null){await _open(p.checkout!,forPayment:true);}else{await _load();}
    });
  }
  static const labels=['Billing email','Review plan','Payment','Ready to sell'];
  Widget _progress(int current)=>Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    Text('Step ${current+1} of 4 · ${labels[current]}',style:const TextStyle(fontWeight:FontWeight.w700,color:TeyzaDesign.forest)),
    const SizedBox(height:10),
    ClipRRect(borderRadius:BorderRadius.circular(8),child:LinearProgressIndicator(value:(current+1)/4,minHeight:7,backgroundColor:TeyzaDesign.border)),
    const SizedBox(height:14),
    Row(children:[for(var i=0;i<labels.length;i++)Expanded(child:Semantics(
      label:'${labels[i]}: ${i<current?'completed':i==current?'current':'upcoming'}',
      child:Column(children:[
        CircleAvatar(radius:15,backgroundColor:i<=current?TeyzaDesign.forest:TeyzaDesign.border,
          child:i<current?const Icon(Icons.check,color:Colors.white,size:17):Text('${i+1}',style:TextStyle(color:i==current?Colors.white:TeyzaDesign.muted,fontSize:12,fontWeight:FontWeight.w700))),
        const SizedBox(height:5),
        Text(labels[i],textAlign:TextAlign.center,maxLines:2,style:TextStyle(color:i==current?TeyzaDesign.ink:TeyzaDesign.muted,fontSize:10,fontWeight:i==current?FontWeight.w700:FontWeight.w400)),
      ]),
    ))]),
  ]);
  Widget _panel(IconData icon,String title,String subtitle,List<Widget> children)=>Container(
    key:ValueKey('selling-step-$step-$requested-$manual'),
    child:Material(color:Colors.white,shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(24),side:const BorderSide(color:TeyzaDesign.border)),
    child:Padding(padding:const EdgeInsets.all(20),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      Align(alignment:Alignment.centerLeft,child:Container(width:50,height:50,decoration:BoxDecoration(color:TeyzaDesign.softMint,borderRadius:BorderRadius.circular(15)),child:Icon(icon,color:TeyzaDesign.forest,size:27))),
      const SizedBox(height:14),Text(title,style:Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height:8),Text(subtitle,style:const TextStyle(color:TeyzaDesign.muted)),
      if(children.isNotEmpty)const SizedBox(height:20),...children,
    ]))),
  );
  Widget _content(NativeSellingStatus s){
    if(!s.freeListing)return _panel(Icons.info_outline,'Business approval required','Your selling subscription can only be activated once the free listing is approved.',[]);
    switch(step){
      case 0:
        final google=_socialAvailable('google'),apple=_socialAvailable('apple');
        if(!manual&&!requested&&(google||apple))return _panel(Icons.shield_outlined,'Connect a billing account','Use Google or Apple to provide a verified receipt email. Your Teyza phone-number login stays unchanged.',[
          if(google)OutlinedButton.icon(key:const ValueKey('billing-google'),onPressed:busy?null:()=>_connect('google'),icon:const Icon(Icons.account_circle_outlined),label:const Text('Continue with Google')),
          if(apple)OutlinedButton.icon(key:const ValueKey('billing-apple'),onPressed:busy?null:()=>_connect('apple'),icon:const Icon(Icons.apple),label:const Text('Continue with Apple')),
          const SizedBox(height:8),
          TextButton(onPressed:busy?null:()=>setState(()=>manual=true),child:const Text('Use a different email instead')),
        ]);
        if(requested)return _panel(Icons.mark_email_read_outlined,'Verify your email','Open your billing email and paste the private verification token sent to you.',[
          TextField(controller:code,enabled:!busy,obscureText:true,autocorrect:false,enableSuggestions:false,decoration:const InputDecoration(labelText:'Private billing verification token')),
          const SizedBox(height:14),FilledButton(key:const ValueKey('confirm-billing-verification'),onPressed:busy?null:_confirm,child:const Text('Verify and continue')),
          TextButton(onPressed:busy?null:()=>setState((){requested=false;code.clear();}),child:const Text('Change email')),
        ]);
        return _panel(Icons.mail_outline,'Add your billing email','Paystack requires an email for receipts. Your Teyza phone-number login stays unchanged.',[
          TextField(controller:email,enabled:!busy,keyboardType:TextInputType.emailAddress,autofillHints:const [AutofillHints.email],decoration:const InputDecoration(labelText:'Payment receipt email')),
          const SizedBox(height:14),FilledButton(key:const ValueKey('send-billing-verification'),onPressed:busy?null:_begin,child:const Text('Send verification')),
          if(google||apple)TextButton(onPressed:busy?null:()=>setState(()=>manual=false),child:const Text('Connect Google or Apple instead')),
        ]);
      case 1:return _panel(Icons.shopping_bag_outlined,'Review your selling plan','Your business listing costs R0. Activate selling if you want to publish products and receive orders.',[
        const ListTile(contentPadding:EdgeInsets.zero,leading:Icon(Icons.check_circle_outline),title:Text('Business listing'),trailing:Text('Free')),
        const Divider(),
        const ListTile(contentPadding:EdgeInsets.zero,leading:Icon(Icons.shopping_bag_outlined),title:Text('Selling subscription'),subtitle:Text('7-day free trial, then R99 monthly'),trailing:Text('R99')),
        const Text('R99 from the trial end date, cancel anytime.'),
        if(s.available)...[
          CheckboxListTile(key:const ValueKey('selling-recurring-consent'),contentPadding:EdgeInsets.zero,value:consent,onChanged:busy?null:(v)=>setState(()=>consent=v==true),title:const Text('I agree to the 7-day trial and R99 monthly after that, until cancelled.')),
          FilledButton(key:const ValueKey('selling-start-checkout'),onPressed:busy||!consent?null:_checkout,child:const Text('Start 7-day trial')),
        ]else const Text('Payment setup is awaiting review. Refresh after Teyza clears your account.'),
      ]);
      case 2:
        final p=payment;
        return _panel(Icons.lock_outline,'Complete secure payment',
          p?.state=='paid'?'Payment verified. Waiting for selling access to be activated.':
          p?.state=='pending'?'Finish payment in Paystack, then return to Teyza. We will check your payment automatically.':
          'Your payment is being checked or requires review. Do not create a second payment.',[
          if(p?.checkout!=null)FilledButton(key:const ValueKey('selling-resume-checkout'),onPressed:busy?null:()=>_run(()=>_open(p!.checkout!,forPayment:true)),child:const Text('Resume existing checkout')),
          const SizedBox(height:8),OutlinedButton(key:const ValueKey('selling-check-payment'),onPressed:busy?null:()=>_refresh(verify:true),child:const Text('Check payment status')),
          if(uncertain&&p==null)const Text('If your payment does not appear, contact Teyza before attempting another payment.'),
        ]);
      default:return _panel(Icons.verified_outlined,'You’re ready to sell!','Your selling trial or subscription is active. Manage products and orders from your business dashboard.',[
        if(payment?.trialEndsAt!=null)Text('Trial ends ${DateTime.fromMillisecondsSinceEpoch(payment!.trialEndsAt!,isUtc:true).add(const Duration(hours:2)).toString().substring(0,16)} SAST. R99 from that date, cancel anytime.'),
        FilledButton(onPressed:busy?null:()=>Navigator.of(context).pop(),child:const Text('Go to business dashboard')),
        if(payment?.trialState=='active')OutlinedButton(key:const ValueKey('selling-cancel-trial'),onPressed:busy?null:()=>_run(()=>widget.client.cancelSellingTrial(payment!.reference)),child:const Text('Cancel trial before the first charge')),
        if(payment?.manageAvailable==true)OutlinedButton(onPressed:busy?null:()=>_run(()async=>_open(await widget.client.manageSelling(payment!.reference))),child:const Text('Manage or cancel subscription')),
      ]);
    }
  }
  @override Widget build(BuildContext context){
    final s=status;
    return Scaffold(appBar:AppBar(title:const Text('Sell on Teyza')),
      body:SafeArea(child:ListView(padding:const EdgeInsets.fromLTRB(18,10,18,24),children:[
        TeyzaBrandPanel(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          const Icon(Icons.shopping_bag_outlined,color:Colors.white,size:27),const SizedBox(height:8),
          Text('R99 / month',style:Theme.of(context).textTheme.headlineMedium?.copyWith(color:Colors.white,fontWeight:FontWeight.w800)),
          const Text('Optional selling. Your approved listing remains free.',style:TextStyle(color:Colors.white)),
        ])),
        const SizedBox(height:20),
        if(s?.freeListing==true)...[_progress(step),const SizedBox(height:18)],
        if(busy)const Padding(padding:EdgeInsets.only(bottom:12),child:LinearProgressIndicator()),
        if(message!=null)Padding(padding:const EdgeInsets.only(bottom:12),child:Text(message!,style:const TextStyle(color:TeyzaDesign.ink))),
        if(s!=null)AnimatedSwitcher(duration:const Duration(milliseconds:220),child:_content(s)),
        const SizedBox(height:12),
        if(step!=2||s==null)TextButton(onPressed:busy?null:()=>_refresh(),child:const Text('Refresh status')),
      ])));
  }
}

