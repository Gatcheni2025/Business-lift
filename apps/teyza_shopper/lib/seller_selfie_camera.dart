import 'dart:async';
import 'dart:io';
import 'dart:typed_data';
import 'package:camera/camera.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show DeviceOrientation;
import 'community_pose.dart';
import 'shopper_auth.dart';

abstract class SelfieCamera {
  Future<void> initialize();
  Widget preview();
  Future<Uint8List> capture();
  Future<void> dispose();
}

abstract class GuidedSelfieCamera {
  Future<void> startGuidance(void Function(FaceFrame?) onFrame);
  Future<void> stopGuidance();
}

// The selfie stays in the app. Some external Android camera apps ignore the
// image picker's preferred front lens and cannot return a reliable result.
class DeviceSelfieCamera implements SelfieCamera, GuidedSelfieCamera {
  CameraController? _controller;
  final bool profilePicture, preferFront, guided;
  int _previewGeneration=0;
  bool _frameBusy=false;
  DateTime? _lastFrame;
  DeviceSelfieCamera({this.profilePicture=false,this.preferFront=true,this.guided=false});
  @override Future<void> initialize() async {
    final cameras=await availableCameras();
    if(cameras.isEmpty)throw StateError('No camera is available on this device.');
    final preferred=cameras.where((c)=>c.lensDirection==(preferFront?CameraLensDirection.front:CameraLensDirection.back));
    if(!profilePicture&&preferred.isEmpty)throw StateError('This device has no front camera. Please use a phone with a front camera.');
    final controller=CameraController(preferred.isEmpty?cameras.first:preferred.first,guided?ResolutionPreset.medium:ResolutionPreset.high,enableAudio:false,
      imageFormatGroup:guided&&Platform.isAndroid?ImageFormatGroup.nv21:null);
    _controller=controller;
    await controller.initialize();
  }
  @override Widget preview()=>CameraPreview(_controller!);
  @override Future<void> startGuidance(void Function(FaceFrame?) onFrame)async {
    final c=_controller;
    if(!guided||!Platform.isAndroid||c==null||!c.value.isInitialized){onFrame(null);return;}
    final generation=++_previewGeneration;
    _lastFrame=null;
    await c.startImageStream((image) async {
      if(generation!=_previewGeneration||_frameBusy)return;
      final now=DateTime.now();
      if(_lastFrame!=null&&now.difference(_lastFrame!).inMilliseconds<500)return;
      _frameBusy=true;_lastFrame=now;
      try{
        if(image.planes.length!=1||image.planes.first.bytes.length!=image.width*image.height*3~/2)throw StateError('Preview format not supported.');
        final degrees=switch(c.value.deviceOrientation){
          DeviceOrientation.portraitUp=>0,DeviceOrientation.landscapeLeft=>90,
          DeviceOrientation.portraitDown=>180,DeviceOrientation.landscapeRight=>270
        };
        final rotation=(c.description.sensorOrientation+degrees)%360;
        final frame=await analyzeLivePreview(image.planes.first.bytes,image.width,image.height,rotation);
        if(generation==_previewGeneration)onFrame(frame);
      }catch(_){if(generation==_previewGeneration)onFrame(null);}
      finally{_frameBusy=false;}
    });
  }
  @override Future<void> stopGuidance()async{
    _previewGeneration++;
    final c=_controller;
    if(c!=null&&c.value.isStreamingImages)await c.stopImageStream();
  }
  @override Future<Uint8List> capture() async {
    final controller=_controller;
    if(controller==null||!controller.value.isInitialized)throw StateError('Open the camera again.');
    await stopGuidance();
    final file=await controller.takePicture();
    try {
      final bytes=await file.readAsBytes();
      if(bytes.isEmpty||bytes.length>(profilePicture?8388608:2000000))throw StateError(profilePicture?'Retake a clear picture smaller than 8 MB.':'Please retake a clear selfie smaller than 2 MB.');
      return bytes;
    } finally {
      try{await File(file.path).delete();}catch(_){/* The OS also manages the camera cache. */}
    }
  }
  @override Future<void> dispose() async {
    final controller=_controller;
    try{await stopGuidance();}finally{_controller=null;await controller?.dispose();}
  }
}

