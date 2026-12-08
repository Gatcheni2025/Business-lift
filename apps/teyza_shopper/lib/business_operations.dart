import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'shopper_auth.dart';
import 'shopper_design.dart';
import 'order_tracking.dart';

const ownerOperationsUrl='https://teyza.co.za/api/registration/v1/public-evidence/owner-operations';
const operationBooleanKeys=['cashAccepted','onlinePaymentRequested','pickupEnabled','deliveryEnabled',
  'orderEmails','orderAlerts','chatAlerts','popupAlerts'];
const operationReadinessKeys=['orders','chat','supportChat','cash','onlinePayments','delivery','orderEmail','push'];
bool validBusinessPreferences(Object? value){
  if(value is! Map || ![10,12].contains(value.length) || !operationBooleanKeys.every((k)=>value[k] is bool))return false;
  if(value.length==12&&(value['publishCall'] is! bool||value['publishWhatsApp'] is! bool))return false;
  final fee=value['deliveryFeeCents'],radius=value['deliveryRadiusKm'];
  if(fee is! int||radius is! int||fee<0||fee>100000)return false;
  return value['deliveryEnabled']==true?radius>=1&&radius<=100:radius==0&&fee==0;
}
class BusinessOperationsSnapshot {
  final String registrationId;
  final int revision;
  final Map<String,dynamic> preferences;
  const BusinessOperationsSnapshot(this.registrationId,this.revision,this.preferences);
  static BusinessOperationsSnapshot parse(Object? data,String expectedRegistrationId){
    if(data is! Map||data.length!=5||data['schema']!=1||data['registrationId']!=expectedRegistrationId||
      data['revision'] is! int||(data['revision'] as int)<0||(data['revision'] as int)>1000000000||
      !validBusinessPreferences(data['preferences']))throw const FormatException('Unverified operation settings');
    final readiness=data['readiness'];
    // No service readiness or payment authorization is created by this API.
    if(readiness is! Map||readiness.length!=operationReadinessKeys.length||
      !operationReadinessKeys.every((k)=>readiness[k]==false))throw const FormatException('Unverified readiness');
    return BusinessOperationsSnapshot(expectedRegistrationId,data['revision'] as int,
      Map<String,dynamic>.unmodifiable(Map<String,dynamic>.from(data['preferences'] as Map)));
  }
}
class BusinessOperationsException implements Exception {
  final String reference;
  const BusinessOperationsException(this.reference);
}
class BusinessOperationsApi {
  final ShopperSession session;
  final String registrationId;
  final http.Client? client;
  BusinessOperationsApi(this.session,this.registrationId,{this.client});
  Future<BusinessOperationsSnapshot> read()=>_call();
  Future<BusinessOperationsSnapshot> save(int revision,Map<String,dynamic> preferences){
    if(!validBusinessPreferences(preferences)||revision<0||revision>=1000000000)throw const FormatException('Invalid preferences');
    return _call({'revision':revision,'preferences':preferences});
  }
  Future<BusinessOperationsSnapshot> _call([Map<String,dynamic>? body])async{
    final uid=session.userId;
    bool valid()=>uid!=null&&session.userId==uid&&session.idToken!=null&&!session.anonymousShopper;
    if(!valid()||!RegExp(r'^[a-f0-9-]{36}$').hasMatch(registrationId))throw const BusinessOperationsException('OPS-SESSION');
    final c=client??http.Client();
    try{
      final token=await session.freshIdToken();
      if(!valid())throw const BusinessOperationsException('OPS-SESSION');
      final request=http.Request(body==null?'GET':'POST',Uri.parse(ownerOperationsUrl))
        ..followRedirects=false
        ..headers.addAll({'Accept':'application/json','Authorization':'Bearer $token',if(body==null||(body['preferences'] as Map).length==12)'X-Teyza-Operations-Version':'2'});
      if(body!=null){
        request.headers['Content-Type']='application/json';
        request.body=jsonEncode(body);
      }
      final response=await c.send(request).timeout(const Duration(seconds:12));
      final bytes=<int>[];
      await for(final part in response.stream.timeout(const Duration(seconds:8))){
        if(bytes.length+part.length>16384)throw const BusinessOperationsException('OPS-RESPONSE');
        bytes.addAll(part);
      }
      if(!valid())throw const BusinessOperationsException('OPS-SESSION');
      if(response.statusCode!=200)throw BusinessOperationsException('OPS-HTTP-'+response.statusCode.toString());
      final value=BusinessOperationsSnapshot.parse(jsonDecode(utf8.decode(bytes)),registrationId);
      if(body!=null&&(value.revision!=body['revision']+1||!operationPreferencesEqual(value.preferences,body['preferences'] as Map)))throw const BusinessOperationsException('OPS-RESPONSE');
      return value;
    }finally{if(client==null)c.close();}
  }
}
bool operationPreferencesEqual(Map a,Map b)=>a.length==b.length&&a.keys.every((k)=>b.containsKey(k)&&a[k]==b[k]);
enum BusinessOperationsSection { payments, delivery, notifications, contacts }

