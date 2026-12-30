import 'package:flutter/material.dart';
import 'community_checks.dart';

const _green=Color(0xff004b3c),_ink=Color(0xff123e35),_mint=Color(0xffe0f3e9),_gold=Color(0xffffce78);
class TrustEntry extends StatelessWidget {
  final String role;
  const TrustEntry(this.role,{super.key});
  @override
  Widget build(BuildContext context)=>Card(
    color:_mint,elevation:0,margin:const EdgeInsets.only(bottom:12),
    shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(20)),
    child:ListTile(
      key:ValueKey('join-$role'),
      leading:const Icon(Icons.shield_outlined,color:_green),
      title:Text('Sign up as a $role',style:const TextStyle(color:_ink,fontWeight:FontWeight.w800)),
      subtitle:Text(role=='borrower'?'4 checks · Identity and address':'5 checks · Identity, address and bank'),
      trailing:const Icon(Icons.chevron_right,color:_green),
      onTap:()=>Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>TrustPage(role)))));
}

typedef _Info=({IconData icon,String title,String help,String sample,String failure,String action});
const _info=<Step186,_Info>{
  Step186.face:(icon:Icons.face_retouching_natural,title:'Scan your face',help:'Look straight ahead in good light. A live scan checks that a real person is present.',sample:'Live face · Demo profile',failure:'We could not confirm liveness. Try again with even lighting.',action:'Try face scan'),
  Step186.id:(icon:Icons.badge_outlined,title:'Match your ID',help:'Use a valid photo ID. Your face must match the portrait on the document.',sample:'Demo Owner · Photo ID',failure:'The ID photo does not match the scan. Check the document or retake the scan.',action:'Match photo ID'),
  Step186.address:(icon:Icons.home_outlined,title:'Confirm your address',help:'Use proof of address issued within 90 days. The name must match your ID.',sample:'Demo Owner · Durban · 18 days old',failure:'The name on this document differs from the ID. Try a recent proof in your name.',action:'Check address'),
  Step186.gps:(icon:Icons.my_location_rounded,title:'Check your location',help:'At the address on your document, allow a precise location check. Your exact address stays off the public map.',sample:'24 m from sample address · ±10 m',failure:'Location is too far from the address. Retry from the property with precise GPS.',action:'Match location'),
  Step186.bank:(icon:Icons.account_balance_outlined,title:'Verify your bank account',help:'Use an account in your own name to receive payouts. The bank must confirm the holder matches your ID.',sample:'Demo Bank · •••• 0186 · Demo Owner',failure:'Account holder does not match the ID. Use an account in your name.',action:'Check account holder'),
};

