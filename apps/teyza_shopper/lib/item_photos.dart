import 'dart:typed_data';
import 'dart:math' as math;
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart' show compute;
import 'package:flutter/material.dart';
import 'package:image/image.dart' as im;
import 'package:image_picker/image_picker.dart';

class ItemShot {
  final String fingerprint;
  final Uint8List original, balanced;
  final Uint8List? cutout;
  int mode=0;
  ItemShot(this.fingerprint,this.original,this.balanced,this.cutout);
  Uint8List get visible=>mode==2?cutout!:mode==1?balanced:original;
}

ItemShot prepareShot((Uint8List,bool) job){
  final bytes=job.$1;
  if(bytes.isEmpty||bytes.length>5242880)throw const FormatException();
  final decoder=im.findDecoderForData(bytes);
  final info=decoder?.startDecode(bytes);
  if(info==null||info.width*info.height>5000000||info.numFrames!=1)throw const FormatException();
  final decoded=decoder!.decodeFrame(0);
  if(decoded==null)throw const FormatException();
  final pic=im.bakeOrientation(decoded).convert(format:im.Format.uint8,numChannels:4);
  final id=sha256.convert(pic.getBytes()).toString();
  if(!job.$2)return ItemShot(id,bytes,bytes,null);
  final w=pic.width,h=pic.height,n=w*h;
  var sum=0.0;
  for(final p in pic){sum+=p.luminance;}
  final lift=((130-sum/n)*.18).clamp(-9,12);
  int tone(num v)=>(128+(v-128)*1.04+lift).round().clamp(0,255).toInt();
  for(final p in pic){p.r=tone(p.r);p.g=tone(p.g);p.b=tone(p.b);}
  final balanced=im.encodePng(pic,level:3);
  // Conservative edge fill for a plain studio background. Never the default.
  final ref=pic.getPixel(0,0);
  bool plain(int x,int y){
    final p=pic.getPixel(x,y);
    return p.a==255&&(p.r-ref.r).abs()<19&&(p.g-ref.g).abs()<19&&(p.b-ref.b).abs()<19;
  }
  Uint8List? cut;
  if(ref.luminance>165&&plain(w-1,0)&&plain(0,h-1)&&plain(w-1,h-1)){
    final queue=Int32List(n);
    int start=0,end=0;
    void visit(int x,int y){
      if(!plain(x,y))return;
      pic.getPixel(x,y).a=0;
      queue[end++]=y*w+x;
    }
    for(int x=0;x<w;x++){visit(x,0);visit(x,h-1);}
    for(int y=0;y<h;y++){visit(0,y);visit(w-1,y);}
    while(start<end){
      final index=queue[start++],x=index%w,y=index~/w;
      if(x>0)visit(x-1,y);
      if(x+1<w)visit(x+1,y);
      if(y>0)visit(x,y-1);
      if(y+1<h)visit(x,y+1);
    }
    if(end>=math.max(1,n*.06)&&end<n*.88)cut=im.encodePng(pic,level:3);
  }
  return ItemShot(id,bytes,balanced,cut);
}

class ItemPhotos extends StatefulWidget{
  final List<ItemShot?> shots;
  final Future<Uint8List?> Function()? picker;
  final bool evidence,review;
  final VoidCallback changed;
  const ItemPhotos({super.key,required this.shots,required this.changed,this.picker,this.evidence=false,this.review=false});
  @override State<ItemPhotos> createState()=>_ItemPhotosState();
}
class _ItemPhotosState extends State<ItemPhotos>{
  int? busy;
  String? error;
  Future<void> pick(int i) async{
    if(busy!=null||widget.review)return;
    setState((){busy=i;error=null;});
    try{
      Uint8List? bytes;
      if(widget.picker!=null){bytes=await widget.picker!();}
      else{
        final file=await ImagePicker().pickImage(source:widget.evidence?ImageSource.camera:ImageSource.gallery,maxWidth:1200,maxHeight:1200,imageQuality:92);
        if(file==null)return;
        if(await file.length()>5242880)throw const FormatException();
        bytes=await file.readAsBytes();
      }
      if(bytes==null)return;
      final job=(bytes,!widget.evidence);
      final shot=widget.picker==null?await compute(prepareShot,job):prepareShot(job);
      if(!mounted||widget.review)return;
      if(widget.shots.any((s)=>s?.fingerprint==shot.fingerprint)){
        error='Already added. Choose a different angle.';return;
      }
      widget.shots[i]=shot;
      widget.changed();
    }catch(_){error='Try a still JPEG or PNG under 5 MB. Check camera access.';}
    finally{if(mounted)setState(()=>busy=null);}
  }
  @override Widget build(BuildContext context)=>Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    Text('Three views of the same item · ${widget.shots.whereType<ItemShot>().length}/3',style:Theme.of(context).textTheme.titleMedium),
    Text(widget.evidence?'Show existing wear. No edits or background removal.':'Use a plain, light background. Keep marks and wear visible.'),
    const SizedBox(height:10),
    Row(crossAxisAlignment:CrossAxisAlignment.start,children:[
      for(int i=0;i<3;i++)Expanded(child:Padding(padding:const EdgeInsets.all(3),child:Column(children:[
        AspectRatio(aspectRatio:1,child:Material(color:const Color(0xffeaf5ef),borderRadius:BorderRadius.circular(16),clipBehavior:Clip.antiAlias,child:InkWell(
          key:ValueKey('photo-$i'),onTap:busy!=null||widget.review?null:()=>pick(i),
          child:busy==i?const Center(child:CircularProgressIndicator()):widget.shots[i]==null?const Icon(Icons.add_a_photo_outlined):Image.memory(widget.shots[i]!.visible,fit:BoxFit.contain)))),
        Text(['Front','Side','Detail'][i]),
        if(!widget.evidence&&!widget.review&&widget.shots[i]!=null)PopupMenuButton<int>(
          tooltip:'Adjust photo',onSelected:(v){setState(()=>widget.shots[i]!.mode=v);widget.changed();},
          itemBuilder:(_)=>[const PopupMenuItem(value:0,child:Text('Original')),const PopupMenuItem(value:1,child:Text('Auto correct')),
            if(widget.shots[i]!.cutout!=null)const PopupMenuItem(value:2,child:Text('Transparent background'))],
          child:Padding(padding:const EdgeInsets.symmetric(vertical:10),child:Text(['Adjust','Balanced','Cutout'][widget.shots[i]!.mode],style:const TextStyle(color:Color(0xff00694e))))),
      ]))))
    ]),
    if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
  ]);
}

class HandoverPreview extends StatefulWidget{
  const HandoverPreview({super.key});
  @override State<HandoverPreview> createState()=>_HandoverPreviewState();
}
class _HandoverPreviewState extends State<HandoverPreview>{
  final shots=List<ItemShot?>.filled(3,null);
  bool confirmed=false;
  @override Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:const Text('Check item condition')),
    body:ListView(padding:const EdgeInsets.all(20),children:[
      const Text('Practice only. Photos are discarded when you leave. No booking is created.'),
      ItemPhotos(shots:shots,evidence:true,changed:()=>setState(()=>confirmed=false)),
      CheckboxListTile(value:confirmed,onChanged:shots.contains(null)?null:(v)=>setState(()=>confirmed=v==true),title:const Text('All three photos show the same borrowed item.')),
      FilledButton(onPressed:confirmed&&!shots.contains(null)?()=>Navigator.pop(context):null,child:const Text('Finish practice'))
    ]));
}