class BusinessOperationsPage extends StatefulWidget {
  final ShopperSession session;
  final String? registrationId;
  final BusinessOperationsSection section;
  final BusinessOperationsApi? api;
  const BusinessOperationsPage({super.key,required this.session,required this.registrationId,required this.section,this.api});
  @override State<BusinessOperationsPage> createState()=>_BusinessOperationsPageState();
}
class _BusinessOperationsPageState extends State<BusinessOperationsPage>{
  late final String? uid=widget.session.userId;
  final fee=TextEditingController(),radius=TextEditingController();
  BusinessOperationsSnapshot? baseline;
  Map<String,dynamic>? draft;
  bool loading=false,saving=false,invalidated=false;
  int generation=0;
  String? notice;
  bool get sameOwner=>!invalidated&&uid!=null&&widget.session.userId==uid&&widget.session.idToken!=null&&!widget.session.anonymousShopper;
  bool get busy=>loading||saving;
  BusinessOperationsApi get api=>widget.api??BusinessOperationsApi(widget.session,widget.registrationId??'');
  @override void initState(){
    super.initState();widget.session.addListener(changed);
    WidgetsBinding.instance.addPostFrameCallback((_){if(mounted)load();});
  }
  @override void dispose(){generation++;widget.session.removeListener(changed);fee.dispose();radius.dispose();super.dispose();}
  void changed(){
    if(mounted&&!sameOwner&&!invalidated)setState((){
      generation++;invalidated=true;baseline=null;draft=null;loading=false;saving=false;fee.clear();radius.clear();notice='Your account changed. Reopen the business workspace.';
    });
  }
  void accept(BusinessOperationsSnapshot value){
    baseline=value;draft=Map<String,dynamic>.from(value.preferences);
    fee.text=draft!['deliveryEnabled']==true?'37.00':'0.00';
    radius.text=(draft!['deliveryRadiusKm'] as int).toString();
  }
  String message(Object error){
    if(error is BusinessOperationsException&&error.reference=='OPS-HTTP-409')return 'Your settings changed elsewhere. Refresh before saving again. (OPS-HTTP-409)';
    return 'Could not verify your settings. Refresh and try again.'+(error is BusinessOperationsException?' ('+error.reference+')':'');
  }
  Future<void> load()async{
    if(busy||!sameOwner||widget.registrationId==null)return;
    final seq=++generation;
    setState((){loading=true;notice=null;baseline=null;draft=null;});
    try{
      final value=await api.read();
      if(mounted&&seq==generation&&sameOwner)setState(()=>accept(value));
    }catch(e){if(mounted&&seq==generation&&sameOwner)setState(()=>notice=message(e));}
    finally{if(mounted&&seq==generation)setState(()=>loading=false);}
  }
  void update(String key,bool value){
    if(draft==null||busy||!sameOwner)return;
    setState((){
      draft![key]=value;notice=null;
      if(key=='deliveryEnabled'){
        draft!['deliveryFeeCents']=value?localDeliveryFeeCents:0;draft!['deliveryRadiusKm']=value?5:0;
        fee.text=value?'37.00':'0.00';radius.text=value?'5':'0';
      }
    });
  }
  Future<void> save()async{
    if(busy||!sameOwner||baseline==null||draft==null)return;
    final value=Map<String,dynamic>.from(draft!);
    if(value['deliveryEnabled']==true){
      final d=radius.text.trim();
      if(!RegExp(r'^[0-9]{1,3}
      value['deliveryRadiusKm']=int.parse(d);
    }
    if(!validBusinessPreferences(value)){setState(()=>notice='Delivery radius must be 1-100 km. Local delivery costs R37.');return;}
    final seq=++generation;
    setState((){saving=true;notice=null;});
    try{
      final result=await api.save(baseline!.revision,value);
      if(mounted&&seq==generation&&sameOwner)setState((){accept(result);notice='Preferences saved to your verified business account. No service or payment was activated.';});
    }catch(e){if(mounted&&seq==generation&&sameOwner)setState(()=>notice=message(e));}
    finally{if(mounted&&seq==generation)setState(()=>saving=false);}
  }
  Widget toggle(String key,String title,String subtitle)=>SwitchListTile(
    key:ValueKey('ops-'+key),contentPadding:EdgeInsets.zero,title:Text(title),subtitle:Text(subtitle),
    value:draft![key]==true,onChanged:busy||!sameOwner?null:(v)=>update(key,v));
  List<Widget> content()=>switch(widget.section){
    BusinessOperationsSection.payments=>[
      const Text('Choose how customers can pay your business. Your public listing will show cash acceptance; online payments appear only after verified activation.'),
      toggle('cashAccepted','Accept cash','Show cash acceptance on your business listing.'),
      toggle('onlinePaymentRequested','Request online payments','Requires verified payment-provider and payout setup.'),
      const Text('Online payments are not active. These settings do not authorize charges, collect card details or connect a bank account.'),
    ],
    BusinessOperationsSection.delivery=>[
      const Text('Choose how customers will receive future orders.'),
      toggle('pickupEnabled','Customer collection','Customers collect at your business for free.'),
      toggle('deliveryEnabled','Offer local delivery','Fixed local delivery: R37.00. Set your service radius.'),
      if(draft!['deliveryEnabled']==true)...[
        TextField(key:const ValueKey('ops-fee'),controller:fee,readOnly:true,
          decoration:const InputDecoration(labelText:'Delivery fee (R)',helperText:'Fixed Teyza local delivery price')),
        const SizedBox(height:12),
        TextField(key:const ValueKey('ops-radius'),controller:radius,enabled:!busy,
          keyboardType:TextInputType.number,decoration:const InputDecoration(labelText:'Delivery radius (km)',helperText:'1–100 km')),
      ],
      const Text('Saved delivery preferences do not dispatch a courier. Checkout and delivery validation still require the merchant service.'),
    ],
    BusinessOperationsSection.contacts=>[
      const Text('Choose which verified business contact numbers may appear publicly. Your registration contact is private unless you turn on these options.'),
      if(draft!.containsKey('publishCall'))toggle('publishCall','Show call button','Publish your verified registration phone for customer calls.'),
      if(draft!.containsKey('publishWhatsApp'))toggle('publishWhatsApp','Show WhatsApp chat','Publish your verified WhatsApp number for customer enquiries.'),
      if(!draft!.containsKey('publishCall'))const Text('Public contact settings require the updated server.'),
      const Text('You may turn these options off at any time. WhatsApp chat opens WhatsApp, not an in-app conversation.'),
    ],
    BusinessOperationsSection.notifications=>[
      const Text('Your notification inbox will show verified order updates and customer messages when connected. No live events are available from this service yet.'),
      toggle('orderEmails','Email for each new order','Use your verified business registration email.'),
      toggle('orderAlerts','Order notifications','New orders and order status changes.'),
      toggle('chatAlerts','Customer message alerts','New enquiries and replies.'),
      toggle('popupAlerts','Phone pop-up notifications','Requires a connected push service and device permission.'),
      const Text('Preferences only. Order email and push delivery are not active yet.'),
    ],
  };
  String get title=>switch(widget.section){BusinessOperationsSection.payments=>'Get paid',BusinessOperationsSection.delivery=>'Delivery & collection',BusinessOperationsSection.notifications=>'Notifications',BusinessOperationsSection.contacts=>'Public contact details'};
  @override Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:Text(title),actions:[
    IconButton(tooltip:'Refresh settings',onPressed:busy||!sameOwner||widget.registrationId==null?null:load,icon:const Icon(Icons.refresh)),
  ]),body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
    if(busy)const LinearProgressIndicator(),
    if(!sameOwner||widget.registrationId==null)const Text('Verified business settings are unavailable. Reopen your approved business account after refreshing.'),
    if(sameOwner&&draft!=null)...[
      Container(padding:const EdgeInsets.all(16),decoration:BoxDecoration(color:TeyzaDesign.softMint,borderRadius:BorderRadius.circular(18)),
        child:const Text('Business preferences · separate from live selling and payment activation')),
      const SizedBox(height:12),...content(),const SizedBox(height:16),
      FilledButton(key:const ValueKey('ops-save'),onPressed:busy?null:save,child:const Text('Save preferences')),
    ],
    if(notice!=null)Padding(padding:const EdgeInsets.symmetric(vertical:12),child:Text(notice!)),
    if(!busy&&sameOwner&&widget.registrationId!=null&&draft==null)
      OutlinedButton(onPressed:load,child:const Text('Retry settings')),
  ])));
}
).hasMatch(d)){
        setState(()=>notice='Enter a valid delivery radius.');return;
      }
      value['deliveryFeeCents']=localDeliveryFeeCents;
      value['deliveryRadiusKm']=int.parse(d);
    }
    if(!validBusinessPreferences(value)){setState(()=>notice='Delivery radius must be 1–100 km and fee R0–R1,000.');return;}
    final seq=++generation;
    setState((){saving=true;notice=null;});
    try{
      final result=await api.save(baseline!.revision,value);
      if(mounted&&seq==generation&&sameOwner)setState((){accept(result);notice='Preferences saved to your verified business account. No service or payment was activated.';});
    }catch(e){if(mounted&&seq==generation&&sameOwner)setState(()=>notice=message(e));}
    finally{if(mounted&&seq==generation)setState(()=>saving=false);}
  }
  Widget toggle(String key,String title,String subtitle)=>SwitchListTile(
    key:ValueKey('ops-'+key),contentPadding:EdgeInsets.zero,title:Text(title),subtitle:Text(subtitle),
    value:draft![key]==true,onChanged:busy||!sameOwner?null:(v)=>update(key,v));
  List<Widget> content()=>switch(widget.section){
    BusinessOperationsSection.payments=>[
      const Text('Choose how customers can pay your business. Your public listing will show cash acceptance; online payments appear only after verified activation.'),
      toggle('cashAccepted','Accept cash','Show cash acceptance on your business listing.'),
      toggle('onlinePaymentRequested','Request online payments','Requires verified payment-provider and payout setup.'),
      const Text('Online payments are not active. These settings do not authorize charges, collect card details or connect a bank account.'),
    ],
    BusinessOperationsSection.delivery=>[
      const Text('Choose how customers will receive future orders.'),
      toggle('pickupEnabled','Customer collection','Customers collect at your business.'),
      toggle('deliveryEnabled','Offer local delivery','Set your own service radius and delivery fee.'),
      if(draft!['deliveryEnabled']==true)...[
        TextField(key:const ValueKey('ops-fee'),controller:fee,enabled:!busy,
          keyboardType:const TextInputType.numberWithOptions(decimal:true),decoration:const InputDecoration(labelText:'Delivery fee (R)',helperText:'R0–R1,000')),
        const SizedBox(height:12),
        TextField(key:const ValueKey('ops-radius'),controller:radius,enabled:!busy,
          keyboardType:TextInputType.number,decoration:const InputDecoration(labelText:'Delivery radius (km)',helperText:'1–100 km')),
      ],
      const Text('Saved delivery preferences do not dispatch a courier. Checkout and delivery validation still require the merchant service.'),
    ],
    BusinessOperationsSection.contacts=>[
      const Text('Choose which verified business contact numbers may appear publicly. Your registration contact is private unless you turn on these options.'),
      if(draft!.containsKey('publishCall'))toggle('publishCall','Show call button','Publish your verified registration phone for customer calls.'),
      if(draft!.containsKey('publishWhatsApp'))toggle('publishWhatsApp','Show WhatsApp chat','Publish your verified WhatsApp number for customer enquiries.'),
      if(!draft!.containsKey('publishCall'))const Text('Public contact settings require the updated server.'),
      const Text('You may turn these options off at any time. WhatsApp chat opens WhatsApp, not an in-app conversation.'),
    ],
    BusinessOperationsSection.notifications=>[
      const Text('Your notification inbox will show verified order updates and customer messages when connected. No live events are available from this service yet.'),
      toggle('orderEmails','Email for each new order','Use your verified business registration email.'),
      toggle('orderAlerts','Order notifications','New orders and order status changes.'),
      toggle('chatAlerts','Customer message alerts','New enquiries and replies.'),
      toggle('popupAlerts','Phone pop-up notifications','Requires a connected push service and device permission.'),
      const Text('Preferences only. Order email and push delivery are not active yet.'),
    ],
  };
  String get title=>switch(widget.section){BusinessOperationsSection.payments=>'Get paid',BusinessOperationsSection.delivery=>'Delivery & collection',BusinessOperationsSection.notifications=>'Notifications',BusinessOperationsSection.contacts=>'Public contact details'};
  @override Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:Text(title),actions:[
    IconButton(tooltip:'Refresh settings',onPressed:busy||!sameOwner||widget.registrationId==null?null:load,icon:const Icon(Icons.refresh)),
  ]),body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
    if(busy)const LinearProgressIndicator(),
    if(!sameOwner||widget.registrationId==null)const Text('Verified business settings are unavailable. Reopen your approved business account after refreshing.'),
    if(sameOwner&&draft!=null)...[
      Container(padding:const EdgeInsets.all(16),decoration:BoxDecoration(color:TeyzaDesign.softMint,borderRadius:BorderRadius.circular(18)),
        child:const Text('Business preferences · separate from live selling and payment activation')),
      const SizedBox(height:12),...content(),const SizedBox(height:16),
      FilledButton(key:const ValueKey('ops-save'),onPressed:busy?null:save,child:const Text('Save preferences')),
    ],
    if(notice!=null)Padding(padding:const EdgeInsets.symmetric(vertical:12),child:Text(notice!)),
    if(!busy&&sameOwner&&widget.registrationId!=null&&draft==null)
      OutlinedButton(onPressed:load,child:const Text('Retry settings')),
  ])));
}
