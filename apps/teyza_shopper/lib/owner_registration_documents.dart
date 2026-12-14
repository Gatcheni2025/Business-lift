import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'directory_owner_status.dart';
import 'public_discovery_card.dart';
import 'shopper_auth.dart';
import 'shopper_design.dart';

Future<Map<String,dynamic>> readOwnerRegistrationDocument(ShopperSession session,String registrationId,String slot,{http.Client? client}) async {
  final uid=session.userId;
  bool valid()=>uid!=null&&session.userId==uid&&session.idToken!=null&&!session.anonymousShopper;
  if(!valid()||!const ['list','selfie','frontage','legal'].contains(slot))throw StateError('Verified account required');
  final token=await session.freshIdToken();
  if(!valid())throw StateError('Account changed');
  final remote=client??http.Client();
  try {
    final req=http.Request('GET',Uri.parse(publicFinalStatusUrl))..followRedirects=false
      ..headers.addAll({'Authorization':'Bearer $token','Accept':'application/json','X-Teyza-Owner-Document':slot,'Cache-Control':'no-store'});
    final response=await remote.send(req).timeout(const Duration(seconds:20));
    if(response.statusCode!=200)throw StateError('Private registration document unavailable');
    final bytes=<int>[],limit=slot=='list'?16384:14000000;
    await for(final part in response.stream.timeout(const Duration(seconds:15))){
      if(!valid()||bytes.length+part.length>limit)throw StateError('Private response unavailable');
      bytes.addAll(part);
    }
    final data=jsonDecode(utf8.decode(bytes));
    bytes.fillRange(0,bytes.length,0);
    if(!valid()||data is! Map<String,dynamic>||data['schema']!=1||data['registrationId']!=registrationId)
      throw StateError('Private registration response mismatch');
    if(slot=='list'&&(data['documents'] is! List||(data['documents'] as List).length>3))throw StateError('Document list unavailable');
    if(slot!='list'&&(data['slot']!=slot||data['mime']!='image/jpeg'||data['imageBase64'] is! String))throw StateError('Document unavailable');
    return data;
  }finally{if(client==null)remote.close();}
}

