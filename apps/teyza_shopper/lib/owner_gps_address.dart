import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'shopper_auth.dart';
import 'teyza_mobile_api.dart';

typedef OwnerGpsCapture = Future<({double latitude,double longitude,double accuracyMeters})> Function();
const ownerProvinces=['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape'];
class OwnerGpsSelection {
  final String address,area,city,province,receipt;
  final double latitude,longitude,accuracyMeters;
  const OwnerGpsSelection({required this.address,required this.area,required this.city,required this.province,required this.receipt,required this.latitude,required this.longitude,required this.accuracyMeters});
  factory OwnerGpsSelection.fromJson(Map<String,dynamic> data){
    for(final k in ['address','area','city','province','ownerAddressReceipt']){
      if(data[k] is! String||(data[k] as String).trim().isEmpty)throw const FormatException('Incomplete address confirmation.');
    }
    final lat=data['latitude'],lon=data['longitude'],acc=data['accuracyMeters'];
    if(data['source']!='owner_submitted_gps'||data['locationVerified']!=false||data['reviewRequired']!=true||
      !ownerProvinces.contains(data['province'])||lat is! num||lon is! num||acc is! num||!lat.isFinite||!lon.isFinite||!acc.isFinite||
      lat< -35||lat> -22||lon<16||lon>34||acc<=0||acc>100)throw const FormatException('Invalid address confirmation.');
    return OwnerGpsSelection(address:data['address'] as String,area:data['area'] as String,city:data['city'] as String,
      province:data['province'] as String,receipt:data['ownerAddressReceipt'] as String,latitude:lat.toDouble(),longitude:lon.toDouble(),accuracyMeters:acc.toDouble());
  }
}
Future<({double latitude,double longitude,double accuracyMeters})> captureOwnerGps() async{
  if(!await Geolocator.isLocationServiceEnabled())throw const FormatException('Turn on your phone location and try again at your business.');
  var permission=await Geolocator.checkPermission();
  if(permission==LocationPermission.denied)permission=await Geolocator.requestPermission();
  if(permission==LocationPermission.denied||permission==LocationPermission.deniedForever)throw const FormatException('Allow location access in your phone settings to confirm your shop location.');
  final p=await Geolocator.getCurrentPosition(locationSettings:const LocationSettings(accuracy:LocationAccuracy.high,timeLimit:Duration(seconds:20)));
  return (latitude:p.latitude,longitude:p.longitude,accuracyMeters:p.accuracy);
}
class OwnerGpsAddressPicker extends StatefulWidget {
  final ShopperSession session;
  final TeyzaMobileApi? api;
  final bool enabled;
  final String initialAddress;
  final OwnerGpsSelection? initialSelection;
  final OwnerGpsCapture? capture;
  final ValueChanged<OwnerGpsSelection?> onChanged;
  const OwnerGpsAddressPicker({super.key,required this.session,required this.onChanged,this.api,this.enabled=true,this.initialAddress='',this.initialSelection,this.capture});
  @override State<OwnerGpsAddressPicker> createState()=>_OwnerGpsAddressPickerState();
}
class _OwnerGpsAddressPickerState extends State<OwnerGpsAddressPicker>{
  late final uid=widget.session.userId;
  late final address=TextEditingController(text:widget.initialSelection?.address??widget.initialAddress);
  late final area=TextEditingController(text:widget.initialSelection?.area??'');
  late final city=TextEditingController(text:widget.initialSelection?.city??'');
  late String? province=widget.initialSelection?.province;
  late OwnerGpsSelection? selected=widget.initialSelection;
  late bool confirmed=selected!=null;
  int generation=0;
  bool working=false,accountChanged=false;
  String? error;
  bool get enabled=>widget.enabled&&!working&&!accountChanged;
  @override void initState(){super.initState();widget.session.addListener(checkAccount);}
  @override void dispose(){generation++;widget.session.removeListener(checkAccount);address.dispose();area.dispose();city.dispose();super.dispose();}
  void checkAccount(){
    if(!mounted||uid==widget.session.userId)return;
    generation++;address.clear();area.clear();city.clear();
    setState((){selected=null;province=null;confirmed=false;working=false;accountChanged=true;error='Account changed. Return to registration.';});
    widget.onChanged(null);
  }
  void invalidate(){generation++;setState((){selected=null;confirmed=false;error=null;});widget.onChanged(null);}
  bool current(int id)=>mounted&&uid==widget.session.userId&&generation==id&&!accountChanged;
  Future<void> capture() async {
    if(!enabled)return;
    if(address.text.trim().length<5||area.text.trim().length<2||city.text.trim().length<2||province==null||!confirmed){
      setState(()=>error='Enter your full business address, suburb or township, town and province and confirm that you are at the shop.');return;
    }
    final stamp=++generation;
    setState((){working=true;selected=null;error=null;});widget.onChanged(null);
    try{
      final p=await (widget.capture??captureOwnerGps)();
      if(!current(stamp))return;
      if(!p.accuracyMeters.isFinite||p.accuracyMeters<=0||p.accuracyMeters>100)throw const FormatException('GPS is not accurate enough. Move outside near your shop and retry.');
      final result=await (widget.api??TeyzaMobileApi(widget.session)).call('seller_owner_address_preview',{
        'address':address.text.trim(),'area':area.text.trim(),'city':city.text.trim(),'province':province,
        'latitude':p.latitude,'longitude':p.longitude,'accuracyMeters':p.accuracyMeters,'confirmedOnSite':true,'locationConsent':true});
      if(!current(stamp))return;
      final s=OwnerGpsSelection.fromJson(Map<String,dynamic>.from(result['selection'] as Map));
      setState(()=>selected=s);widget.onChanged(s);
      if(mounted)FocusScope.of(context).unfocus();
    }catch(e){if(current(stamp))setState(()=>error=mobileError(e));}
    finally{if(current(stamp))setState(()=>working=false);}
  }
  @override Widget build(BuildContext context)=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    const Text('Enter the full business address, including street or stand number, community and town. Your GPS pin is reviewed by Teyza before publication.'),
    const SizedBox(height:12),
    for(final f in [(address,'Full business address','owner-gps-address',250),(area,'Suburb or township','owner-gps-area',100),(city,'Town or city','owner-gps-city',100)])Padding(padding:const EdgeInsets.only(bottom:12),
      child:TextFormField(key:ValueKey(f.$3),controller:f.$1,enabled:enabled,maxLength:f.$4,onChanged:(_)=>invalidate(),
        decoration:InputDecoration(labelText:f.$2,counterText:'',border:const OutlineInputBorder()))),
    DropdownButtonFormField<String>(key:ValueKey('owner-gps-province-'+(province??'')),initialValue:province,isExpanded:true,
      decoration:const InputDecoration(labelText:'Province',border:OutlineInputBorder()),
      items:ownerProvinces.map((p)=>DropdownMenuItem(value:p,child:Text(p))).toList(),
      onChanged:enabled?(p){setState(()=>province=p);invalidate();}:null),
    CheckboxListTile(key:const ValueKey('owner-gps-consent'),contentPadding:EdgeInsets.zero,value:confirmed,onChanged:enabled?(v){
      setState((){confirmed=v==true;selected=null;error=null;});widget.onChanged(null);}:null,
      title:const Text('I am at my business and authorise Teyza to show this location after review.')),
    FilledButton.icon(key:const ValueKey('owner-gps-capture'),onPressed:enabled?capture:null,icon:const Icon(Icons.my_location),
      label:Text(working?'Capturing location…':selected==null?'Use my current shop location':'Capture location again')),
    if(working)const LinearProgressIndicator(),
    if(selected!=null)Card(color:const Color(0xFFE8F5EC),child:ListTile(leading:const Icon(Icons.check_circle_outline),title:const Text('Location captured for review'),
      subtitle:Text(selected!.address+'\n'+selected!.latitude.toStringAsFixed(5)+', '+selected!.longitude.toStringAsFixed(5)+' · reported accuracy '+selected!.accuracyMeters.round().toString()+' m'))),
    if(error!=null)Text(error!,style:const TextStyle(color:Color(0xFF9A3412))),
  ]);
}
