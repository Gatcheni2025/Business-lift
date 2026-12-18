import 'package:flutter/material.dart';
import 'shopper_auth.dart';

class AgentOwnerLogin extends StatefulWidget {
  final ShopperSession session;
  const AgentOwnerLogin({super.key,required this.session});
  @override
  State<AgentOwnerLogin> createState()=>_AgentOwnerLoginState();
}
class _AgentOwnerLoginState extends State<AgentOwnerLogin>{
  final mobile=TextEditingController(),secret=TextEditingController();
  bool otp=false,busy=false;
  String? challenge,error;
  @override
  void dispose(){mobile.dispose();secret.dispose();super.dispose();}
  Future<void> run() async {
    if(busy)return;
    setState((){busy=true;error=null;});
    try{
      if(otp&&challenge==null){
        final c=await widget.session.requestBusinessPhoneOtp(mobile.text);
        if(mounted)setState(()=>challenge=c);
      } else {
        final value=secret.text;secret.clear();
        if(otp){await widget.session.signInBusinessPhoneOtp(challenge!,value);}
        else {await widget.session.signInBusinessPhonePassword(mobile.text,value);}
        if(mounted&&widget.session.idToken!=null&&!widget.session.anonymousShopper)Navigator.of(context).pop(true);
      }
    }catch(_){if(mounted)setState(()=>error='Could not complete phone sign-in. Check your details and try again.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  @override
  Widget build(BuildContext context)=>AlertDialog(
    title:const Text('Business owner sign-in'),
    content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      SegmentedButton<bool>(segments:const [ButtonSegment(value:false,label:Text('Password')),ButtonSegment(value:true,label:Text('SMS code'))],selected:{otp},onSelectionChanged:busy?null:(v)=>setState((){otp=v.first;challenge=null;secret.clear();error=null;})),
      const SizedBox(height:12),
      TextField(controller:mobile,enabled:!busy&&challenge==null,keyboardType:TextInputType.phone,autofillHints:const [AutofillHints.telephoneNumber],decoration:const InputDecoration(labelText:'Mobile number',hintText:'071 234 5678')),
      if(!otp||challenge!=null)TextField(controller:secret,enabled:!busy,obscureText:!otp,keyboardType:otp?TextInputType.number:TextInputType.visiblePassword,autofillHints:otp?const [AutofillHints.oneTimeCode]:const [AutofillHints.password],decoration:InputDecoration(labelText:otp?'Six-digit SMS code':'Password')),
      if(otp&&challenge!=null)...[const SizedBox(height:8),const Text('If this number has a Teyza business account, an SMS code will be sent.'),TextButton(onPressed:busy?null:()=>setState((){challenge=null;secret.clear();}),child:const Text('Change mobile number'))],
      if(error!=null)Padding(padding:const EdgeInsets.only(top:8),child:Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error))),
      if(busy)const LinearProgressIndicator(),
    ])),
    actions:[TextButton(onPressed:busy?null:()=>Navigator.of(context).pop(false),child:const Text('Cancel')),FilledButton(onPressed:busy?null:run,child:Text(otp&&challenge==null?'Send SMS code':'Sign in'))],
  );
}
