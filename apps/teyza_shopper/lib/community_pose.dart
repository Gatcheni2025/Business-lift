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
    frames[2].time-frames[0].time<=30000;
}
class LocalPoseDetector {
  static const channel=MethodChannel('za.co.teyza/community-pose');
  Future<FacePose> check(Uint8List image,int time)async{
    final r=await channel.invokeMapMethod<String,dynamic>('analyzePortrait',image);
    if(r==null)return FacePose(faces:0,widthPx:0,time:time,yaw:double.nan,pitch:double.nan,roll:double.nan);
    double angle(String name)=>(r[name] as num?)?.toDouble()??double.nan;
    return FacePose(faces:r['faces'] as int? ?? 0,widthPx:r['widthPx'] as int? ?? 0,time:time,
      yaw:angle('yaw'),pitch:angle('pitch'),roll:angle('roll'));
  }
}