String selfieCameraError(Object error){
  if(error is CameraException&&['CameraAccessDenied','CameraAccessDeniedWithoutPrompt','CameraAccessRestricted'].contains(error.code)){
    return 'Allow camera access for Teyza in your phone settings, then try again.';
  }
  if(error is StateError)return error.message.toString();
  return 'The selfie camera could not open. Close other camera apps and try again.';
}

class SellerSelfieCameraPage extends StatefulWidget {
  final ShopperSession session;
  final SelfieCamera Function()? cameraFactory;
  final bool profilePicture, preferFront, privateEvidence;
  final String? captureTitle,posePrompt;
  final Future<String?> Function(Uint8List)? validatePose;
  const SellerSelfieCameraPage({super.key,required this.session,this.cameraFactory,this.profilePicture=false,this.preferFront=true,this.privateEvidence=false,this.captureTitle,this.posePrompt,this.validatePose});
  @override State<SellerSelfieCameraPage> createState()=>_SelfieCameraState();
}

class _SelfieCameraState extends State<SellerSelfieCameraPage> with WidgetsBindingObserver {
  late final String? uid;
  SelfieCamera? _camera;
  Uint8List? _photo;
  Future<void> _work=Future<void>.value();
  int _generation=0;
  bool _active=true,_ready=false,_opening=false,_capturing=false,_changed=false;
  String? _error;
  String _guideMessage='Centre your face in the oval.';
  bool _guideReady=false,_manualGuide=false,_photoPoseAccepted=false;
  int _goodFrames=0;
  DateTime? _lastGuidance;
  Timer? _guideTimer;
  bool get guided=>widget.privateEvidence&&widget.preferFront&&!widget.profilePicture&&widget.posePrompt!=null;
  bool get canCapture=>!guided||_manualGuide||(_guideReady&&_lastGuidance!=null&&DateTime.now().difference(_lastGuidance!).inMilliseconds<=2200);
  void guideFrame(FaceFrame? frame,int generation){
    if(!current(generation)||_photo!=null||_capturing)return;
    setState((){
      _lastGuidance=DateTime.now();
      if(frame==null){
        _goodFrames=0;_guideReady=false;_manualGuide=true;
        _guideMessage='Live guide unavailable. Fit your face inside the oval; the photo will be checked before confirmation.';
      }else{
        _manualGuide=false;
        final g=guidePose(frame,widget.posePrompt!);
        _goodFrames=g.ready?_goodFrames+1:0;_guideReady=_goodFrames>=2;
        _guideMessage=g.ready&&!_guideReady?'Hold that position…':g.message;
      }
    });
  }
  void stopGuideTimer(){_guideTimer?.cancel();_guideTimer=null;}
  void startGuideTimer(int generation){
    stopGuideTimer();
    _guideTimer=Timer.periodic(const Duration(seconds:1),(_){
      if(!current(generation)||_photo!=null||_capturing||_manualGuide)return;
      if(_lastGuidance==null||DateTime.now().difference(_lastGuidance!).inMilliseconds>3500){
        guideFrame(null,generation);
      }else if(!canCapture&&_guideReady){
        setState((){_guideReady=false;_goodFrames=0;_guideMessage='Hold your face inside the oval.';});
      }
    });
  }

