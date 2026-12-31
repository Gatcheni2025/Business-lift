import 'dart:convert';
import 'package:flutter/material.dart';
import 'community_trust.dart';
import 'community_public_browse.dart';
import 'package:latlong2/latlong.dart';

class LocalFeed extends StatefulWidget{
 final double lat,lng;
 final int km;
 final VoidCallback? onBorrow;final ValueChanged<String>? onOpenItem;
 const LocalFeed(this.lat,this.lng,this.km,{super.key,this.onBorrow,this.onOpenItem});
 @override State<LocalFeed> createState()=>_FeedState();
}
class _FeedState extends State<LocalFeed> with WidgetsBindingObserver{
 Future<Data187> load()async {if(communityPublicBrowseQa)return {'items':await publicNearby(LatLng(widget.lat,widget.lng),widget.km)};return marketCall('near',{'lat':widget.lat,'lng':widget.lng,'km':widget.km});}
 late Future<Data187> data=load();
 @override void initState(){super.initState();WidgetsBinding.instance.addObserver(this);}
 @override void dispose(){WidgetsBinding.instance.removeObserver(this);super.dispose();}
 @override void didChangeAppLifecycleState(AppLifecycleState state){if(state==AppLifecycleState.resumed&&mounted)setState(()=>data=load());}
 @override void didUpdateWidget(LocalFeed old){
  super.didUpdateWidget(old);
  if(widget.lat!=old.lat||widget.lng!=old.lng||widget.km!=old.km)data=load();
 }
 @override Widget build(BuildContext context)=>FutureBuilder<Data187>(future:data,builder:(context,s){
  final items=s.data?['items'] as List? ?? [];
  if(s.connectionState!=ConnectionState.done)return const LinearProgressIndicator();
  return SizedBox(height:items.isEmpty?48:124,child:Row(children:[
   IconButton(tooltip:'Refresh local items',onPressed:()=>setState(()=>data=load()),icon:const Icon(Icons.refresh)),
   Expanded(child:items.isEmpty?Text(s.hasError?'Local items unavailable':'No sale or rental items in range'):ListView.builder(scrollDirection:Axis.horizontal,itemCount:items.length,itemBuilder:(context,i){
    final row=items[i] as Data187;
    final sale=row['kind']=='sell';
    final label='${sale?"Buy":"Borrow"} · R${((row["cents"] as int)/100).toStringAsFixed(2)}${sale?"":"/day"}';
    final id=row['id'] as String;
    return SizedBox(width:156,child:Card(child:InkWell(onTap:()=>showModalBottomSheet<void>(context:context,isScrollControlled:true,builder:(ctx)=>SafeArea(child:SingleChildScrollView(padding:const EdgeInsets.all(20),child:Column(mainAxisSize:MainAxisSize.min,children:[
      Text(row['title'] as String,style:Theme.of(ctx).textTheme.titleLarge),
      SizedBox(height:240,child:PageView(children:[for(int j=0;j<3;j++)Picture187(id,j)])),
      Text(label),Text(row['area'] as String),Text(row['description'] as String),
      if(communityPublicBrowseQa)const Text('Approximate pickup area. Browse only; purchase and rentals are not yet enabled.'),
      if(communityPublicBrowseQa&&widget.onOpenItem!=null)FilledButton(onPressed:(){Navigator.pop(ctx);widget.onOpenItem!(id);},child:Text(sale?'Buy · Review item':'Borrow · Review item')),
      if(!sale&&widget.onBorrow!=null)OutlinedButton.icon(onPressed:(){Navigator.pop(ctx);widget.onBorrow!();},icon:const Icon(Icons.verified_user_outlined),label:const Text('Verify to borrow'))
    ])))),child:Column(children:[
     Expanded(child:Picture187(id,0,key:ValueKey(id))),Text(row['title'] as String,maxLines:1,overflow:TextOverflow.ellipsis),Text(label,style:const TextStyle(fontWeight:FontWeight.bold))
    ]))));
   }))
  ]));
 });
}
class Picture187 extends StatefulWidget{
 final String id;final int slot;
 const Picture187(this.id,this.slot,{super.key});
 @override State<Picture187> createState()=>_PictureState();
}
class _PictureState extends State<Picture187>{
 late final data=communityPublicBrowseQa?Future<Data187>.value({}):marketCall('picture',{'id':widget.id,'slot':widget.slot});
 @override Widget build(BuildContext context)=>communityPublicBrowseQa?PublicItemPicture(widget.id,widget.slot):FutureBuilder<Data187>(future:data,builder:(context,s)=>s.hasData?Image.memory(base64Decode(s.data!['jpeg'] as String),fit:BoxFit.contain):const Icon(Icons.image_outlined));
}

