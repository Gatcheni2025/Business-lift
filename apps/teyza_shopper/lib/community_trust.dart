import 'package:flutter/material.dart';

// Only the authenticated backend can decide. A successful SDK return is
// never evidence of approval. Leave null on the private offline build.
abstract interface class TrustService {
  Future<String> start(String role);
  Future<String> refresh();
  Future<void> cancel();
}
TrustService? Function()? newTrustSession;

class TrustEntry extends StatelessWidget {
  final String role;
  const TrustEntry(this.role,{super.key});
  @override
  Widget build(BuildContext context) => ListTile(
    contentPadding: EdgeInsets.zero,
    leading: const Icon(Icons.shield_outlined,color: Color(0xff006447)),
    title: Text('Verify as a $role'),
    subtitle: const Text('ID, proof of address, GPS and live face scan'),
    trailing: const Icon(Icons.chevron_right),
    onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => TrustPage(role,service:newTrustSession?.call()))),
  );
}

class TrustPage extends StatefulWidget {
  final String role;
  final TrustService? service;
  const TrustPage(this.role,{super.key,this.service});
  @override
  State<TrustPage> createState()=>_TrustPageState();
}
class _TrustPageState extends State<TrustPage> {
  bool consent=false,busy=false,started=false;
  String state='ready';
  static const messages={
    'ready':'Have your ID and a recent proof of address ready.',
    'pending':'Your checks are processing. Check again shortly.',
    'review':'We could not confirm every detail. Contact Teyza support for a review or an alternative check.',
    'location':'Try again at the address on your document with precise location enabled.',
    'address':'Use a recent document showing your full name and street address.',
    'approved':'Identity verified. Item checks and payout verification are separate.',
    'unavailable':'The check could not be confirmed. No access was granted.',
  };
  Future<void> run({bool cancel=false})async{
    if(busy||!consent)return;
    setState(()=>busy=true);
    String result='unavailable';
    try {
      final service=widget.service;
      if(cancel){
        await service?.cancel();
        result='ready';started=false;consent=false;
      }else if(service==null){
        result=await showDialog<String>(context:context,builder:(ctx)=>SimpleDialog(
          title:const Text('Simulate a face scan'),
          children:[
            const Padding(padding:EdgeInsets.all(16),child:Icon(Icons.face_retouching_natural,size:72,color:Color(0xff006447))),
            for(final e in const {'approved':'All checks match','review':'Face or ID mismatch','location':'GPS outside area','address':'Expired proof'}.entries)
              SimpleDialogOption(onPressed:()=>Navigator.pop(ctx,e.key),child:Text(e.value))
          ]))??'ready';
      }else{
        result=started?await service.refresh():await service.start(widget.role);
        started=true;
      }
    }catch(_){result='unavailable';}
    if(mounted)setState((){busy=false;state=messages.containsKey(result)?result:'unavailable';});
  }
  @override
  Widget build(BuildContext context){
    final preview=widget.service==null;
    return Scaffold(backgroundColor:Colors.white,appBar:AppBar(title:Text('Verify as a ${widget.role}')),
      body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
        Container(padding:const EdgeInsets.all(20),decoration:BoxDecoration(
          color:const Color(0xff004c38),borderRadius:BorderRadius.circular(20)),
          child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            const Icon(Icons.shield_outlined,color:Color(0xfff5ce80),size:34),
            const SizedBox(height:12),
            Text(preview?'Private preview':'Verify your identity',style:const TextStyle(color:Colors.white,fontSize:24,fontWeight:FontWeight.bold)),
            Text(preview?'Simulated results only. No camera, documents or location collected.':'Matching checks are approved automatically.',
              style:const TextStyle(color:Colors.white)),
          ])),
        const SizedBox(height:12),
        for(final step in const [
          (Icons.badge_outlined,'Photo ID','Use a clear, valid ID with your portrait.'),
          (Icons.home_outlined,'Proof of address','Use your ID name and a document issued within 90 days.'),
          (Icons.my_location,'Confirm your location','Stand at your home address and allow precise GPS.'),
          (Icons.face,'Live face scan','Face the camera in good light. Follow the prompts to match your live face to your ID.'),
        ]) ListTile(contentPadding:EdgeInsets.zero,leading:Icon(step.$1),title:Text(step.$2),subtitle:Text(step.$3)),
        if(widget.role=='lender')const Text('Vehicles, machinery and high-value items also need ownership, safety and insurance checks.'),
        CheckboxListTile(contentPadding:EdgeInsets.zero,value:consent,
          onChanged:busy||started?null:(v)=>setState((){consent=v==true;state='ready';}),
          title:Text(preview?'Use a fictional test profile':'I consent to Didit checking my ID, document, precise location and live face for this verification.')),
        Semantics(liveRegion:true,child:Text('${preview?"Demo · ":""}${messages[state]}')),
        const SizedBox(height:14),
        FilledButton(onPressed:busy||!consent||(!preview&&state=='approved')?null:()=>run(),
          child:Text(busy?'Checking…':preview?'Preview face scan':started?'Check status':'Start secure verification')),
        if(started)TextButton(onPressed:busy?null:()=>run(cancel:true),child:const Text('Cancel this check')),
        TextButton(onPressed:busy?null:()=>Navigator.pop(context),child:const Text('Back')),
      ])));
  }
}