  @override void initState(){
    super.initState();uid=widget.session.userId;
    widget.session.addListener(accountChanged);WidgetsBinding.instance.addObserver(this);
    _active=WidgetsBinding.instance.lifecycleState==null||WidgetsBinding.instance.lifecycleState==AppLifecycleState.resumed;
    if(uid!=null&&_active){open();}else if(uid==null){_changed=true;_error='Sign in again before taking your selfie.';}
  }
  bool current(int generation)=>mounted&&_active&&!_changed&&generation==_generation&&uid==widget.session.userId;
  void enqueue(Future<void> Function() action){
    _work=_work.catchError((Object _){}).then((_)=>action());
  }
  Future<void> release() async {
    final camera=_camera;_camera=null;
    try{await camera?.dispose();}catch(_){/* A closed camera must not block navigation. */}
  }
  void accountChanged(){
    if(!mounted||uid==widget.session.userId)return;
    _changed=true;_photo=null;
    close();
    setState(()=>_error='Your account changed. Close this page and sign in again.');
  }
  void close(){
    stopGuideTimer();
    _generation++;
    if(mounted)setState((){_ready=false;_opening=false;_capturing=false;});
    enqueue(release);
  }
  void open(){
    if(!mounted||!_active||_changed)return;
    final generation=++_generation;
    stopGuideTimer();
    setState((){_error=null;_ready=false;_opening=true;_capturing=false;_guideReady=false;_manualGuide=false;_goodFrames=0;_lastGuidance=DateTime.now();_photoPoseAccepted=false;_guideMessage='Centre your face in the oval.';});
    enqueue(() async {
      await release();
      if(!current(generation))return;
      final camera=widget.cameraFactory?.call()??DeviceSelfieCamera(profilePicture:widget.profilePicture,preferFront:widget.preferFront,guided:guided);
      _camera=camera;var keep=false;
      try{
        await camera.initialize();
        if(current(generation)){
          keep=true;setState((){_ready=true;_opening=false;});
          if(guided){
            _lastGuidance=DateTime.now();startGuideTimer(generation);
            if(camera is GuidedSelfieCamera){
              try{await (camera as GuidedSelfieCamera).startGuidance((frame)=>guideFrame(frame,generation));}
              catch(_){guideFrame(null,generation);}
            }else{guideFrame(null,generation);}
          }
        }
      }catch(error){if(current(generation))setState((){_error=selfieCameraError(error);_opening=false;});}
      finally{if(!keep)await release();}
    });
  }
  void takePhoto(){
    final camera=_camera;
    if(!_ready||_capturing||camera==null||_changed||!canCapture)return;
    stopGuideTimer();
    final generation=_generation;
    setState((){_capturing=true;_error=null;});
    enqueue(() async {
      if(!current(generation))return;
      try{
        final bytes=await camera.capture();
        if(bytes.isEmpty||bytes.length>(widget.profilePicture?8388608:2000000))throw StateError(widget.profilePicture?'Retake a clear picture smaller than 8 MB.':'Please retake a clear selfie smaller than 2 MB.');
        if(current(generation)){
          String? mismatch;
          if(guided){
            try{mismatch=widget.validatePose==null?'Pose check unavailable. Retake the photo.':await widget.validatePose!(bytes);}
            catch(_){mismatch='The phone could not check this head position. Retake the selfie.';}
          }
          if(current(generation)){setState((){_photo=bytes;_ready=false;_photoPoseAccepted=mismatch==null;_error=mismatch;});await release();}
        }
      }catch(error){if(current(generation))setState((){_error=selfieCameraError(error);if(guided){_ready=false;_guideReady=false;}});}
      finally{if(current(generation))setState(()=>_capturing=false);}
    });
  }
  @override void didChangeAppLifecycleState(AppLifecycleState state){
    if(state==AppLifecycleState.resumed){
      _active=true;if(_photo==null&&!_changed)open();
    }else if(state==AppLifecycleState.inactive||state==AppLifecycleState.paused||state==AppLifecycleState.detached){
      _active=false;close();
    }
  }
  @override void dispose(){
    stopGuideTimer();
    _generation++;if(widget.privateEvidence&&_photo!=null)MemoryImage(_photo!).evict();_photo=null;
    WidgetsBinding.instance.removeObserver(this);widget.session.removeListener(accountChanged);
    enqueue(release);super.dispose();
  }
  List<Widget> _cameraActions()=>[
    if(guided&&_photo==null&&_ready)Padding(padding:const EdgeInsets.only(bottom:8),child:Text(_guideMessage,key:const ValueKey('face-guidance'),textAlign:TextAlign.center,style:TextStyle(color:_guideReady?const Color(0xFF6FE4B0):Colors.white,fontWeight:FontWeight.w600))),
    if(guided&&_photo!=null&&!_photoPoseAccepted)Padding(padding:const EdgeInsets.only(bottom:8),child:Text(_error??'Retake the selfie.',key:const ValueKey('face-photo-rejected'),style:const TextStyle(color:Color(0xFFFFD2B8)),textAlign:TextAlign.center)),
    if(_photo!=null)...[
        FilledButton.icon(key:const ValueKey('selfie-confirm'),onPressed:_changed||uid!=widget.session.userId||(guided&&!_photoPoseAccepted)?null:(){Navigator.pop(context,_photo);},
          icon:const Icon(Icons.check_rounded),label:Text(widget.profilePicture?'Use this picture':'Use this selfie')),
        TextButton(onPressed:_changed?null:(){if(widget.privateEvidence&&_photo!=null)MemoryImage(_photo!).evict();setState(()=>_photo=null);open();},
          child:Text(widget.profilePicture?'Retake picture':'Retake selfie',style:const TextStyle(color:Colors.white))),
      ]else if(_ready)FilledButton.icon(key:const ValueKey('selfie-capture'),onPressed:_capturing||_changed||!canCapture?null:takePhoto,
        icon:const Icon(Icons.camera_alt_outlined),label:Text(_capturing?'Taking photo…':widget.profilePicture?'Take picture':guided?'Capture selfie':'Take selfie'))
      else if(!_opening&&!_changed)FilledButton.icon(onPressed:open,icon:const Icon(Icons.refresh_rounded),label:const Text('Try camera again'))
  ];
  @override Widget build(BuildContext context)=>Scaffold(
    backgroundColor:const Color(0xFF010F1C),
    appBar:AppBar(backgroundColor:const Color(0xFF010F1C),foregroundColor:Colors.white,title:Text(widget.captureTitle??(widget.profilePicture?'Take a picture':'Owner selfie'))),
    bottomNavigationBar:widget.privateEvidence?SafeArea(top:false,child:Padding(padding:const EdgeInsets.fromLTRB(24,8,24,12),child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.stretch,children:_cameraActions()))):null,
    body:LayoutBuilder(builder:(context,constraints)=>SafeArea(child:ListView(padding:const EdgeInsets.fromLTRB(24,12,24,28),children:[
      Text(widget.captureTitle??(widget.profilePicture?'Take a clear picture':'A clear photo of you'),style:const TextStyle(color:Colors.white,fontSize:28,fontWeight:FontWeight.w800)),
      const SizedBox(height:10),Text(widget.profilePicture?(_photo==null?'Frame your picture in good light.':'Check your picture before continuing.'):(_photo==null?'Face the front camera in good light. Keep your whole face inside the guide.':'Check your photo. Your face should be clear and fully visible.'),
        style:const TextStyle(color:Color(0xFFCBD8D2),height:1.5)),
      const SizedBox(height:22),
      ClipRRect(borderRadius:BorderRadius.circular(28),child:SizedBox(height:(constraints.maxHeight*0.52).clamp(220.0,450.0),
        child:ColoredBox(color:const Color(0xFF152B33),child:Stack(fit:StackFit.expand,children:[
          if(_photo!=null)Image.memory(_photo!,fit:BoxFit.contain)
          else if(_ready&&_camera!=null)Center(child:_camera!.preview())
          else Center(child:_opening?const CircularProgressIndicator(color:Color(0xFF3BB77E)):
            const Icon(Icons.face_retouching_natural,size:72,color:Colors.white54)),
          if(!widget.profilePicture&&_ready&&_photo==null)Padding(padding:const EdgeInsets.symmetric(horizontal:32,vertical:55),child:DecoratedBox(
            decoration:BoxDecoration(borderRadius:BorderRadius.circular(140),border:Border.all(color:guided&&_guideReady?const Color(0xFF6FE4B0):Colors.white70,width:guided?3:2)))),
          Positioned(left:16,top:16,child:Container(padding:const EdgeInsets.symmetric(horizontal:12,vertical:7),
            decoration:BoxDecoration(color:const Color(0xCC010F1C),borderRadius:BorderRadius.circular(20)),
            child:Text(widget.profilePicture?'CAMERA · PREVIEW':'FRONT CAMERA · PRIVATE',style:const TextStyle(color:Colors.white,fontSize:10,letterSpacing:1)))),
        ])))),
      const SizedBox(height:18),if(_error!=null)Padding(padding:const EdgeInsets.only(bottom:16),
        child:Text(_error!,style:const TextStyle(color:Color(0xFFFFD2B8),height:1.4))),
      if(!widget.privateEvidence)..._cameraActions(),
      const SizedBox(height:12),Text(widget.privateEvidence?'Private verification evidence. It is not a public profile photo.':widget.profilePicture?'Your picture is not uploaded until you save it in the editor.':'You choose when to submit. Only authorised Teyza reviewers can view your submitted photo.',
        textAlign:TextAlign.center,style:const TextStyle(color:Color(0xFFADBCB5),fontSize:12,height:1.5)),
    ]))));
}
