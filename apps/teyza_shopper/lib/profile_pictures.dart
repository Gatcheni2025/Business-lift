import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:image_picker/image_picker.dart';
import 'local_benefits_api.dart';
import 'shopper_auth.dart';
import 'seller_selfie_camera.dart';
import 'vps_commerce_api.dart';

const _pine = Color(0xff07575a);
typedef PicturePicker = Future<Uint8List?> Function(ImageSource source);

// No user data or images in the shared notification. Each widget uses the
// active authenticated account and keeps its own display bytes in memory.
final businessPictureChanges = ValueNotifier<int>(0);
final _shopperChanges = ValueNotifier<int>(0);

bool _signedIn(ShopperSession session, String? uid) =>
    uid != null && session.userId == uid && session.idToken != null && !session.anonymousShopper;

class _Photo {
  final String revision;
  final Uint8List? current, pending;
  final bool declined, instant, instantSupported;
  _Photo(this.revision, this.current, this.pending, this.declined, this.instant, this.instantSupported);
  factory _Photo.read(LocalRow row, bool seller) {
    Uint8List? decode(Object? value) {
      if (value == null) return null;
      if (value is! String || value.length > 1400000) throw const FormatException();
      final bytes = base64Decode(value);
      if (bytes.length < 128 || bytes.length > 1048576 ||
          bytes[0] != 255 || bytes[1] != 216) throw const FormatException();
      return bytes;
    }
    final rev = row['revision'];
    if (rev is! String || rev.isEmpty || rev.length > 110 ||
        !row.containsKey('photo') || row['declined'] is! bool ||
        (!seller && row['pending'] != null)) throw const FormatException();
    return _Photo(rev, decode(row['photo']), decode(row['pending']), row['declined'] == true, row['instant'] == true, row['instant'] is bool);
  }
}

class _Image extends StatelessWidget {
  final Uint8List? bytes;
  final bool business;
  final double size;
  const _Image(this.bytes, this.business, this.size);
  @override
  Widget build(BuildContext context) {
    final blank = Icon(business ? Icons.storefront_outlined : Icons.person_outline,
        size: size * .55, color: _pine);
    return ClipRRect(borderRadius: BorderRadius.circular(business ? size * .24 : size),
      child: Container(width: size, height: size, color: const Color(0xffe6f2ef),
        child: bytes == null ? blank : Image.memory(bytes!, fit: BoxFit.cover,
          errorBuilder: (_, _, _) => blank)));
  }
}

class PersonalPicture extends StatefulWidget {
  final ShopperSession session;
  final double size;
  final LocalRequest? request;
  const PersonalPicture(this.session, {super.key, this.size = 56, this.request});
  @override
  State<PersonalPicture> createState() => _PersonalPictureState();
}

class _PersonalPictureState extends State<PersonalPicture> {
  Uint8List? bytes;
  String? uid;
  int generation = 0;
  @override
  void initState() {
    super.initState();
    _shopperChanges.addListener(load);
    widget.session.addListener(account);
    load();
  }
  @override
  void didUpdateWidget(PersonalPicture oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.session != widget.session) {
      oldWidget.session.removeListener(account);
      widget.session.addListener(account);
      load();
    }
  }
  void account() {
    if (uid != widget.session.userId || (uid != null && !_signedIn(widget.session,uid))) load();
  }
  void load() {
    final request = ++generation, session = widget.session;
    final id = session.userId;
    uid = _signedIn(session,id) ? id : null;
    if (bytes != null) {
      unawaited(MemoryImage(bytes!).evict());
      setState(() => bytes = null);
    }
    if (uid == null || (!teyzaVpsCommerceEnabled && widget.request == null)) return;
    unawaited(() async {
      try {
        final row = await (widget.request ?? LocalApi(session).call)('profilePicture', {'op':'read'});
        if (mounted && generation == request && _signedIn(session,id)) {
          final image = _Photo.read(row,false);
          setState(() => bytes = image.current);
        }
      } catch (_) { /* The full editor has a retry action. */ }
    }());
  }
  @override
  void dispose() {
    _shopperChanges.removeListener(load);
    widget.session.removeListener(account);
    if (bytes != null) unawaited(MemoryImage(bytes!).evict());
    super.dispose();
  }
  @override
  Widget build(BuildContext context) => _Image(_signedIn(widget.session,uid) ? bytes : null, false, widget.size);
}

Future<bool> editProfilePicture(BuildContext context, ShopperSession session,
    {String? business, String? label, LocalRequest? request}) async {
  final uid = session.userId;
  if (!_signedIn(session,uid)) return false;
  return await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) =>
    PictureEditor(session:session, business:business, label:label, request:request))) ?? false;
}

class PictureEditor extends StatefulWidget {
  final ShopperSession session;
  final String? business, label;
  final LocalRequest? request;
  final PicturePicker? pick;
  final SelfieCamera Function()? cameraFactory;
  const PictureEditor({super.key,required this.session,this.business,this.label,this.request,this.pick,this.cameraFactory});
  @override
  State<PictureEditor> createState() => _PictureEditorState();
}

