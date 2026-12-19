import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'native_agent_owner.dart';

class NativeAgentSellingPage extends StatefulWidget {
  final NativeOwnerClient client;
  const NativeAgentSellingPage({super.key,required this.client});
  @override State<NativeAgentSellingPage> createState()=>_NativeAgentSellingPageState();
}
class _NativeAgentSellingPageState extends State<NativeAgentSellingPage>{
  final email=TextEditingController(),code=TextEditingController();
  NativeSellingStatus? status;
  NativeSellingPayment? payment;
  bool busy=true,requested=false,consent=false;
  String? message;
  @override void initState(){super.initState();_refresh();}
  @override void dispose(){email.dispose();code.dispose();super.dispose();}
  Future<void> _load({bool verify=false}) async {
    final s=await widget.client.sellingStatus();
    final p=s.reference==null?null:await widget.client.readSelling(s.reference!,verify:verify);
    final updated=verify?await widget.client.sellingStatus():s;
    if(mounted)setState((){status=updated;payment=p;});
  }
  Future<void> _run(Future<void> Function() action)async{
    if(!mounted)return;
    setState((){busy=true;message=null;});
    try{await action();}
    on NativeOwnerUnavailable catch(e){if(mounted)setState(()=>message=e.status==401?'Please sign in again.':e.status==409?'Teyza needs to review your billing details or payment. No second payment should be attempted.':'Selling is temporarily unavailable. Your free listing is not affected.');}
    catch(_){if(mounted)setState(()=>message='Selling is temporarily unavailable. Your free listing is not affected.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  Future<void> _refresh()=>_run(()=>_load());
  Future<void> _open(Uri uri)async{
    if(!await launchUrl(uri,mode:LaunchMode.externalApplication))throw const NativeOwnerUnavailable(503);
  }
  Future<void> _begin()=>_run(()async{
    await widget.client.beginBillingEmail(email.text);
    if(mounted)setState((){requested=true;message='Check your email for the private billing verification code.';});
  });
  Future<void> _confirm()=>_run(()async{
    final proof=code.text;code.clear();
    await widget.client.confirmBillingEmail(proof);
    if(mounted)setState((){requested=false;email.clear();});
    await _load();
  });
  Future<void> _checkout()=>_run(()async{
    final p=await widget.client.startSelling(recurringConsent:consent);
    if(mounted)setState((){payment=p;consent=false;});
    if(p.checkout!=null){await _open(p.checkout!);}
    await _load();
  });
  @override Widget build(BuildContext context){
    final s=status,p=payment;
    return Scaffold(appBar:AppBar(title:const Text('Sell on Teyza')),body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
      Text('R99 / month',style:Theme.of(context).textTheme.headlineMedium),
      const Text('Optional selling subscription. Your approved business listing remains free whether or not you subscribe.'),
      const SizedBox(height:12),
      if(busy)const LinearProgressIndicator(),
      if(message!=null)Padding(padding:const EdgeInsets.symmetric(vertical:12),child:Text(message!)),
      if(s!=null)...[
        Text(s.freeListing?'Free business listing active':'Business listing not yet approved'),
        if(s.sellingActive)const Text('Your selling subscription is active.'),
        if(s.freeListing&&s.billingRequired&&p==null)...[
          const SizedBox(height:16),
          TextField(controller:email,enabled:!busy&&!requested,keyboardType:TextInputType.emailAddress,decoration:const InputDecoration(labelText:'Billing email')),
          if(!requested)FilledButton(onPressed:busy?null:_begin,child:const Text('Verify billing email')),
          if(requested)...[
            TextField(controller:code,enabled:!busy,obscureText:true,autocorrect:false,enableSuggestions:false,decoration:const InputDecoration(labelText:'Private email verification code')),
            FilledButton(onPressed:busy?null:_confirm,child:const Text('Confirm billing email')),
            TextButton(onPressed:busy?null:()=>setState((){requested=false;code.clear();}),child:const Text('Change email')),
          ]
        ],
        if(s.freeListing&&!s.billingRequired&&!s.sellingActive&&p==null)...[
          if(s.available)...[
            CheckboxListTile(value:consent,onChanged:busy?null:(v)=>setState(()=>consent=v==true),title:const Text('I agree to R99 now and R99 monthly until cancelled.')),
            FilledButton(onPressed:busy||!consent?null:_checkout,child:const Text('Continue to secure Paystack checkout')),
          ]else const Text('Billing history is awaiting review. Refresh after Teyza clears your account.'),
        ],
        if(p!=null)...[
          const SizedBox(height:12),
          Text(p.state=='paid'?'Payment verified':p.state=='pending'?'Payment awaiting confirmation':'Payment requires review'),
          if(p.checkout!=null)OutlinedButton(onPressed:busy?null:()=>_run(()=>_open(p.checkout!)),child:const Text('Resume existing checkout')),
          if(p.state=='pending')FilledButton(onPressed:busy?null:()=>_run(()=>_load(verify:true)),child:const Text('Check payment')),
          if(p.manageAvailable)OutlinedButton(onPressed:busy?null:()=>_run(()async=>_open(await widget.client.manageSelling(p.reference))),child:const Text('Manage or cancel subscription')),
        ],
      ],
      OutlinedButton(onPressed:busy?null:_refresh,child:const Text('Refresh status')),
    ])));
  }
}