class TrustPage extends StatefulWidget {
  final String role;
  const TrustPage(this.role,{super.key});
  @override State<TrustPage> createState()=>_TrustPageState();
}
class _TrustPageState extends State<TrustPage>{
  late final steps=stepsFor(widget.role);
  final done=<Step186>{};
  int index=0;
  bool failed=false,consent=false,checking=false;
  bool get complete=>index==steps.length;
  void back(){
    if(index==0){Navigator.pop(context);return;}
    setState((){index--;done.removeAll(steps.skip(index));failed=false;});
  }
  Future<void> check(bool mismatch)async{
    if(!consent||checking||complete)return;
    final step=steps[index];
    setState((){checking=true;failed=false;});
    if(!MediaQuery.disableAnimationsOf(context))await Future<void>.delayed(const Duration(milliseconds:480));
    if(!mounted)return;
    final attempt={...done,step};
    final problem=example186(attempt,mismatch?step:null).firstIssue(widget.role);
    setState((){
      checking=false;
      if(problem!=null&&steps.indexOf(problem)<=index){
        index=steps.indexOf(problem);done.removeAll(steps.skip(index));failed=true;
      }else{done.add(step);index++;}
    });
  }
  @override Widget build(BuildContext context){
    final duration=MediaQuery.disableAnimationsOf(context)?Duration.zero:const Duration(milliseconds:320);
    final info=complete?null:_info[steps[index]]!;
    final n=complete?steps.length:index+1;
    return Scaffold(backgroundColor:const Color(0xfff4f8f6),
      appBar:AppBar(backgroundColor:const Color(0xfff4f8f6),title:Text('Teyza · ${widget.role}'),
        leading:IconButton(tooltip:'Back',onPressed:checking?null:back,icon:const Icon(Icons.arrow_back)),
        actions:[IconButton(tooltip:'Close',onPressed:()=>Navigator.pop(context),icon:const Icon(Icons.close))]),
      body:SafeArea(child:SingleChildScrollView(padding:const EdgeInsets.fromLTRB(20,6,20,24),child:Center(
        child:ConstrainedBox(constraints:const BoxConstraints(maxWidth:480),child:Column(
          crossAxisAlignment:CrossAxisAlignment.stretch,children:[
          Row(children:[const Expanded(child:Text('SIGNUP PREVIEW',style:TextStyle(fontSize:12,color:_green,letterSpacing:1.5,fontWeight:FontWeight.w800))),
            Text(complete?'Complete':'Step $n of ${steps.length}',style:const TextStyle(color:_ink))]),
          const SizedBox(height:12),
          Row(children:[for(int i=0;i<steps.length;i++)Expanded(child:AnimatedContainer(
            duration:duration,height:5,margin:const EdgeInsets.symmetric(horizontal:2),
            decoration:BoxDecoration(borderRadius:BorderRadius.circular(5),color:i<index?_green:i==index?_gold:const Color(0xffd6e4dd))))]),
          const SizedBox(height:18),
          AnimatedSwitcher(duration:duration,switchInCurve:Curves.easeOutCubic,
            transitionBuilder:(child,a)=>FadeTransition(opacity:a,child:SlideTransition(
              position:Tween<Offset>(begin:const Offset(.06,0),end:Offset.zero).animate(a),child:child)),
            child:Container(key:ValueKey(index),width:double.infinity,padding:const EdgeInsets.all(22),
              decoration:BoxDecoration(borderRadius:BorderRadius.circular(26),
                gradient:const LinearGradient(colors:[_green,Color(0xff12765a)],begin:Alignment.topLeft,end:Alignment.bottomRight)),
              child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
                SizedBox(height:72,width:72,child:Stack(alignment:Alignment.center,children:[
                  if(checking&&duration!=Duration.zero)const SizedBox.square(dimension:68,child:CircularProgressIndicator(strokeWidth:2,color:_gold)),
                  Icon(info?.icon??Icons.check_circle_outline,size:54,color:_gold)])),
                const SizedBox(height:12),
                Semantics(liveRegion:true,child:Text(info?.title??'Demo checks passed',style:const TextStyle(fontSize:26,height:1.1,fontWeight:FontWeight.w800,color:Colors.white))),
                const SizedBox(height:10),
                Text(info?.help??'All sample details match. This preview does not activate an account or release funds.',style:const TextStyle(height:1.45,color:Colors.white)),
              ]))),
          const SizedBox(height:16),
          if(info!=null)...[
            Card(elevation:0,color:Colors.white,child:ListTile(leading:const Icon(Icons.lock_outline,color:_green),
              title:Text(info.sample),subtitle:const Text('Sample data only'))),
            if(index==0)CheckboxListTile(contentPadding:EdgeInsets.zero,value:consent,onChanged:checking?null:(v)=>setState(()=>consent=v==true),
              title:const Text('Use a fictional profile'),subtitle:const Text('No real scan, ID, GPS or bank details collected.')),
            if(failed)Semantics(liveRegion:true,child:Padding(padding:const EdgeInsets.symmetric(vertical:10),
              child:Text(info.failure,style:const TextStyle(color:Color(0xff9b3222),fontWeight:FontWeight.w600)))),
            const SizedBox(height:10),
            FilledButton(key:const ValueKey('verify-next'),style:FilledButton.styleFrom(backgroundColor:_green,minimumSize:const Size.fromHeight(54)),
              onPressed:checking||!consent?null:()=>check(false),child:Text(checking?'Checking…':failed?'Try again':info.action)),
            TextButton(key:const ValueKey('verify-mismatch'),onPressed:checking||!consent?null:()=>check(true),child:const Text('Test a mismatch')),
          ]else...[
            for(final step in steps)ListTile(leading:const Icon(Icons.check_circle,color:_green),title:Text(_info[step]!.title)),
            FilledButton(onPressed:()=>Navigator.pop(context),child:const Text('Done')),
          ],
          const Text('Preview only · No live verification or payment',textAlign:TextAlign.center,style:TextStyle(fontSize:12,color:Color(0xff546b62))),
        ]))))));
  }
}
