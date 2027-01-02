import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';
import 'community_evidence_page.dart';
import 'shopper_auth.dart';

const communityPublicBrowseQa=bool.fromEnvironment('TEYZA_COMMUNITY_PUBLIC_BROWSE_QA');
final _publicId=RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
Future<Data> _publicGet(String path)async{
 final req=http.Request('GET',Uri.https('teyza.co.za','/community/evidence/v1/'+path))..followRedirects=false;
 final res=await req.send().then(http.Response.fromStream).timeout(const Duration(seconds:15));
 if(res.statusCode!=200||res.bodyBytes.length>1700000)throw StateError('Public item unavailable');
 final d=jsonDecode(utf8.decode(res.bodyBytes));
 if(d is! Map<String,dynamic>||d['booking']!=false||d['payments']!=false)throw StateError('Unexpected public response');
 return d;
}
bool publicRowValid(Map<String,dynamic> r){
 final lat=r['lat'],lng=r['lng'],c=r['cents'];
 return r['id'] is String&&_publicId.hasMatch(r['id'] as String)
    &&r['title'] is String&&r['description'] is String&&r['category'] is String&&r['area'] is String
    &&['sell','lend'].contains(r['kind'])&&['new','used'].contains(r['condition'])
    &&c is int&&c>0&&lat is num&&lng is num&&lat.isFinite&&lng.isFinite&&lat>=-35&&lat<=-22&&lng>=16&&lng<=33
    &&r['approximate']==true&&r['bookable']==false&&r['orderable']==false;
}
List<Data> publicNearbyRows(Iterable<dynamic> rows,LatLng point,int radiusKm){
 final seen=<String>{};
 return rows.whereType<Map<String,dynamic>>().where((r)=>publicRowValid(r)&&seen.add(r['id'] as String)
   &&const Distance().as(LengthUnit.Kilometer,point,LatLng((r['lat'] as num).toDouble(),(r['lng'] as num).toDouble()))<=radiusKm.clamp(1,20)).take(20).toList();
}
Future<List<Data>> publicNearby(LatLng point,int radiusKm)async{
 final d=await _publicGet('public-catalogue');
 if(d['items'] is! List)throw StateError('Public items unavailable');
 return publicNearbyRows(d['items'] as List,point,radiusKm);
}
class PublicItemPicture extends StatefulWidget{
 final String id;final int slot;
 const PublicItemPicture(this.id,this.slot,{super.key});
 @override State<PublicItemPicture> createState()=>_PublicItemPictureState();
}
class _PublicItemPictureState extends State<PublicItemPicture>{
 late Future<Data> _data=_load();
 Future<Data> _load()=>_publicId.hasMatch(widget.id)&&widget.slot>=0&&widget.slot<=2?_publicGet('public-picture/'+widget.id+'/'+widget.slot.toString()):Future.error(StateError('Invalid photo'));
 @override void didUpdateWidget(PublicItemPicture old){super.didUpdateWidget(old);if(old.id!=widget.id||old.slot!=widget.slot)_data=_load();}
 @override Widget build(BuildContext context)=>FutureBuilder<Data>(future:_data,builder:(context,s){
  final b=s.data?['jpeg'];
  if(b is String&&b.length<=1333336){try{return Image.memory(base64Decode(b),fit:BoxFit.contain,errorBuilder:(_,__,___)=>const Icon(Icons.image_outlined));}catch(_){}}
  return const Icon(Icons.image_outlined);
 });
}
class CommunityPublicListingPage extends StatefulWidget{
 final ShopperSession session;final String itemId;final String initialArea;
 const CommunityPublicListingPage({super.key,required this.session,required this.itemId,this.initialArea=''});
 @override State<CommunityPublicListingPage> createState()=>_PublicListingState();
}
class _PublicListingState extends State<CommunityPublicListingPage>{
 late final uid=widget.session.userId;
 late final area=TextEditingController(text:RegExp(r"^[A-Za-zÀ-ÿ ',-]+$").hasMatch(widget.initialArea.trim())?widget.initialArea.trim():'');Data? preview;bool busy=false,ack=false;String message='';
 bool get current=>mounted&&uid!=null&&uid==widget.session.userId&&!widget.session.anonymousShopper;
 @override void initState(){super.initState();widget.session.addListener(accountChanged);}
 void accountChanged(){if(mounted&&!current)setState((){preview=null;ack=false;area.clear();message='Account changed. Sign in again.';});}
 @override void dispose(){widget.session.removeListener(accountChanged);area.dispose();super.dispose();}
 Future<void> load()async{
  if(!current||busy||area.text.trim().length<3)return;
  setState((){busy=true;preview=null;ack=false;message='';});
  try{final d=await ownEvidenceCall(widget.session,uid!,'publication-preview',{'itemCaseId':widget.itemId,'area':area.text.trim()});
   if(current&&d['preview'] is Map<String,dynamic>&&d['photos'] is List&&d['snapshotHash'] is String)setState(()=>preview=d);
  }catch(e){if(current)setState(()=>message=e is EvidenceProblem?e.message:'Unable to load approved listing preview.');}
  finally{if(current)setState(()=>busy=false);}
 }
 Future<void> submit()async{
  final d=preview;if(!current||busy||!ack||d==null)return;
  setState(()=>busy=true);
  try{final r=await ownEvidenceCall(widget.session,uid!,'publication-consent',{'itemCaseId':widget.itemId,'area':area.text.trim(),'snapshotHash':d['snapshotHash'],'consentVersion':d['consentVersion'],'consent':true});
   if(!current)return;
   if(!['pending_public_review','public_reviewed'].contains(r['state']))throw StateError('Unconfirmed');
   Navigator.pop(context,true);
  }catch(e){if(current)setState(()=>message=e is EvidenceProblem?e.message:'Publication request not confirmed. Refresh before retrying.');}
  finally{if(current)setState(()=>busy=false);}
 }
 @override Widget build(BuildContext context){
  final d=preview,p=d?['preview'] as Map<String,dynamic>?;
  return Scaffold(appBar:AppBar(title:const Text('Public listing preview')),body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
   const Text('Your listing will show a roughly 2 km pickup area, never your home address, phone, ID, bank details or exact GPS. Enter only your suburb or town.'),
   TextField(controller:area,enabled:!busy,maxLength:70,decoration:const InputDecoration(labelText:'Public suburb or town'),onChanged:(_)=>setState((){preview=null;ack=false;})),
   FilledButton(onPressed:busy||!current?null:load,child:const Text('Preview public listing')),
   if(p!=null&&d!=null)...[
    Text(p['title'] as String,style:Theme.of(context).textTheme.titleLarge),
    Text(p['description'] as String),
    Text('R'+((p['cents'] as int)/100).toStringAsFixed(2)+(p['kind']=='lend'?' / day':'')),
    Text('Approximate pickup area: '+(p['area'] as String)),
    SizedBox(height:200,child:PageView(children:[for(final img in (d['photos'] as List).whereType<String>())Image.memory(base64Decode(img),fit:BoxFit.contain)])),
    CheckboxListTile(value:ack,onChanged:busy?null:(v)=>setState(()=>ack=v==true),title:const Text('I consent to the item title, description, price, photos and approximate area being published. My photos do not show private documents or identifying information.')),
    FilledButton(onPressed:busy||!ack?null:submit,child:const Text('Submit public listing for review')),
    const Text('An independent reviewer will check the public content first. Booking and payments remain unavailable.'),
   ],
   if(busy)const LinearProgressIndicator(),if(message.isNotEmpty)Text(message),
  ])));
 }
}