class OwnerRegistrationDocumentsPage extends StatefulWidget{
  final ShopperSession session;
  final String registrationId;
  final ApprovedBusinessProfile? profile;
  const OwnerRegistrationDocumentsPage({super.key,required this.session,required this.registrationId,this.profile});
  @override State<OwnerRegistrationDocumentsPage> createState()=>_OwnerRegistrationDocumentsPageState();
}
class _OwnerRegistrationDocumentsPageState extends State<OwnerRegistrationDocumentsPage>{
  late final uid=widget.session.userId;
  Map<String,dynamic>? data;
  MemoryImage? image;
  bool busy=false,invalidated=false;
  String? message,opened;
  bool get sameOwner=>!invalidated&&mounted&&uid!=null&&widget.session.userId==uid&&widget.session.idToken!=null&&!widget.session.anonymousShopper;
  @override void initState(){super.initState();widget.session.addListener(accountChanged);load();}
  void clearImage(){
    final previous=image;image=null;opened=null;
    if(previous!=null){previous.evict();previous.bytes.fillRange(0,previous.bytes.length,0);}
  }
  void accountChanged(){if(mounted&&!sameOwner&&!invalidated)setState((){invalidated=true;clearImage();data=null;message='Your account changed. Reopen your business profile.';});}
  @override void dispose(){widget.session.removeListener(accountChanged);clearImage();data=null;super.dispose();}
  Future<void> load()async{
    if(busy||!sameOwner)return;
    setState((){busy=true;message=null;clearImage();data=null;});
    try{
      final result=await readOwnerRegistrationDocument(widget.session,widget.registrationId,'list');
      if(sameOwner)setState(()=>data=result);
    }catch(_){if(sameOwner)setState(()=>message='Your private registration documents could not be loaded. Refresh or contact Teyza support.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  String label(String kind)=>switch(kind){
    'selfie'=>'Owner selfie','shop_front'=>'Business frontage photo','company_registration'=>'Company registration',
    'id'||'identity_document'=>'Identity document','passport'=>'Passport',_=>'Legal document',
  };
  Future<void> view(String slot,String kind)async{
    if(busy||!sameOwner)return;
    setState((){busy=true;message=null;clearImage();});
    try{
      final result=await readOwnerRegistrationDocument(widget.session,widget.registrationId,slot);
      if(!sameOwner)return;
      final bytes=base64Decode(result['imageBase64'] as String);
      if(bytes.length<5||bytes.length>10485760||bytes[0]!=255||bytes[1]!=216||bytes[2]!=255||bytes[bytes.length-2]!=255||bytes.last!=217){
        bytes.fillRange(0,bytes.length,0);throw StateError('Invalid image');
      }
      if(!sameOwner){bytes.fillRange(0,bytes.length,0);return;}
      setState((){image=MemoryImage(Uint8List.fromList(bytes));opened=label(kind);});bytes.fillRange(0,bytes.length,0);
    }catch(_){if(sameOwner)setState(()=>message='This private document is not available for viewing. It may no longer be retained.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  @override Widget build(BuildContext context){
    final p=widget.profile;
    final d=data;
    final docs=d?['documents'];
    return Scaffold(appBar:AppBar(title:const Text('Registration & documents'),actions:[IconButton(onPressed:busy?null:load,icon:const Icon(Icons.refresh),tooltip:'Refresh documents')]),
      body:SafeArea(child:ListView(padding:const EdgeInsets.all(16),children:[
        if(busy)const LinearProgressIndicator(),
        if(sameOwner)...[
          Card(child:Padding(padding:const EdgeInsets.all(18),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            Row(children:[
              ClipRRect(borderRadius:BorderRadius.circular(14),child:SizedBox(width:64,height:64,child:PublicBusinessArtwork(
                verified:true,details:PublicCardDetails.parse(d??{}),fallback:const ColoredBox(color:TeyzaDesign.softMint,child:Icon(Icons.storefront_outlined,color:TeyzaDesign.forest))))),
              const SizedBox(width:12),Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
                Text(p?.name??'My business',style:Theme.of(context).textTheme.titleLarge),
                const Text('Teyza verified',style:TextStyle(color:TeyzaDesign.forest,fontWeight:FontWeight.w700)),
              ])),
            ]),
            const Divider(height:28),
            Text('Business address: '+(p?.address??'')),
            if(p!=null)Text('Category: '+p.category.replaceAll('_',' ')),
            for(final field in [('companyName','Registered name'),('registrationNumber','Registration number'),('email','Verified email'),('phone','Verified phone')])
              if(d?[field.$1] is String&&(d![field.$1] as String).isNotEmpty)Padding(padding:const EdgeInsets.only(top:8),child:Text(field.$2+': '+(d[field.$1] as String))),
            if(d?['aboutBusiness'] is String&&(d!['aboutBusiness'] as String).isNotEmpty)...[
              const SizedBox(height:12),const Text('About my business',style:TextStyle(fontWeight:FontWeight.bold)),Text(d['aboutBusiness'] as String),
            ],
          ]))),
          const SizedBox(height:12),
          Text('Uploaded registration documents',style:Theme.of(context).textTheme.titleLarge),
          const Text('Private to your verified account. These are not public business photos.'),
          if(docs is List&&docs.isEmpty)const Padding(padding:EdgeInsets.symmetric(vertical:14),child:Text('No retained registration uploads are available for this account.')),
          if(docs is List)for(final row in docs)
            if(row is Map&&const ['selfie','frontage','legal'].contains(row['slot'])&&row['kind'] is String)
              Card(child:ListTile(leading:const Icon(Icons.description_outlined),title:Text(label(row['kind'] as String)),
                subtitle:Text(row['available']==true?'Uploaded · private':'Previously submitted · file no longer available'),
                trailing:const Icon(Icons.lock_outline),
                onTap:busy||row['available']!=true?null:()=>view(row['slot'] as String,row['kind'] as String))),
          if(image!=null)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
            Row(children:[Expanded(child:Text(opened??'Private document',style:const TextStyle(fontWeight:FontWeight.bold))),IconButton(onPressed:()=>setState(clearImage),icon:const Icon(Icons.close),tooltip:'Close document')]),
            const Text('Private document · do not share with customers'),
            SizedBox(height:360,child:InteractiveViewer(minScale:1,maxScale:4,child:Image(image:image!,fit:BoxFit.contain,errorBuilder:(_,__,___)=>const Text('Could not display this document.')))),
          ]))),
        ],
        if(message!=null)Padding(padding:const EdgeInsets.all(12),child:Text(message!)),
      ])));
  }
}
