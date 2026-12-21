import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'native_agent_owner.dart';
import 'shopper_design.dart';
import 'profile_pictures.dart' show businessPictureChanges;

class NativeOwnerStorefrontPage extends StatefulWidget {
  final NativeOwnerClient client;
  final String name;
  final NativeBusinessProfile? ownerPreview;
  const NativeOwnerStorefrontPage({super.key,required this.client,required this.name,this.ownerPreview});
  @override State<NativeOwnerStorefrontPage> createState()=>_NativeOwnerStorefrontPageState();
}
class _NativeOwnerStorefrontPageState extends State<NativeOwnerStorefrontPage>{
  final about=TextEditingController(),picker=ImagePicker();
  NativeStorefrontProfile? profile;
  bool busy=false;
  String? message;
  @override void initState(){super.initState();_load();}
  @override void dispose(){about.dispose();super.dispose();}
  Future<void> _run(Future<void> Function() operation) async {
    if(busy)return;
    setState((){busy=true;message=null;});
    try{await operation();}
    on NativeOwnerUnavailable catch(e){if(mounted)setState(()=>message=switch(e.status){
      401=>'Your session could not be verified. Return to your account and refresh.',
      429=>'Please wait a moment before trying again.',
      413=>'This image is too large. Choose a smaller photo.',
      403=>'Your approved listing or publication permission is not available.',
      409=>'The profile was changed elsewhere. Refresh before saving again.',
      400=>'Check your description or try another clear photo.',
      503=>'Image processing is unavailable. Please try again shortly.',
      _=>'Could not update your profile. Your existing public details remain unchanged.'
    });}
    catch(_){if(mounted)setState(()=>message='Could not complete this step. Try again.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  Future<void> _load()=>_run(()async{
    final r=await widget.client.storefrontProfile();
    if(mounted)setState((){profile=r;about.text=r.about;});
  });
  Future<void> _saveAbout()=>_run(()async{
    final r=await widget.client.saveStorefrontAbout(profile!.aboutRevision,about.text);
    if(mounted)setState((){profile=r;about.text=r.about;message='Business description saved.';});
    businessPictureChanges.value++;
  });
  Future<void> _choose(String kind)async{
    final source=await showModalBottomSheet<ImageSource>(context:context,builder:(context)=>SafeArea(child:Column(mainAxisSize:MainAxisSize.min,children:[
      ListTile(leading:const Icon(Icons.photo_library_outlined),title:const Text('Choose from gallery'),onTap:()=>Navigator.pop(context,ImageSource.gallery)),
      ListTile(leading:const Icon(Icons.photo_camera_outlined),title:const Text('Take a photo'),onTap:()=>Navigator.pop(context,ImageSource.camera)),
    ])));
    if(source==null||!mounted||busy||profile==null)return;
    await _run(()async{
      final selection=await picker.pickImage(source:source,maxWidth:1100,maxHeight:1100,imageQuality:76);
      if(selection==null||!mounted)return;
      if(await selection.length()>12000000)throw const NativeOwnerUnavailable(400);
      final bytes=await prepareStorefrontImage(await selection.readAsBytes());
      if(!mounted)return;
      final confirmed=await showDialog<bool>(context:context,builder:(context)=>AlertDialog(
        title:Text(kind=='logo'?'Publish business logo?':'Publish business or shop photo?'),
        content:Column(mainAxisSize:MainAxisSize.min,children:[
          ConstrainedBox(constraints:const BoxConstraints(maxHeight:220),child:Image.memory(bytes,fit:BoxFit.contain)),
          const SizedBox(height:12),const Text('This image will be public. Only use photos you have permission to share. Do not include identity documents.'),
        ]),
        actions:[TextButton(onPressed:()=>Navigator.pop(context,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(context,true),child:const Text('Publish photo'))]));
      if(confirmed!=true||!mounted)return;
      final current=profile!;
      final r=await widget.client.saveStorefrontImage(kind,kind=='logo'?current.logoRevision:current.coverRevision,bytes);
      if(mounted)setState((){profile=r;message=kind=='logo'?'Business logo updated.':'Shop photo updated.';});
      businessPictureChanges.value++;
    });
  }
  Widget _picture(String url,IconData icon,{required bool cover}){
    return ClipRRect(borderRadius:BorderRadius.circular(16),child:Container(
      width:cover?double.infinity:88,height:cover?180:88,color:TeyzaDesign.softMint,
      child:url.isEmpty?Icon(icon,size:cover?48:36,color:TeyzaDesign.forest):
        Image.network(url,fit:BoxFit.cover,errorBuilder:(_,__,___)=>Icon(icon,size:36,color:TeyzaDesign.forest))));
  }
  @override Widget build(BuildContext context){
    final p=profile;
    return Scaffold(appBar:AppBar(title:Text(widget.ownerPreview==null?'Edit business profile':'Business profile'),actions:[IconButton(onPressed:busy?null:_load,icon:const Icon(Icons.refresh),tooltip:'Refresh')]),
      body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
        Text(widget.name,style:Theme.of(context).textTheme.headlineSmall),
        if(widget.ownerPreview!=null)...[
          const SizedBox(height:8),const Text('Owner preview · Public listing could not be loaded. This does not confirm publication.'),
          Text(widget.ownerPreview!.category),Text([widget.ownerPreview!.address,widget.ownerPreview!.area,widget.ownerPreview!.city].where((v)=>v.isNotEmpty).join(', ')),
        ],
        const SizedBox(height:6),const Text('Make your business stand out on Teyza. Your public profile is separate from your verification records.'),
        const SizedBox(height:16),
        if(busy)const LinearProgressIndicator(),
        if(message!=null)Padding(padding:const EdgeInsets.symmetric(vertical:10),child:Text(message!)),
        if(p==null&&!busy)OutlinedButton(onPressed:_load,child:const Text('Try again')),
        if(p!=null)...[
          _picture(p.coverUrl,Icons.storefront_outlined,cover:true),
          TextButton.icon(onPressed:busy?null:()=>_choose('cover'),icon:const Icon(Icons.photo_camera_outlined),label:Text(p.coverUrl.isEmpty?'Add business or shop cover photo':'Change business or shop cover photo')),
          const Divider(),
          Row(children:[_picture(p.logoUrl,Icons.storefront_outlined,cover:false),const SizedBox(width:16),Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            const Text('Business logo / profile picture',style:TextStyle(fontWeight:FontWeight.w700)),
            TextButton(onPressed:busy?null:()=>_choose('logo'),child:Text(p.logoUrl.isEmpty?'Add logo or picture':'Change logo or picture'))
          ]))]),
          const Divider(),
          const SizedBox(height:12),TextField(controller:about,enabled:!busy,maxLength:1000,minLines:4,maxLines:6,decoration:const InputDecoration(labelText:'About your business',hintText:'Tell customers what your business offers.',border:OutlineInputBorder())),
          FilledButton.icon(onPressed:busy?null:_saveAbout,icon:const Icon(Icons.check),label:const Text('Save business description')),
        ],
      ])));
  }
}


