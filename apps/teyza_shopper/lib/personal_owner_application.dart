import 'package:flutter/material.dart';
import 'shopper_auth.dart';
import 'teyza_mobile_api.dart';
import 'seller_firestore.dart';
import 'seller_registration.dart';
import 'seller_onboarding.dart';
import 'registration_options.dart';

/// Deliberately uses a restricted, self-only server action. The NBC staff
/// identity is never changed and the ordinary seller workspace is not opened.
class PersonalOwnerApi extends TeyzaMobileApi {
  final TeyzaMobileApi delegate;
  PersonalOwnerApi(this.delegate):super(delegate.session);
  @override Future<Map<String,dynamic>> call(String action,[Map<String,dynamic> data=const {}]) =>
      delegate.call('personal_owner_application',{'operation':action,'input':data});
}
class PersonalOwnerApplicationPage extends StatefulWidget {
  final ShopperSession session;
  final TeyzaMobileApi api;
  final String? initialGooglePlaceId;
  final VoidCallback onAccounts;
  const PersonalOwnerApplicationPage({super.key,required this.session,required this.api,required this.onAccounts,this.initialGooglePlaceId});
  @override State<PersonalOwnerApplicationPage> createState()=>_PersonalOwnerApplicationState();
}
class _PersonalOwnerApplicationState extends State<PersonalOwnerApplicationPage>{
  late final String? uid=widget.session.userId;
  late final PersonalOwnerApi personal=PersonalOwnerApi(widget.api);
  SellerShop? shop;
  bool loading=true,available=false,opening=false;
  String? error;
  Map<String,dynamic> progress={};
  @override void initState(){super.initState();widget.session.addListener(accountChanged);load();}
  void accountChanged(){if(mounted&&widget.session.userId!=uid)setState((){available=false;shop=null;progress={};error='Your account changed. Return to accounts.';});}
  @override void dispose(){widget.session.removeListener(accountChanged);super.dispose();}
  bool get current=>mounted&&uid!=null&&widget.session.userId==uid;
  Future<void> load() async {
    if(!current)return;
    setState((){loading=true;available=false;error=null;});
    try{
      final result=await widget.api.call('account_directory_read');
      if(!current)return;
      final raw=result['sellerAccount'];
      if(result['schema']!=1||result['uid']!=uid||result['staffApplicationOnly']!=true||
         !result.containsKey('sellerAccount')||(raw!=null&&(raw is! Map||raw['uid']!=uid||result['sellerUsable']!=true))||
         result['canApplySeller']!=(raw==null))throw StateError('Your personal business account could not be checked.');
      final record=raw is Map?SellerShop.fromFields(Map<String,dynamic>.from(raw)):null;
      final state=record==null?<String,dynamic>{}:await personal.call('seller_onboarding');
      if(!current)return;
      setState((){shop=record;progress=state;available=true;});
    }catch(_){if(current)setState(()=>error='Your personal business application could not be checked. Retry or return to accounts.');}
    finally{if(current)setState(()=>loading=false);}
  }
  Future<void> register(String role,String? category) async{
    if(!current||!available||opening||shop!=null||role!='seller'||category==null)return;
    setState(()=>opening=true);
    widget.session.requestedSellerCategory=category;
    try{await Navigator.push(context,MaterialPageRoute(builder:(_)=>SellerRegistrationPage(session:widget.session,api:personal,initialGooglePlaceId:widget.initialGooglePlaceId)));}
    finally{if(current){setState(()=>opening=false);await load();}}
  }
  Future<void> verify() async{
    final account=shop;if(account==null||!current||opening)return;
    setState(()=>opening=true);
    try{await Navigator.push(context,MaterialPageRoute(builder:(_)=>SellerOnboardingPage(session:widget.session,shop:account,api:personal)));}
    finally{if(current){setState(()=>opening=false);await load();}}
  }
  @override Widget build(BuildContext context){
    final review=progress['registrationProgress'];
    final status=review is Map?review['status']:null;
    return Scaffold(appBar:AppBar(title:const Text('My business application'),leading:IconButton(tooltip:'Back to accounts',onPressed:opening?null:widget.onAccounts,icon:const Icon(Icons.arrow_back))),
      body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
        const Text('Your own business',style:TextStyle(fontSize:26,fontWeight:FontWeight.w800)),
        const SizedBox(height:8),
        const Text('Register or track your personal business using this login. Your NBC work account remains separate. Teyza Admin independently reviews every business application.'),
        if(loading)const Padding(padding:EdgeInsets.all(16),child:LinearProgressIndicator()),
        if(error!=null)...[Text(error!),TextButton(onPressed:loading?null:load,child:const Text('Retry'))],
        if(available&&!loading&&shop==null)...[
          if(widget.session.requestedSellerCategory!=null)FilledButton(onPressed:opening?null:()=>register('seller',widget.session.requestedSellerCategory),child:const Text('Continue with selected business type')),
          TeyzaRegistrationOptions(businessOnly:true,onBack:widget.onAccounts,onSelected:register,onBusinessTypeSelected:(type)=>widget.session.requestedBusinessType=type),
        ],
        if(available&&!loading&&shop!=null)...[
          const SizedBox(height:16),
          Card(child:ListTile(leading:const Icon(Icons.storefront_outlined),title:Text(shop!.name),subtitle:Text(shop!.isLive?'Business is live':status=='pending_review'?'Awaiting Admin approval':status=='needs_correction'?'Application needs correction':shop!.approvalStatus=='approved'?'Business approved':'Complete verification'))),
          FilledButton(onPressed:opening?null:verify,child:Text(status=='approved'||status=='pending_review'?'View verification status':'Continue verification')),
          TextButton(onPressed:opening?null:load,child:const Text('Refresh application status')),
          const Text('Selling, catalogue and paid advertising tools are not enabled by this application or by your NBC role.'),
        ],
        const SizedBox(height:12),
        TextButton(onPressed:opening?null:widget.onAccounts,child:const Text('Switch account')),
        TextButton(onPressed:opening?null:widget.session.signOut,child:const Text('Sign out')),
      ])));
  }
}
