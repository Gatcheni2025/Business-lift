import 'package:flutter/services.dart';

/// Local capture guidance only; never evidence of genuine liveness or identity.
class FacePose {
  final int faces,widthPx,time;
  final double yaw,pitch,roll;
  const FacePose({required this.faces,required this.widthPx,required this.time,required this.yaw,required this.pitch,required this.roll});
  bool get usable=>faces==1&&widthPx>=100&&yaw.isFinite&&pitch.isFinite&&roll.isFinite;
  bool get centered=>usable&&yaw.abs()<=10&&pitch.abs()<=12&&roll.abs()<=12;
  bool follows(String prompt)=>usable&&roll.abs()<=15&&(switch(prompt){
    'Turn your head slightly left'=>yaw>=18&&yaw<=40&&pitch.abs()<=18,
    'Turn your head slightly right'=>yaw<=-18&&yaw>=-40&&pitch.abs()<=18,
    'Look slightly upwards'=>pitch>=15&&pitch<=35&&yaw.abs()<=15,
    _=>false,
  });
}
bool motionSequence(List<FacePose> frames,String prompt){
  if(frames.length!=3)return false;
  return frames[0].centered&&frames[1].follows(prompt)&&frames[2].centered&&
    frames[1].time-frames[0].time>=300&&frames[2].time-frames[1].time>=300&&
    frames[2].time-frames[0].time<=90000;
}
class LocalPoseDetector {
  static const channel=MethodChannel('za.co.teyza/community-pose');
  Future<FacePose> check(Uint8List image,int time)async=>(await checkFrame(image,time)).pose;
  Future<FaceFrame> checkFrame(Uint8List image,int time)async{
    final r=await channel.invokeMapMethod<String,dynamic>('analyzePortrait',image);
    return frameFromNative(r,time);
  }
}

/// One transient frame result. Never identity, matching or liveness evidence.
class FaceFrame {
  final FacePose pose;
  final double centerX,centerY,widthRatio,heightRatio;
  const FaceFrame(this.pose,{required this.centerX,required this.centerY,required this.widthRatio,required this.heightRatio});
}
class PoseGuidance {
  final String message;
  final bool ready;
  const PoseGuidance(this.message,{this.ready=false});
}
bool poseMatches(FacePose pose,String prompt)=>prompt.startsWith('Look straight')?pose.centered:pose.follows(prompt);
PoseGuidance guidePose(FaceFrame frame,String prompt){
  final p=frame.pose;
  if(p.faces==0)return const PoseGuidance('Move into the oval so your whole face is visible.');
  if(p.faces!=1)return const PoseGuidance('Only one face should be in the camera.');
  if(![frame.centerX,frame.centerY,frame.widthRatio,frame.heightRatio].every((v)=>v.isFinite))return const PoseGuidance('Keep your whole face inside the oval.');
  if(frame.widthRatio<0.26||p.widthPx<100)return const PoseGuidance('Move a little closer to the camera.');
  if(frame.widthRatio>0.72||frame.heightRatio>0.85)return const PoseGuidance('Move a little farther from the camera.');
  if((frame.centerX-0.5).abs()>0.16||(frame.centerY-0.5).abs()>0.20)return const PoseGuidance('Centre your face in the oval.');
  if(!p.usable||p.roll.abs()>12)return const PoseGuidance('Hold your head level and keep the phone upright.');
  if(poseMatches(p,prompt))return const PoseGuidance('Perfect. Hold still and tap Capture.',ready:true);
  if(prompt.startsWith('Look straight'))return const PoseGuidance('Look directly at the camera, with your chin level.');
  if(prompt=='Look slightly upwards'){
    if(p.pitch<0)return const PoseGuidance('Lift your chin slightly, not down.');
    if(p.pitch>35)return const PoseGuidance('Lower your chin a little.');
    return const PoseGuidance('Lift your chin gently while keeping your head centred.');
  }
  final requestedYaw=prompt=='Turn your head slightly left'?p.yaw:-p.yaw;
  if(requestedYaw< -4)return const PoseGuidance('Turn your head the other way, keeping your shoulders still.');
  if(requestedYaw>40)return const PoseGuidance('Turn a little back toward the camera.');
  return const PoseGuidance('Turn your head a little further in the requested direction.');
}
/// Bundled Android detector receives one NV21 camera frame; no network or file.
Future<FaceFrame> analyzeLivePreview(Uint8List bytes,int width,int height,int rotation)async{
  final r=await LocalPoseDetector.channel.invokeMapMethod<String,dynamic>('analyzePreview',{
    'bytes':bytes,'width':width,'height':height,'rotation':rotation,
  });
  if(r==null)throw StateError('Preview unavailable.');
  return frameFromNative(r,DateTime.now().millisecondsSinceEpoch);
}
FaceFrame frameFromNative(Map<String,dynamic>? result,int time){
  final r=result??<String,dynamic>{};
  double n(String key)=>(r[key] as num?)?.toDouble()??double.nan;
  final p=FacePose(faces:r['faces'] as int? ?? 0,widthPx:r['widthPx'] as int? ?? 0,time:time,yaw:n('yaw'),pitch:n('pitch'),roll:n('roll'));
  return FaceFrame(p,centerX:n('centerX'),centerY:n('centerY'),widthRatio:n('widthRatio'),heightRatio:n('heightRatio'));
}