/// Normalize large or unsupported camera/gallery formats before the server's
/// existing image scanner; never bypass publication consent or server limits.
Future<Uint8List> prepareStorefrontImage(Uint8List source) async {
  final buffer=await ui.ImmutableBuffer.fromUint8List(source);
  try {
    final descriptor=await ui.ImageDescriptor.encoded(buffer);
    try {
      final w=descriptor.width,h=descriptor.height;
      if(w>=320&&h>=320&&w<=800&&h<=800&&source.length>=128&&source.length<=524288&&source[0]==255&&source[1]==216&&source[2]==255)return source;
      final long=w>h?w:h;
      final codec=await descriptor.instantiateCodec(targetWidth:long>1100?(w*1100/long).round().clamp(1,1100).toInt():w);
      try {
        final image=(await codec.getNextFrame()).image;
        try {
          for(final edge in [800,640,480,400,352,320]){
            final scale=(long<320?320:long.clamp(320,edge))/long;
            final dw=w*scale,dh=h*scale;
            final width=dw.ceil().clamp(320,edge).toInt(),height=dh.ceil().clamp(320,edge).toInt();
            final recorder=ui.PictureRecorder();
            ui.Canvas(recorder)
              ..drawColor(const Color(0xffffffff),ui.BlendMode.src)
              ..drawImageRect(image,ui.Rect.fromLTWH(0,0,image.width.toDouble(),image.height.toDouble()),
                ui.Rect.fromLTWH((width-dw)/2,(height-dh)/2,dw,dh),ui.Paint()..filterQuality=ui.FilterQuality.medium);
            final picture=recorder.endRecording();
            try{
              final output=await picture.toImage(width,height);
              try{
                final bytes=await output.toByteData(format:ui.ImageByteFormat.png);
                if(bytes!=null&&bytes.lengthInBytes>=128&&bytes.lengthInBytes<=524288)return bytes.buffer.asUint8List(bytes.offsetInBytes,bytes.lengthInBytes);
              }finally{output.dispose();}
            }finally{picture.dispose();}
          }
        }finally{image.dispose();}
      }finally{codec.dispose();}
    }finally{descriptor.dispose();}
  }finally{buffer.dispose();}
  throw const NativeOwnerUnavailable(400);
}
