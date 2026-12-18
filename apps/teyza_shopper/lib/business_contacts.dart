import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_native_contact_picker/flutter_native_contact_picker.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:url_launcher/url_launcher.dart';
import 'shopper_auth.dart';
import 'verified_business_directory.dart';

/// Only deliberately selected contacts are stored, on this device and scoped
/// to the signed-in owner and business. No phone-book upload or bulk matching.
class BusinessContactsPage extends StatefulWidget {
  final ShopperSession session;
  final String registrationId;
  final VoidCallback publicSettings;
  const BusinessContactsPage({super.key,required this.session,
    required this.registrationId,required this.publicSettings});
  @override State<BusinessContactsPage> createState()=>_BusinessContactsPageState();
}
class _BusinessContactsPageState extends State<BusinessContactsPage>{
  static const storage=FlutterSecureStorage();
  late final uid=widget.session.userId;
  late final key='teyza.business.contacts.v1.${uid??''}.${widget.registrationId}';
  final input=TextEditingController();
  List<Map<String,String>> contacts=[];
  List<VerifiedBusinessListing> results=[];
  bool busy=false,invalid=false;
  String? notice;
  bool get valid=>mounted&&!invalid&&uid!=null&&widget.session.userId==uid&&
      widget.session.idToken!=null&&!widget.session.anonymousShopper;
  @override void initState(){super.initState();widget.session.addListener(identity);load();}
  void identity(){if(mounted&&!valid&&!invalid)setState((){invalid=true;contacts=[];results=[];input.clear();notice=null;});}
  @override void dispose(){widget.session.removeListener(identity);input.dispose();super.dispose();}
  Future<void> load()async{
    if(!valid)return;
    setState(()=>busy=true);
    try{
      final raw=await storage.read(key:key);
      final decoded=raw==null?[]:jsonDecode(raw);
      if(decoded is! List)throw const FormatException();
      final rows=decoded.whereType<Map>().where((r)=>r['name'] is String&&
        (r['phone'] is String||r['business'] is String)).take(500)
        .map((r)=>Map<String,String>.from(r)).toList();
      if(valid)setState(()=>contacts=rows);
    }catch(_){if(valid)setState(()=>notice='Could not load saved contacts.');}
    finally{if(valid)setState(()=>busy=false);}
  }
  Future<void> save(List<Map<String,String>> next)async{
    if(!valid||busy)return;
    setState((){busy=true;notice=null;});
    try{
      await storage.write(key:key,value:jsonEncode(next));
      if(valid)setState(()=>contacts=next);
    }catch(_){if(valid)setState(()=>notice='Contact could not be saved.');}
    finally{if(valid)setState(()=>busy=false);}
  }
  Future<void> add(Map<String,String> row)async{
    if(!valid||busy)return;
    if(contacts.any((x)=>row['business']!=null?x['business']==row['business']:x['phone']==row['phone'])){
      setState(()=>notice='That contact is already saved.');return;
    }
    if(contacts.length>=500){setState(()=>notice='Contact limit reached. Remove a contact first.');return;}
    await save([...contacts,row]);
  }
  String? number(String raw){
    final n=raw.replaceAll(RegExp(r'[^0-9+]'),'');
    final value=n.startsWith('0')&&n.length==10?'+27${n.substring(1)}':n.startsWith('27')&&n.length==11?'+$n':n;
    return RegExp(r'^\+[1-9][0-9]{6,14}$').hasMatch(value)?value:null;
  }
  Future<void> pick()async{
    if(!valid||busy)return;
    try{
      final c=await FlutterNativeContactPicker().selectContact();
      if(!valid||c==null)return;
      final phones=(c.phoneNumbers??<String>[]).map(number).whereType<String>().toSet().toList();
      if(phones.isEmpty){setState(()=>notice='No usable phone number found. Use a number with a country code.');return;}
      final String? selected=phones.length==1?phones.first:await showDialog<String>(context:context,builder:(ctx)=>SimpleDialog(
        title:const Text('Choose a phone number'),children:[for(final n in phones)SimpleDialogOption(onPressed:()=>Navigator.pop(ctx,n),child:Text(n))]));
      if(!valid||selected==null)return;
      final name=(c.fullName??'').trim();
      await add({'name':name.isEmpty?selected:name,'phone':selected});
    }catch(_){if(valid)setState(()=>notice='Your phone book could not open. Try again.');}
  }
  Future<void> search()async{
    final q=input.text.trim();
    if(!valid||busy||q.length<2||q.length>80)return;
    setState((){busy=true;results=[];notice=null;});
    try{
      final rows=await findVerifiedBusinesses(q);
      if(valid)setState(()=>results=rows.where((r)=>r.id!=widget.registrationId).toList());
    }catch(_){if(valid)setState(()=>notice='Business search unavailable. Try again.');}
    finally{if(valid)setState(()=>busy=false);}
  }
  Future<void> open(Map<String,String> c)async{
    if(!valid||busy)return;
    final id=c['business'];
    if(id!=null){
      setState(()=>busy=true);
      try{
        final rows=await findVerifiedBusinesses(c['name']!.substring(0,c['name']!.length.clamp(0,80).toInt()));
        if(!valid)return;
        final current=rows.where((r)=>r.id==id).firstOrNull;
        if(current!=null){openVerifiedBusinessProfile(context,current);}
        else{setState(()=>notice='This business is no longer available under its saved name. Search again.');}
      }catch(_){if(valid)setState(()=>notice='Could not refresh the public business contact.');}
      finally{if(valid)setState(()=>busy=false);}
      return;
    }
    final n=number(c['phone']??'');
    if(n==null)return;
    try{
      final ok=await launchUrl(Uri.https('wa.me','/${n.substring(1)}'),mode:LaunchMode.externalApplication);
      if(valid&&!ok)setState(()=>notice='WhatsApp could not open.');
    }catch(_){if(valid)setState(()=>notice='WhatsApp could not open.');}
  }
  @override Widget build(BuildContext context){
    final q=input.text.trim().toLowerCase();
    final shown=contacts.where((r)=>q.isEmpty||r['name']!.toLowerCase().contains(q)||(r['phone']??'').contains(q));
    return Scaffold(appBar:AppBar(title:const Text('Business contacts'),actions:[
      IconButton(tooltip:'Add from phone book',onPressed:valid&&!busy?pick:null,icon:const Icon(Icons.person_add_alt_1)),
    ]),body:SafeArea(child:ListView(padding:const EdgeInsets.all(16),children:[
      if(!valid)const Text('Sign in again to view your business contacts.') else ...[
      TextField(controller:input,maxLength:80,onChanged:(_)=>setState(()=>results=[]),onSubmitted:(_)=>search(),
        decoration:InputDecoration(labelText:'Search contacts or verified businesses',prefixIcon:const Icon(Icons.search),
        suffixIcon:IconButton(tooltip:'Search verified businesses',onPressed:busy?null:search,icon:const Icon(Icons.arrow_forward)))),
      FilledButton.icon(onPressed:busy?null:pick,icon:const Icon(Icons.contacts_outlined),label:const Text('Add from phone book')),
      TextButton.icon(onPressed:busy?null:search,icon:const Icon(Icons.storefront_outlined),label:const Text('Search Teyza businesses')),
      if(busy)const LinearProgressIndicator(),
      if(notice!=null)Text(notice!),
      const SizedBox(height:12),
      if(results.isNotEmpty)...[
        Text('Verified businesses',style:Theme.of(context).textTheme.titleMedium),
        for(final r in results)ListTile(leading:const Icon(Icons.verified_outlined),title:Text(r.name),
          subtitle:Text([r.area,r.city].where((s)=>s.isNotEmpty).join(', ')),
          onTap:()=>openVerifiedBusinessProfile(context,r),
          trailing:IconButton(tooltip:'Save business contact',onPressed:busy?null:()=>add({'name':r.name,'business':r.id}),icon:const Icon(Icons.person_add_alt_1))),
      ],
      Text('Saved contacts',style:Theme.of(context).textTheme.titleMedium),
      if(shown.isEmpty)const Text('No saved contacts match. Add a phone-book contact or search verified businesses.'),
      for(final c in shown)ListTile(leading:CircleAvatar(child:Icon(c['business']==null?Icons.person:Icons.storefront_outlined)),
        title:Text(c['name']!),subtitle:Text(c['phone']??'Verified Teyza business'),onTap:busy?null:()=>open(c),
        trailing:IconButton(tooltip:'Remove saved contact',onPressed:busy?null:()=>save(contacts.where((v)=>!identical(v,c)).toList()),icon:const Icon(Icons.close))),
      const Divider(),
      ListTile(leading:const Icon(Icons.settings_outlined),title:const Text('My public business contact details'),onTap:busy?null:widget.publicSettings),
      const Text('Saved contacts remain on this device for this business account. Only published verified business contact information is searchable on Teyza.'),
      ],
    ])));
  }
}