class _PictureEditorState extends State<PictureEditor> {
  late final uid = widget.session.userId;
  late final owner = widget.business;
  final crop = GlobalKey();
  final transform = TransformationController();
  bool get business => owner != null;
  bool get valid => mounted && !changed && _signedIn(widget.session,uid) && owner == widget.business;
  bool busy = false, changed = false, ready = false;
  String? error;
  _Photo? saved;
  Uint8List? selection;
  @override
  void initState() {
    super.initState();
    widget.session.addListener(checkIdentity);
    unawaited(send('read'));
  }
  void checkIdentity() {
    if (!mounted || changed || _signedIn(widget.session,uid)) return;
    setState(() { changed = true; saved = null; selection = null; busy = false; });
  }
  @override
  void dispose() {
    widget.session.removeListener(checkIdentity);
    transform.dispose();
    for (final v in [selection,saved?.current,saved?.pending]) {
      if (v != null) unawaited(MemoryImage(v).evict());
    }
    super.dispose();
  }
  Future<void> select(Uint8List? bytes) async {
    if (bytes == null || !valid) return;
    if (bytes.isEmpty || bytes.length > 8388608) throw const FormatException();
    final provider = MemoryImage(bytes);
    bool failed = false;
    await precacheImage(provider, context, onError: (_, _) => failed = true);
    if (!valid) return;
    if (failed) throw const FormatException();
    transform.value = Matrix4.identity();
    setState(() { selection = bytes; ready = true; error = null; });
  }
  Future<void> choose(ImageSource source) async {
    if (busy || !valid) return;
    setState(() {busy = true; error = null;});
    try {
      if (widget.pick != null) {
        await select(await widget.pick!(source));
      } else if (source==ImageSource.camera) {
        final bytes=await Navigator.of(context).push<Uint8List>(MaterialPageRoute(
          builder:(_)=>SellerSelfieCameraPage(session:widget.session,profilePicture:true,
            preferFront:!business,cameraFactory:widget.cameraFactory)));
        if(valid)await select(bytes);
      } else {
        final file = await ImagePicker().pickImage(source:source, maxWidth:1600,
          maxHeight:1600, imageQuality:90, requestFullMetadata:false);
        if (file == null || !valid) return;
        if (await file.length() > 8388608) throw const FormatException();
        await select(await file.readAsBytes());
      }
    } catch (_) {
      if (valid) setState(() => error = 'Could not open that picture. Check camera or gallery access and choose a smaller photo.');
    } finally {
      if (valid) setState(() => busy = false);
    }
  }
  Future<String> snapshot() async {
    await WidgetsBinding.instance.endOfFrame;
    if (!valid) throw const FormatException();
    final boundary = crop.currentContext!.findRenderObject() as RenderRepaintBoundary;
    final image = await boundary.toImage(pixelRatio: 639.99 / boundary.size.width);
    try {
      if (image.width != 640 || image.height != 640) throw const FormatException();
      final bytes = await image.toByteData(format:ui.ImageByteFormat.png);
      if (bytes == null) throw const FormatException();
      return base64Encode(bytes.buffer.asUint8List(bytes.offsetInBytes,bytes.lengthInBytes));
    } finally { image.dispose(); }
  }
  Future<void> send(String op) async {
    if (busy || !valid || (op!='read' && saved==null)) return;
    setState(() {busy = true; error = null;});
    try {
      // Older servers only accept review submissions. Never silently queue a save.
      if (business && op=='save' && !saved!.instant) {
        throw StateError(saved!.instantSupported
          ?'This business cannot publish pictures yet. Check your listing and public visibility consent.'
          :'Direct picture saving is not enabled on the server yet. Contact Teyza support. Your selected picture has not been discarded.');
      }
      final body = <String,dynamic>{'op':op,if(business)'owner':owner,
        if(op!='read')'revision':business && op=='save' ? 'live:'+saved!.revision : saved!.revision,
        if(op=='save')'media':await snapshot()};
      if (!valid) return;
      final response = await (widget.request ?? LocalApi(widget.session).call)('profilePicture',body);
      if (!valid) return;
      final photo = _Photo.read(response,business);
      if (op=='save' && (photo.current==null || business && (!photo.instant || photo.pending!=null)) ||
          op=='remove' && (photo.current!=null||photo.pending!=null) ||
          op=='cancel' && photo.pending!=null) throw const FormatException();
      setState(() {saved = photo; if(op!='read')selection = null;});
      if (op!='read') {
        if (business) {
          businessPictureChanges.value++;
        } else {
          _shopperChanges.value++;
        }
        final msg = op=='remove'?'Picture removed.':op=='cancel'?'Previous upload discarded.':
          business?'Business picture updated.':'Profile picture saved.';
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(msg)));
        Navigator.of(context).pop(true);
      }
    } catch (e) {
      if (valid) setState(() => error = e is StateError ? e.message :
        'Could not confirm the change. Refresh and try again.');
    } finally { if (valid) setState(() => busy = false); }
  }
  Future<void> remove() async {
    final ok = await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(
      title:Text(business?'Remove business picture?':'Remove profile picture?'),
      content:Text(business?'This removes the public image and cancels any pending replacement. Your shop will show its initials.':
        'Your personal photo will be removed from your Teyza account.'),
      actions:[
        TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Keep picture')),
        FilledButton(key:const ValueKey('confirm-remove-picture'),onPressed:()=>Navigator.pop(ctx,true),child:const Text('Remove')),
      ]));
    if (ok==true && valid) await send('remove');
  }
  @override
  Widget build(BuildContext context) {
    final data=saved, editing=selection!=null;
    return PopScope(canPop:!busy, child: Scaffold(
      appBar:AppBar(title:Text(business?'Business picture':'Profile picture'),
        actions:[if (!editing && valid) IconButton(tooltip:'Refresh picture',onPressed:busy?null:()=>send('read'),icon:const Icon(Icons.refresh))]),
      body:SafeArea(child:!valid ? const Center(child:Text('Account changed. Reopen your profile.')) :
        ListView(padding:const EdgeInsets.all(20),children:[
          if(busy)const LinearProgressIndicator(),
          if(business)Text(widget.label??'My business',style:Theme.of(context).textTheme.headlineSmall),
          Text(business?'Your logo or shop photo appears on your shop card and public profile as soon as you save it.':
            'Only you can see this photo. Your business logo stays separate.'),
          const SizedBox(height:20),
          if(error!=null)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(children:[
            Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
            TextButton(onPressed:busy?null:()=>send('read'),child:const Text('Refresh picture')),
          ]))),
          if(editing)...[
            Center(child:ConstrainedBox(constraints:const BoxConstraints(maxWidth:340),
              child:AspectRatio(aspectRatio:1, child:RepaintBoundary(key:crop,child:ColoredBox(color:Colors.white,
                child:InteractiveViewer(transformationController:transform,minScale:1,maxScale:5,
                  child:Image.memory(selection!,fit:business?BoxFit.contain:BoxFit.cover))))))),
            const SizedBox(height:8),
            const Text('Pinch to zoom and drag to position your picture.',textAlign:TextAlign.center),
            TextButton.icon(onPressed:busy?null:()=>transform.value=Matrix4.identity(),icon:const Icon(Icons.restart_alt),label:const Text('Reset crop')),
            if(business)const Padding(padding:EdgeInsets.only(bottom:12),child:Text('Only save images you have permission to share. Keep personal details and documents out of the photo.')),
            FilledButton.icon(key:const ValueKey('save-picture'),onPressed:busy||!ready?null:()=>send('save'),
              icon:const Icon(Icons.check),label:const Text('Save picture')),
            TextButton(onPressed:busy?null:()=>setState(()=>selection=null),child:const Text('Discard changes')),
          ] else if(data!=null)...[
            Center(child:_Image(data.current,business,148)),
            const SizedBox(height:12),
            if(business && data.current!=null)const Center(child:Text('Current public picture')),
            if(data.pending!=null)Card(color:const Color(0xffe8f4ef),child:Padding(padding:const EdgeInsets.all(12),
              child:Column(children:[
                _Image(data.pending,true,88),const SizedBox(height:6),
                const Text('Previous upload · not yet public',style:TextStyle(fontWeight:FontWeight.bold)),
                TextButton(onPressed:busy?null:()=>send('cancel'),child:const Text('Discard previous upload')),
              ]))),
            if(data.declined)const Text('Your previous upload was not published. Choose a new logo or photo.'),
            const SizedBox(height:16),
            FilledButton.icon(key:const ValueKey('picture-gallery'),onPressed:busy?null:()=>choose(ImageSource.gallery),
              icon:const Icon(Icons.photo_library_outlined),label:Text(business?'Choose logo or photo':'Choose from gallery')),
            OutlinedButton.icon(onPressed:busy?null:()=>choose(ImageSource.camera),icon:const Icon(Icons.camera_alt_outlined),label:const Text('Take a photo')),
            if(data.current!=null || data.pending!=null)
              OutlinedButton.icon(onPressed:busy?null:()=>select(data.pending??data.current),icon:const Icon(Icons.crop),label:Text(data.pending!=null?'Use previous upload':'Edit picture')),
            if(data.current!=null)TextButton.icon(key:const ValueKey('remove-picture'),onPressed:busy?null:remove,
              style:TextButton.styleFrom(foregroundColor:const Color(0xffa12b32)),icon:const Icon(Icons.delete_outline),label:const Text('Remove picture')),
          ],
        ]))));
  }
}
