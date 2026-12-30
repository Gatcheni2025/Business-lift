import 'dart:async';
import 'package:geocoding/geocoding.dart' as geo;
import 'package:geolocator/geolocator.dart';

String normalAddress(String input)=>input.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]+'),' ').trim();
String? streetLabel(geo.Placemark p){
 if(p.isoCountryCode?.toUpperCase()!='ZA')return null;
 final raw=p.street?.trim()??'';
 final road=p.thoroughfare?.trim()??'';
 final number=p.subThoroughfare?.trim()??'';
 final street=road.isNotEmpty&&number.isNotEmpty?'$number $road':raw.isNotEmpty?raw:road;
 if(street.isEmpty||!RegExp(r'[A-Za-z]').hasMatch(street))return null;
 final parts=<String>{street};
 for(final part in [p.subLocality,p.locality,p.administrativeArea,p.postalCode]){
  if(part!=null&&part.trim().isNotEmpty)parts.add(part.trim());
 }
 if(parts.length<2)return null;
 return parts.join(', ');
}
bool matchesInput(String q,String label){
 final words=normalAddress(label).split(' ');
 final tokens=normalAddress(q).split(' ');
 return tokens.isNotEmpty&&tokens.every((t)=>t.isNotEmpty&&
   (RegExp(r'^\d+[a-z]?$').hasMatch(t)?words.contains(t):words.any((w)=>w.startsWith(t))));
}
Future<List<String>> phoneLabels(double lat,double lng)async{
 final places=await geo.placemarkFromCoordinates(lat,lng).timeout(const Duration(seconds:6));
 return places.map(streetLabel).whereType<String>().toSet().toList();
}
Future<List<String>> suggestPhone(String text)async{
 final list=await geo.locationFromAddress('$text, South Africa').timeout(const Duration(seconds:6));
 final labels=<String>{};
 for(final point in list.take(2)){
  try{labels.addAll((await phoneLabels(point.latitude,point.longitude)).where((s)=>matchesInput(text,s)));}catch(_){}
 }
 return labels.take(5).toList();
}
Future<Position> deviceFix()async{
 if(!await Geolocator.isLocationServiceEnabled())throw const AddressIssue('Turn on location services and try again.');
 var permission=await Geolocator.checkPermission();
 if(permission==LocationPermission.denied)permission=await Geolocator.requestPermission();
 if(![LocationPermission.always,LocationPermission.whileInUse].contains(permission))throw const AddressIssue('Allow precise location in your phone settings.');
 final fix=await Geolocator.getCurrentPosition(locationSettings:const LocationSettings(accuracy:LocationAccuracy.high,timeLimit:Duration(seconds:25)));
 if(!acceptableFix(fix.accuracy,fix.isMocked,DateTime.now().difference(fix.timestamp).inSeconds))throw const AddressIssue('A recent, precise GPS reading is needed. Try again outdoors.');
 return fix;
}
class AddressIssue implements Exception{
 final String text;
 const AddressIssue(this.text);
}
bool acceptableFix(double metres,bool mock,int age)=>metres.isFinite&&metres>0&&metres<=50&&!mock&&age>=0&&age<=120;
